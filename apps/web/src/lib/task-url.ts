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

const URL_SHORTENER_HOSTS = new Set([
  'bit.ly', 'tinyurl.com', 't.co', 'cutt.ly', 'cutt.us', 'rb.gy', 'is.gd',
  'tiny.cc', 'shorturl.at', 's.id', 'rebrand.ly', 'clck.ru', 'v.gd',
  'ouo.io', 'adf.ly', 'bc.vc', 'soo.gd', 'clk.sh', 'linksly.co',
]);

const PRIVATE_HOSTNAMES = new Set(['localhost', 'ip6-localhost', 'broadcasthost']);
const PRIVATE_SUFFIXES = ['.local', '.internal', '.lan', '.corp', '.home', '.intranet', '.localhost'];

function isIpLiteralHost(hostname: string): boolean {
  if (hostname.startsWith('[') || hostname.includes(':')) return true;
  const parts = hostname.split('.');
  // Same rule as the API mirror: an IP literal has only numeric/hex labels.
  return parts.every((p) => /^\d+$/.test(p) || /^0x[0-9a-f]+$/i.test(p));
}

/** Safety rules that apply to every task link, mirrors task-url.util.ts. */
function targetUrlSafetyError(targetUrl: string): string | null {
  let url: URL;
  try {
    url = new URL(targetUrl);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return 'Must be an http or https link';
  }
  if (url.username || url.password) {
    return 'Link must not contain login credentials';
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (isIpLiteralHost(host) || PRIVATE_HOSTNAMES.has(host) ||
      PRIVATE_SUFFIXES.some((s) => host.endsWith(s)) || !host.includes('.')) {
    return 'Must point to a public website';
  }
  if (url.port !== '' && url.port !== '80' && url.port !== '443') {
    return 'Must use the standard web port (80 or 443)';
  }
  if ([...URL_SHORTENER_HOSTS].some((d) => hostMatches(host, d))) {
    return 'No link shorteners - paste the real destination so users can see where they are going';
  }
  return null;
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
  const unsafe = targetUrlSafetyError(targetUrl);
  if (unsafe) return unsafe;
  const domains = taskTypeDomains(taskType);
  if (!domains) return null;
  let hostname: string;
  try {
    hostname = new URL(targetUrl).hostname.toLowerCase().replace(/\.$/, '');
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
