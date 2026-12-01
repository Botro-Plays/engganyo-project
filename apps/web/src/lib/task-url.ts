/**
 * Domains a task type's target URL is allowed to point at, keyed by the
 * platform prefix of TaskType values (taskType.split('_')[0]). Mirrors the
 * server-side check in apps/api task-url.util.ts. Types whose prefix is not
 * in this map (e.g. WEBSITE_VISIT) accept any http(s) URL.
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

/** Allowed host suffixes for a task type, or null when unrestricted. */
export function taskTypeDomains(taskType: string): readonly string[] | null {
  return TASK_TYPE_DOMAINS[taskType.split('_')[0].toUpperCase()] ?? null;
}

/**
 * Returns an error message when the URL is not allowed for the task type's
 * platform, or null when it is valid. Assumes the URL already passed basic
 * format validation.
 */
export function taskUrlError(taskType: string, targetUrl: string): string | null {
  const domains = taskTypeDomains(taskType);
  if (!domains) return null;
  let hostname: string;
  try {
    hostname = new URL(targetUrl).hostname.toLowerCase();
  } catch {
    return null;
  }
  if (domains.some((d) => hostMatches(hostname, d))) return null;
  const prefix = taskType.split('_')[0].toUpperCase();
  const label = PLATFORM_LABELS[prefix] ?? prefix;
  return `Must be a ${label} link (${domains.join(', ')})`;
}

/** Placeholder hint for the URL input, e.g. "https://tiktok.com/…" */
export function taskUrlPlaceholder(taskType: string): string {
  const domains = taskTypeDomains(taskType);
  return `https://${domains ? domains[0] : 'example.com'}/…`;
}
