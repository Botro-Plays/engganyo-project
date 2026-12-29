// Social Studio LOCAL DEMO backend. Serves social/* (plus the admin PIN
// status probe) from memory so the admin page is fully clickable before the
// API ships; every other request proxies to the production API. Never deploys
// real data - preview tooling only.
import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'node:crypto';

const UPSTREAM = 'https://engganyo.com/api';

interface Ws {
  id: string; name: string; color: string; ownerId: string;
  createdAt: string; updatedAt: string;
  _count: { accounts: number; posts: number; members: number };
}
interface Mem { id: string; userId: string; role: string; user: Record<string, unknown> }
interface Acc {
  id: string; workspaceId: string; platform: string; accountType: string; externalId: string;
  displayName: string; username: string | null; avatarUrl: string | null;
  status: string; statusDetail: string | null; lastSyncAt: string | null;
  createdAt: string; updatedAt: string; postCount: number;
  hasCredentials: boolean; credentialKeys: string[];
}
interface Target {
  id: string; postId: string; accountId: string; status: string;
  platformPostId: string | null; error: string | null; publishedAt: string | null;
  account: Acc;
}
interface Post {
  id: string; workspaceId: string; text: string; mediaUrls: string[];
  labels: string[]; status: string; scheduledAt: string | null;
  publishedAt: string | null; createdAt: string; targets: Target[];
}

interface Store {
  workspaces: Map<string, Ws>;
  members: Map<string, Mem[]>;
  accounts: Map<string, Acc[]>;
  posts: Map<string, Post[]>;
  seq: number;
}

const g = globalThis as unknown as { __socialDemo?: Store };

function now() { return new Date().toISOString(); }
function id(store: Store) { return `demo_${Date.now().toString(36)}_${(store.seq++).toString(36)}${randomUUID().slice(0, 4)}`; }

function mkAccount(store: Store, wsId: string, platform: string, externalId: string,
  displayName: string, username: string | null, status: string, credentialKeys: string[]): Acc {
  return {
    id: id(store), workspaceId: wsId, platform, accountType: 'profile', externalId, displayName, username,
    avatarUrl: null, status,
    statusDetail: status === 'ACTIVE' ? null : 'Connected without credentials. Publishing is disabled until keys are added.',
    lastSyncAt: null, createdAt: now(), updatedAt: now(), postCount: 0,
    hasCredentials: credentialKeys.length > 0, credentialKeys,
  };
}

function store(): Store {
  if (!g.__socialDemo) {
    const s: Store = { workspaces: new Map(), members: new Map(), accounts: new Map(), posts: new Map(), seq: 0 };
    const ws: Ws = {
      id: 'ws_demo1', name: 'Engganyo Team', color: '#4f7cff', ownerId: 'demo-owner',
      createdAt: now(), updatedAt: now(), _count: { accounts: 2, posts: 0, members: 1 },
    };
    s.workspaces.set(ws.id, ws);
    s.members.set(ws.id, [
      { id: 'm1', userId: 'demo-owner', role: 'OWNER', user: { id: 'demo-owner', username: 'jomstaid', displayName: 'Jomar', avatarUrl: null, email: 'engganyo@yahoo.com' } },
    ]);
    s.accounts.set(ws.id, [
      mkAccount(s, ws.id, 'TELEGRAM', '@Engganyo', 'Engganyo Channel', '@Engganyo', 'ACTIVE', ['chatId']),
      mkAccount(s, ws.id, 'DISCORD', 'announcements', 'Announcements', null, 'NEEDS_SETUP', []),
    ]);
    s.posts.set(ws.id, []);
    g.__socialDemo = s;
  }
  return g.__socialDemo;
}

function counts(s: Store, wsId: string) {
  const ws = s.workspaces.get(wsId);
  if (!ws) return;
  ws._count = {
    accounts: s.accounts.get(wsId)?.length ?? 0,
    posts: s.posts.get(wsId)?.length ?? 0,
    members: s.members.get(wsId)?.length ?? 0,
  };
}

function ok(data: unknown) {
  return NextResponse.json({ success: true, data, timestamp: now() });
}
function fail(code: number, message: string) {
  return NextResponse.json({ statusCode: code, message }, { status: code });
}

function findPost(s: Store, pid: string): Post | null {
  for (const list of s.posts.values()) {
    const p = list.find((x) => x.id === pid);
    if (p) return p;
  }
  return null;
}

function socialRoute(s: Store, method: string, path: string, body: any, url: URL) {
  const m = (re: RegExp) => path.match(re);

  if (path === 'workspaces' && method === 'GET') {
    s.workspaces.forEach((_, k) => counts(s, k));
    return ok([...s.workspaces.values()].map((w) => ({ ...w, members: s.members.get(w.id) })));
  }
  if (path === 'workspaces' && method === 'POST') {
    const ws: Ws = {
      id: id(s), name: body.name, color: body.color ?? '#4f7cff', ownerId: 'demo-owner',
      createdAt: now(), updatedAt: now(), _count: { accounts: 0, posts: 0, members: 1 },
    };
    s.workspaces.set(ws.id, ws);
    s.members.set(ws.id, [{ id: id(s), userId: 'demo-owner', role: 'OWNER', user: { id: 'demo-owner', username: 'you', displayName: 'You', avatarUrl: null, email: '' } }]);
    s.accounts.set(ws.id, []);
    s.posts.set(ws.id, []);
    return ok(ws);
  }
  let r = m(/^workspaces\/([^/]+)$/);
  if (r && method === 'PATCH') { Object.assign(s.workspaces.get(r[1]) ?? {}, body); return ok(s.workspaces.get(r[1])); }
  if (r && method === 'DELETE') { s.workspaces.delete(r[1]); return ok({ ok: true }); }

  r = m(/^workspaces\/([^/]+)\/members$/);
  if (r && method === 'GET') return ok(s.members.get(r[1]) ?? []);
  if (r && method === 'POST') {
    const ident = String(body.identifier ?? body.userId ?? '').replace(/^@/, '');
    const uname = ident.includes('@') ? ident.split('@')[0] : ident;
    const mem = { id: id(s), userId: `u_${uname}`, role: body.role ?? 'EDITOR', user: { id: `u_${uname}`, username: uname, displayName: uname, avatarUrl: null, email: ident.includes('@') ? ident : '' } };
    s.members.get(r[1])?.push(mem); counts(s, r[1]); return ok(mem);
  }
  r = m(/^workspaces\/([^/]+)\/members\/([^/]+)$/);
  if (r && method === 'PATCH') {
    const mem = s.members.get(r[1])?.find((x) => x.id === r![2]);
    if (mem) mem.role = body.role;
    return ok(mem);
  }
  if (r && method === 'DELETE') {
    s.members.set(r[1], (s.members.get(r[1]) ?? []).filter((x) => x.id !== r![2]));
    counts(s, r[1]);
    return ok({ ok: true });
  }

  if (path === 'oauth/capabilities' && method === 'GET') {
    const platforms = ['FACEBOOK','INSTAGRAM','TWITTER','TIKTOK','YOUTUBE','TELEGRAM','DISCORD','TWITCH','SPOTIFY','GOOGLE','TRUSTPILOT'].map((platform) => ({
      platform,
      types: ({
        'FACEBOOK': [{ id: 'page', label: 'Page' }, { id: 'group', label: 'Group' }, { id: 'profile', label: 'Profile', hint: 'via reminders' }, { id: 'location', label: 'Location' }],
        'INSTAGRAM': [{ id: 'business', label: 'Business or Creator' }, { id: 'personal', label: 'Personal', hint: 'via reminders' }],
        'TELEGRAM': [{ id: 'channel', label: 'Channel' }, { id: 'group', label: 'Group' }],
        'TWITTER': [{ id: 'profile', label: 'Profile' }],
        'TIKTOK': [{ id: 'profile', label: 'Profile' }],
        'YOUTUBE': [{ id: 'channel', label: 'Channel' }],
        'TWITCH': [{ id: 'channel', label: 'Channel' }],
        'SPOTIFY': [{ id: 'profile', label: 'Profile' }],
        'GOOGLE': [{ id: 'location', label: 'Business Location' }],
      } as Record<string, Array<{id: string; label: string; hint?: string}>>)[platform] ?? [],
      manual: platform === 'TELEGRAM'
        ? { note: 'Add @EngganyoBot as an admin of your channel or group using the buttons below, then pick it from the list. Posts go out through the bot.', credKey: 'chatId', credLabel: 'Channel or chat id', credPlaceholder: '-1001234567890 or @yourchannel' }
        : platform === 'DISCORD'
          ? { note: 'In Discord: channel settings, Integrations, Webhooks, New Webhook, Copy Webhook URL. Paste it here.', credKey: 'webhookUrl', credLabel: 'Webhook URL', credPlaceholder: 'https://discord.com/api/webhooks/...' }
          : null,
      oauthConfigured: !['TELEGRAM', 'DISCORD', 'TRUSTPILOT', 'SPOTIFY'].includes(platform),
      customApp: false,
    }));
    return ok({ platforms, redirectUri: 'https://engganyo.com/api/social/oauth/callback' });
  }
  r = m(/^workspaces\/([^/]+)\/apps\/([A-Z]+)$/);
  if (r && (method === 'PUT' || method === 'DELETE')) return ok({ ok: true });

  r = m(/^workspaces\/([^/]+)\/oauth\/([A-Z]+)\/([a-z_]+)$/);
  if (r && method === 'GET') {
    // Demo: pretend the provider redirected back with a code.
    const authUrl = `/api/socialstub/social/oauth/callback?code=demo&ws=${r[1]}&platform=${r[2]}&type=${r[3]}`;
    return ok({ configured: true, authUrl });
  }

  r = m(/^oauth\/callback$/);
  if (r && method === 'GET') {
    const ws = url.searchParams.get('ws') ?? 'ws_demo1';
    const platform = url.searchParams.get('platform') ?? 'FACEBOOK';
    const type = url.searchParams.get('type') ?? 'profile';
    const demoNames: Record<string, [string, string]> = {
      FACEBOOK: ['Engganyo Page', 'engganyo.page'],
      INSTAGRAM: ['engganyo', 'engganyo'],
      TWITTER: ['engganyo', '@engganyo'],
      TIKTOK: ['engganyo', '@engganyo'],
      YOUTUBE: ['Engganyo', '@Engganyo'],
      TWITCH: ['engganyo', 'engganyo'],
      SPOTIFY: ['Engganyo', 'engganyo'],
      GOOGLE: ['Engganyo Main St', 'engganyo'],
    };
    const [name, uname] = demoNames[platform] ?? ['Demo Account', 'demo'];
    const acc = mkAccount(s, ws, platform, `oauth_${platform.toLowerCase()}_1`, name, uname, 'ACTIVE', ['accessToken']);
    acc.accountType = type;
    s.accounts.get(ws)?.push(acc);
    counts(s, ws);
    return NextResponse.redirect(new URL(`/socials?connected=${platform}&count=1`, url.origin));
  }

  r = m(/^workspaces\/([^/]+)\/telegram\/session$/);
  if (r && method === 'GET') {
    return ok({ linked: true, telegramUsername: 'demo_user', telegramUserId: '1001', bot: 'EngganyoBot' });
  }
  if (r && method === 'POST') {
    return ok({ linked: true, telegramUsername: 'demo_user', bot: 'EngganyoBot' });
  }

  r = m(/^workspaces\/([^/]+)\/telegram\/chats$/);
  if (r && method === 'GET') {
    return ok({ linked: true, commandId: 'stub-tg-chats', status: 'PENDING' });
  }

  r = m(/^workspaces\/([^/]+)\/telegram\/chats\/([^/]+)$/);
  if (r && method === 'GET') {
    return ok({
      status: 'DONE',
      chats: [
        { chatId: '-1001234567890', title: 'Engganyo Community', type: 'group', memberCount: 4182 },
        { chatId: '-1001234567891', title: 'Engganyo Announcements', type: 'channel', memberCount: 1240 },
      ],
    });
  }

  r = m(/^workspaces\/([^/]+)\/accounts$/);
  if (r && method === 'GET') return ok(s.accounts.get(r[1]) ?? []);
  if (r && method === 'POST') {
    const keys = Object.keys(body.credentials ?? {});
    const acc = mkAccount(s, r[1], body.platform, body.externalId, body.displayName, body.username ?? null, keys.length ? 'ACTIVE' : 'NEEDS_SETUP', keys);
    if (body.accountType) acc.accountType = body.accountType;
    s.accounts.get(r[1])?.push(acc); counts(s, r[1]); return ok(acc);
  }
  r = m(/^accounts\/([^/]+)$/);
  if (r && method === 'DELETE') {
    for (const [wsId, list] of s.accounts) {
      const i = list.findIndex((a) => a.id === r![1]);
      if (i >= 0) { list.splice(i, 1); counts(s, wsId); }
    }
    return ok({ ok: true });
  }
  if (r && method === 'PATCH') return ok({});

  r = m(/^workspaces\/([^/]+)\/posts$/);
  if (r && method === 'GET') {
    const status = url.searchParams.get('status');
    const from = url.searchParams.get('from');
    const to = url.searchParams.get('to');
    let list = s.posts.get(r[1]) ?? [];
    if (status) list = list.filter((p) => p.status === status);
    if (from || to) {
      list = list.filter((p) => {
        const at = p.scheduledAt ?? p.createdAt;
        return (!from || at >= from) && (!to || at <= to);
      });
    }
    return ok(list);
  }
  if (r && method === 'POST') {
    const accts = (s.accounts.get(r[1]) ?? []).filter((a) => body.accountIds?.includes(a.id));
    const post: Post = {
      id: id(s), workspaceId: r[1], text: body.text, mediaUrls: body.mediaUrls ?? [],
      labels: body.labels ?? [], status: body.status ?? (body.scheduledAt ? 'SCHEDULED' : 'DRAFT'),
      scheduledAt: body.scheduledAt ?? null, publishedAt: null, createdAt: now(),
      targets: accts.map((a) => ({ id: id(s), postId: '', accountId: a.id, status: 'PENDING', platformPostId: null, error: null, publishedAt: null, account: a })),
    };
    post.targets.forEach((t) => (t.postId = post.id));
    s.posts.get(r[1])?.push(post); counts(s, r[1]); return ok(post);
  }
  r = m(/^posts\/([^/]+)\/publish$/);
  if (r && method === 'POST') {
    const post = findPost(s, r[1]);
    if (!post) return fail(404, 'Post not found');
    post.scheduledAt = now(); post.publishedAt = now();
    for (const t of post.targets) {
      if (t.account.platform === 'DISCORD' && !t.account.hasCredentials) {
        t.status = 'FAILED'; t.error = 'Discord webhook missing on the account.';
      } else if (!['TELEGRAM', 'DISCORD'].includes(t.account.platform)) {
        t.status = 'FAILED'; t.error = `Publishing to ${t.account.platform} is not configured yet.`;
      } else {
        t.status = 'PUBLISHED'; t.publishedAt = now(); t.platformPostId = `demo-${Math.floor(Math.random() * 1e6)}`;
      }
    }
    post.status = post.targets.some((t) => t.status === 'PUBLISHED') ? 'PUBLISHED' : 'FAILED';
    counts(s, post.workspaceId);
    return ok(post);
  }
  r = m(/^posts\/([^/]+)\/unschedule$/);
  if (r && method === 'POST') {
    const post = findPost(s, r[1]);
    if (!post) return fail(404, 'Post not found');
    post.status = 'DRAFT'; post.scheduledAt = null;
    return ok(post);
  }
  r = m(/^posts\/([^/]+)$/);
  if (r && method === 'DELETE') {
    for (const [wsId, list] of s.posts) {
      const i = list.findIndex((p) => p.id === r![1]);
      if (i >= 0) { list.splice(i, 1); counts(s, wsId); return ok({ ok: true }); }
    }
    return fail(404, 'Post not found');
  }
  if (r && method === 'PATCH') {
    const post = findPost(s, r[1]);
    if (!post) return fail(404, 'Post not found');
    const { accountIds, ...rest } = body as { accountIds?: string[] } & Record<string, unknown>;
    if (accountIds) {
      const accts = s.accounts.get(post.workspaceId) ?? [];
      post.targets = post.targets.filter((t: { accountId: string; status: string }) => t.status !== 'PENDING' || accountIds.includes(t.accountId));
      const keep = new Set(post.targets.map((t: { accountId: string }) => t.accountId));
      for (const aid of accountIds) {
        if (keep.has(aid)) continue;
        const acct = accts.find((a: { id: string }) => a.id === aid);
        if (!acct) continue;
        post.targets.push({ id: crypto.randomUUID(), postId: post.id, accountId: aid, status: 'PENDING', platformPostId: null, error: null, publishedAt: null, account: acct });
      }
    }
    if (rest.scheduledAt !== undefined && rest.scheduledAt !== null) rest.status = 'SCHEDULED';
    if (rest.scheduledAt === null) rest.status = 'DRAFT';
    Object.assign(post, rest);
    return ok(post);
  }

  r = m(/^workspaces\/([^/]+)\/analytics$/);
  if (r && method === 'GET') {
    const accts = s.accounts.get(r[1]) ?? [];
    const list = s.posts.get(r[1]) ?? [];
    const byStatus: Record<string, number> = {};
    const perPlatform: Record<string, { published: number; failed: number; pending: number }> = {};
    for (const p of list) {
      byStatus[p.status] = (byStatus[p.status] ?? 0) + 1;
      for (const t of p.targets) {
        const e = (perPlatform[t.account.platform] ??= { published: 0, failed: 0, pending: 0 });
        e[t.status === 'PUBLISHED' ? 'published' : t.status === 'FAILED' ? 'failed' : 'pending'] += 1;
      }
    }
    return ok({
      rangeDays: 30,
      accounts: accts.map((a) => ({ ...a, followers: a.platform === 'TELEGRAM' ? 4182 : null })),
      posts: { byStatus, publishedInRange: list.filter((p) => p.status === 'PUBLISHED').length },
      engagement: { views: 0, reactions: 0, comments: 0, shares: 0 },
      perPlatform,
    });
  }

  return fail(404, `demo stub: no route ${method} ${path}`);
}

async function handler(req: NextRequest, ctx: { params: Promise<{ path?: string[] }> }) {
  const { path = [] } = await ctx.params;
  const joined = path.join('/');
  const url = new URL(req.url);

  if (joined === 'auth/admin-pin/status') return ok({ hasPin: false });
  if (joined === 'auth/refresh') return ok({ accessToken: 'demo-token' });
  if (joined === 'auth/me') {
    return ok({
      id: 'demo-owner', email: 'engganyo@yahoo.com', username: 'jomstaid',
      displayName: 'Jomar', avatarUrl: null, role: 'SUPER_ADMIN', status: 'ACTIVE',
      creditBalance: 0, xp: 0, level: 1, vp: 0, vipTier: null, currentStreak: 0,
      reputationScore: 0, referralCode: null, twoFactorEnabled: true,
    });
  }

  if (joined.startsWith('social')) {
    const rel = joined.slice('social'.length).replace(/^\//, '').replace(/\/$/, '');
    const body = req.method === 'GET' || req.method === 'HEAD' ? {} : await req.json().catch(() => ({}));
    try {
      return socialRoute(store(), req.method, rel, body, url);
    } catch (e) {
      return fail(500, String(e));
    }
  }

  // proxy everything else to production
  try {
    const headers = new Headers(req.headers);
    headers.delete('host');
    headers.delete('content-length');
    const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await req.arrayBuffer();
    const upstream = await fetch(`${UPSTREAM}/${joined}${url.search}`, {
      method: req.method, headers, body: body && body.byteLength ? body : undefined, redirect: 'manual',
    });
    const buf = await upstream.arrayBuffer();
    const out = new Headers(upstream.headers);
    out.delete('content-encoding');
    out.delete('transfer-encoding');
    out.delete('set-cookie'); // prod-domain cookies are useless on localhost anyway
    return new NextResponse(buf, { status: upstream.status, headers: out });
  } catch (e) {
    return fail(502, `proxy error: ${e}`);
  }
}

export const GET = handler;
export const POST = handler;
export const PATCH = handler;
export const PUT = handler;
export const DELETE = handler;
