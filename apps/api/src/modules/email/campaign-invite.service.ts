import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { UserStatus } from '@prisma/client';

import { PrismaService } from '../../database/prisma.service';
import { RedisService } from '../../database/redis.service';
import { EmailService } from './email.service';
import { UnsubscribeService } from './unsubscribe.service';

export type CampaignInviteSegment = 'NO_CAMPAIGN' | 'ALL_ACTIVE';

/** Redis set of user ids that already got the invite, so a re-run (or a second admin click) never double-sends. */
const SENT_SET = 'email:campaign-invite:sent';
/** Gap between queued sends; keeps a big audience well under SMTP provider rate limits. */
const STAGGER_MS = 400;
const MAX_PER_RUN = 1000;

@Injectable()
export class CampaignInviteService {
  private readonly logger = new Logger(CampaignInviteService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly emailService: EmailService,
    private readonly unsubscribe: UnsubscribeService,
  ) {}

  private audienceWhere(segment: CampaignInviteSegment) {
    return {
      deletedAt: null,
      status: UserStatus.ACTIVE,
      marketingEmailsEnabled: true,
      ...(segment === 'NO_CAMPAIGN' ? { campaigns: { none: {} } } : {}),
    };
  }

  /** Recipients who have not already received the invite. */
  private async pending(segment: CampaignInviteSegment, limit: number) {
    const rows = await this.prisma.user.findMany({
      where: this.audienceWhere(segment),
      select: { id: true, email: true, username: true },
      orderBy: { createdAt: 'asc' },
    });
    const eligible: typeof rows = [];
    let alreadySent = 0;
    for (const row of rows) {
      if (!row.email) continue;
      if (await this.redis.sismember(SENT_SET, row.id)) {
        alreadySent += 1;
        continue;
      }
      eligible.push(row);
    }
    return { total: rows.length, alreadySent, recipients: eligible.slice(0, limit), eligible: eligible.length };
  }

  /** Counts only; nothing is queued. */
  async preview(segment: CampaignInviteSegment) {
    const { total, alreadySent, eligible } = await this.pending(segment, 0);
    return { segment, audience: total, alreadySent, wouldSend: eligible };
  }

  async send(adminId: string, segment: CampaignInviteSegment, limit: number) {
    const capped = Math.max(1, Math.min(MAX_PER_RUN, Math.floor(limit)));
    const { recipients, eligible } = await this.pending(segment, capped);
    if (recipients.length === 0) {
      throw new BadRequestException('No eligible recipients: everyone in this segment already received the invite or opted out.');
    }

    let index = 0;
    for (const user of recipients) {
      await this.emailService.queueCampaignInvite(
        user.email,
        { userId: user.id, username: user.username },
        index * STAGGER_MS,
      );
      await this.redis.sadd(SENT_SET, user.id);
      index += 1;
    }

    await this.prisma.auditLog.create({
      data: {
        userId: adminId,
        action: 'email.campaign_invite_sent',
        entityType: 'System',
        metadata: { segment, queued: recipients.length, remaining: eligible - recipients.length },
      },
    });
    this.logger.log(`Campaign invite queued for ${recipients.length} users (segment ${segment}, ${eligible - recipients.length} left)`);

    return { queued: recipients.length, remaining: eligible - recipients.length, estimatedMinutes: Math.ceil((recipients.length * STAGGER_MS) / 60_000) };
  }

  /** Sends the real invite to the admin's own inbox, with a working unsubscribe link and headers. */
  async sendTest(adminId: string) {
    const admin = await this.prisma.user.findUnique({ where: { id: adminId }, select: { email: true } });
    if (!admin?.email) throw new NotFoundException('Admin email not found');
    await this.emailService.sendTemplateSampleDirect(admin.email, 'campaign-invite', {
      unsubscribeUrl: this.unsubscribe.pageUrl(adminId),
      headers: this.unsubscribe.headers(adminId),
    });
    await this.prisma.auditLog.create({
      data: {
        userId: adminId,
        action: 'email.test_template_sent',
        entityType: 'User',
        entityId: adminId,
        metadata: { to: admin.email, template: 'campaign-invite' },
      },
    });
    return { sent: true, to: admin.email, template: 'campaign-invite' };
  }
}
