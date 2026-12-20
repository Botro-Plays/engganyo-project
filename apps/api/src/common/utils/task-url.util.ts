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

/** Redirectors that hide the real destination from completers. */
const URL_SHORTENER_HOSTS = new Set([
  'bit.ly', 'tinyurl.com', 't.co', 'cutt.ly', 'cutt.us', 'rb.gy', 'is.gd',
  'tiny.cc', 'shorturl.at', 's.id', 'rebrand.ly', 'clck.ru', 'v.gd',
  'ouo.io', 'adf.ly', 'bc.vc', 'soo.gd', 'clk.sh', 'linksly.co',
]);

const PRIVATE_HOSTNAMES = new Set([
  'localhost', 'ip6-localhost', 'broadcasthost',
]);

const PRIVATE_SUFFIXES = ['.local', '.internal', '.lan', '.corp', '.home', '.intranet', '.localhost'];

/** True for hostnames that are really IP addresses in disguise. */
function isIpLiteralHost(hostname: string): boolean {
  if (hostname.startsWith('[') || hostname.includes(':')) return true;          // [..] ipv6
  const parts = hostname.split('.');
  if (parts.every((p) => /^\d+$/.test(p))) return true;                          // 127.0.0.1, 127.1, 2130706433.0
  if (parts.length === 1 && /^\d+$/.test(hostname)) return true;                 // decimal ip
  if (parts.some((p) => /^0x[0-9a-f]*$/i.test(p))) return true;                  // hex ip parts
  if (parts.some((p) => /^0[0-7]+$/.test(p))) return true;                       // octal ip parts
  return false;
}

/**
 * Safety rules every task target must pass so completers are never sent to a
 * raw socket, an intranet host, a credential-carrying URL or a hidden
 * redirect: http/https only, real public hostname, default web ports only,
 * no userinfo, no shorteners.
 */
export function assertSafeTargetUrl(targetUrl: string): void {
  let url: URL;
  try {
    url = new URL(targetUrl);
  } catch {
    throw new BadRequestException('targetUrl must be a valid URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new BadRequestException('targetUrl must be an http or https link');
  }
  if (url.username || url.password) {
    throw new BadRequestException('targetUrl must not contain login credentials');
  }
  const host = url.hostname.toLowerCase();
  if (isIpLiteralHost(host) || PRIVATE_HOSTNAMES.has(host) ||
      PRIVATE_SUFFIXES.some((s) => host.endsWith(s)) || !host.includes('.')) {
    throw new BadRequestException('targetUrl must point to a public website');
  }
  if (url.port !== '' && url.port !== '80' && url.port !== '443') {
    throw new BadRequestException('targetUrl must use the standard web port (80 or 443)');
  }
  if (URL_SHORTENER_HOSTS.has(host)) {
    throw new BadRequestException(
      'targetUrl may not be a link shortener - link the real destination so users can see where they are going',
    );
  }
}

/**
 * Throws BadRequestException when the task type's platform restricts which
 * sites the target URL may point at and the URL does not match. WEBSITE_VISIT,
 * CUSTOM_LINK and any unmapped type accept any domain but still must pass
 * the safety rules above.
 */
export function assertTargetUrlMatchesTaskType(taskType: string, targetUrl: string): void {
  assertSafeTargetUrl(targetUrl);
  const prefix = taskType.split('_')[0].toUpperCase();
  const domains = TASK_TYPE_DOMAINS[prefix];
  if (!domains) return;

  const hostname = new URL(targetUrl).hostname.toLowerCase();
  if (!domains.some((d) => hostMatches(hostname, d))) {
    const label = PLATFORM_LABELS[prefix] ?? prefix;
    throw new BadRequestException(
      `${taskType} requires a ${label} link (${domains.join(', ')})`,
    );
  }
}
