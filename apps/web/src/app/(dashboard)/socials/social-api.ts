import { apiClient } from '@/lib/api';

export type SocialPlatform =
  | 'YOUTUBE' | 'TIKTOK' | 'INSTAGRAM' | 'FACEBOOK' | 'TWITTER'
  | 'TWITCH' | 'SPOTIFY' | 'TELEGRAM' | 'DISCORD' | 'TRUSTPILOT' | 'GOOGLE';

export const PLATFORMS: SocialPlatform[] = [
  'FACEBOOK', 'INSTAGRAM', 'TWITTER', 'TIKTOK', 'YOUTUBE',
  'TELEGRAM', 'DISCORD', 'TWITCH', 'SPOTIFY', 'GOOGLE', 'TRUSTPILOT',
];

export const PLATFORM_LABEL: Record<SocialPlatform, string> = {
  YOUTUBE: 'YouTube',
  TIKTOK: 'TikTok',
  INSTAGRAM: 'Instagram',
  FACEBOOK: 'Facebook',
  TWITTER: 'X (Twitter)',
  TWITCH: 'Twitch',
  SPOTIFY: 'Spotify',
  TELEGRAM: 'Telegram',
  DISCORD: 'Discord',
  TRUSTPILOT: 'Trustpilot',
  GOOGLE: 'Google Business',
};

/** Per-platform text limits enforced by the composer (post body/caption). */
export const PLATFORM_LIMITS: Partial<Record<SocialPlatform, number>> = {
  TWITTER: 280,
  TIKTOK: 150,
  INSTAGRAM: 2200,
  DISCORD: 2000,
  TELEGRAM: 4096,
  YOUTUBE: 5000,
  TWITCH: 500,
  GOOGLE: 1500,
  FACEBOOK: 63206,
};

export const PLATFORM_COLOR: Record<SocialPlatform, string> = {
  YOUTUBE: '#ff0000',
  TIKTOK: '#00f2ea',
  INSTAGRAM: '#e1306c',
  FACEBOOK: '#1877f2',
  TWITTER: '#e7e9ea',
  TWITCH: '#9146ff',
  SPOTIFY: '#1db954',
  TELEGRAM: '#229ed9',
  DISCORD: '#5865f2',
  TRUSTPILOT: '#00b67a',
  GOOGLE: '#4285f4',
};

/** What the connect dialog asks for per platform. */
export const PLATFORM_CONNECT_HINT: Record<SocialPlatform, {
  idLabel: string; idPlaceholder: string; credLabel?: string; credPlaceholder?: string; note?: string;
}> = {
  TELEGRAM: {
    idLabel: 'Channel or chat id',
    idPlaceholder: '-1001234567890 or @yourchannel',
    credLabel: 'Chat id (repeat)',
    credPlaceholder: '-1001234567890 or @yourchannel',
    note: 'Add @EngganyoBot as an admin of your channel, then paste its chat id or @handle.',
  },
  DISCORD: {
    idLabel: 'Channel name or id',
    idPlaceholder: 'general',
    credLabel: 'Webhook URL',
    credPlaceholder: 'https://discord.com/api/webhooks/...',
    note: 'Create a webhook in Discord channel settings, paste it here.',
  },
  YOUTUBE: { idLabel: 'Channel id', idPlaceholder: 'UC...', note: 'Publishing needs a YouTube app. Connect now, publish when keys are added.' },
  TIKTOK: { idLabel: 'Account handle', idPlaceholder: '@handle', note: 'Publishing needs a TikTok app. Connect now, publish when keys are added.' },
  INSTAGRAM: { idLabel: 'Professional account id', idPlaceholder: '1784...', note: 'Publishing needs a Meta app. Connect now, publish when keys are added.' },
  FACEBOOK: { idLabel: 'Page id', idPlaceholder: '1234...', note: 'Publishing needs a Meta app. Connect now, publish when keys are added.' },
  TWITTER: { idLabel: 'Account handle', idPlaceholder: '@handle', note: 'Publishing needs an X app. Connect now, publish when keys are added.' },
  TWITCH: { idLabel: 'Channel name', idPlaceholder: 'channel', note: 'Publishing needs a Twitch app. Connect now, publish when keys are added.' },
  SPOTIFY: { idLabel: 'Show or profile id', idPlaceholder: 'spotify id', note: 'Publishing needs a Spotify app. Connect now, publish when keys are added.' },
  TRUSTPILOT: { idLabel: 'Business unit id', idPlaceholder: 'id', note: 'Trustpilot is read oriented. Connect for tracking.' },
  GOOGLE: { idLabel: 'Location id', idPlaceholder: 'locations/...', note: 'Publishes Business Profile updates. Free Google app required.' },
};

export type WorkspaceRole = 'OWNER' | 'EDITOR' | 'VIEWER';
export type AccountStatus = 'ACTIVE' | 'NEEDS_SETUP' | 'NEEDS_REAUTH' | 'ERROR';
export type PostStatus = 'IDEA' | 'DRAFT' | 'SCHEDULED' | 'PUBLISHED' | 'FAILED';
export type TargetStatus = 'PENDING' | 'PUBLISHED' | 'FAILED' | 'SKIPPED';

export interface SocialWorkspace {
  id: string;
  name: string;
  color: string;
  ownerId: string;
  _count: { accounts: number; posts: number; members: number };
  members?: Array<{ id: string; role: WorkspaceRole; user: { id: string; username: string; displayName: string | null; avatarUrl: string | null } }>;
}

export interface SocialAccount {
  id: string;
  workspaceId: string;
  platform: SocialPlatform;
  accountType: string;
  externalId: string;
  displayName: string;
  username: string | null;
  avatarUrl: string | null;
  status: AccountStatus;
  statusDetail: string | null;
  lastSyncAt: string | null;
  createdAt: string;
  postCount: number;
  hasCredentials: boolean;
  credentialKeys: string[];
}

export interface SocialPostTarget {
  id: string;
  postId: string;
  accountId: string;
  status: TargetStatus;
  platformPostId: string | null;
  error: string | null;
  publishedAt: string | null;
  account: SocialAccount;
}

export interface SocialPost {
  id: string;
  workspaceId: string;
  text: string;
  mediaUrls: string[];
  labels: string[];
  status: PostStatus;
  scheduledAt: string | null;
  publishedAt: string | null;
  createdAt: string;
  targets: SocialPostTarget[];
}

export interface SocialMember {
  id: string;
  userId: string;
  role: WorkspaceRole;
  user: { id: string; username: string; displayName: string | null; avatarUrl: string | null; email: string };
}

export interface SocialAnalytics {
  rangeDays: number;
  accounts: Array<Pick<SocialAccount, 'id' | 'platform' | 'displayName' | 'username' | 'avatarUrl' | 'status'> & { followers: number | null }>;
  posts: { byStatus: Record<string, number>; publishedInRange: number };
  engagement: { views: number; reactions: number; comments: number; shares: number };
  perPlatform: Record<string, { published: number; failed: number; pending: number }>;
}

const base = 'social';

export interface OAuthPlatformCapability {
  platform: SocialPlatform;
  types: Array<{ id: string; label: string; hint?: string }>;
  manual: { note: string; credKey: string; credLabel: string; credPlaceholder: string } | null;
  oauthConfigured: boolean;
  customApp: boolean;
}

export interface OAuthCapabilities {
  platforms: OAuthPlatformCapability[];
  redirectUri?: string;
}

export const socialApi = {
  workspaces: () => apiClient.get(`${base}/workspaces`).then((r) => r.data.data as SocialWorkspace[]),
  createWorkspace: (name: string) => apiClient.post(`${base}/workspaces`, { name }).then((r) => r.data.data as SocialWorkspace),
  deleteWorkspace: (id: string) => apiClient.delete(`${base}/workspaces/${id}`).then((r) => r.data),

  accounts: (ws: string) => apiClient.get(`${base}/workspaces/${ws}/accounts`).then((r) => r.data.data as SocialAccount[]),
  oauthCapabilities: (ws?: string) =>
    apiClient.get(`${base}/oauth/capabilities`, { params: ws ? { workspace: ws } : undefined }).then((r) => r.data.data as OAuthCapabilities),
  saveAppKey: (ws: string, platform: SocialPlatform, clientId: string, clientSecret: string) =>
    apiClient.put(`${base}/workspaces/${ws}/apps/${platform}`, { clientId, clientSecret }).then((r) => r.data.data),
  removeAppKey: (ws: string, platform: SocialPlatform) =>
    apiClient.delete(`${base}/workspaces/${ws}/apps/${platform}`).then((r) => r.data.data),
  oauthStart: (ws: string, platform: SocialPlatform, accountType: string) =>
    apiClient
      .get(`${base}/workspaces/${ws}/oauth/${platform}/${accountType}`)
      .then((r) => r.data.data as { configured: boolean; authUrl: string | null }),
  telegramSession: (ws: string) =>
    apiClient.get(`${base}/workspaces/${ws}/telegram/session`).then((r) => r.data.data as { linked: boolean; telegramUsername: string | null; telegramUserId: string | null; bot?: string }),
  telegramSessionStart: (ws: string) =>
    apiClient.post(`${base}/workspaces/${ws}/telegram/session`).then((r) => r.data.data as { linked: boolean; telegramUsername?: string | null; code?: string; deepLink?: string }),
  telegramChats: (ws: string) =>
    apiClient.get(`${base}/workspaces/${ws}/telegram/chats`).then((r) => r.data.data as { linked: boolean; commandId?: string; status?: string }),
  telegramChatsResult: (ws: string, commandId: string) =>
    apiClient.get(`${base}/workspaces/${ws}/telegram/chats/${commandId}`).then((r) => r.data.data as { status: string; chats: Array<{ chatId: string; title: string; type: string; memberCount: number }> }),
  connectAccount: (ws: string, body: { platform: SocialPlatform; accountType?: string; externalId: string; displayName: string; username?: string; avatarUrl?: string; credentials?: Record<string, unknown> }) =>
    apiClient.post(`${base}/workspaces/${ws}/accounts`, body).then((r) => r.data.data as SocialAccount),
  removeAccount: (id: string) => apiClient.delete(`${base}/accounts/${id}`).then((r) => r.data),

  posts: (ws: string, params?: { status?: PostStatus; from?: string; to?: string }) =>
    apiClient.get(`${base}/workspaces/${ws}/posts`, { params }).then((r) => r.data.data as SocialPost[]),
  createPost: (ws: string, body: { text: string; mediaUrls: string[]; labels: string[]; accountIds: string[]; scheduledAt?: string; status?: string }) =>
    apiClient.post(`${base}/workspaces/${ws}/posts`, body).then((r) => r.data.data as SocialPost),
  updatePost: (id: string, body: Partial<{ text: string; mediaUrls: string[]; labels: string[]; scheduledAt: string | null; accountIds: string[] }>) =>
    apiClient.patch(`${base}/posts/${id}`, body).then((r) => r.data.data as SocialPost),
  publishNow: (id: string) => apiClient.post(`${base}/posts/${id}/publish`).then((r) => r.data.data as SocialPost),
  unschedule: (id: string) => apiClient.post(`${base}/posts/${id}/unschedule`).then((r) => r.data.data as SocialPost),
  deletePost: (id: string) => apiClient.delete(`${base}/posts/${id}`).then((r) => r.data),

  members: (ws: string) => apiClient.get(`${base}/workspaces/${ws}/members`).then((r) => r.data.data as SocialMember[]),
  addMember: (ws: string, identifier: string, role: WorkspaceRole) =>
    apiClient.post(`${base}/workspaces/${ws}/members`, { identifier, role }).then((r) => r.data.data as SocialMember),
  updateMember: (ws: string, memberId: string, role: WorkspaceRole) =>
    apiClient.patch(`${base}/workspaces/${ws}/members/${memberId}`, { role }).then((r) => r.data.data),
  removeMember: (ws: string, memberId: string) =>
    apiClient.delete(`${base}/workspaces/${ws}/members/${memberId}`).then((r) => r.data),

  analytics: (ws: string, days = 30) =>
    apiClient.get(`${base}/workspaces/${ws}/analytics`, { params: { days } }).then((r) => r.data.data as SocialAnalytics),
};
