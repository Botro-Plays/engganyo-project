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
  WHATSAPP: ['whatsapp.com', 'wa.me'],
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
  WHATSAPP: 'WhatsApp',
  TRUSTPILOT: 'Trustpilot',
  GOOGLE: 'Google',
};

function hostMatches(hostname: string, domain: string): boolean {
  return hostname === domain || hostname.endsWith(`.${domain}`);
}

/**
 * Per-task-type rules tighter than the platform domain list. Each rule
 * requires the host to match one of `hosts` and the path to start with
 * `pathPrefix` followed by a non-empty tail (the invite code / channel id).
 * WhatsApp group and community invites only live on chat.whatsapp.com;
 * channels on whatsapp.com/channel/<id>. A wa.me link is click-to-chat,
 * not a join link, so it never satisfies these rules.
 */
const TASK_TYPE_RULES: Record<string, { hosts: readonly string[]; pathPrefix: string; hint: string }> = {
  WHATSAPP_JOIN_GROUP:     { hosts: ['chat.whatsapp.com'], pathPrefix: '/', hint: 'a WhatsApp invite link (chat.whatsapp.com/…)' },
  WHATSAPP_JOIN_COMMUNITY: { hosts: ['chat.whatsapp.com'], pathPrefix: '/', hint: 'a WhatsApp invite link (chat.whatsapp.com/…)' },
  WHATSAPP_JOIN_CHANNEL:   { hosts: ['whatsapp.com'], pathPrefix: '/channel/', hint: 'a WhatsApp channel link (whatsapp.com/channel/…)' },
  TRUSTPILOT_REVIEW:       { hosts: ['trustpilot.com'], pathPrefix: '/', hint: 'a Trustpilot review link (trustpilot.com/review/…)' },
};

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
  // 127.0.0.1, 127.1, 2130706433 (decimal), 0x7f.0.0.1 (hex), 0177.0.0.1 (octal-looking digits).
  // Only when EVERY label is numeric/hex - a real domain label like 'com' or '007x' disqualifies it.
  return parts.every((p) => /^\d+$/.test(p) || /^0x[0-9a-f]+$/i.test(p));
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
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (isIpLiteralHost(host) || PRIVATE_HOSTNAMES.has(host) ||
      PRIVATE_SUFFIXES.some((s) => host.endsWith(s)) || !host.includes('.')) {
    throw new BadRequestException('targetUrl must point to a public website');
  }
  if (url.port !== '' && url.port !== '80' && url.port !== '443') {
    throw new BadRequestException('targetUrl must use the standard web port (80 or 443)');
  }
  if ([...URL_SHORTENER_HOSTS].some((d) => hostMatches(host, d))) {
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
  const url = new URL(targetUrl);
  const rule = TASK_TYPE_RULES[taskType.toUpperCase()];
  if (rule) {
    const hostname = url.hostname.toLowerCase().replace(/\.$/, '');
    const tail = url.pathname.slice(rule.pathPrefix.length).replace(/\/+$/, '');
    if (!rule.hosts.some((h) => hostMatches(hostname, h)) ||
        !url.pathname.startsWith(rule.pathPrefix) || tail === '') {
      throw new BadRequestException(`${taskType} requires ${rule.hint}`);
    }
    return;
  }
  const prefix = taskType.split('_')[0].toUpperCase();
  const domains = TASK_TYPE_DOMAINS[prefix];
  if (!domains) return;

  const hostname = new URL(targetUrl).hostname.toLowerCase().replace(/\.$/, '');
  if (!domains.some((d) => hostMatches(hostname, d))) {
    const label = PLATFORM_LABELS[prefix] ?? prefix;
    throw new BadRequestException(
      `${taskType} requires a ${label} link (${domains.join(', ')})`,
    );
  }
}
