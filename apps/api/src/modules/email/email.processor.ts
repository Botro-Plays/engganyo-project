import { Processor, Process, OnQueueFailed } from '@nestjs/bull';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Job } from 'bullmq';
import { SmtpSettingsService } from './smtp-settings.service';
import { UnsubscribeService } from './unsubscribe.service';

import { EMAIL_QUEUE, EMAIL_JOBS } from './email.service';
import { verificationEmailTemplate, passwordResetEmailTemplate, twoFactorEmailTemplate, weeklyDigestEmailTemplate, announcementEmailTemplate, campaignInviteEmailTemplate } from './email.templates';

interface EmailJobData {
  to: string;
  token?: string;
  code?: string;
}

@Processor(EMAIL_QUEUE)
export class EmailProcessor {
  private readonly logger = new Logger(EmailProcessor.name);
  constructor(
    private readonly config: ConfigService,
    private readonly smtp: SmtpSettingsService,
    private readonly unsubscribe: UnsubscribeService,
  ) {}

  @Process(EMAIL_JOBS.SEND_VERIFICATION)
  async handleVerification(job: Job<EmailJobData>): Promise<void> {
    const { to, token } = job.data;
    const frontendUrl = this.config.get<string>('app.frontendUrl', 'http://localhost:3000');

    const verifyUrl = `${frontendUrl}/verifyemail?token=${token}`;
    await this.smtp.sendMail({
      to,
      subject: 'Verify your Engganyo account',
      html: verificationEmailTemplate(verifyUrl),
    });

    this.logger.log(`Verification email sent → ${to}`);
  }

  @Process(EMAIL_JOBS.SEND_PASSWORD_RESET)
  async handlePasswordReset(job: Job<EmailJobData>): Promise<void> {
    const { to, token } = job.data;
    const frontendUrl = this.config.get<string>('app.frontendUrl', 'http://localhost:3000');

    const resetUrl = `${frontendUrl}/resetpassword?token=${token}`;
    await this.smtp.sendMail({
      to,
      subject: 'Reset your Engganyo password',
      html: passwordResetEmailTemplate(resetUrl),
    });

    this.logger.log(`Password-reset email sent → ${to}`);
  }

  @Process(EMAIL_JOBS.SEND_TWO_FACTOR)
  async handleTwoFactor(job: Job<EmailJobData>): Promise<void> {
    const { to, code } = job.data;

    await this.smtp.sendMail({
      to,
      subject: `Your Engganyo sign-in code: ${code ?? ''}`,
      html: twoFactorEmailTemplate(code ?? ''),
    });

    this.logger.log(`2FA email sent → ${to}`);
  }

  @Process(EMAIL_JOBS.SEND_WEEKLY_DIGEST)
  async handleWeeklyDigest(job: Job<EmailJobData & {
    username: string; tasksCompleted: number; creditsEarned: number; currentBalance: number;
    newCampaigns: number; weekStart: string; weekEnd: string;
    xpEarned?: number; tasksInProgress?: number; tasksPending?: number;
    totalTasksCompleted?: number; weeklyRank?: number; allTimeRank?: number; streak?: number;
  }>): Promise<void> {
    const { to, ...data } = job.data;

    await this.smtp.sendMail({
      to,
      subject: `Your Engganyo Weekly Digest - ${data.weekStart} to ${data.weekEnd}`,
      html: weeklyDigestEmailTemplate(data),
    });

    this.logger.log(`Weekly digest sent → ${to}`);
  }

  @Process(EMAIL_JOBS.SEND_CAMPAIGN_INVITE)
  async handleCampaignInvite(job: Job<{ to: string; userId: string; username: string }>): Promise<void> {
    const { to, userId, username } = job.data;
    // Jobs are staggered, so re-check opt-in right before sending.
    if (!(await this.unsubscribe.canReceiveMarketing(userId))) {
      this.logger.log(`Campaign invite skipped (opted out or inactive) → ${to}`);
      return;
    }
    await this.smtp.sendMail({
      to,
      subject: 'A quicker way to launch a campaign',
      html: campaignInviteEmailTemplate({ username, unsubscribeUrl: this.unsubscribe.pageUrl(userId) }),
      headers: this.unsubscribe.headers(userId),
    });
    this.logger.log(`Campaign invite sent → ${to}`);
  }

  @Process(EMAIL_JOBS.SEND_ANNOUNCEMENT)
  async handleAnnouncement(job: Job<{
    to: string;
    subject: string;
    title: string;
    bodyHtml: string;
    theme: 'blue' | 'amber' | 'rose';
    ctaLabel?: string;
    ctaUrl?: string;
  }>): Promise<void> {
    const { to, subject, ...data } = job.data;

    try {
      await this.smtp.sendMail({
        to,
        subject,
        html: announcementEmailTemplate(data),
      });

      this.logger.log(`Announcement sent → ${to}`);
    } catch (err) {
      this.logger.error(
        `Announcement send FAILED → ${to} | subject: "${subject}" | error: ${err instanceof Error ? err.message : String(err)}`,
      );
      throw err; // Let BullMQ retry
    }
  }

  @OnQueueFailed()
  onQueueFailed(job: Job, err: Error) {
    this.logger.error(
      `Queue job FAILED - id: ${job.id}, name: ${job.name}, to: ${(job.data as { to?: string })?.to ?? 'unknown'} | error: ${err.message}`,
    );
  }
}
