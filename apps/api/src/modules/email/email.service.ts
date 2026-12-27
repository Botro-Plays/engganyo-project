import { Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bull';
import type { Queue } from 'bullmq';
import { SmtpSettingsService } from './smtp-settings.service';

import {
  announcementEmailTemplate,
  campaignInviteEmailTemplate,
  passwordResetEmailTemplate,
  supportReplyEmailTemplate,
  twoFactorEmailTemplate,
  verificationEmailTemplate,
  weeklyDigestEmailTemplate,
} from './email.templates';

/** The fixed set of first-party templates an admin can test-send to themselves. */
export const TESTABLE_TEMPLATES = [
  'verification',
  'password-reset',
  'two-factor',
  'weekly-digest',
  'announcement',
  'campaign-invite',
] as const;

export type TestableTemplate = (typeof TESTABLE_TEMPLATES)[number];

export const EMAIL_QUEUE = 'email';

export const EMAIL_JOBS = {
  SEND_VERIFICATION: 'send-verification',
  SEND_PASSWORD_RESET: 'send-password-reset',
  SEND_TWO_FACTOR: 'send-two-factor',
  SEND_WEEKLY_DIGEST: 'send-weekly-digest',
  SEND_ANNOUNCEMENT: 'send-announcement',
  SEND_CAMPAIGN_INVITE: 'send-campaign-invite',
  SEND_SUPPORT_REPLY: 'send-support-reply',
  SEND_SUPPORT_RECEIPT: 'send-support-receipt',
} as const;

const JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 5_000 },
  removeOnComplete: 100,
  removeOnFail: 50,
};

@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);

  constructor(
    @InjectQueue(EMAIL_QUEUE) private readonly queue: Queue,
    private readonly smtp: SmtpSettingsService,
  ) {}

  async queueVerificationEmail(to: string, token: string): Promise<void> {
    await this.queue.add(EMAIL_JOBS.SEND_VERIFICATION, { to, token }, JOB_OPTIONS);
    this.logger.debug(`Queued verification email → ${to}`);
  }

  async queuePasswordResetEmail(to: string, token: string): Promise<void> {
    await this.queue.add(EMAIL_JOBS.SEND_PASSWORD_RESET, { to, token }, JOB_OPTIONS);
    this.logger.debug(`Queued password-reset email → ${to}`);
  }

  async queueTwoFactorEmail(to: string, code: string): Promise<void> {
    await this.queue.add(EMAIL_JOBS.SEND_TWO_FACTOR, { to, code }, JOB_OPTIONS);
    this.logger.debug(`Queued 2FA email → ${to}`);
  }

  async queueWeeklyDigestEmail(
    to: string,
    data: {
      username: string;
      tasksCompleted: number;
      creditsEarned: number;
      currentBalance: number;
      newCampaigns: number;
      weekStart: string;
      weekEnd: string;
      xpEarned?: number;
      tasksInProgress?: number;
      tasksPending?: number;
      totalTasksCompleted?: number;
      weeklyRank?: number;
      allTimeRank?: number;
      streak?: number;
    },
  ): Promise<void> {
    await this.queue.add(EMAIL_JOBS.SEND_WEEKLY_DIGEST, { to, ...data }, JOB_OPTIONS);
    this.logger.debug(`Queued weekly digest → ${to}`);
  }

  async queueAnnouncementEmail(
    to: string,
    data: {
      subject: string;
      title: string;
      bodyHtml: string;
      theme: 'blue' | 'amber' | 'rose';
      ctaLabel?: string;
      ctaUrl?: string;
    },
  ): Promise<void> {
    await this.queue.add(EMAIL_JOBS.SEND_ANNOUNCEMENT, { to, ...data }, JOB_OPTIONS);
    this.logger.debug(`Queued announcement → ${to}`);
  }

  /** Send announcement directly (not via queue). Used for test sends to get immediate feedback */
  async sendAnnouncementEmailDirect(
    to: string,
    data: {
      subject: string;
      title: string;
      bodyHtml: string;
      theme: 'blue' | 'amber' | 'rose';
      ctaLabel?: string;
      ctaUrl?: string;
    },
  ): Promise<void> {
    try {
      await this.smtp.sendMail({
        to,
        subject: data.subject,
        html: announcementEmailTemplate(data),
      });

      this.logger.log(`Direct announcement sent → ${to}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.error(
        `Direct announcement FAILED → ${to} | error: ${msg}`,
      );
      throw new Error(`Email send failed: ${msg}`);
    }
  }

  /** Send a sample of any first-party template directly (test sends). */
  async sendTemplateSampleDirect(
    to: string,
    template: TestableTemplate,
    opts: { unsubscribeUrl?: string; headers?: Record<string, string> } = {},
  ): Promise<void> {
    const samples: Record<TestableTemplate, { subject: string; html: string }> = {
      verification: {
        subject: '[Test] Verify your email address - Engganyo',
        html: verificationEmailTemplate('https://engganyo.com/verify-email?token=sample-test-token'),
      },
      'password-reset': {
        subject: '[Test] Reset your password - Engganyo',
        html: passwordResetEmailTemplate('https://engganyo.com/reset-password?token=sample-test-token'),
      },
      'two-factor': {
        subject: '[Test] Your sign-in code - Engganyo',
        html: twoFactorEmailTemplate('483920'),
      },
      'weekly-digest': {
        subject: '[Test] Your weekly digest - Engganyo',
        html: weeklyDigestEmailTemplate({
          username: 'TestUser',
          tasksCompleted: 42,
          creditsEarned: 1850,
          currentBalance: 5230,
          newCampaigns: 7,
          weekStart: 'Sample week',
          weekEnd: 'sample',
          xpEarned: 640,
          tasksInProgress: 3,
          tasksPending: 2,
          totalTasksCompleted: 318,
          weeklyRank: 12,
          allTimeRank: 57,
          streak: 9,
        }),
      },
      announcement: {
        subject: '[Test] Announcement sample - Engganyo',
        html: announcementEmailTemplate({
          title: 'Sample announcement',
          bodyHtml: '<p>This is a sample announcement email for template testing.</p>',
          theme: 'blue',
          ctaLabel: 'Open Engganyo',
          ctaUrl: 'https://engganyo.com',
        }),
      },
      'campaign-invite': {
        subject: '[Test] A quicker way to launch a campaign',
        html: campaignInviteEmailTemplate({ username: 'TestUser', unsubscribeUrl: opts.unsubscribeUrl }),
      },
    };
    const sample = samples[template];
    try {
      await this.smtp.sendMail({ to, subject: sample.subject, html: sample.html, headers: template === 'campaign-invite' ? opts.headers : undefined });
      this.logger.log(`Template sample "${template}" sent → ${to}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.error(`Template sample "${template}" FAILED → ${to} | error: ${msg}`);
      throw new Error(`Email send failed: ${msg}`);
    }
  }

  /** Support-reply notification. Delayed so a burst of agent messages lands
     in a single email; the fixed jobId dedupes repeats while it waits. */
  async queueSupportReplyEmail(conversationId: string): Promise<void> {
    await this.queue.add(
      EMAIL_JOBS.SEND_SUPPORT_REPLY,
      { conversationId },
      { ...JOB_OPTIONS, delay: 60_000, jobId: `support-reply-${conversationId}`, removeOnComplete: true },
    );
    this.logger.debug(`Queued support-reply email for conversation ${conversationId}`);
  }

  /** "We received your message" ticket receipt. Sent once per ticket;
     the deduped jobId makes repeats a no-op. */
  async queueSupportReceiptEmail(conversationId: string): Promise<void> {
    await this.queue.add(
      EMAIL_JOBS.SEND_SUPPORT_RECEIPT,
      { conversationId },
      { ...JOB_OPTIONS, delay: 10_000, jobId: `support-receipt-${conversationId}`, removeOnComplete: true },
    );
    this.logger.debug(`Queued support-receipt email for conversation ${conversationId}`);
  }

  /** Promotional invite, queued with a stagger so a large audience never hits the SMTP provider all at once. */
  async queueCampaignInvite(to: string, data: { userId: string; username: string }, delayMs = 0): Promise<void> {
    await this.queue.add(EMAIL_JOBS.SEND_CAMPAIGN_INVITE, { to, ...data }, { ...JOB_OPTIONS, delay: delayMs });
  }

  /** Live queue depth plus the most recent failures (recipient masked) for the admin Communications page. */
  async getQueueStatus() {
    const [counts, failedJobs, paused] = await Promise.all([
      this.queue.getJobCounts(),
      this.queue.getFailed(0, 9),
      this.queue.isPaused(),
    ]);
    return {
      paused,
      counts: {
        waiting: counts.waiting ?? 0,
        active: counts.active ?? 0,
        delayed: counts.delayed ?? 0,
        completed: counts.completed ?? 0,
        failed: counts.failed ?? 0,
      },
      failed: failedJobs.map((job) => ({
        id: String(job.id),
        type: job.name,
        to: maskEmail((job.data as { to?: string } | undefined)?.to),
        attempts: job.attemptsMade,
        reason: (job.failedReason ?? '').slice(0, 160),
        failedAt: job.finishedOn ?? null,
      })),
    };
  }

  /** Re-queues recently failed jobs (capped) after the cause, e.g. SMTP settings, has been fixed. */
  async retryFailed(max = 100): Promise<{ retried: number }> {
    const failed = await this.queue.getFailed(0, max - 1);
    let retried = 0;
    for (const job of failed) {
      try {
        await job.retry();
        retried += 1;
      } catch {
        // job was removed or already re-queued
      }
    }
    return { retried };
  }
}

function maskEmail(email?: string): string {
  if (!email || !email.includes('@')) return 'unknown';
  const [local, domain] = email.split('@');
  return `${local.slice(0, 2)}***@${domain}`;
}
