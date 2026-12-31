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
 * Per-task-type rules tighter than the platform domain list, mirrors
 * task-url.util.ts. WhatsApp group/community invites only live on
 * chat.whatsapp.com; channels on whatsapp.com/channel/<id>. A wa.me link
 * is click-to-chat, not a join link, so it never satisfies these rules.
 */
const TASK_TYPE_RULES: Record<string, { hosts: readonly string[]; pathPrefix: string; hint: string }> = {
  WHATSAPP_JOIN_GROUP:     { hosts: ['chat.whatsapp.com'], pathPrefix: '/', hint: 'a WhatsApp invite link (chat.whatsapp.com/…)' },
  WHATSAPP_JOIN_COMMUNITY: { hosts: ['chat.whatsapp.com'], pathPrefix: '/', hint: 'a WhatsApp invite link (chat.whatsapp.com/…)' },
  WHATSAPP_JOIN_CHANNEL:   { hosts: ['whatsapp.com'], pathPrefix: '/channel/', hint: 'a WhatsApp channel link (whatsapp.com/channel/…)' },
  TRUSTPILOT_REVIEW:       { hosts: ['trustpilot.com'], pathPrefix: '/', hint: 'a Trustpilot review link (trustpilot.com/review/…)' },
};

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
  const rule = TASK_TYPE_RULES[taskType.toUpperCase()];
  if (rule) {
    let url: URL;
    try {
      url = new URL(targetUrl);
    } catch {
      return null;
    }
    const hostname = url.hostname.toLowerCase().replace(/\.$/, '');
    const tail = url.pathname.slice(rule.pathPrefix.length).replace(/\/+$/, '');
    if (!rule.hosts.some((h) => hostMatches(hostname, h)) ||
        !url.pathname.startsWith(rule.pathPrefix) || tail === '') {
      return `Must be ${rule.hint}`;
    }
    return null;
  }
  const domains = taskTypeDomains(taskType);
  if (!domains) return null;
  let url: URL;
  try {
    url = new URL(targetUrl);
  } catch {
    return null;
  }
  const hostname = url.hostname.toLowerCase().replace(/\.$/, '');
  if (!domains.some((d) => hostMatches(hostname, d))) {
    const prefix = taskType.split('_')[0].toUpperCase();
    const label = PLATFORM_LABELS[prefix] ?? prefix;
    return `Must be a ${label} link (${domains.join(', ')})`;
  }
  // Auto-correctable mismatches produce no error (forms switch the type);
  // ambiguous ones surface a hint.
  return kindResolution(taskType, url)?.error ?? null;
}

// ── Entity-kind checks (mirror of apps/api task-url.util.ts) ───────────────
// The domain map only proves the link is on the right site; the URL shape
// can still name a different entity than the picked type (bot vs channel,
// video vs profile). 'other' means the shape is inconclusive.

function pathSegs(url: URL): string[] {
  return url.pathname.split('/').filter(Boolean);
}

function telegramKind(url: URL): string {
  const segs = pathSegs(url);
  if (!segs.length) return 'other';
  const first = segs[0];
  if (first === 'joinchat' || first.startsWith('+')) return 'invite';
  if (first === 'c' || first === 's') return 'channel';
  if (!/^[A-Za-z0-9_]{5,32}$/.test(first)) return 'other';
  if (/bot$/i.test(first) || url.searchParams.has('start') ||
      url.searchParams.has('startgroup') || url.searchParams.has('startapp')) {
    return 'bot';
  }
  return 'public';
}

function youtubeKind(url: URL): string {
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

function instagramKind(url: URL): string {
  const segs = pathSegs(url);
  if (!segs.length) return 'other';
  const first = segs[0].toLowerCase();
  if (['p', 'reel', 'reels', 'tv'].includes(first)) return 'post';
  if (['explore', 'accounts', 'direct', 'stories', 'developer', 'legal', 'about', 'help', 'challenge'].includes(first)) return 'other';
  return 'profile';
}

function tiktokKind(url: URL): string {
  const segs = pathSegs(url);
  if (!segs.length) return 'other';
  if (segs.some((s) => /^(video|photo)$/i.test(s))) return 'video';
  if (segs.length === 1 && segs[0].startsWith('@')) return 'profile';
  return 'other';
}

function twitterKind(url: URL): string {
  const segs = pathSegs(url);
  if (!segs.length) return 'other';
  if (segs.length >= 2 && segs[1].toLowerCase() === 'status') return 'tweet';
  const first = segs[0].toLowerCase();
  if (['home', 'explore', 'notifications', 'messages', 'settings', 'i', 'search', 'compose', 'hashtag'].includes(first)) return 'other';
  if (segs.length === 1) return 'profile';
  return 'other';
}

function facebookKind(url: URL): string {
  const segs = pathSegs(url);
  if (!segs.length) return 'other';
  return segs[0].toLowerCase() === 'groups' ? 'group' : 'other';
}

function spotifyKind(url: URL): string {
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
 * Resolves the task type the URL's shape actually calls for, or an error
 * message when the right type is ambiguous. Mirrors the API resolver.
 */
function kindResolution(taskType: string, url: URL): { correctTo?: string; error?: string } | null {
  const t = taskType.toUpperCase();

  if (t === 'TELEGRAM_START_BOT' || t === 'TELEGRAM_JOIN_CHANNEL' || t === 'TELEGRAM_JOIN_GROUP') {
    const kind = telegramKind(url);
    if (t === 'TELEGRAM_START_BOT') {
      return kind === 'bot'
        ? null
        : { error: 'Must be a Telegram bot link (t.me/<name>bot or t.me/<name>?start=…)' };
    }
    return kind === 'bot' ? { correctTo: 'TELEGRAM_START_BOT' } : null;
  }

  if (t === 'YOUTUBE_SUBSCRIBE') {
    return youtubeKind(url) === 'video'
      ? { error: 'That is a video link - Subscribe needs a channel link (youtube.com/@name). For a video choose Watch, Like or Comment' }
      : null;
  }
  if (YOUTUBE_VIDEO_TASKS.has(t)) {
    return youtubeKind(url) === 'channel' ? { correctTo: 'YOUTUBE_SUBSCRIBE' } : null;
  }

  if (t === 'INSTAGRAM_FOLLOW') {
    return instagramKind(url) === 'post'
      ? { error: 'That is a post link - Follow needs a profile link (instagram.com/<name>). For a post choose Like or Comment' }
      : null;
  }
  if (INSTAGRAM_POST_TASKS.has(t)) {
    return instagramKind(url) === 'profile' ? { correctTo: 'INSTAGRAM_FOLLOW' } : null;
  }

  if (t === 'TIKTOK_FOLLOW') {
    return tiktokKind(url) === 'video'
      ? { error: 'That is a video link - Follow needs a profile link (tiktok.com/@<name>). For a video choose Like or Comment' }
      : null;
  }
  if (TIKTOK_VIDEO_TASKS.has(t)) {
    return tiktokKind(url) === 'profile' ? { correctTo: 'TIKTOK_FOLLOW' } : null;
  }

  if (t === 'TWITTER_FOLLOW') {
    return twitterKind(url) === 'tweet'
      ? { error: 'That is a post link - Follow needs a profile link (x.com/<name>). For a post choose Like, Retweet or Reply' }
      : null;
  }
  if (TWITTER_TWEET_TASKS.has(t)) {
    return twitterKind(url) === 'profile' ? { correctTo: 'TWITTER_FOLLOW' } : null;
  }

  if (t === 'FACEBOOK_GROUP_JOIN') {
    return facebookKind(url) === 'group'
      ? null
      : { error: 'Must be a Facebook group link (facebook.com/groups/<name>)' };
  }
  if (FACEBOOK_NON_GROUP_TASKS.has(t)) {
    return facebookKind(url) === 'group' ? { correctTo: 'FACEBOOK_GROUP_JOIN' } : null;
  }

  if (t === 'DISCORD_JOIN_SERVER') {
    return isDiscordInvite(url)
      ? null
      : { error: 'Must be a Discord invite link (discord.gg/<code> or discord.com/invite/<code>)' };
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
 * Returns the task type the URL's shape actually calls for. Auto-corrects
 * when exactly one type fits (bot link under Join Channel); throws an Error
 * with a hint when the right type is ambiguous. Mirrors the API.
 */
export function resolveTaskTypeForUrl(taskType: string, targetUrl: string): string {
  const unsafe = targetUrlSafetyError(targetUrl);
  if (unsafe) throw new Error(unsafe);
  const url = new URL(targetUrl);
  const domains = taskTypeDomains(taskType);
  if (domains) {
    const hostname = url.hostname.toLowerCase().replace(/\.$/, '');
    if (!domains.some((d) => hostMatches(hostname, d))) {
      const prefix = taskType.split('_')[0].toUpperCase();
      const label = PLATFORM_LABELS[prefix] ?? prefix;
      throw new Error(`Must be a ${label} link (${domains.join(', ')})`);
    }
  }
  const res = kindResolution(taskType, url);
  if (res?.error) throw new Error(res.error);
  return res?.correctTo ?? taskType;
}

/** Placeholder hint for the URL input, e.g. "https://tiktok.com/…" */
export function taskUrlPlaceholder(taskType: string): string {
  const rule = TASK_TYPE_RULES[taskType.toUpperCase()];
  if (rule) return `https://${rule.hosts[0]}${rule.pathPrefix}…`;
  const domains = taskTypeDomains(taskType);
  return `https://${domains ? domains[0] : 'example.com'}/…`;
}
