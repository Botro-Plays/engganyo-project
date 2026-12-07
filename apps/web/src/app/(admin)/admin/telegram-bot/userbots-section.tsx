'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  CheckCircle2,
  KeyRound,
  Loader2,
  Phone,
  Plus,
  RefreshCw,
  ShieldAlert,
  Smartphone,
  Trash2,
  UserCog,
} from 'lucide-react';
import { apiClient, getApiErrorMessage } from '@/lib/api';

type CommandStatus = 'PENDING' | 'CLAIMED' | 'DONE' | 'FAILED' | 'DEAD';

interface BotCommand {
  id: string;
  status: CommandStatus;
  result: any;
  error: string | null;
}

interface UserbotAccount {
  accountId: number;
  label: string;
  phone: string;
  userId: number | null;
  username: string;
  firstName: string;
  status: string;
  proxy?: string;
}

interface UserbotDefaults {
  name: string;
  about: string;
  description: string;
  username: string;
  logoReady: boolean;
}

interface ProxyEntry {
  type: string;
  host: string;
  port: number;
  user?: string | null;
}

interface ProxyProbe {
  ok: boolean;
  latencyMs?: number;
  proxy: string;
  error?: string;
}

async function runBotCommand(
  type: string,
  params: Record<string, unknown> = {},
): Promise<{ result: any; error: string | null }> {
  const res = await apiClient.post(
    'admin/telegram-bot/commands',
    { type, params, requestKey: crypto.randomUUID() },
    { skipRetry: true },
  );
  let command = (res.data.data as { command: BotCommand }).command;
  for (let i = 0; i < 90; i++) {
    if (['DONE', 'FAILED', 'DEAD'].includes(command.status)) {
      return { result: command.result, error: command.error };
    }
    await new Promise((r) => setTimeout(r, 1400));
    const poll = await apiClient.get(`admin/telegram-bot/commands/${command.id}`);
    command = (poll.data.data as { command: BotCommand }).command;
  }
  return { result: null, error: 'Command timed out' };
}

const inputCls =
  'min-h-10 w-full rounded-lg border border-surface-border bg-surface-hover px-3 py-2 text-sm text-sc-text placeholder:text-sc-dim focus:outline-none focus:ring-2 focus:ring-brand-500';
const btnCls =
  'inline-flex items-center gap-2 rounded-lg bg-brand-500 px-3.5 py-2 text-sm font-medium text-white transition hover:bg-brand-400 disabled:opacity-50';
const ghostBtnCls =
  'inline-flex items-center gap-1.5 rounded-lg border border-surface-border px-2.5 py-1.5 text-xs text-sc-muted transition hover:bg-surface-hover hover:text-sc-text disabled:opacity-50';

export function UserbotsSection() {
  const [accounts, setAccounts] = useState<UserbotAccount[]>([]);
  const [defaults, setDefaults] = useState<UserbotDefaults | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [health, setHealth] = useState<Record<number, { status: string; restricted: boolean; detail?: string }>>({});

  // add-account wizard state
  const [apiId, setApiId] = useState('');
  const [apiHash, setApiHash] = useState('');
  const [phone, setPhone] = useState('');
  const [proxyType, setProxyType] = useState('socks5');
  const [proxyHost, setProxyHost] = useState('');
  const [proxyPort, setProxyPort] = useState('');
  const [proxyUser, setProxyUser] = useState('');
  const [proxyPass, setProxyPass] = useState('');
  const [proxyNote, setProxyNote] = useState<string | null>(null);
  const [autoProxy, setAutoProxy] = useState(true);
  const [manualProxy, setManualProxy] = useState(false);
  const [pool, setPool] = useState<ProxyEntry[]>([]);
  const [probeResults, setProbeResults] = useState<Record<string, ProxyProbe>>({});
  const [newProxy, setNewProxy] = useState('');
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [needPassword, setNeedPassword] = useState(false);
  const [password, setPassword] = useState('');

  const mounted = useRef(true);
  useEffect(() => () => void (mounted.current = false), []);

  const run = useCallback(
    async (type: string, params: Record<string, unknown> = {}) => {
      setBusy(true);
      setError(null);
      try {
        const out = await runBotCommand(type, params);
        if (out.error) throw new Error(out.error);
        return out.result;
      } catch (e) {
        setError(getApiErrorMessage(e));
        return null;
      } finally {
        if (mounted.current) setBusy(false);
      }
    },
    [],
  );

  const refresh = useCallback(async () => {
    const res = await run('USERBOT_LIST');
    if (res) {
      setAccounts(res.accounts ?? []);
      setDefaults(res.defaults ?? null);
    }
    const dres = await run('USERBOT_DEFAULTS_GET');
    if (dres?.defaults) setDefaults(dres.defaults);
    const pres = await run('USERBOT_PROXIES_GET');
    if (pres?.proxies) setPool(pres.proxies);
  }, [run]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const saveDefaults = async () => {
    if (!defaults) return;
    const res = await run('USERBOT_DEFAULTS_SET', { ...defaults });
    if (res?.defaults) setDefaults(res.defaults);
    setNotice('Defaults saved.');
  };

  const proxyParams = () =>
    manualProxy && proxyHost.trim()
      ? {
          proxyType,
          proxyHost: proxyHost.trim(),
          proxyPort: Number(proxyPort),
          proxyUser: proxyUser.trim() || undefined,
          proxyPass: proxyPass || undefined,
        }
      : {};

  const startLogin = async (force = false) => {
    const res = await run('USERBOT_START_LOGIN', {
      apiId: Number(apiId),
      apiHash,
      phone,
      ...proxyParams(),
      autoProxy: autoProxy && !manualProxy,
      ...(force ? { force: true } : {}),
    });
    if (res?.pendingId) {
      setPendingId(res.pendingId);
      setNeedPassword(false);
      setCode('');
      setNotice(
        res.proxy
          ? `Code sent via ${res.proxy} - check Telegram on that phone.`
          : 'Code sent - check Telegram on that phone.',
      );
    }
  };

  const testProxy = async () => {
    setProxyNote(null);
    const res = await run('USERBOT_PROXY_TEST', proxyParams());
    if (res) {
      setProxyNote(
        res.ok
          ? `Proxy works - Telegram reachable in ${res.latencyMs}ms.`
          : `Proxy failed: ${res.error}`,
      );
    }
  };

  const testAllProxies = async () => {
    setProxyNote('Probing every proxy in the pool...');
    const res = await run('USERBOT_PROXY_TEST', { all: true });
    if (res?.results) {
      const next: Record<string, ProxyProbe> = {};
      for (const r of res.results) next[r.proxy] = r;
      setProbeResults(next);
      const live = res.results.filter((r: ProxyProbe) => r.ok).length;
      setProxyNote(`${live}/${res.results.length} pool proxies reach Telegram.`);
    }
  };

  const savePool = async (entries: ProxyEntry[]) => {
    const res = await run('USERBOT_PROXIES_SET', { proxies: entries });
    if (res?.proxies) setPool(res.proxies);
  };

  const addProxy = async () => {
    const m = newProxy.trim().match(/^(?:(socks5|socks4|http):\/\/)?([^:\s]+):(\d{1,5})$/i);
    if (!m) {
      setProxyNote('Use host:port or type://host:port, e.g. http://180.191.16.9:8085');
      return;
    }
    await savePool([...pool, { type: (m[1] || 'http').toLowerCase(), host: m[2], port: Number(m[3]) }]);
    setNewProxy('');
  };

  const removeProxy = async (entry: ProxyEntry) =>
    savePool(pool.filter((p) => !(p.host === entry.host && p.port === entry.port && p.type === entry.type)));

  const submitCode = async () => {
    const res = await run('USERBOT_SUBMIT_CODE', { pendingId, code });
    if (res?.needsPassword) {
      setNeedPassword(true);
      setNotice('This account has two-step verification - enter its password.');
      return;
    }
    if (res?.connected) {
      setNotice(`Connected as ${res.account?.firstName || 'Engganyo Helper'} (@${res.account?.username || res.account?.userId}). Profile applied.`);
      resetWizard();
      await refresh();
    }
  };

  const submitPassword = async () => {
    const res = await run('USERBOT_SUBMIT_PASSWORD', { pendingId, password });
    if (res?.connected) {
      setNotice(`Connected as ${res.account?.firstName || 'Engganyo Helper'}. Profile applied.`);
      resetWizard();
      await refresh();
    }
  };

  const resetWizard = () => {
    setPendingId(null);
    setCode('');
    setPassword('');
    setNeedPassword(false);
    setApiId('');
    setApiHash('');
    setPhone('');
  };

  const syncProfile = async (accountId: number) => {
    const res = await run('USERBOT_SYNC_PROFILE', { accountId });
    if (res) setNotice('Profile applied to the account.');
  };

  const checkHealth = async (accountId?: number) => {
    const res = await run('USERBOT_HEALTH', accountId ? { accountId } : {});
    if (res?.checks) {
      const next = { ...health };
      for (const c of res.checks) {
        next[c.accountId] = {
          status: c.status,
          restricted: !!c.restricted,
          detail: c.detail || (c.restrictionReasons?.[0]?.text ?? ''),
        };
      }
      setHealth(next);
      const bad = res.checks.find((c: any) => c.status !== 'ok');
      setNotice(
        bad
          ? `Attention: account ${bad.accountId} is ${bad.status}${bad.detail ? ` (${bad.detail})` : ''}.`
          : 'All accounts healthy.',
      );
      await refresh();
    }
  };

  const removeAccount = async (accountId: number) => {
    const res = await run('USERBOT_REMOVE', { accountId, logout: false });
    if (res) {
      setNotice('Account removed.');
      await refresh();
    }
  };

  return (
    <div className="space-y-5">
      <section className="card-glass rounded-xl border border-surface-border p-5">
        <div className="mb-1 flex items-center gap-2">
          <Smartphone className="h-5 w-5 text-brand-400" />
          <h2 className="text-lg font-semibold text-sc-text">Engganyo Helper accounts</h2>
        </div>
        <p className="mb-4 text-sm text-sc-muted">
          Regular Telegram accounts that lift Bot API limits: a real member list for Tag Everyone and
          full history wipes including messages older than 48 hours. Sessions stay logged in across
          restarts. Helpers never message anyone on their own, so the account stays safe.
        </p>
        {error && (
          <div className="mb-3 flex items-center gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-300">
            <ShieldAlert className="h-4 w-4" /> {error}
          </div>
        )}
        {notice && (
          <div className="mb-3 flex items-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-300">
            <CheckCircle2 className="h-4 w-4" /> {notice}
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <button className={ghostBtnCls} onClick={() => void refresh()} disabled={busy}>
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </button>
          <button
            className={ghostBtnCls}
            onClick={() => void checkHealth()}
            disabled={busy || accounts.length === 0}
            title="Probe every account: connected, banned, restricted"
          >
            <Activity className="h-3.5 w-3.5" /> Check all health
          </button>
        </div>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-surface-border text-xs uppercase tracking-wide text-sc-muted">
                <th className="py-2 pr-4">Account</th>
                <th className="py-2 pr-4">Phone</th>
                <th className="py-2 pr-4">Status</th>
                <th className="py-2 pr-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {accounts.map((a) => (
                <tr key={a.accountId} className="border-b border-surface-border/60">
                  <td className="py-2.5 pr-4 font-medium text-sc-text">
                    {a.firstName || 'Helper'}{' '}
                    <span className="text-sc-muted">{a.username ? `@${a.username}` : `#${a.userId ?? a.accountId}`}</span>
                  </td>
                  <td className="py-2.5 pr-4 text-sc-muted">
                    {a.phone}
                    {a.proxy && <span className="ml-2 text-xs text-sc-dim">{a.proxy}</span>}
                  </td>
                  <td className="py-2.5 pr-4">
                    <span
                      className={
                        (health[a.accountId]?.status ?? a.status) === 'ok' ||
                        a.status === 'active'
                          ? 'text-emerald-400'
                          : 'text-red-400'
                      }
                    >
                      {health[a.accountId]?.status ?? a.status}
                    </span>
                    {health[a.accountId]?.restricted && (
                      <span className="ml-2 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-300">
                        restricted
                      </span>
                    )}
                    {health[a.accountId]?.detail && (
                      <span className="ml-2 text-xs text-sc-muted">{health[a.accountId]?.detail}</span>
                    )}
                  </td>
                  <td className="py-2.5 pr-4">
                    <div className="flex justify-end gap-2">
                      <button
                        className={ghostBtnCls}
                        disabled={busy}
                        onClick={() => void checkHealth(a.accountId)}
                        title="Check if this account is alive, banned or restricted"
                      >
                        <Activity className="h-3.5 w-3.5" /> Check
                      </button>
                      <button
                        className={ghostBtnCls}
                        disabled={busy}
                        onClick={() => void syncProfile(a.accountId)}
                        title="Apply name, bio and logo now"
                      >
                        <UserCog className="h-3.5 w-3.5" /> Sync profile
                      </button>
                      <button
                        className={ghostBtnCls}
                        disabled={busy}
                        onClick={() => void removeAccount(a.accountId)}
                        title="Remove account (session stays valid until revoked)"
                      >
                        <Trash2 className="h-3.5 w-3.5" /> Remove
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {accounts.length === 0 && (
                <tr>
                  <td colSpan={4} className="py-4 text-center text-sc-muted">
                    No helper accounts yet. Add one below.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card-glass rounded-xl border border-surface-border p-5">
        <div className="mb-3 flex items-center gap-2">
          <Plus className="h-5 w-5 text-brand-400" />
          <h3 className="text-base font-semibold text-sc-text">Add an account</h3>
        </div>
        {!pendingId ? (
          <div className="grid gap-3 sm:grid-cols-3">
            <input className={inputCls} placeholder="API ID (my.telegram.org)" value={apiId}
              onChange={(e) => setApiId(e.target.value)} inputMode="numeric" />
            <input className={inputCls} placeholder="API hash" value={apiHash} type="password"
              onChange={(e) => setApiHash(e.target.value)} />
            <input className={inputCls} placeholder="Phone (+1234567890)" value={phone}
              onChange={(e) => setPhone(e.target.value)} />
            <div className="sm:col-span-3 rounded-lg border border-surface-border p-3">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <label className="flex items-center gap-2 text-xs font-medium text-sc-muted">
                  <input type="checkbox" checked={autoProxy && !manualProxy}
                    onChange={(e) => setAutoProxy(e.target.checked)}
                    className="h-3.5 w-3.5 accent-brand-500" />
                  Auto-rotate through the proxy pool (recommended - the login picks a live PH proxy)
                </label>
                <button className={ghostBtnCls} onClick={() => setManualProxy(!manualProxy)}>
                  {manualProxy ? 'Hide manual proxy' : 'Manual proxy instead'}
                </button>
              </div>
              {manualProxy && (
                <div className="grid gap-2 sm:grid-cols-5">
                  <select className={inputCls} value={proxyType}
                    onChange={(e) => setProxyType(e.target.value)}>
                    <option value="socks5">SOCKS5</option>
                    <option value="socks4">SOCKS4</option>
                    <option value="http">HTTP</option>
                  </select>
                  <input className={inputCls + ' sm:col-span-2'} placeholder="Proxy host"
                    value={proxyHost} onChange={(e) => setProxyHost(e.target.value)} />
                  <input className={inputCls} placeholder="Port" value={proxyPort} inputMode="numeric"
                    onChange={(e) => setProxyPort(e.target.value)} />
                  <input className={inputCls} placeholder="User (optional)" value={proxyUser}
                    onChange={(e) => setProxyUser(e.target.value)} />
                  <input className={inputCls + ' sm:col-span-4 sm:col-start-1'} type="password"
                    placeholder="Proxy password (optional)" value={proxyPass}
                    onChange={(e) => setProxyPass(e.target.value)} />
                  <button className={ghostBtnCls} disabled={busy || !proxyHost || !proxyPort}
                    onClick={() => void testProxy()}>
                    Test proxy
                  </button>
                </div>
              )}
              {proxyNote && <p className="mt-2 text-xs text-sc-muted">{proxyNote}</p>}
            </div>
            <div className="sm:col-span-3">
              <button className={btnCls} disabled={busy || !apiId || !apiHash || !phone}
                onClick={() => void startLogin()}>
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Phone className="h-4 w-4" />}
                Send login code
              </button>
              <p className="mt-2 text-xs text-sc-muted">
                Phone in full international format (+15551234567). The login code is delivered inside
                the Telegram app on that phone (from the official Telegram service chat), not by SMS.
                API ID and hash come from my.telegram.org, API development tools.
              </p>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            {!needPassword ? (
              <div className="flex flex-wrap items-end gap-3">
                <input className={inputCls + ' max-w-xs'} placeholder="Login code from Telegram"
                  value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" />
                <button className={btnCls} disabled={busy || !code} onClick={() => void submitCode()}>
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
                  Verify code
                </button>
                <button className={ghostBtnCls} disabled={busy}
                  onClick={() => void startLogin(true)}
                  title="The old code is abandoned and Telegram sends a fresh one">
                  Send a new code
                </button>
              </div>
            ) : (
              <div className="flex flex-wrap items-end gap-3">
                <input className={inputCls + ' max-w-xs'} type="password"
                  placeholder="Two-step verification password" value={password}
                  onChange={(e) => setPassword(e.target.value)} />
                <button className={btnCls} disabled={busy || !password} onClick={() => void submitPassword()}>
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
                  Sign in
                </button>
              </div>
            )}
            <button className={ghostBtnCls} onClick={resetWizard} disabled={busy}>
              Cancel
            </button>
          </div>
        )}
      </section>

      <section className="card-glass rounded-xl border border-surface-border p-5">
        <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-semibold text-sc-text">Proxy pool</h3>
          <button className={ghostBtnCls} disabled={busy || pool.length === 0}
            onClick={() => void testAllProxies()}>
            <Activity className="h-3.5 w-3.5" /> Test all
          </button>
        </div>
        <p className="mb-3 text-xs text-sc-muted">
          The login auto-rotates through these (Philippines proxies keep a +63 session looking local,
          which reduces Telegram revoking fresh helper sessions). Dead entries are skipped
          automatically. Add more as <code>host:port</code> or <code>type://host:port</code>.
        </p>
        <div className="mb-3 flex gap-2">
          <input className={inputCls + ' max-w-sm'} placeholder="http://host:port"
            value={newProxy} onChange={(e) => setNewProxy(e.target.value)} />
          <button className={btnCls} disabled={busy || !newProxy.trim()}
            onClick={() => void addProxy()}>
            <Plus className="h-4 w-4" /> Add
          </button>
        </div>
        <div className="max-h-56 overflow-y-auto">
          <table className="w-full text-left text-sm">
            <tbody>
              {pool.map((p) => {
                const label = `${p.type}://${p.host}:${p.port}`;
                const probe = probeResults[label];
                return (
                  <tr key={label} className="border-b border-surface-border/60">
                    <td className="py-1.5 pr-4 font-mono text-xs text-sc-text">{label}</td>
                    <td className="py-1.5 pr-4">
                      {probe && (
                        <span className={probe.ok ? 'text-emerald-400' : 'text-red-400'}>
                          {probe.ok ? `live ${probe.latencyMs}ms` : 'dead'}
                        </span>
                      )}
                    </td>
                    <td className="py-1.5 text-right">
                      <button className={ghostBtnCls} disabled={busy}
                        onClick={() => void removeProxy(p)}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                );
              })}
              {pool.length === 0 && (
                <tr><td className="py-3 text-center text-sc-muted">Pool empty - logins go direct.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {defaults && (
        <section className="card-glass rounded-xl border border-surface-border p-5">
          <h3 className="mb-3 text-base font-semibold text-sc-text">Profile defaults</h3>
          <p className="mb-4 text-xs text-sc-muted">
            Applied automatically when an account connects, or on demand via Sync profile. The bio
            accepts a {'{bot}'} placeholder for the main bot username. The Engganyo Helper logo is
            uploaded automatically.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1 block text-xs text-sc-muted">Display name</span>
              <input className={inputCls} value={defaults.name}
                onChange={(e) => setDefaults({ ...defaults, name: e.target.value })} />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs text-sc-muted">Public @username (optional)</span>
              <input className={inputCls} value={defaults.username}
                onChange={(e) => setDefaults({ ...defaults, username: e.target.value })} />
            </label>
            <label className="block sm:col-span-2">
              <span className="mb-1 block text-xs text-sc-muted">Bio (max 70 chars)</span>
              <input className={inputCls} maxLength={70} value={defaults.about}
                onChange={(e) => setDefaults({ ...defaults, about: e.target.value })} />
            </label>
            <label className="block sm:col-span-2">
              <span className="mb-1 block text-xs text-sc-muted">Short description</span>
              <textarea className={inputCls} rows={2} value={defaults.description}
                onChange={(e) => setDefaults({ ...defaults, description: e.target.value })} />
            </label>
          </div>
          <button className={btnCls + ' mt-4'} disabled={busy} onClick={() => void saveDefaults()}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
            Save defaults
          </button>
        </section>
      )}
    </div>
  );
}
