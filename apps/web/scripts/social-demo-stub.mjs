// Social Studio demo backend - LOCAL PREVIEW ONLY, not committed behaviour.
// Serves /api/admin/social/* from memory so the admin page is fully clickable
// before the API ships. Every other request proxies to the production API so
// normal sign-in keeps working. Do not use against real channels.
import http from 'node:http';
import { randomUUID } from 'node:crypto';

const PORT = 3099;
const UPSTREAM = 'https://engganyo.com/api';

const now = () => new Date().toISOString();
let seq = 0;
const id = () => `demo_${Date.now().toString(36)}_${(seq++).toString(36)}`;

const workspaces = new Map();
const members = new Map(); // wsId -> []
const accounts = new Map(); // wsId -> []
const posts = new Map(); // wsId -> []

function seed() {
  const ws = {
    id: 'ws_demo1',
    name: "Engganyo Team",
    color: '#4f7cff',
    ownerId: 'demo-owner',
    createdAt: now(),
    updatedAt: now(),
    _count: { accounts: 0, posts: 0, members: 1 },
  };
  workspaces.set(ws.id, ws);
  members.set(ws.id, [
    { id: 'm1', userId: 'demo-owner', role: 'OWNER', user: { id: 'demo-owner', username: 'jomstaid', displayName: 'Jomar', avatarUrl: null, email: 'engganyo@yahoo.com' } },
  ]);
  accounts.set(ws.id, [
    mkAccount(ws.id, 'TELEGRAM', '@Engganyo', 'Engganyo Channel', '@Engganyo', 'ACTIVE', ['chatId']),
    mkAccount(ws.id, 'DISCORD', 'announcements', 'Announcements', null, 'NEEDS_SETUP', []),
  ]);
  posts.set(ws.id, []);
  ws._count.accounts = 2;
}

function mkAccount(wsId, platform, externalId, displayName, username, status, credentialKeys) {
  return {
    id: id(), workspaceId: wsId, platform, externalId, displayName, username,
    avatarUrl: null, status, statusDetail: status === 'ACTIVE' ? null : 'Connected without credentials. Publishing is disabled until keys are added.',
    lastSyncAt: null, createdAt: now(), updatedAt: now(), postCount: 0,
    hasCredentials: credentialKeys.length > 0, credentialKeys,
  };
}

function counts(wsId) {
  const ws = workspaces.get(wsId);
  if (ws) ws._count = {
    accounts: (accounts.get(wsId) ?? []).length,
    posts: (posts.get(wsId) ?? []).length,
    members: (members.get(wsId) ?? []).length,
  };
}

const CORS = (req) => ({
  'Access-Control-Allow-Origin': req.headers.origin ?? 'http://localhost:3100',
  'Access-Control-Allow-Credentials': 'true',
  'Access-Control-Allow-Headers': 'authorization,content-type,x-admin-pin,x-admin-2fa',
  'Access-Control-Allow-Methods': 'GET,POST,PATCH,PUT,DELETE,OPTIONS',
});

function ok(res, data, req) {
  res.writeHead(200, { 'Content-Type': 'application/json', ...CORS(req ?? { headers: {} }) });
  res.end(JSON.stringify({ success: true, data, timestamp: now() }));
}
function fail(res, code, message, req) {
  res.writeHead(code, { 'Content-Type': 'application/json', ...CORS(req ?? { headers: {} }) });
  res.end(JSON.stringify({ statusCode: code, message }));
}

function route(req, res, path, body) {
  const m = (re) => path.match(re);
  // workspaces
  if (path === 'workspaces' && req.method === 'GET') {
    workspaces.forEach((_, k) => counts(k));
    return ok(res, [...workspaces.values()].map((w) => ({ ...w, members: members.get(w.id) })), req);
  }
  if (path === 'workspaces' && req.method === 'POST') {
    const ws = { id: id(), name: body.name, color: body.color ?? '#4f7cff', ownerId: 'demo-owner', createdAt: now(), updatedAt: now(), _count: { accounts: 0, posts: 0, members: 1 } };
    workspaces.set(ws.id, ws);
    members.set(ws.id, [{ id: id(), userId: 'demo-owner', role: 'OWNER', user: { id: 'demo-owner', username: 'you', displayName: 'You', avatarUrl: null, email: '' } }]);
    accounts.set(ws.id, []); posts.set(ws.id, []);
    return ok(res, ws, req);
  }
  let r = m(/^workspaces\/([^/]+)$/);
  if (r && req.method === 'PATCH') { Object.assign(workspaces.get(r[1]), body); return ok(res, workspaces.get(r[1]), req); }
  if (r && req.method === 'DELETE') { workspaces.delete(r[1]); return ok(res, { ok: true }, req); }
  // members
  r = m(/^workspaces\/([^/]+)\/members$/);
  if (r && req.method === 'GET') return ok(res, members.get(r[1]) ?? [], req);
  if (r && req.method === 'POST') {
    const mem = { id: id(), userId: body.userId, role: body.role ?? 'EDITOR', user: { id: body.userId, username: body.userId.slice(0, 8), displayName: body.userId.slice(0, 8), avatarUrl: null, email: '' } };
    members.get(r[1]).push(mem); counts(r[1]); return ok(res, mem, req);
  }
  r = m(/^workspaces\/([^/]+)\/members\/([^/]+)$/);
  if (r && req.method === 'PATCH') { const mem = members.get(r[1]).find((x) => x.id === r[2]); if (mem) mem.role = body.role; return ok(res, mem, req); }
  if (r && req.method === 'DELETE') { members.set(r[1], members.get(r[1]).filter((x) => x.id !== r[2])); counts(r[1]); return ok(res, { ok: true }, req); }
  // accounts
  r = m(/^workspaces\/([^/]+)\/accounts$/);
  if (r && req.method === 'GET') return ok(res, accounts.get(r[1]) ?? [], req);
  if (r && req.method === 'POST') {
    const keys = Object.keys(body.credentials ?? {});
    const acc = mkAccount(r[1], body.platform, body.externalId, body.displayName, body.username ?? null, keys.length ? 'ACTIVE' : 'NEEDS_SETUP', keys);
    accounts.get(r[1]).push(acc); counts(r[1]); return ok(res, acc, req);
  }
  r = m(/^accounts\/([^/]+)$/);
  if (r && req.method === 'DELETE') {
    for (const [wsId, list] of accounts) {
      const i = list.findIndex((a) => a.id === r[1]);
      if (i >= 0) { list.splice(i, 1); counts(wsId); }
    }
    return ok(res, { ok: true }, req);
  }
  if (r && req.method === 'PATCH') return ok(res, {}, req);
  // posts
  r = m(/^workspaces\/([^/]+)\/posts$/);
  if (r && req.method === 'GET') {
    const url = new URL(req.url, 'http://x');
    const status = url.searchParams.get('status');
    const from = url.searchParams.get('from'); const to = url.searchParams.get('to');
    let list = posts.get(r[1]) ?? [];
    if (status) list = list.filter((p) => p.status === status);
    if (from || to) list = list.filter((p) => {
      const at = p.scheduledAt ?? p.createdAt;
      return (!from || at >= from) && (!to || at <= to);
    });
    return ok(res, list, req);
  }
  if (r && req.method === 'POST') {
    const accts = (accounts.get(r[1]) ?? []).filter((a) => body.accountIds.includes(a.id));
    const post = {
      id: id(), workspaceId: r[1], text: body.text, mediaUrls: body.mediaUrls ?? [],
      labels: body.labels ?? [], status: body.status ?? (body.scheduledAt ? 'SCHEDULED' : 'DRAFT'),
      scheduledAt: body.scheduledAt ?? null, publishedAt: null, createdAt: now(),
      targets: accts.map((a) => ({ id: id(), postId: '', accountId: a.id, status: 'PENDING', platformPostId: null, error: null, publishedAt: null, account: a })),
    };
    post.targets.forEach((t) => (t.postId = post.id));
    posts.get(r[1]).push(post); counts(r[1]); return ok(res, post, req);
  }
  r = m(/^posts\/([^/]+)\/publish$/);
  if (r && req.method === 'POST') {
    const post = findPost(r[1]);
    if (!post) return fail(res, 404, 'Post not found', req);
    post.status = 'PUBLISHED'; post.publishedAt = now(); post.scheduledAt = now();
    post.targets.forEach((t) => {
      if (t.account.platform === 'DISCORD' && !t.account.hasCredentials) { t.status = 'FAILED'; t.error = 'Discord webhook missing on the account.'; }
      else if (!['TELEGRAM', 'DISCORD'].includes(t.account.platform)) { t.status = 'FAILED'; t.error = `Publishing to ${t.account.platform} is not configured yet.`; }
      else { t.status = 'PUBLISHED'; t.publishedAt = now(); t.platformPostId = `demo-${Math.floor(Math.random() * 1e6)}`; }
    });
    post.status = post.targets.some((t) => t.status === 'PUBLISHED') ? 'PUBLISHED' : 'FAILED';
    counts(post.workspaceId);
    return ok(res, post, req);
  }
  r = m(/^posts\/([^/]+)\/unschedule$/);
  if (r && req.method === 'POST') {
    const post = findPost(r[1]); post.status = 'DRAFT'; post.scheduledAt = null;
    return ok(res, post, req);
  }
  r = m(/^posts\/([^/]+)$/);
  if (r && req.method === 'DELETE') {
    for (const [wsId, list] of posts) {
      const i = list.findIndex((p) => p.id === r[1]);
      if (i >= 0) { list.splice(i, 1); counts(wsId); return ok(res, { ok: true }, req); }
    }
    return fail(res, 404, 'Post not found', req);
  }
  if (r && req.method === 'PATCH') { Object.assign(findPost(r[1]) ?? {}, body); return ok(res, findPost(r[1]), req); }
  // analytics
  r = m(/^workspaces\/([^/]+)\/analytics$/);
  if (r && req.method === 'GET') {
    const accts = accounts.get(r[1]) ?? [];
    const list = posts.get(r[1]) ?? [];
    const byStatus = {};
    const perPlatform = {};
    for (const p of list) {
      byStatus[p.status] = (byStatus[p.status] ?? 0) + 1;
      for (const t of p.targets) {
        const e = (perPlatform[t.account.platform] ??= { published: 0, failed: 0, pending: 0 });
        e[t.status === 'PUBLISHED' ? 'published' : t.status === 'FAILED' ? 'failed' : 'pending']++;
      }
    }
    return ok(res, {
      rangeDays: 30,
      accounts: accts.map((a, req) => ({ ...a, followers: a.platform === 'TELEGRAM' ? 4182 : null })),
      posts: { byStatus, publishedInRange: list.filter((p) => p.status === 'PUBLISHED').length },
      engagement: { views: 0, reactions: 0, comments: 0, shares: 0 },
      perPlatform,
    });
  }
  return fail(res, 404, `demo stub: no route ${req.method} ${path}`, req);
}

function findPost(pid) {
  for (const list of posts.values()) {
    const p = list.find((x) => x.id === pid);
    if (p) return p;
  }
  return null;
}

seed();

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, CORS(req));
    res.end();
    return;
  }
  const url = new URL(req.url, 'http://localhost');
  const rel = url.pathname.replace(/^\/api\/?/, '');
  // Keep the demo session alive: never 401, never ask for a PIN.
  if (rel === 'auth/admin-pin/status') {
    return ok(res, { hasPin: false }, req);
  }
  if (rel.startsWith('admin/social')) {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      let body = {};
      try { body = JSON.parse(Buffer.concat(chunks).toString() || '{}'); } catch { /* ignore */ }
      const path = rel.replace(/^admin\/social\/?/, '').replace(/\/$/, '');
      try {
        route(req, res, path || '', body);
      } catch (e) {
        fail(res, 500, String(e), req);
      }
    });
    return;
  }
  // proxy everything else to production
  try {
    const body = ['GET', 'HEAD'].includes(req.method) ? undefined : await new Promise((resolve) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => resolve(Buffer.concat(chunks)));
    });
    const headers = { ...req.headers };
    delete headers.host;
    delete headers['content-length'];
    const upstream = await fetch(`${UPSTREAM}${url.pathname.replace(/^\/api/, '')}${url.search}`, {
      method: req.method,
      headers,
      body,
      redirect: 'manual',
    });
    const buf = Buffer.from(await upstream.arrayBuffer());
    const out = { ...CORS(req) };
    upstream.headers.forEach((v, k) => {
      if (!['content-encoding', 'transfer-encoding', 'connection'].includes(k)) out[k] = v;
    });
    res.writeHead(upstream.status, out);
    res.end(buf);
  } catch (e) {
    fail(res, 502, `proxy error: ${e}`, req);
  }
});

server.listen(PORT, () => {
  console.log(`social demo stub on http://localhost:${PORT} (social -> memory, rest -> ${UPSTREAM})`);
});
