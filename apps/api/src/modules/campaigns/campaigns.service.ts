import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
  ConflictException,
} from '@nestjs/common';
import { CampaignStatus, CompletionStatus, TaskType, TransactionType, TrustLevel, NotificationType } from '@prisma/client';

import { PrismaService } from '../../database/prisma.service';
import { RedisService } from '../../database/redis.service';
import { WalletService } from '../wallet/wallet.service';
import { GamificationService, VP_REWARDS } from '../gamification/gamification.service';
import { AntiAbuseService } from '../anti-abuse/anti-abuse.service';
import { SocialAuthService } from '../social-auth/social-auth.service';
import { NotificationsService } from '../notifications/notifications.service';
import { EventsService } from '../events/events.service';
import { ReferralsService } from '../referrals/referrals.service';
import { resolveTaskTypeForUrl } from '../../common/utils/task-url.util';
import { assertValidCampaignCounters, resolveFundedRefund } from './campaign-funding';
import { claimCompletionForVerification, rejectCompletionAndReleaseSlot } from '../tasks/task-completion-verify';
import type { CreateCampaignDto } from './dto/create-campaign.dto';
import type { UpdateCampaignDto } from './dto/update-campaign.dto';
import type { ListCampaignsDto } from './dto/list-campaigns.dto';


const CAMPAIGN_SELECT = {
  id: true,
  title: true,
  description: true,
  taskType: true,
  targetUrl: true,
  totalSlots: true,
  completedSlots: true,
  pendingSlots: true,
  creditPerTask: true,
  totalCost: true,
  feeAmount: true,
  feeRateAtCreate: true,
  feeTier: true,
  status: true,
  rejectionReason: true,
  targetCountries: true,
  targetLanguages: true,
  minTrustScore: true,
  cooldownHours: true,
  requiresProof: true,
  proofInstructions: true,
  autoVerify: true,
  startsAt: true,
  expiresAt: true,
  createdAt: true,
  updatedAt: true,
  completedAt: true,
  userId: true,
  isPlatformTask: true,
  user: { select: { id: true, username: true, displayName: true, avatarUrl: true } },
} as const;

@Injectable()
export class CampaignsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redisService: RedisService,
    private readonly walletService: WalletService,
    private readonly gamificationService: GamificationService,
    private readonly antiAbuseService: AntiAbuseService,
    private readonly socialAuthService: SocialAuthService,
    private readonly notificationsService: NotificationsService,
    private readonly eventsService: EventsService,
    private readonly referralsService: ReferralsService,
  ) {}

  // ─── Create ────────────────────────────────────────────────

  // ─── Fee calculation (config-driven) ─────────────────────

  private async getFeeConfig(userId?: string) {
    const configRows = await this.prisma.platformConfig.findMany({
      where: {
        key: {
          in: [
            'fee_base_rate', 'fee_promo_enabled', 'fee_promo_rate', 'fee_promo_until',
            'campaign_min_budget',
            'fee_volume_t1_threshold', 'fee_volume_t1_rate',
            'fee_volume_t2_threshold', 'fee_volume_t2_rate',
            'fee_volume_t3_threshold', 'fee_volume_t3_rate',
          ],
        },
      },
      select: { key: true, value: true },
    });
    const cfg = (k: string, def: number | boolean | string) => {
      const row = configRows.find((r) => r.key === k);
      if (typeof def === 'boolean') return row?.value === true;
      if (typeof def === 'string') return typeof row?.value === 'string' ? row.value : def;
      return typeof row?.value === 'number' ? row.value : def;
    };

    const baseRate = cfg('fee_base_rate', 0.10) as number;
    const promoEnabled = cfg('fee_promo_enabled', false) as boolean;
    const promoRate = cfg('fee_promo_rate', 0.05) as number;
    const promoUntil = cfg('fee_promo_until', '') as string;
    const minBudget = cfg('campaign_min_budget', 100) as number;

    const now = new Date();
    const isPromoActive = promoEnabled && promoUntil && new Date(promoUntil) > now;
    let rate = isPromoActive ? promoRate : baseRate;
    let feeTier = isPromoActive ? 'PROMO' : 'STANDARD';

    // Volume discounts based on lifetime campaign spend
    if (userId) {
      const wallet = await this.prisma.wallet.findUnique({
        where: { userId },
        select: { lifetimeSpent: true },
      });
      const lifetimeSpent = wallet?.lifetimeSpent ?? 0;

      const tiers = [
        { threshold: cfg('fee_volume_t3_threshold', 5000) as number, rate: cfg('fee_volume_t3_rate', 0.05) as number, label: 'VOLUME_T3' as const },
        { threshold: cfg('fee_volume_t2_threshold', 2000) as number, rate: cfg('fee_volume_t2_rate', 0.06) as number, label: 'VOLUME_T2' as const },
        { threshold: cfg('fee_volume_t1_threshold', 500) as number, rate: cfg('fee_volume_t1_rate', 0.08) as number, label: 'VOLUME_T1' as const },
      ];

      for (const tier of tiers) {
        if (lifetimeSpent >= tier.threshold && tier.rate < rate) {
          rate = tier.rate;
          feeTier = tier.label;
          break; // tiers ordered highest-first, first match is the best
        }
      }
    }

    // Apply VIP tier fee discount (lowest rate wins)
    if (userId) {
      const vipStatus = await this.gamificationService.getVipStatus(userId);
      const vipDiscount = vipStatus.perks.feeDiscountPercent ?? 0;
      if (vipDiscount > 0) {
        const vipRate = Math.max(rate * (1 - vipDiscount / 100), 0.01); // minimum 1% floor
        if (vipRate < rate) {
          rate = vipRate;
          feeTier = vipStatus.currentTier?.name ?? feeTier;
        }
      }
    }

    return { rate, minBudget, isPromoActive, feeTier };
  }

  private calculateFee(totalCost: number, rate: number) {
    return Math.round(totalCost * rate);
  }

  async create(userId: string, userRole: string, dto: CreateCampaignDto) {
    // Rewarded-engagement policy gate (checked before any spend). The URL
    // shape can name a different task type than the one picked - when only
    // one type fits (bot link under Join Channel, channel link under a video
    // task) the type is corrected to match the link.
    dto.taskType = resolveTaskTypeForUrl(dto.taskType, dto.targetUrl) as TaskType;

    const totalCost = dto.totalSlots * dto.creditPerTask;
    const isAdmin = userRole === 'ADMIN' || userRole === 'SUPER_ADMIN';

    // Load fee config (with volume discount based on lifetime spend)
    const feeConfig = await this.getFeeConfig(userId);
    if (totalCost < feeConfig.minBudget) {
      throw new BadRequestException(
        `Campaign budget must be at least ${feeConfig.minBudget} credits (current: ${totalCost}).`,
      );
    }
    const feeAmount = this.calculateFee(totalCost, feeConfig.rate);
    const totalDebit = totalCost + feeAmount;

    // Check if the platform is enabled
    const platform = SocialAuthService.getPlatformForTaskType(dto.taskType as TaskType);
    if (platform) {
      const enabled = await this.socialAuthService.isPlatformEnabled(platform);
      if (!enabled) {
        throw new BadRequestException(
          `${platform.charAt(0) + platform.slice(1).toLowerCase()} tasks are currently disabled.`,
        );
      }
    }

    // ── Trust gate: soft starter caps that lift as trust grows ─────────────
    // NEW users start small, each completed campaign raises their score.
    if (!isAdmin) {
      const trustRecord = await this.prisma.trustScore.findUnique({
        where: { userId },
        select: { level: true },
      });
      const trustLevel = trustRecord?.level ?? TrustLevel.NEW;
      const starterCap =
        trustLevel === TrustLevel.NEW ? 250
        : trustLevel === TrustLevel.LOW ? 500
        : null;
      if (starterCap !== null && totalCost > starterCap) {
        throw new BadRequestException(
          `Campaigns up to ${starterCap} credits are open at your trust level. Create a small campaign and let it complete: every completed campaign raises your trust score and unlocks larger budgets. (This campaign: ${totalCost} credits)`,
        );
      }
    }

    const campaign = await this.prisma.$transaction(async (tx) => {
      const created = await tx.campaign.create({
        select: CAMPAIGN_SELECT,
        data: {
          userId,
          title: dto.title,
          description: dto.description,
          taskType: dto.taskType,
          targetUrl: dto.targetUrl,
          totalSlots: dto.totalSlots,
          creditPerTask: dto.creditPerTask,
          totalCost,
          feeAmount,
          feeRateAtCreate: feeConfig.rate,
          feeTier: feeConfig.feeTier,
          targetCountries: dto.targetCountries ?? [],
          targetLanguages: dto.targetLanguages ?? [],
          cooldownHours: dto.cooldownHours ?? 24,
          // like4like-style auto-verify is the default for every task type:
          // the worker opens the link, does the action, claims, gets paid.
          // Screenshot proof is only required when the creator opts into
          // manual review (autoVerify = false).
          requiresProof: (dto.autoVerify ?? true) ? false : (dto.requiresProof ?? true),
          proofInstructions: dto.proofInstructions,
          autoVerify: dto.autoVerify ?? true,
          // Campaigns created through the user-facing flow are personal,
          // regardless of the creator's role. Platform tasks are created
          // only through the authorized admin path (AdminService.createPlatformTask).
          isPlatformTask: false,
          status: CampaignStatus.ACTIVE,
        },
      });

      // Debit pool + fee inside the same transaction so the campaign can never
      // exist unfunded, and the funding ledger row is linked to the campaign.
      await this.walletService.debit(userId, totalDebit, {
        type: TransactionType.SPEND_CAMPAIGN_CREATE,
        description: `Campaign: ${dto.title} (includes ${feeAmount} platform fee)`,
        referenceId: created.id,
        referenceType: 'campaign',
      }, tx);

      await tx.platformRevenue.create({
        data: {
          date: new Date(),
          source: 'CAMPAIGN_FEE',
          amount: feeAmount,
          campaignId: created.id,
        },
      });

      return created;
    });

    // Award VP for campaign creation
    await this.gamificationService.awardVp(userId, VP_REWARDS.CAMPAIGN_CREATE, 'campaign_create', campaign.id);

    void this.notificationsService.createNotification(
      userId,
      NotificationType.VIP_POINTS_EARNED,
      'Campaign Created',
      `You earned ${VP_REWARDS.CAMPAIGN_CREATE} VIP Points for creating a campaign!`,
      { source: 'campaign_create', campaignId: campaign.id, vpEarned: VP_REWARDS.CAMPAIGN_CREATE },
    ).catch(() => null);

    return campaign;
  }

  // ─── List own campaigns ────────────────────────────────────

  async listMyCampaigns(userId: string, dto: ListCampaignsDto) {
    const page = dto.page ?? 1;
    const limit = dto.limit ?? 20;
    const skip = (page - 1) * limit;

    const where = {
      userId,
      ...(dto.status && { status: dto.status }),
      ...(dto.taskType && { taskType: dto.taskType }),
    };

    const [items, total] = await Promise.all([
      this.prisma.campaign.findMany({
        where,
        select: CAMPAIGN_SELECT,
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.campaign.count({ where }),
    ]);

    return {
      items,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  // ─── Get one (own) ─────────────────────────────────────────

  async getOne(userId: string, campaignId: string) {
    const campaign = await this.prisma.campaign.findUnique({
      where: { id: campaignId },
      select: CAMPAIGN_SELECT,
    });
    if (!campaign) throw new NotFoundException('Campaign not found');
    if (campaign.userId !== userId) throw new ForbiddenException('Not your campaign');
    return campaign;
  }

  // ─── Creator: list submissions for a campaign ─────────────

  async getMySubmissions(userId: string, campaignId: string, page = 1, limit = 20) {
    const campaign = await this.prisma.campaign.findUnique({
      where: { id: campaignId },
      select: { userId: true, creditPerTask: true },
    });
    if (!campaign) throw new NotFoundException('Campaign not found');
    if (campaign.userId !== userId) throw new ForbiddenException('Not your campaign');

    const now = new Date();
    const skip = (page - 1) * limit;
    const where = { campaignId, status: CompletionStatus.SUBMITTED };

    const [items, total] = await Promise.all([
      this.prisma.taskCompletion.findMany({
        where,
        select: {
          id: true,
          proofUrl: true,
          submittedAt: true,
          reviewDeadline: true,
          assignedAt: true,
          completionSeconds: true,
          ipAddress: true,
          user: { select: { id: true, username: true, displayName: true, avatarUrl: true, reputationScore: true, level: true } },
        },
        orderBy: { submittedAt: 'asc' },
        skip,
        take: limit,
      }),
      this.prisma.taskCompletion.count({ where }),
    ]);

    return {
      items: items.map((item) => ({
        ...item,
        escalated: item.reviewDeadline ? item.reviewDeadline < now : false,
      })),
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  // ─── Creator: approve or reject a submission ───────────────

  async reviewSubmission(
    userId: string,
    campaignId: string,
    completionId: string,
    dto: { action: 'approve' | 'reject'; reason?: string },
  ) {
    const campaign = await this.prisma.campaign.findUnique({
      where: { id: campaignId },
      select: { userId: true, taskType: true, creditPerTask: true, completedSlots: true, totalSlots: true },
    });
    if (!campaign) throw new NotFoundException('Campaign not found');
    if (campaign.userId !== userId) throw new ForbiddenException('Not your campaign');

    const completion = await this.prisma.taskCompletion.findUnique({
      where: { id: completionId },
      select: { id: true, status: true, userId: true, campaignId: true },
    });
    if (!completion) throw new NotFoundException('Submission not found');
    if (completion.campaignId !== campaignId) throw new ForbiddenException('Submission does not belong to this campaign');
    if (completion.status !== CompletionStatus.SUBMITTED) {
      throw new BadRequestException('Submission is not pending review');
    }
    if (dto.action === 'approve') {
    }

    // ── Ownership enforcement: campaign owners cannot receive rewards for their own tasks ──
    if (completion.userId === campaign.userId) {
      throw new BadRequestException('Campaign owners cannot receive rewards for their own tasks');
    }

    const now = new Date();

    if (dto.action === 'approve') {
      // ── Claim + counters + credit in ONE transaction ──
      // The conditional completion claim prevents double-approval payouts;
      // the counter UPDATE is guarded so completed can never exceed total
      // and pending never goes negative.
      const txResult = await this.prisma.$transaction(async (tx) => {
        const res = await claimCompletionForVerification(tx, {
          completionId,
          campaignId,
          completerUserId: completion.userId,
          fromStatuses: [CompletionStatus.SUBMITTED],
          setData: {
            status: CompletionStatus.VERIFIED,
            verifiedAt: now,
            verifiedBy: userId,
            creditsEarned: campaign.creditPerTask,
          },
        });

        await this.walletService.credit(completion.userId, campaign.creditPerTask, {
          type: TransactionType.EARN_TASK_COMPLETION,
          description: 'Task approved by campaign creator',
          referenceId: campaignId,
          referenceType: 'campaign',
        }, tx);

        await tx.auditLog.create({
          data: {
            userId,
            action: 'submission.approved',
            entityType: 'TaskCompletion',
            entityId: completionId,
            newValue: { creditsPaid: campaign.creditPerTask, reviewedBy: 'campaign_owner' },
          },
        });

        // Durable reward outcome - commits atomically with VERIFIED.
        await this.gamificationService.recordTaskCompletionOutcome(tx, completion.userId, completionId);

        return res;
      });

      // Only a real transition to COMPLETED justifies the campaign-full
      // notification - an in-flight completion on a CANCELLED campaign
      // fills the last slot without flipping the status.
      const willBeFull = txResult.becameCompleted;

      await this.gamificationService.awardTaskCompletionOutcome(completion.userId, completionId);

      void this.notificationsService.createNotification(
        completion.userId,
        NotificationType.TASK_COMPLETED,
        'Task Approved',
        `Your task submission was approved. You earned ${campaign.creditPerTask} credits (+${VP_REWARDS.TASK_COMPLETION} VIP Points).`,
        { campaignId, completionId, creditsEarned: campaign.creditPerTask, vpEarned: VP_REWARDS.TASK_COMPLETION },
      ).catch(() => null);

      if (willBeFull) {
        void this.notificationsService.createNotification(
          campaign.userId,
          'CAMPAIGN_COMPLETED',
          'Campaign Completed',
          'All slots for your campaign have been filled.',
          { campaignId },
        ).catch(() => null);
        // Completed campaigns feed the creator's trust score.
        void this.antiAbuseService.queueRecalculate(campaign.userId).catch(() => null);
      }

      this.eventsService.emitToUser(completion.userId, 'task:reviewed', { campaignId, completionId: completion.id, status: 'VERIFIED' });
      this.eventsService.emitToAdmins('task:reviewed', { campaignId, completionId: completion.id, status: 'VERIFIED' });
      if (willBeFull) {
        this.eventsService.emitToUser(campaign.userId, 'campaign:updated', { campaignId, status: 'COMPLETED' });
      }

      // Clear browse caches since slot counts changed
      void this.redisService.delByPattern('campaigns:browse:*').catch(() => null);

      void this.antiAbuseService.queueRecalculate(completion.userId);
      return { reviewed: true, action: 'approve', creditsAwarded: campaign.creditPerTask };
    } else {
      await this.prisma.$transaction(async (tx) => {
        await rejectCompletionAndReleaseSlot(tx, {
          completionId,
          campaignId,
          fromStatuses: [CompletionStatus.SUBMITTED],
          setData: {
            status: CompletionStatus.REJECTED,
            rejectionReason: dto.reason ?? 'Rejected by campaign creator',
            verifiedAt: now,
            verifiedBy: userId,
          },
        });

        await tx.auditLog.create({
          data: {
            userId,
            action: 'submission.rejected',
            entityType: 'TaskCompletion',
            entityId: completionId,
            newValue: { reason: dto.reason ?? 'Rejected by campaign creator', reviewedBy: 'campaign_owner' },
          },
        });
      });

      void this.notificationsService.createNotification(
        completion.userId,
        'TASK_REJECTED',
        'Task Rejected',
        `Your task submission was rejected. Reason: ${dto.reason ?? 'Rejected by campaign creator'}`,
        { campaignId, completionId, reason: dto.reason },
      ).catch(() => null);

      this.eventsService.emitToUser(completion.userId, 'task:reviewed', { campaignId, completionId: completion.id, status: 'REJECTED' });
      this.eventsService.emitToAdmins('task:reviewed', { campaignId, completionId: completion.id, status: 'REJECTED' });

      // Clear browse caches since pending slots changed
      void this.redisService.delByPattern('campaigns:browse:*').catch(() => null);

      return { reviewed: true, action: 'reject' };
    }
  }

  // ─── Update (pause / resume / edit) ───────────────────────

  async update(userId: string, campaignId: string, dto: UpdateCampaignDto) {
    const campaign = await this.prisma.campaign.findUnique({
      where: { id: campaignId },
      select: { id: true, userId: true, status: true },
    });
    if (!campaign) throw new NotFoundException('Campaign not found');
    if (campaign.userId !== userId) throw new ForbiddenException('Not your campaign');

    const modifiableStatuses: CampaignStatus[] = [
      CampaignStatus.ACTIVE,
      CampaignStatus.PAUSED,
      CampaignStatus.DRAFT,
    ];

    const updated = await this.prisma.$transaction(async (tx) => {
      // Lock the campaign row for the whole transaction. This serializes
      // against cancellation's FOR UPDATE, assignment's conditional
      // slot-claim UPDATE, and settlement's counter UPDATEs, so the status
      // and accepted-terms checks below cannot be based on a row that a
      // concurrent request is about to change.
      const [row] = await tx.$queryRaw<Array<{
        status: string; user_id: string; proof_instructions: string | null;
        task_type: string; target_url: string;
        total_slots: number; completed_slots: number; pending_slots: number;
        credit_per_task: number; total_cost: number; fee_amount: number;
        fee_rate_at_create: number | null;
      }>>`SELECT status::text AS status, user_id, proof_instructions, task_type::text AS task_type, target_url,
                 total_slots, completed_slots, pending_slots, credit_per_task,
                 total_cost, fee_amount, fee_rate_at_create
          FROM campaigns WHERE id = ${campaignId} FOR UPDATE`;
      if (!row) throw new NotFoundException('Campaign not found');
      if (row.user_id !== userId) throw new ForbiddenException('Not your campaign');
      // A cancellation or completion that committed between the pre-check
      // and this lock surfaces here as a conflict, never as a reactivation.
      if (!modifiableStatuses.includes(row.status as CampaignStatus)) {
        throw new ConflictException(`Cannot modify a campaign with status ${row.status}`);
      }
      assertValidCampaignCounters(row);

      // Accepted-terms freeze: once a worker holds (or held) a live
      // reservation the proof requirements they accepted cannot change
      // underneath them. The count runs under the same row lock that
      // serializes assignment creation - a claim either committed first
      // (and is counted here) or lands after this edit, under the new
      // terms. EXPIRED/CANCELLED/REJECTED completions released their slot
      // and hold no live obligation.
      if (
        dto.proofInstructions !== undefined
        && dto.proofInstructions !== (row.proof_instructions ?? '')
      ) {
        const accepted = await tx.taskCompletion.count({
          where: {
            campaignId,
            status: {
              notIn: [
                CompletionStatus.EXPIRED,
                CompletionStatus.CANCELLED,
                CompletionStatus.REJECTED,
              ],
            },
          },
        });
        if (accepted > 0) {
          throw new ConflictException(
            'Proof instructions are locked because workers already accepted this task.',
          );
        }
      }

      // The task type is part of the same accepted terms: a worker who
      // reserved a slot for task X cannot have it silently become task Y.
      if (dto.taskType !== undefined && dto.taskType !== row.task_type) {
        dto.taskType = resolveTaskTypeForUrl(dto.taskType, row.target_url) as TaskType;
        if (row.completed_slots + row.pending_slots > 0) {
          throw new ConflictException(
            'Task type is locked because workers already accepted this campaign.',
          );
        }
      }

      // Financial edits settle here, under the row lock: the pool is
      // wallet-funded, so changing slots or points debits or refunds the
      // difference. Slots can never drop below completed + pending claims.
      const newSlots = dto.totalSlots ?? row.total_slots;
      const newCpt = dto.creditPerTask ?? row.credit_per_task;
      const claimed = row.completed_slots + row.pending_slots;
      if (newSlots < claimed) {
        throw new BadRequestException(
          `Slots cannot go below ${claimed} - that many are already completed or reserved.`,
        );
      }
      const newTotalCost = newSlots * newCpt;
      const delta = newTotalCost - row.total_cost;
      let feeDelta = 0;
      if (delta > 0) {
        const rate = row.fee_rate_at_create ?? (await this.getFeeConfig(userId)).rate;
        feeDelta = this.calculateFee(delta, rate);
        await this.walletService.debit(userId, delta + feeDelta, {
          type: TransactionType.SPEND_CAMPAIGN_CREATE,
          description: `Top-up for edited campaign: ${campaignId} (includes ${feeDelta} platform fee)`,
          referenceId: campaignId,
          referenceType: 'campaign',
        }, tx);
        if (feeDelta > 0) {
          await tx.platformRevenue.create({
            data: { date: new Date(), source: 'CAMPAIGN_FEE', amount: feeDelta, campaignId },
          });
        }
      } else if (delta < 0) {
        const refund = await resolveFundedRefund(
          tx,
          { id: campaignId, userId, feeAmount: row.fee_amount },
          -delta,
        );
        if (refund > 0) {
          await this.walletService.credit(userId, refund, {
            type: TransactionType.REFUND_CAMPAIGN_CANCEL,
            description: 'Refund for reduced campaign budget',
            referenceId: campaignId,
            referenceType: 'campaign',
          }, tx);
        }
      }

      return tx.campaign.update({
        where: { id: campaignId },
        select: CAMPAIGN_SELECT,
        data: {
          ...(dto.title !== undefined && { title: dto.title }),
          ...(dto.description !== undefined && { description: dto.description }),
          ...(dto.proofInstructions !== undefined && { proofInstructions: dto.proofInstructions }),
          ...(dto.status !== undefined && { status: dto.status }),
          ...(dto.requiresProof !== undefined && { requiresProof: dto.requiresProof }),
          ...(dto.autoVerify !== undefined && { autoVerify: dto.autoVerify }),
          // autoVerify never needs proof: enabling instant payout drops the flag.
          ...(dto.autoVerify === true && { requiresProof: false }),
          ...(dto.taskType !== undefined && { taskType: dto.taskType }),
          ...(dto.targetCountries !== undefined && { targetCountries: dto.targetCountries }),
          ...((dto.totalSlots !== undefined || dto.creditPerTask !== undefined) && {
            totalSlots: newSlots,
            creditPerTask: newCpt,
            totalCost: newTotalCost,
            ...(feeDelta !== 0 && { feeAmount: { increment: feeDelta } }),
          }),
        },
      });
    });

    this.eventsService.emitToUser(userId, 'campaign:updated', { campaignId, status: dto.status });
    // Refilled slots or status changes reshape every browse list.
    void this.redisService.delByPattern('campaigns:browse:*').catch(() => null);

    return updated;
  }

  // ─── Cancel + refund ───────────────────────────────────────

  async cancel(userId: string, campaignId: string) {
    const campaign = await this.prisma.campaign.findUnique({
      where: { id: campaignId },
      select: { id: true, userId: true, title: true, feeAmount: true },
    });
    if (!campaign) throw new NotFoundException('Campaign not found');
    if (campaign.userId !== userId) throw new ForbiddenException('Not your campaign');

    const cancellableStatuses: CampaignStatus[] = [
      CampaignStatus.ACTIVE,
      CampaignStatus.PAUSED,
      CampaignStatus.DRAFT,
      CampaignStatus.PENDING_REVIEW,
    ];

    let actualRefund = 0;
    await this.prisma.$transaction(async (tx) => {
      // Lock the campaign row for the whole transaction. This serializes
      // against assignments (which claim slots via an UPDATE on the same row):
      // an assignment either commits first (and is then visible below) or
      // blocks and fails against the CANCELLED status.
      const [row] = await tx.$queryRaw<Array<{
        status: string; total_slots: number; completed_slots: number;
        pending_slots: number; credit_per_task: number;
      }>>`SELECT status::text AS status, total_slots, completed_slots, pending_slots, credit_per_task
          FROM campaigns WHERE id = ${campaignId} FOR UPDATE`;
      if (!row) throw new NotFoundException('Campaign not found');
      if (!(cancellableStatuses as string[]).includes(row.status)) {
        throw new BadRequestException(`Cannot cancel a campaign with status ${row.status}`);
      }
      assertValidCampaignCounters(row);

      // Completion count under the lock - no new assignment can interleave.
      // Only live obligations block cancellation: work already submitted
      // (SUBMITTED), paid (VERIFIED), or under dispute (DISPUTED) carries a
      // real obligation to the worker and must be settled first.
      // ASSIGNED/IN_PROGRESS rows are held-but-never-submitted slots - the
      // exact "stuck slot" case - so they are released here instead of
      // blocking the cancel.
      const obligationCount = await tx.taskCompletion.count({
        where: {
          campaignId,
          status: {
            in: [
              CompletionStatus.SUBMITTED,
              CompletionStatus.VERIFIED,
              CompletionStatus.DISPUTED,
            ],
          },
        },
      });
      if (obligationCount > 0) {
        throw new ForbiddenException(
          'Cannot cancel: submitted work is awaiting review or already paid. Review the pending submissions first, or ask support to escalate.',
        );
      }

      // Release every held (never-submitted) slot inside the same lock so the
      // refund math below sees them as freed, not pending.
      const released = await tx.taskCompletion.updateMany({
        where: {
          campaignId,
          status: { in: [CompletionStatus.ASSIGNED, CompletionStatus.IN_PROGRESS] },
        },
        data: { status: CompletionStatus.CANCELLED },
      });
      if (released.count > 0) {
        const releasedOk = await tx.$executeRaw`
          UPDATE campaigns
          SET pending_slots = pending_slots - ${released.count}, updated_at = NOW()
          WHERE id = ${campaignId}
            AND pending_slots >= ${released.count}`;
        if (releasedOk !== 1) {
          throw new BadRequestException(
            'Inconsistent campaign counters - held slots could not be released. Manual review required.',
          );
        }
        row.pending_slots -= released.count;
      }

      // Refund uncompleted and non-pending slots (pool only, fee is kept)
      const refundableSlots = row.total_slots - row.completed_slots - row.pending_slots;
      const refundAmount = refundableSlots * row.credit_per_task;

      const claimed = await tx.campaign.updateMany({
        where: { id: campaignId, status: { in: cancellableStatuses } },
        data: { status: CampaignStatus.CANCELLED, cancelledAt: new Date() },
      });
      if (claimed.count !== 1) {
        throw new BadRequestException(`Cannot cancel a campaign with status ${row.status}`);
      }

      // Funding provenance: refund only against a verified funding debit.
      actualRefund = await resolveFundedRefund(tx, campaign, refundAmount);

      if (actualRefund > 0) {
        await this.walletService.credit(userId, actualRefund, {
          type: TransactionType.REFUND_CAMPAIGN_CANCEL,
          description: `Refund for cancelled campaign: ${campaign.title}`,
          referenceId: campaignId,
          referenceType: 'campaign',
        }, tx);
      }

      await tx.auditLog.create({
        data: {
          userId,
          action: 'campaign.cancelled',
          entityType: 'Campaign',
          entityId: campaignId,
          oldValue: {
            title: campaign.title,
            status: row.status,
            refundableSlots,
            refundAmount,
          },
          newValue: {
            status: CampaignStatus.CANCELLED,
            refunded: actualRefund,
            refundSkippedUnfunded: refundAmount > 0 && actualRefund === 0,
          },
        },
      });
    });

    this.eventsService.emitToUser(userId, 'campaign:updated', { campaignId, status: CampaignStatus.CANCELLED });

    return { refundAmount: actualRefund };
  }

  // ─── Release held (never-submitted) slots ─────────────────
  // Workers claim a slot (ASSIGNED/IN_PROGRESS) and sometimes never act -
  // those holds used to pin the campaign's pending_slots for the full
  // expiry window with no way out for the creator. The creator can now
  // flush them: held completions are marked CANCELLED and their pending
  // slots freed in one transaction. Submitted or settled work is never
  // touched - that is a real obligation.
  async releaseHeldSlots(userId: string, campaignId: string) {
    const campaign = await this.prisma.campaign.findUnique({
      where: { id: campaignId },
      select: { id: true, userId: true, title: true },
    });
    if (!campaign) throw new NotFoundException('Campaign not found');
    if (campaign.userId !== userId) throw new ForbiddenException('Not your campaign');

    const releasedCount = await this.prisma.$transaction(async (tx) => {
      const released = await tx.taskCompletion.updateMany({
        where: {
          campaignId,
          status: { in: [CompletionStatus.ASSIGNED, CompletionStatus.IN_PROGRESS] },
        },
        data: { status: CompletionStatus.CANCELLED },
      });
      if (released.count === 0) return 0;

      const freed = await tx.$executeRaw`
        UPDATE campaigns
        SET pending_slots = pending_slots - ${released.count}, updated_at = NOW()
        WHERE id = ${campaignId}
          AND pending_slots >= ${released.count}`;
      if (freed !== 1) {
        throw new BadRequestException(
          'Inconsistent campaign counters - held slots could not be released. Manual review required.',
        );
      }

      await tx.auditLog.create({
        data: {
          userId,
          action: 'campaign.slots_released',
          entityType: 'Campaign',
          entityId: campaignId,
          newValue: { releasedCount: released.count },
        },
      });

      return released.count;
    });

    if (releasedCount > 0) {
      this.eventsService.emitToUser(userId, 'campaign:updated', { campaignId });
    }

    return { released: releasedCount };
  }

  // ─── Public browse (for task marketplace) ─────────────────

  async browseActive(
    excludeUserId: string,
    filters: { taskType?: string; platformPrefix?: string; country?: string; search?: string; page?: number; limit?: number },
  ) {
    const page = filters.page ?? 1;
    const limit = filters.limit ?? 20;
    const skip = (page - 1) * limit;
    const term = filters.search?.trim();

    // Fair-rotation seed: deterministic per viewer + UTC day, so each user
    // gets a stable shuffled list (pagination + cache stay coherent) while
    // every campaign surfaces equally across days instead of the newest and
    // platform tasks pinning the top forever.
    const seedDay = new Date().toISOString().slice(0, 10);

    // ── Cache-aside: build cache key from user + filter params ──────────
    const cacheKey = `campaigns:browse:${excludeUserId}:${seedDay}:${filters.taskType ?? '_'}:${filters.platformPrefix ?? '_'}:${filters.country ?? '_'}:${term ?? '_'}:${page}:${limit}`;
    const cached = await this.redisService.get(cacheKey);
    if (cached) {
      try {
        return JSON.parse(cached);
      } catch {
        /* parse fail - fall through to DB */
      }
    }

    // Exclude campaigns the user already has a blocking completion for.
    // Retake-able statuses (EXPIRED/REJECTED/CANCELLED/DISPUTED) are left
    // visible: assignTask resets those rows, so the card can be accepted again.
    const alreadyAssigned = await this.prisma.taskCompletion.findMany({
      where: {
        userId: excludeUserId,
        campaignId: { not: null },
        status: {
          in: [
            CompletionStatus.ASSIGNED,
            CompletionStatus.IN_PROGRESS,
            CompletionStatus.SUBMITTED,
            CompletionStatus.VERIFIED,
          ],
        },
      },
      select: { campaignId: true },
    });
    const excludeIds = alreadyAssigned.map((c) => c.campaignId).filter((id): id is string => id !== null);

    // Geo filter: if country provided, show campaigns targeting that country OR unrestricted ones
    const andClauses: object[] = [
      // Hide the viewer's own campaigns from discovery - creators manage them
      // via /campaigns. This applies to platform tasks too: an owner never
      // accepts their own campaign.
      { userId: { not: excludeUserId } },
    ];
    if (filters.country) {
      andClauses.push({
        OR: [
          { targetCountries: { isEmpty: true } },
          { targetCountries: { has: filters.country.toUpperCase() } },
        ],
      });
    }
    if (term) {
      andClauses.push({
        OR: [
          { title: { contains: term, mode: 'insensitive' } },
          { description: { contains: term, mode: 'insensitive' } },
          { targetUrl: { contains: term, mode: 'insensitive' } },
        ],
      });
    }

    // Build taskType filter: exact match OR all enum values starting with platform prefix
    let taskTypeWhere: object | undefined;
    if (filters.taskType) {
      taskTypeWhere = { taskType: filters.taskType as never };
    } else if (filters.platformPrefix) {
      const matching = Object.values(TaskType).filter((t) =>
        t.startsWith(filters.platformPrefix!),
      );
      if (matching.length > 0) {
        taskTypeWhere = { taskType: { in: matching } };
      }
    }

    const where = {
      status: CampaignStatus.ACTIVE,
      id: { notIn: excludeIds.length > 0 ? excludeIds : ['__none__'] },
      AND: andClauses,
      ...taskTypeWhere,
    };

    // Seeded Fisher-Yates over matching ids (cheap: ids only), then fetch the
    // page rows and restore the shuffled order. Seed = viewer + day, so the
    // same viewer sees one stable order all day; different viewers see
    // different orders; tomorrow it rotates for everyone.
    // Campaigns with no free slots (all claimed or filled) are dropped here:
    // pending holds release on expiry, so they resurface when the owner
    // refills or a claim lapses.
    const idRows = (await this.prisma.campaign.findMany({
      where,
      select: { id: true, isPlatformTask: true, totalSlots: true, completedSlots: true, pendingSlots: true },
    })).filter((r) => r.totalSlots - r.completedSlots - r.pendingSlots > 0);
    const total = idRows.length;

    let h = 2166136261;
    const seedKey = `${excludeUserId}:${seedDay}`;
    for (let i = 0; i < seedKey.length; i++) {
      h ^= seedKey.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    const rand = () => {
      h = Math.imul(h ^ (h >>> 15), h | 1);
      h ^= h + Math.imul(h ^ (h >>> 7), h | 61);
      return ((h ^ (h >>> 14)) >>> 0) / 4294967296;
    };
    const shuffle = (arr: string[]) => {
      for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
      }
    };

    // Fair exposure: platform tasks have effectively endless slots, so a pure
    // shuffle lets them swamp the list forever. Shuffle each bucket, then
    // interleave 1:1 starting with a creator campaign - every page mixes both.
    const userIds: string[] = [];
    const platformIds: string[] = [];
    for (const r of idRows) {
      (r.isPlatformTask ? platformIds : userIds).push(r.id);
    }
    shuffle(userIds);
    shuffle(platformIds);
    const ids: string[] = [];
    for (let i = 0; i < Math.max(userIds.length, platformIds.length); i++) {
      if (i < userIds.length) ids.push(userIds[i]);
      if (i < platformIds.length) ids.push(platformIds[i]);
    }

    const pageIds = ids.slice(skip, skip + limit);
    const rows = pageIds.length
      ? await this.prisma.campaign.findMany({
          where: { id: { in: pageIds } },
          select: CAMPAIGN_SELECT,
        })
      : [];
    const byId = new Map(rows.map((r) => [r.id, r]));
    const items = pageIds
      .map((id) => byId.get(id))
      .filter((r): r is NonNullable<typeof r> => r != null);

    const result = {
      items,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };

    // Write to cache with 5-minute TTL
    await this.redisService.set(cacheKey, JSON.stringify(result), 300);
    return result;
  }
}
