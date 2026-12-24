import {
  Injectable, Logger, BadRequestException, NotFoundException,
} from '@nestjs/common';
import { CampaignStatus, ReportReason, TrustLevel, UserStatus } from '@prisma/client';

import { PrismaService } from '../../database/prisma.service';
import { RedisService } from '../../database/redis.service';
import { EventsService } from '../events/events.service';
import { InjectQueue } from '@nestjs/bull';
import { Queue } from 'bullmq';
import type { CreateReportDto } from './dto/create-report.dto';

export const TRUST_SCORE_QUEUE = 'trust-score';
export const TRUST_SCORE_JOBS = {
  RECALCULATE: 'recalculate',
} as const;

// ─── Trust score weights ──────────────────────────────────────
// Max 100 pts (sum of weights exceeds 100; total is capped):
//  40 pts - completion rate (verified tasks / assigned tasks)
//  20 pts - account age (capped at 365 days → 1 yr)
//  25 pts - verified social accounts (5 pts each, max 5)
//  15 pts - clean flags (penalised per high/critical abuse flag)
//  15 pts - completed campaigns (5 pts each, max 3)
// Penalty deductions:
//  -10 pts max - received reports

const getTrustLevel = (score: number): TrustLevel => {
  if (score <= 20) return TrustLevel.NEW;
  if (score <= 40) return TrustLevel.LOW;
  if (score <= 60) return TrustLevel.MEDIUM;
  if (score <= 80) return TrustLevel.HIGH;
  return TrustLevel.VERIFIED;
};

const AUTO_SUSPEND_CRITICAL_FLAGS = 3;
const AUTO_SUSPEND_HIGH_FLAGS = 6;

/** RFC-1918 + loopback + link-local. 172.16.0.0/12 is NOT all of 172.x. */
function sharedIsPrivateIp(ip: string): boolean {
  if (!ip) return true;
  if (ip === '127.0.0.1' || ip.startsWith('127.') || ip === '::1' || ip.startsWith('169.254.')) return true;
  if (ip.startsWith('192.168.') || ip.startsWith('10.')) return true;
  if (ip.startsWith('172.')) {
    const second = Number(ip.split('.')[1]);
    return second >= 16 && second <= 31;
  }
  return false;
}

@Injectable()
export class AntiAbuseService {
  private readonly logger = new Logger(AntiAbuseService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redisService: RedisService,
    private readonly eventsService: EventsService,
    @InjectQueue(TRUST_SCORE_QUEUE) private readonly queue: Queue,
  ) {}

  // ─── Trust score ───────────────────────────────────────────

  async queueRecalculate(userId: string): Promise<void> {
    await this.queue.add(TRUST_SCORE_JOBS.RECALCULATE, { userId }, {
      attempts: 3,
      backoff: { type: 'exponential', delay: 5_000 },
      removeOnComplete: 50,
      removeOnFail: 20,
    });
  }

  async getTrustScore(userId: string) {
    const cacheKey = `trustscore:${userId}`;
    const cached = await this.redisService.get(cacheKey);
    if (cached) {
      try { return JSON.parse(cached); } catch { /* fall through to recalc */ }
    }
    return this.recalculateTrustScore(userId);
  }

  async recalculateTrustScore(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        createdAt: true,
        socialAccounts: { select: { isVerified: true } },
        completions: {
          select: { status: true },
        },
        _count: {
          select: {
            reportsReceived: true,
            campaigns: { where: { status: CampaignStatus.COMPLETED } },
          },
        },
        abuseFlags: {
          where: { isResolved: false },
          select: { severity: true },
        },
      },
    });

    if (!user) throw new NotFoundException('User not found');

    const accountAgeDays = Math.floor(
      (Date.now() - new Date(user.createdAt).getTime()) / (1000 * 60 * 60 * 24),
    );

    const verifiedSocials = user.socialAccounts.length;

    const totalTasks = user.completions.length;
    const verifiedTasks = user.completions.filter((c) => c.status === 'VERIFIED').length;
    const completionRate = totalTasks > 0 ? verifiedTasks / totalTasks : 0;

    const criticalFlags = user.abuseFlags.filter((f) => f.severity === 'critical').length;
    const highFlags = user.abuseFlags.filter((f) => f.severity === 'high').length;
    const totalBadFlags = criticalFlags * 3 + highFlags;
    const reportCount = user._count.reportsReceived;

    // Load configurable weights
    const cfg = await this.prisma.platformConfig.findMany({
      where: { key: { startsWith: 'trust_score_' } },
    });
    const c = (k: string, def: number) => {
      const row = cfg.find((r) => r.key === k);
      return typeof row?.value === 'number' ? row.value : def;
    };

    const completionWeight = c('trust_score_completion_weight', 40);
    const ageMax = c('trust_score_age_max', 20);
    const socialPer = c('trust_score_social_per', 5);
    const socialMax = c('trust_score_social_max', 25);
    const flagMax = c('trust_score_flag_max', 15);
    const flagThreshold = c('trust_score_flag_threshold', 5);
    const reportMax = c('trust_score_report_max', 10);
    const reportThreshold = c('trust_score_report_threshold', 10);
    const taskBonus = c('trust_score_task_bonus', 2);
    const campaignBonus = c('trust_score_campaign_bonus', 5);
    const campaignMax = c('trust_score_campaign_max', 15);

    // Score calculation
    const completionPts = completionRate * completionWeight + verifiedTasks * taskBonus;
    const agePts = Math.min(accountAgeDays / 365, 1) * ageMax;
    const socialPts = Math.min(verifiedSocials * socialPer, socialMax);
    const flagPts = Math.max(0, (1 - Math.min(totalBadFlags / flagThreshold, 1)) * flagMax);
    const campaignPts = Math.min(user._count.campaigns * campaignBonus, campaignMax);
    const reportPenalty = Math.min(reportCount / reportThreshold, 1) * reportMax;

    const score = Math.max(0, Math.min(100, completionPts + agePts + socialPts + flagPts + campaignPts - reportPenalty));
    const level = getTrustLevel(score);

    const trust = await this.prisma.trustScore.upsert({
      where: { userId },
      create: {
        userId,
        score,
        level,
        completionRate,
        accountAgeDays,
        verifiedSocials,
        reportCount,
        abuseFlagCount: user.abuseFlags.length,
        lastCalculatedAt: new Date(),
      },
      update: {
        score,
        level,
        completionRate,
        accountAgeDays,
        verifiedSocials,
        reportCount,
        abuseFlagCount: user.abuseFlags.length,
        lastCalculatedAt: new Date(),
      },
    });

    this.logger.debug(`TrustScore recalculated for ${userId}: ${score.toFixed(1)} (${level})`);

    // Cache recalculated score for 1 hour to reduce DB load
    await this.redisService.set(`trustscore:${userId}`, JSON.stringify(trust), 3600);

    return trust;
  }

  // ─── Reports ───────────────────────────────────────────────

  async submitReport(submittedById: string, dto: CreateReportDto) {
    if (!dto.targetUserId && !dto.campaignId && !dto.topicId && !dto.replyId && !dto.messageId) {
      throw new BadRequestException('Must provide targetUserId, campaignId, topicId, replyId, or messageId');
    }
    if (dto.targetUserId && dto.targetUserId === submittedById) {
      throw new BadRequestException('Cannot report yourself');
    }

    let targetUserId = dto.targetUserId;

    // Derive target user from forum post if not explicitly provided
    if (!targetUserId && dto.topicId) {
      const topic = await this.prisma.forumTopic.findUnique({
        where: { id: dto.topicId },
        select: { authorId: true },
      });
      if (!topic) throw new NotFoundException('Topic not found');
      targetUserId = topic.authorId;
    }
    if (!targetUserId && dto.replyId) {
      const reply = await this.prisma.forumReply.findUnique({
        where: { id: dto.replyId },
        select: { authorId: true },
      });
      if (!reply) throw new NotFoundException('Reply not found');
      targetUserId = reply.authorId;
    }
    if (!targetUserId && dto.messageId) {
      const message = await this.prisma.channelMessage.findUnique({
        where: { id: dto.messageId },
        select: { userId: true },
      });
      if (!message) throw new NotFoundException('Message not found');
      targetUserId = message.userId;
    }

    if (targetUserId && targetUserId === submittedById) {
      throw new BadRequestException('Cannot report yourself');
    }

    const report = await this.prisma.report.create({
      data: {
        submittedById,
        targetUserId,
        campaignId: dto.campaignId,
        topicId: dto.topicId,
        replyId: dto.replyId,
        messageId: dto.messageId,
        reason: dto.reason,
        description: dto.description,
      },
      select: {
        id: true,
        reason: true,
        description: true,
        status: true,
        createdAt: true,
        targetUser: { select: { username: true } },
        campaign: { select: { title: true } },
        topic: { select: { title: true } },
        reply: { select: { id: true } },
      },
    });

    // Auto-flag target user for high-signal reasons. Unverified accusations
    // cap at 'medium' - a single accuser must never be able to stack
    // critical/high flags toward auto-suspension. The report itself plus the
    // reportCount penalty below is the escalation path; admins can upgrade.
    if (dto.targetUserId) {
      const autoFlagReasons: Partial<Record<ReportReason, { severity: string; flagType: string }>> = {
        FAKE_COMPLETION:   { severity: 'medium', flagType: 'fake_proof' },
        MULTI_ACCOUNTING:  { severity: 'medium', flagType: 'multi_account' },
        BOT_ACTIVITY:      { severity: 'medium', flagType: 'bot_pattern' },
      };

      const autoFlag = autoFlagReasons[dto.reason];
      if (autoFlag) {
        await this.flagUser(dto.targetUserId, autoFlag.flagType, autoFlag.severity, `Auto-flagged from report: ${dto.reason}`);
        await this.checkAndEscalate(dto.targetUserId);
      }

      // Bump report count on trust score
      await this.prisma.trustScore.updateMany({
        where: { userId: dto.targetUserId },
        data: { reportCount: { increment: 1 } },
      });
    }

    return report;
  }

  async getMyReports(userId: string, page = 1, limit = 20) {
    const skip = (page - 1) * limit;
    const where = { submittedById: userId };

    const [items, total] = await Promise.all([
      this.prisma.report.findMany({
        where,
        select: {
          id: true,
          reason: true,
          description: true,
          status: true,
          createdAt: true,
          targetUser: { select: { username: true, displayName: true } },
          campaign: { select: { title: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.report.count({ where }),
    ]);

    return {
      items,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  // ─── Abuse flags ───────────────────────────────────────────

  async flagUser(
    userId: string,
    flagType: string,
    severity: string,
    description: string,
    metadata?: Record<string, unknown>,
  ) {
    // One open flag per user+type: repeats refresh the evidence on the existing
    // flag instead of stacking rows. Without this, a user retrying a blocked
    // action multiplied flags and could reach auto-suspend thresholds by
    // tapping accept again.
    const open = await this.prisma.abuseFlag.findFirst({
      where: { userId, flagType, isResolved: false },
      select: { id: true, severity: true },
    });
    if (open) {
      const rank: Record<string, number> = { low: 0, medium: 1, high: 2, critical: 3 };
      const flag = await this.prisma.abuseFlag.update({
        where: { id: open.id },
        data: {
          description,
          metadata: metadata as object | undefined,
          severity: (rank[severity] ?? 0) > (rank[open.severity] ?? 0) ? severity : open.severity,
        },
      });
      return flag;
    }
    const flag = await this.prisma.abuseFlag.create({
      data: { userId, flagType, severity, description, metadata: metadata as object | undefined },
    });
    this.logger.warn(`AbuseFlag created: userId=${userId} type=${flagType} severity=${severity}`);
    return flag;
  }

  // ─── Auto-escalation ───────────────────────────────────────

  async checkAndEscalate(userId: string) {
    const flags = await this.prisma.abuseFlag.findMany({
      where: { userId, isResolved: false },
      select: { severity: true },
    });

    const criticalCount = flags.filter((f) => f.severity === 'critical').length;
    const highCount = flags.filter((f) => f.severity === 'high').length;

    const shouldSuspend =
      criticalCount >= AUTO_SUSPEND_CRITICAL_FLAGS || highCount >= AUTO_SUSPEND_HIGH_FLAGS;

    if (shouldSuspend) {
      const user = await this.prisma.user.findUnique({
        where: { id: userId },
        select: { status: true },
      });

      if (user && user.status === UserStatus.ACTIVE) {
        await this.prisma.user.update({
          where: { id: userId },
          data: { status: UserStatus.SUSPENDED },
        });

        // Drop JWT/profile caches and live sockets: the suspended identity
        // must stop authenticating immediately, not at cache expiry.
        await this.redisService.invalidateUserCaches(userId);
        await this.eventsService.disconnectUser(userId);

        await this.prisma.auditLog.create({
          data: {
            action: 'user.auto_suspend',
            entityType: 'User',
            entityId: userId,
            newValue: { reason: 'Auto-suspended: abuse flag threshold exceeded', criticalCount, highCount },
          },
        });

        this.logger.warn(`User ${userId} auto-suspended (critical=${criticalCount}, high=${highCount})`);
      }
    }

    // Trigger async trust score recalculation
    void this.recalculateTrustScore(userId).catch(() => null);

    return { criticalCount, highCount, suspended: shouldSuspend };
  }

  // ─── Multi-account heuristic ───────────────────────────────

  async checkForMultiAccount(userId: string, ipAddress: string) {
    const recentWindow = new Date(Date.now() - 24 * 60 * 60 * 1000);

    const usersOnSameIp = await this.prisma.ipRecord.findMany({
      where: {
        ipAddress,
        action: 'register',
        createdAt: { gte: recentWindow },
        userId: { not: userId },
      },
      select: { userId: true },
      distinct: ['userId'],
    });

    if (usersOnSameIp.length >= 2) {
      await this.flagUser(
        userId,
        'multi_account',
        'high',
        `Registered from IP with ${usersOnSameIp.length} other accounts in 24h`,
        { ipAddress, relatedUserIds: usersOnSameIp.map((u) => u.userId) },
      );
      await this.checkAndEscalate(userId);
    }
  }

  // ─── Record IP ─────────────────────────────────────────────

  async recordIp(userId: string, ipAddress: string, action: string) {
    const isPrivate = !ipAddress || sharedIsPrivateIp(ipAddress);
    let geo: { country?: string; region?: string; city?: string; isp?: string } = {};

    if (!isPrivate) {
      try {
        const res = await fetch(`http://ip-api.com/json/${ipAddress}?fields=status,country,regionName,city,isp`);
        const data = await res.json() as { status: string; country?: string; regionName?: string; city?: string; isp?: string };
        if (data.status === 'success') {
          geo = {
            country: data.country,
            region: data.regionName,
            city: data.city,
            isp: data.isp,
          };
        }
      } catch {
        // ignore geo lookup failures
      }
    }

    await this.prisma.ipRecord.create({
      data: { userId, ipAddress, action, ...geo },
    }).catch(() => null); // fire-and-forget, don't block request
  }

  // ─── Alt-account detection for tipping ─────────────────────

  async areUsersRelated(userA: string, userB: string, days: number = 30): Promise<boolean> {
    const window = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

    // Exclude private IPs from comparison
    const isPrivateIp = (ip: string) => !ip || sharedIsPrivateIp(ip);

    const [ipsA, ipsB] = await Promise.all([
      this.prisma.ipRecord.findMany({
        where: {
          userId: userA,
          createdAt: { gte: window },
          ipAddress: { not: { startsWith: '192.168.' } },
        },
        select: { ipAddress: true },
        distinct: ['ipAddress'],
      }),
      this.prisma.ipRecord.findMany({
        where: {
          userId: userB,
          createdAt: { gte: window },
          ipAddress: { not: { startsWith: '192.168.' } },
        },
        select: { ipAddress: true },
        distinct: ['ipAddress'],
      }),
    ]);

    const publicIpsA = ipsA.filter((i) => !isPrivateIp(i.ipAddress)).map((i) => i.ipAddress);
    const publicIpsB = ipsB.filter((i) => !isPrivateIp(i.ipAddress)).map((i) => i.ipAddress);

    const setA = new Set(publicIpsA);
    const shared = publicIpsB.filter((ip) => setA.has(ip));

    return shared.length > 0;
  }
}
