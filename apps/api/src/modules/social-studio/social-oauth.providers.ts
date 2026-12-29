import { SocialPlatform } from '@prisma/client';

export interface OAuthIdentity {
  externalId: string;
  displayName: string;
  username?: string;
  avatarUrl?: string;
  /** Page-scoped token when the platform issues one (Facebook Pages). */
  accessToken?: string;
}

export interface OAuthProviderDef {
  /** Account subtypes shown in the connect dialog, Publer-style. */
  types: Array<{ id: string; label: string; hint?: string }>;
  scope: string;
  /** Extra params merged into the auth url. */
  authExtra?: (type: string) => Record<string, string>;
  authBase: string;
  tokenUrl: string;
  /** POST form token exchange (default) or GET query exchange. */
  tokenViaQuery?: boolean;
  listIdentities: (accessToken: string, type: string, clientId?: string) => Promise<OAuthIdentity[]>;
}

async function jget(url: string, token?: string): Promise<any> {
  const res = await fetch(url, {
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(`provider request failed (${res.status}): ${JSON.stringify(json)?.slice(0, 200)}`);
  }
  return json;
}
const FB_GRAPH = 'https://graph.facebook.com/v21.0';

export const OAUTH_PROVIDERS: Partial<Record<SocialPlatform, OAuthProviderDef>> = {
  [SocialPlatform.FACEBOOK]: {
    types: [
      { id: 'page', label: 'Page' },
      { id: 'group', label: 'Group' },
      { id: 'profile', label: 'Profile', hint: 'via reminders' },
      { id: 'location', label: 'Location' },
    ],
    scope: 'pages_manage_posts,pages_manage_engagement,pages_read_engagement,pages_show_list,public_profile',
    authExtra: () => ({ auth_type: 'rerequest' }),
    authBase: 'https://www.facebook.com/v21.0/dialog/oauth',
    tokenUrl: `${FB_GRAPH}/oauth/access_token`,
    tokenViaQuery: true,
    listIdentities: async (token, type) => {
      if (type === 'page' || type === 'location') {
        const res = await jget(`${FB_GRAPH}/me/accounts?fields=id,name,access_token,picture&limit=100&access_token=${token}`);
        return (res.data ?? []).map((p: any) => ({
          externalId: p.id,
          displayName: p.name,
          avatarUrl: p.picture?.data?.url,
          accessToken: p.access_token,
        }));
      }
      if (type === 'group') {
        const res = await jget(`${FB_GRAPH}/me/groups?fields=id,name,icon&limit=100&access_token=${token}`);
        return (res.data ?? []).map((gr: any) => ({
          externalId: gr.id, displayName: gr.name, avatarUrl: gr.icon,
        }));
      }
      const me = await jget(`${FB_GRAPH}/me?fields=id,name,picture&access_token=${token}`);
      return [{ externalId: me.id, displayName: me.name, avatarUrl: me.picture?.data?.url }];
    },
  },

  [SocialPlatform.INSTAGRAM]: {
    types: [
      { id: 'business', label: 'Business or Creator' },
      { id: 'personal', label: 'Personal', hint: 'via reminders' },
    ],
    scope: 'instagram_basic,instagram_content_publish,pages_show_list,pages_read_engagement,public_profile',
    authBase: 'https://www.facebook.com/v21.0/dialog/oauth',
    tokenUrl: `${FB_GRAPH}/oauth/access_token`,
    tokenViaQuery: true,
    listIdentities: async (token) => {
      const res = await jget(
        `${FB_GRAPH}/me/accounts?fields=id,name,instagram_business_account{id,username,profile_picture_url}&access_token=${token}`,
      );
      return (res.data ?? [])
        .filter((p: any) => p.instagram_business_account)
        .map((p: any) => ({
          externalId: p.instagram_business_account.id,
          displayName: p.instagram_business_account.username ?? p.name,
          username: p.instagram_business_account.username ? `@${p.instagram_business_account.username}` : undefined,
          avatarUrl: p.instagram_business_account.profile_picture_url,
        }));
    },
  },

  [SocialPlatform.TWITTER]: {
    types: [{ id: 'profile', label: 'Profile' }],
    scope: 'tweet.read tweet.write users.read offline.access',
    authExtra: () => ({ response_type: 'code', code_challenge_method: 'S256' }),
    authBase: 'https://twitter.com/i/oauth2/authorize',
    tokenUrl: 'https://api.twitter.com/2/oauth2/token',
    listIdentities: async (token) => {
      const me = await jget('https://api.twitter.com/2/users/me?user.fields=profile_image_url', token);
      const u = me.data ?? {};
      return [{
        externalId: u.id,
        displayName: u.name ?? u.username,
        username: u.username ? `@${u.username}` : undefined,
        // X hands back a 48px _normal image; request the 400px variant.
        avatarUrl: typeof u.profile_image_url === 'string'
          ? u.profile_image_url.replace('_normal.', '_400x400.') : u.profile_image_url,
      }];
    },
  },

  [SocialPlatform.TIKTOK]: {
    types: [{ id: 'profile', label: 'Profile' }],
    scope: 'user.info.basic,video.publish',
    authExtra: () => ({ response_type: 'code' }),
    authBase: 'https://www.tiktok.com/v2/auth/authorize/',
    tokenUrl: 'https://open.tiktokapis.com/v2/oauth/token/',
    listIdentities: async (token) => {
      const me = await jget('https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name,avatar_url,username', token);
      const u = me.data?.user ?? {};
      return [{
        externalId: u.open_id, displayName: u.display_name ?? u.username,
        username: u.username ? `@${u.username}` : undefined, avatarUrl: u.avatar_url,
      }];
    },
  },

  [SocialPlatform.YOUTUBE]: {
    types: [{ id: 'channel', label: 'Channel' }],
    scope: 'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly',
    authExtra: () => ({ access_type: 'offline', prompt: 'consent' }),
    authBase: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    listIdentities: async (token) => {
      const res = await jget('https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true', token);
      return (res.items ?? []).map((c: any) => ({
        externalId: c.id,
        displayName: c.snippet?.title,
        username: c.snippet?.customUrl,
        avatarUrl: c.snippet?.thumbnails?.default?.url,
      }));
    },
  },

  [SocialPlatform.TWITCH]: {
    types: [{ id: 'channel', label: 'Channel' }],
    scope: 'user:read:email channel:manage:broadcast',
    authBase: 'https://id.twitch.tv/oauth2/authorize',
    tokenUrl: 'https://id.twitch.tv/oauth2/token',
    listIdentities: async (token, _type, clientId) => {
      const res = await fetch('https://api.twitch.tv/helix/users', {
        headers: {
          Authorization: `Bearer ${token}`,
          'Client-Id': clientId ?? process.env['SOCIAL_TWITCH_CLIENT_ID'] ?? '',
        },
      });
      const json = (await res.json()) as any;
      const u = json.data?.[0] ?? {};
      return [{ externalId: u.id, displayName: u.display_name ?? u.login, username: u.login ? `@${u.login}` : undefined, avatarUrl: u.profile_image_url }];
    },
  },

  [SocialPlatform.SPOTIFY]: {
    types: [{ id: 'profile', label: 'Profile' }],
    scope: 'user-read-email user-read-private',
    authBase: 'https://accounts.spotify.com/authorize',
    tokenUrl: 'https://accounts.spotify.com/api/token',
    listIdentities: async (token) => {
      const me = await jget('https://api.spotify.com/v1/me', token);
      return [{
        externalId: me.id, displayName: me.display_name ?? me.id,
        avatarUrl: me.images?.[0]?.url,
      }];
    },
  },

  [SocialPlatform.GOOGLE]: {
    types: [{ id: 'location', label: 'Business Location' }],
    scope: 'openid profile email https://www.googleapis.com/auth/business.manage',
    authExtra: () => ({ access_type: 'offline', prompt: 'consent' }),
    authBase: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    listIdentities: async (token) => {
      const me = await jget('https://www.googleapis.com/oauth2/v2/userinfo', token);
      return [{ externalId: me.id, displayName: me.name ?? me.email, avatarUrl: me.picture }];
    },
  },
};

/** Platforms that connect by pasting credentials instead of OAuth. */
export const MANUAL_CONNECT: Partial<Record<SocialPlatform, {
  note: string;
  credKey: string;
  credLabel: string;
  credPlaceholder: string;
  validate?: (cred: string) => string | null;
}>> = {
  [SocialPlatform.TELEGRAM]: {
    note: 'Add @EngganyoBot as an admin of your channel or group using the buttons below, then pick it from the list. Posts go out through the bot.',
    credKey: 'chatId',
    credLabel: 'Channel or chat id',
    credPlaceholder: '-1001234567890 or @yourchannel',
    validate: (v) => (/^(@[A-Za-z0-9_]{5,64}|-?\d{1,20})$/.test(v.trim()) ? null : 'Must be a numeric chat id or @handle'),
  },
  [SocialPlatform.DISCORD]: {
    note: 'In Discord: channel settings, Integrations, Webhooks, New Webhook, Copy Webhook URL. Paste it here.',
    credKey: 'webhookUrl',
    credLabel: 'Webhook URL',
    credPlaceholder: 'https://discord.com/api/webhooks/...',
    validate: (v) => (/^https:\/\/(canary\.|ptb\.)?discord(app)?\.com\/api\/webhooks\/\d+\/[\w-]+/i.test(v.trim())
      ? null : 'Must be a Discord webhook URL'),
  },
};
