import { BadRequestException } from '@nestjs/common';

/**
 * Domains a task type's target URL is allowed to point at, keyed by the
 * platform prefix of TaskType values (taskType.split('_')[0]). Types whose
 * prefix is not in this map (e.g. WEBSITE_VISIT) accept any http(s) URL.
 */
const TASK_TYPE_DOMAINS: Record<string, readonly string[]> = {
  YOUTUBE: ['youtube.com', 'youtu.be'],
  TIKTOK: ['tiktok.com'],
  INSTAGRAM: ['instagram.com'],
  TWITTER: ['twitter.com', 'x.com'],
  FACEBOOK: ['facebook.com', 'fb.com', 'fb.watch'],
  TWITCH: ['twitch.tv'],
  SPOTIFY: ['spotify.com'],
  TELEGRAM: ['t.me', 'telegram.me', 'telegram.org'],
  DISCORD: ['discord.gg', 'discord.com', 'discordapp.com'],
  TRUSTPILOT: ['trustpilot.com'],
  GOOGLE: ['google.com', 'g.page', 'goo.gl'],
};

const PLATFORM_LABELS: Record<string, string> = {
  YOUTUBE: 'YouTube',
  TIKTOK: 'TikTok',
  INSTAGRAM: 'Instagram',
  TWITTER: 'Twitter/X',
  FACEBOOK: 'Facebook',
  TWITCH: 'Twitch',
  SPOTIFY: 'Spotify',
  TELEGRAM: 'Telegram',
  DISCORD: 'Discord',
  TRUSTPILOT: 'Trustpilot',
  GOOGLE: 'Google',
};

function hostMatches(hostname: string, domain: string): boolean {
  return hostname === domain || hostname.endsWith(`.${domain}`);
}

/**
 * Throws BadRequestException when the task type's platform restricts which
 * sites the target URL may point at and the URL does not match. WEBSITE_VISIT
 * and any unmapped type are unrestricted.
 */
export function assertTargetUrlMatchesTaskType(taskType: string, targetUrl: string): void {
  const prefix = taskType.split('_')[0].toUpperCase();
  const domains = TASK_TYPE_DOMAINS[prefix];
  if (!domains) return;

  let hostname: string;
  try {
    hostname = new URL(targetUrl).hostname.toLowerCase();
  } catch {
    throw new BadRequestException('targetUrl must be a valid URL');
  }

  if (!domains.some((d) => hostMatches(hostname, d))) {
    const label = PLATFORM_LABELS[prefix] ?? prefix;
    throw new BadRequestException(
      `${taskType} requires a ${label} link (${domains.join(', ')})`,
    );
  }
}
