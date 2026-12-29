import { SocialPlatform, SocialStudioAccount, SocialPost } from '@prisma/client';

export interface PublishReceipt {
  platformPostId?: string;
  detail?: string;
  /** Rotated OAuth credentials to persist back on the account. */
  updatedCredentials?: string;
}

/** Per-platform text limits enforced before dispatching a post. */
export const PLATFORM_TEXT_LIMITS: Partial<Record<SocialPlatform, number>> = {
  [SocialPlatform.TWITTER]: 280,
  [SocialPlatform.TIKTOK]: 150,
  [SocialPlatform.INSTAGRAM]: 2200,
  [SocialPlatform.DISCORD]: 2000,
  [SocialPlatform.TELEGRAM]: 4096,
  [SocialPlatform.YOUTUBE]: 5000,
  [SocialPlatform.TWITCH]: 500,
  [SocialPlatform.GOOGLE]: 1500,
  [SocialPlatform.FACEBOOK]: 63206,
};

export class PublishNotConfiguredError extends Error {
  constructor(platform: SocialPlatform) {
    super(
      `Publishing to ${platform} is not configured yet. ` +
        'Connect the platform developer app credentials on the account first.',
    );
    this.name = 'PublishNotConfiguredError';
  }
}

function creds(account: SocialStudioAccount): Record<string, unknown> {
  if (!account.credentials) return {};
  try {
    const parsed = JSON.parse(account.credentials);
    return parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

function mediaUrls(post: SocialPost): string[] {
  return Array.isArray(post.mediaUrls) ? (post.mediaUrls as string[]) : [];
}

// ─── OAuth token refresh ──────────────────────────────────────

interface FreshToken {
  accessToken: string;
  changed: boolean;
  creds: Record<string, unknown>;
}

function envPair(platform: SocialPlatform): { id?: string; secret?: string } {
  return {
    id: process.env[`SOCIAL_${platform}_CLIENT_ID`],
    secret: process.env[`SOCIAL_${platform}_CLIENT_SECRET`],
  };
}

export interface AppCreds {
  clientId?: string;
  clientSecret?: string;
}

/**
 * Returns a usable access token, refreshing it when expired.
 * `changed` tells the caller to persist `creds` back onto the account.
 * `appCreds` carries the workspace BYO app keys; env vars are the fallback.
 */
async function freshToken(
  platform: SocialPlatform,
  account: SocialStudioAccount,
  appCreds?: AppCreds,
): Promise<FreshToken> {
  const c = creds(account);
  const accessToken = String(c.accessToken ?? '');
  if (!accessToken) throw new PublishNotConfiguredError(platform);

  const expiresAt = typeof c.expiresAt === 'number' ? c.expiresAt : 0;
  const refreshToken = typeof c.refreshToken === 'string' ? c.refreshToken : null;
  if (!refreshToken || expiresAt - 60_000 > Date.now()) {
    return { accessToken, changed: false, creds: c };
  }

  const env = envPair(platform);
  const id = appCreds?.clientId || env.id;
  const secret = appCreds?.clientSecret || env.secret;
  if (!id) throw new PublishNotConfiguredError(platform);

  let tokenUrl: string;
  let form: Record<string, string>;
  let basic: string | undefined;
  if (platform === SocialPlatform.YOUTUBE || platform === SocialPlatform.GOOGLE) {
    tokenUrl = 'https://oauth2.googleapis.com/token';
    form = { client_id: id, client_secret: secret ?? '', refresh_token: refreshToken, grant_type: 'refresh_token' };
  } else if (platform === SocialPlatform.TIKTOK) {
    tokenUrl = 'https://open.tiktokapis.com/v2/oauth/token/';
    form = { client_key: id, client_secret: secret ?? '', refresh_token: refreshToken, grant_type: 'refresh_token' };
  } else if (platform === SocialPlatform.TWITTER) {
    // X refreshes over Basic auth with the app credentials.
    tokenUrl = 'https://api.twitter.com/2/oauth2/token';
    form = { grant_type: 'refresh_token', refresh_token: refreshToken };
    basic = Buffer.from(`${id}:${secret ?? ''}`).toString('base64');
  } else {
    return { accessToken, changed: false, creds: c };
  }

  const res = await fetch(tokenUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      ...(basic ? { Authorization: `Basic ${basic}` } : {}),
    },
    body: new URLSearchParams(form).toString(),
  });
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok || !json?.access_token) {
    throw new Error(`Token refresh failed for ${platform} (${res.status}). Reconnect the account.`);
  }
  const next: Record<string, unknown> = {
    ...c,
    accessToken: String(json.access_token),
    expiresAt: Date.now() + Number(json.expires_in ?? 3600) * 1000,
  };
  if (typeof json.refresh_token === 'string') next.refreshToken = json.refresh_token;
  return { accessToken: String(json.access_token), changed: true, creds: next };
}

// ─── Discord (webhook, works today) ───────────────────────────

async function publishDiscord(
  account: SocialStudioAccount,
  post: SocialPost,
): Promise<PublishReceipt> {
  const { webhookUrl } = creds(account);
  if (typeof webhookUrl !== 'string' || !webhookUrl.startsWith('https://')) {
    throw new PublishNotConfiguredError(SocialPlatform.DISCORD);
  }
  const urls = mediaUrls(post);
  const content = [post.text, ...urls].join('\n').slice(0, 2000);
  const res = await fetch(`${webhookUrl}?wait=true`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content, username: account.displayName }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Discord webhook rejected the post (${res.status}): ${body.slice(0, 200)}`);
  }
  const json = (await res.json().catch(() => null)) as { id?: string } | null;
  return { platformPostId: json?.id, detail: 'discord-webhook' };
}

// ─── YouTube (free OAuth + Data API quota) ────────────────────

async function publishYouTube(
  account: SocialStudioAccount,
  post: SocialPost,
  appCreds?: AppCreds,
): Promise<PublishReceipt> {
  const videoUrl = mediaUrls(post)[0];
  if (!videoUrl) throw new Error('Add a video URL to the post before publishing to YouTube');
  const { accessToken, changed, creds: next } = await freshToken(SocialPlatform.YOUTUBE, account, appCreds);

  const video = await fetch(videoUrl);
  if (!video.ok) throw new Error(`Could not fetch the video file (${video.status})`);
  const bytes = Buffer.from(await video.arrayBuffer());
  if (!bytes.length) throw new Error('The video file is empty');

  const meta = {
    snippet: {
      title: (post.text.split('\n')[0] || 'Untitled').slice(0, 100),
      description: post.text.slice(0, 5000),
    },
    // Unverified Google apps can only upload private videos until the
    // consent screen passes review. Honest, free default.
    status: { privacyStatus: 'private' },
  };
  const boundary = 'social-studio-' + Date.now().toString(36);
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n`),
    Buffer.from(`--${boundary}\r\nContent-Type: video/*\r\n\r\n`),
    bytes,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const res = await fetch(
    'https://upload.youtube.com/upload/youtube/v3/upload?uploadType=multipart&part=snippet,status',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    },
  );
  const json = (await res.json().catch(() => null)) as { id?: string } | null;
  if (!res.ok) {
    throw new Error(`YouTube upload failed (${res.status}): ${JSON.stringify(json).slice(0, 200)}`);
  }
  return {
    platformPostId: json?.id,
    detail: 'youtube-upload (private until Google verifies the app)',
    updatedCredentials: changed ? JSON.stringify(next) : undefined,
  };
}

// ─── TikTok (free app; unverified apps post private drafts) ───

async function publishTikTok(
  account: SocialStudioAccount,
  post: SocialPost,
  appCreds?: AppCreds,
): Promise<PublishReceipt> {
  const videoUrl = mediaUrls(post)[0];
  if (!videoUrl) throw new Error('Add a video URL to the post before publishing to TikTok');
  const { accessToken, changed, creds: next } = await freshToken(SocialPlatform.TIKTOK, account, appCreds);

  const res = await fetch('https://open.tiktokapis.com/v2/post/publish/video/init/', {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json; charset=UTF-8' },
    body: JSON.stringify({
      post_info: {
        title: post.text.slice(0, 150),
        privacy_level: 'SELF_ONLY', // unverified apps can only post private drafts
        disable_duet: false,
        disable_comment: false,
        disable_stitch: false,
      },
      source_info: { source: 'PULL_FROM_URL', video_url: videoUrl },
    }),
  });
  const json = (await res.json().catch(() => null)) as { data?: { publish_id?: string }; error?: { message?: string } } | null;
  if (!res.ok || json?.error) {
    throw new Error(`TikTok post failed (${res.status}): ${json?.error?.message ?? 'unknown'}`.slice(0, 200));
  }
  return {
    platformPostId: json?.data?.publish_id,
    detail: 'tiktok-video-init (private draft until the app passes review)',
    updatedCredentials: changed ? JSON.stringify(next) : undefined,
  };
}

// ─── X (OAuth 2.0 tweet create) ───────────────────────────────

async function publishTwitter(
  account: SocialStudioAccount,
  post: SocialPost,
  appCreds?: AppCreds,
): Promise<PublishReceipt> {
  const { accessToken, changed, creds: next } = await freshToken(SocialPlatform.TWITTER, account, appCreds);
  // Media posts land as links for now; native media upload needs the v1.1
  // upload endpoints with chunked INIT/APPEND which is a separate piece.
  const text = [post.text, ...mediaUrls(post)].filter(Boolean).join('\n').slice(0, 280);
  if (!text) throw new Error('The post text is empty');
  const res = await fetch('https://api.twitter.com/2/tweets', {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ text }),
  });
  const json = (await res.json().catch(() => null)) as { data?: { id?: string } } | null;
  if (!res.ok) {
    throw new Error(`X post failed (${res.status}): ${JSON.stringify(json).slice(0, 200)}`);
  }
  return {
    platformPostId: json?.data?.id,
    detail: 'x-tweet',
    updatedCredentials: changed ? JSON.stringify(next) : undefined,
  };
}

/**
 * Platforms that can publish directly from the API process right now.
 * Telegram publishes asynchronously through the bot admin command queue
 * (handled in the service).
 */
export const DIRECT_PUBLISH_PLATFORMS = new Set<SocialPlatform>([
  SocialPlatform.DISCORD,
  SocialPlatform.YOUTUBE,
  SocialPlatform.TIKTOK,
  SocialPlatform.TWITTER,
]);

export async function publishDirect(
  account: SocialStudioAccount,
  post: SocialPost,
  appCreds?: AppCreds,
): Promise<PublishReceipt> {
  switch (account.platform) {
    case SocialPlatform.DISCORD:
      return publishDiscord(account, post);
    case SocialPlatform.YOUTUBE:
      return publishYouTube(account, post, appCreds);
    case SocialPlatform.TIKTOK:
      return publishTikTok(account, post, appCreds);
    case SocialPlatform.TWITTER:
      return publishTwitter(account, post, appCreds);
    default:
      throw new PublishNotConfiguredError(account.platform);
  }
}
