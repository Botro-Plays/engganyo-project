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

// ── Entity-kind checks ─────────────────────────────────────────────────────
// The domain map only proves the link is on the right site. Platforms use
// different URL shapes for different things (t.me/<name>bot vs t.me/<name>,
// youtube.com/watch vs youtube.com/@name), so a wrong task type can still
// pass the domain check. These detectors classify the link's actual entity
// when the shape is unambiguous; 'other' means we cannot tell.

type UrlKind = string;

function pathSegs(url: URL): string[] {
  return url.pathname.split('/').filter(Boolean);
}

function telegramKind(url: URL): UrlKind {
  const segs = pathSegs(url);
  if (!segs.length) return 'other';
  const first = segs[0];
  if (first === 'joinchat' || first.startsWith('+')) return 'invite';  // private group/channel invite
  if (first === 'c' || first === 's') return 'channel';                // private post / public preview
  if (!/^[A-Za-z0-9_]{5,32}$/.test(first)) return 'other';
  // ?start / ?startgroup / ?startapp deep links only exist on bots, and
  // bot usernames always end in "bot".
  if (/bot$/i.test(first) || url.searchParams.has('start') ||
      url.searchParams.has('startgroup') || url.searchParams.has('startapp')) {
    return 'bot';
  }
  return 'public'; // public username - could be a channel or a group
}

function youtubeKind(url: URL): UrlKind {
  const host = url.hostname.toLowerCase();
  if (host === 'youtu.be' || host.endsWith('.youtu.be')) {
    return pathSegs(url).length ? 'video' : 'other';
  }
  const segs = pathSegs(url);
  if (!segs.length) return 'other';
  const first = segs[0].toLowerCase();
  if (['watch', 'shorts', 'live', 'embed', 'clip'].includes(first)) return 'video';
  if (['channel', 'c', 'user'].includes(first) || segs[0].startsWith('@')) return 'channel';
  return 'other';
}

function instagramKind(url: URL): UrlKind {
  const segs = pathSegs(url);
  if (!segs.length) return 'other';
  const first = segs[0].toLowerCase();
  if (['p', 'reel', 'reels', 'tv'].includes(first)) return 'post';
  if (['explore', 'accounts', 'direct', 'stories', 'developer', 'legal', 'about', 'help', 'challenge'].includes(first)) return 'other';
  return 'profile';
}

function tiktokKind(url: URL): UrlKind {
  const segs = pathSegs(url);
  if (!segs.length) return 'other';
  if (segs.some((s) => /^(video|photo)$/i.test(s))) return 'video';
  if (segs.length === 1 && segs[0].startsWith('@')) return 'profile';
  return 'other';
}

function twitterKind(url: URL): UrlKind {
  const segs = pathSegs(url);
  if (!segs.length) return 'other';
  if (segs.length >= 2 && segs[1].toLowerCase() === 'status') return 'tweet';
  const first = segs[0].toLowerCase();
  if (['home', 'explore', 'notifications', 'messages', 'settings', 'i', 'search', 'compose', 'hashtag'].includes(first)) return 'other';
  if (segs.length === 1) return 'profile';
  return 'other';
}

function facebookKind(url: URL): UrlKind {
  const segs = pathSegs(url);
  if (!segs.length) return 'other';
  return segs[0].toLowerCase() === 'groups' ? 'group' : 'other';
}

function spotifyKind(url: URL): UrlKind {
  const first = (pathSegs(url)[0] ?? '').toLowerCase();
  if (first === 'artist' || first === 'user') return 'artist';
  if (['track', 'album', 'playlist', 'episode', 'show'].includes(first)) return 'media';
  return 'other';
}

function isDiscordInvite(url: URL): boolean {
  const host = url.hostname.toLowerCase();
  if (host === 'discord.gg' || host.endsWith('.discord.gg')) return pathSegs(url).length > 0;
  const segs = pathSegs(url);
  return segs.length >= 2 && segs[0].toLowerCase() === 'invite';
}

const YOUTUBE_VIDEO_TASKS = new Set(['YOUTUBE_LIKE', 'YOUTUBE_COMMENT', 'YOUTUBE_WATCH']);
const INSTAGRAM_POST_TASKS = new Set(['INSTAGRAM_LIKE', 'INSTAGRAM_COMMENT']);
const TIKTOK_VIDEO_TASKS = new Set(['TIKTOK_LIKE', 'TIKTOK_COMMENT']);
const TWITTER_TWEET_TASKS = new Set(['TWITTER_LIKE', 'TWITTER_RETWEET', 'TWITTER_REPLY']);
const FACEBOOK_NON_GROUP_TASKS = new Set(['FACEBOOK_PAGE_LIKE', 'FACEBOOK_POST_LIKE', 'FACEBOOK_SHARE']);

/**
 * Resolves the task type the URL's shape actually calls for, or explains the
 * mismatch. Returns { correctTo } when exactly one type fits the link, or
 * { error } when several could (then only the user knows which action they
 * want). Null when the shape is inconclusive or already matches.
 */
function kindResolution(taskType: string, url: URL): { correctTo?: string; error?: string } | null {
  const t = taskType.toUpperCase();

  if (t === 'TELEGRAM_START_BOT' || t === 'TELEGRAM_JOIN_CHANNEL' || t === 'TELEGRAM_JOIN_GROUP') {
    const kind = telegramKind(url);
    if (t === 'TELEGRAM_START_BOT') {
      return kind === 'bot'
        ? null
        : { error: `${t} requires a Telegram bot link (t.me/<name>bot or t.me/<name>?start=...)` };
    }
    return kind === 'bot' ? { correctTo: 'TELEGRAM_START_BOT' } : null;
  }

  if (t === 'YOUTUBE_SUBSCRIBE') {
    return youtubeKind(url) === 'video'
      ? { error: 'That is a video link. YOUTUBE_SUBSCRIBE needs a channel link (youtube.com/@name) - for a video choose Watch, Like or Comment' }
      : null;
  }
  if (YOUTUBE_VIDEO_TASKS.has(t)) {
    return youtubeKind(url) === 'channel' ? { correctTo: 'YOUTUBE_SUBSCRIBE' } : null;
  }

  if (t === 'INSTAGRAM_FOLLOW') {
    return instagramKind(url) === 'post'
      ? { error: 'That is a post link. INSTAGRAM_FOLLOW needs a profile link (instagram.com/<name>) - for a post choose Like or Comment' }
      : null;
  }
  if (INSTAGRAM_POST_TASKS.has(t)) {
    return instagramKind(url) === 'profile' ? { correctTo: 'INSTAGRAM_FOLLOW' } : null;
  }

  if (t === 'TIKTOK_FOLLOW') {
    return tiktokKind(url) === 'video'
      ? { error: 'That is a video link. TIKTOK_FOLLOW needs a profile link (tiktok.com/@<name>) - for a video choose Like or Comment' }
      : null;
  }
  if (TIKTOK_VIDEO_TASKS.has(t)) {
    return tiktokKind(url) === 'profile' ? { correctTo: 'TIKTOK_FOLLOW' } : null;
  }

  if (t === 'TWITTER_FOLLOW') {
    return twitterKind(url) === 'tweet'
      ? { error: 'That is a post link. TWITTER_FOLLOW needs a profile link (x.com/<name>) - for a post choose Like, Retweet or Reply' }
      : null;
  }
  if (TWITTER_TWEET_TASKS.has(t)) {
    return twitterKind(url) === 'profile' ? { correctTo: 'TWITTER_FOLLOW' } : null;
  }

  if (t === 'FACEBOOK_GROUP_JOIN') {
    return facebookKind(url) === 'group'
      ? null
      : { error: `${t} requires a Facebook group link (facebook.com/groups/<name>)` };
  }
  if (FACEBOOK_NON_GROUP_TASKS.has(t)) {
    return facebookKind(url) === 'group' ? { correctTo: 'FACEBOOK_GROUP_JOIN' } : null;
  }

  if (t === 'DISCORD_JOIN_SERVER') {
    return isDiscordInvite(url)
      ? null
      : { error: `${t} requires a Discord invite link (discord.gg/<code> or discord.com/invite/<code>)` };
  }

  if (t === 'SPOTIFY_FOLLOW') {
    return spotifyKind(url) === 'media' ? { correctTo: 'SPOTIFY_STREAM' } : null;
  }
  if (t === 'SPOTIFY_STREAM') {
    return spotifyKind(url) === 'artist' ? { correctTo: 'SPOTIFY_FOLLOW' } : null;
  }

  return null;
}

/**
 * Validates the target URL and returns the task type that actually fits the
 * link. When the URL shape names exactly one correct type (e.g. a t.me bot
 * link under a Join Channel task) the type is auto-corrected; when the right
 * type is ambiguous it throws BadRequestException naming the options.
 * Callers should persist the returned type.
 */
export function resolveTaskTypeForUrl(taskType: string, targetUrl: string): string {
  assertTargetUrlMatchesTaskType(taskType, targetUrl);
  const res = kindResolution(taskType, new URL(targetUrl));
  if (res?.error) throw new BadRequestException(res.error);
  return res?.correctTo ?? taskType;
}
