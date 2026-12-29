'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import {
  Activity,
  Check,
  CheckCircle2,
  ChevronDown,
  KeyRound,
  Loader2,
  Pencil,
  Phone,
  Plus,
  RefreshCw,
  ShieldAlert,
  Smartphone,
  Trash2,
  UserCog,
  X,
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
  slot?: number | null;
  proxy?: string;
  profilePending?: boolean;
  updated?: number;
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
  pass?: string;
  hasAuth?: boolean;
  inPool?: boolean;
  accountIds?: number[];
  check?: ProxyProbe;
  countryCode?: string;
  countryName?: string;
  network?: string;
}

interface ProxyProbe {
  ok: boolean;
  latencyMs?: number;
  proxy: string;
  error?: string;
  checkedAt?: number;
  verification?: string;
  countryCode?: string;
  countryName?: string;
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
      return { result: command.result, error: command.status === 'DONE' ? null : command.error || 'Command failed' };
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

const menuItemCls =
  'flex cursor-pointer items-center gap-2 rounded-md px-3 py-1.5 text-xs text-sc-text outline-none data-[highlighted]:bg-surface-hover data-[disabled]:pointer-events-none data-[disabled]:opacity-50';

function fmtAgo(updatedSec: number, clockMs: number): string {
  const seconds = Math.max(0, Math.round(clockMs / 1000 - updatedSec));
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

export function UserbotsSection() {
  const [accounts, setAccounts] = useState<UserbotAccount[]>([]);
  const [showUnavailable, setShowUnavailable] = useState(false);
  const [clock, setClock] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setClock(Date.now()), 15000);
    return () => clearInterval(timer);
  }, []);
  const [defaults, setDefaults] = useState<UserbotDefaults | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [health, setHealth] = useState<Record<number, { status: string; restricted: boolean; detail?: string }>>({});
  const [checking, setChecking] = useState<Record<number, boolean>>({});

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
  const [route, setRoute] = useState('auto');
  const [reloginAccount, setReloginAccount] = useState<UserbotAccount | null>(null);
  const [pendingProxy, setPendingProxy] = useState<string | null>(null);
  const [pool, setPool] = useState<ProxyEntry[]>([]);
  const [countryFilter, setCountryFilter] = useState('PH');
  const [probeResults, setProbeResults] = useState<Record<string, ProxyProbe>>({});
  const [newProxy, setNewProxy] = useState('');
  const [newProxyUser, setNewProxyUser] = useState('');
  const [newProxyPass, setNewProxyPass] = useState('');
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [needPassword, setNeedPassword] = useState(false);
  const [password, setPassword] = useState('');
  const [focusProxy, setFocusProxy] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editName, setEditName] = useState('');

  const mounted = useRef(true);
  const busyRef = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => void (mounted.current = false);
  }, []);

  const run = useCallback(
    async (type: string, params: Record<string, unknown> = {}) => {
      if (busyRef.current) {
        setNotice('Still working on the previous action - one moment.');
        return null;
      }
      busyRef.current = true;
      setBusy(true);
      setError(null);
      setNotice(null);
      try {
        const out = await runBotCommand(type, params);
        if (out.error) throw new Error(out.error);
        return out.result;
      } catch (e) {
        setError(getApiErrorMessage(e));
        return null;
      } finally {
        busyRef.current = false;
        if (mounted.current) setBusy(false);
      }
    },
    [],
  );

  const refresh = useCallback(async () => {
    const res = await run('USERBOT_LIST');
    if (!res) return;
    // Only replace the list on a well-formed payload - a partial or
    // malformed result must not blank the table (flash-disappear).
    if (Array.isArray(res.accounts)) setAccounts(res.accounts);
    setDefaults(res.defaults ?? null);
    const dres = await run('USERBOT_DEFAULTS_GET');
    if (!dres) return;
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
    if (!res) return;
    const applied = Number(res.appliedTo ?? 0);
    const pending = Number(res.pending ?? 0);
    setNotice(
      `Defaults saved - applied to Telegram on ${applied} account${applied === 1 ? '' : 's'}` +
      (pending ? `; ${pending} will update when they reconnect.` : '.'),
    );
  };

  const proxyParams = () =>
    route === 'manual' && proxyHost.trim()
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
      ...(reloginAccount ? { accountId: reloginAccount.accountId } : {
        apiId: Number(apiId), apiHash, phone,
      }),
      ...proxyParams(),
      autoProxy: route === 'auto',
      keepProxy: route === 'current',
      direct: route === 'direct',
      ...(countryFilter !== 'ALL' && route !== 'current' && route !== 'direct' ? { country: countryFilter } : {}),
      ...(route.startsWith('proxy:') ? { proxyKey: route.slice(6) } : {}),
      ...(force ? { force: true } : {}),
    });
    if (res?.connected) {
      setHealth({});
      resetWizard();
      await refresh();
      setNotice('The saved session is connected. No new login code was needed.');
    } else if (res?.pendingId) {
      setPendingId(res.pendingId);
      setPendingProxy(res.proxy || 'Proxy Required');
      setNeedPassword(!!res.needsPassword);
      setCode('');
      setNotice(
        res.needsPassword ? 'Resume login with your two-step verification password.'
          : `${res.reused ? 'Existing code still pending' : 'Code sent'} via ${res.proxy || 'Proxy Required'}. Check Telegram.`,
      );
    }
  };

  const testProxy = async () => {
    setProxyNote(null);
    const res = await run('USERBOT_PROXY_TEST', proxyParams());
    if (res) {
      setProxyNote(
        res.ok
          ? `Telegram responded through this proxy in ${res.latencyMs}ms. It will be checked again before login.`
          : `Proxy failed: ${res.error}`,
      );
    }
  };

  const testAllProxies = async () => {
    setProxyNote('Checking Telegram responses through each proxy from the bot server...');
    const res = await run('USERBOT_PROXY_TEST', { all: true });
    if (res?.results) {
      const next: Record<string, ProxyProbe> = {};
      for (const r of res.results) next[r.proxy] = r;
      setProbeResults(next);
      const live = res.results.filter((r: ProxyProbe) => r.ok).length;
      setProxyNote(`${live}/${res.results.length} proxies reached Telegram. Only fresh, fast results are selectable.`);
    } else {
      setProxyNote('Proxy tests did not finish. See the error above.');
    }
  };

  const testPoolProxy = async (entry: ProxyEntry) => {
    const res = await run('USERBOT_PROXY_TEST', { proxyKey: proxyLabel(entry) });
    if (res) setProbeResults((prev) => ({ ...prev, [res.proxy]: res }));
  };

  const findWorkingProxies = async () => {
    setProxyNote(`Fetching fresh public lists and verifying ${countryFilter !== 'ALL' ? `${countryFilter} ` : ''}exits on the bot server...`);
    const res = await run('USERBOT_PROXIES_SET', {
      discover: true,
      ...(countryFilter !== 'ALL' ? { country: countryFilter } : {}),
    });
    if (!res) {
      setProxyNote('Could not check candidates. See the error above.');
      return;
    }
    setPool(res.proxies ?? []);
    setProbeResults({});
    setProxyNote(`${res.working} working ${res.country ? `${res.country} ` : ''}proxies verified; ${res.added} added. Public availability can change.`);
  };

  const savePool = async (entries: ProxyEntry[]) => {
    const res = await run('USERBOT_PROXIES_SET', { proxies: entries.filter((p) => p.inPool !== false).map(
      ({ type, host, port, user, pass, countryCode, countryName }) =>
        ({ type, host, port, user, pass, countryCode, countryName }),
    ) });
    if (res?.proxies) {
      setPool(res.proxies);
      setProbeResults({});
    }
    return !!res;
  };

  const addProxy = async () => {
    const m = newProxy.trim().match(/^(?:(socks5|socks4|http):\/\/)?([^:\s]+):(\d{1,5})$/i);
    if (!m) {
      setError('Use host:port or type://host:port, e.g. http://180.191.16.9:8085');
      return;
    }
    const entry = { type: (m[1] || 'http').toLowerCase(), host: m[2], port: Number(m[3]),
      user: newProxyUser || undefined, pass: newProxyPass || undefined };
    const checked = await run('USERBOT_PROXY_TEST', {
      proxyType: entry.type, proxyHost: entry.host, proxyPort: entry.port,
      proxyUser: entry.user, proxyPass: entry.pass,
    });
    if (!checked?.ok || checked.verification !== 'telegram' || checked.latencyMs > 5000) {
      setError(`This proxy did not pass the Telegram check${checked?.error ? ` (${checked.error})` : ''}. It was not added.`);
      return;
    }
    const label = proxyLabel(entry);
    const saved = await savePool([
      ...pool.filter((p) => proxyLabel(p) !== label),
      { ...entry, countryCode: checked.countryCode, countryName: checked.countryName },
    ]);
    if (saved) {
      setNewProxy('');
      setNewProxyUser('');
      setNewProxyPass('');
      // Guarantee the fresh row is visible even under a country/status filter.
      setFocusProxy(label);
      setShowUnavailable(true);
      setCountryFilter('ALL');
      setNotice(`Saved ${label} - it responded in ${checked.latencyMs}ms.`);
      await testPoolProxy(entry);
    }
  };

  const removeProxy = async (entry: ProxyEntry) => {
    if (await savePool(pool.filter((p) => proxyLabel(p) !== proxyLabel(entry)))) {
      if (route === `proxy:${proxyLabel(entry)}`) setRoute('auto');
    }
  };

  const submitCode = async () => {
    const res = await run('USERBOT_SUBMIT_CODE', { pendingId, code });
    if (res?.needsPassword) {
      setNeedPassword(true);
      setNotice('This account has two-step verification - enter its password.');
      return;
    }
    if (res?.connected) {
      setHealth({});
      resetWizard();
      await refresh();
      setNotice(`Connected as ${res.account?.firstName || 'Engganyo Helper'}.${res.profileApplied?.error ? ` ${res.profileApplied.error}` : ''}`);
    }
  };

  const submitPassword = async () => {
    const res = await run('USERBOT_SUBMIT_PASSWORD', { pendingId, password });
    if (res?.connected) {
      setHealth({});
      resetWizard();
      await refresh();
      setNotice(`Connected as ${res.account?.firstName || 'Engganyo Helper'}.${res.profileApplied?.error ? ` ${res.profileApplied.error}` : ''}`);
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
    setReloginAccount(null);
    setPendingProxy(null);
    setProxyUser('');
    setProxyPass('');
    setRoute('auto');
  };

  const prepareRelogin = (account: UserbotAccount) => {
    resetWizard();
    setReloginAccount(account);
    setRoute(account.proxy ? 'current' : 'auto');
    setNotice(`Re-login for ${account.phone}. Review the connection below, then Continue. The account record is kept.`);
    document.getElementById('helper-login')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const STATUS_LABELS: Record<string, { text: string; ok: boolean }> = {
    ok: { text: 'Connected', ok: true },
    active: { text: 'Connected', ok: true },
    offline: { text: 'Offline', ok: false },
    restricted: { text: 'Restricted', ok: true },
    reconnecting: { text: 'Re-login Pending', ok: false },
    proxy_required: { text: 'Reconnect Needed', ok: false },
    revoked: { text: 'Logged Out', ok: false },
    banned: { text: 'Banned', ok: false },
    deleted: { text: 'Deleted', ok: false },
    dead: { text: 'Dead Session', ok: false },
  };
  const statusLabel = (raw: string) => STATUS_LABELS[raw] ?? { text: raw, ok: false };

  const proxyLabel = (p: ProxyEntry) => `${p.type}://${p.host}:${p.port}`;
  const proxyCheck = (p: ProxyEntry) => probeResults[proxyLabel(p)] || p.check;
  const proxyCountry = (p: ProxyEntry) =>
    (p.countryCode || p.check?.countryCode || '').toUpperCase();
  const countries = ['ALL', 'PH',
    ...[...new Set([...pool.map(proxyCountry),
      'US', 'GB', 'DE', 'NL', 'FR', 'JP', 'SG', 'AU', 'IN', 'BR', 'CA', 'ID', 'MY', 'VN', 'TH', 'KR', 'HK',
    ].filter((c) => c && c !== 'PH'))].sort()];
  const countryMatch = (p: ProxyEntry) => countryFilter === 'ALL' || proxyCountry(p) === countryFilter;
  const proxyStatus = (p: ProxyEntry) => {
    const check = proxyCheck(p);
    if (!check || check.verification !== 'telegram') return 'Not Tested';
    if (clock / 1000 - (check.checkedAt || 0) >= 300) return 'Stale';
    if (!check.ok) return 'Failed';
    return (check.latencyMs ?? Infinity) > 5000 ? 'Slow' : 'Working';
  };
  const proxyReady = (p: ProxyEntry) => proxyStatus(p) === 'Working';
  const proxyCurrent = (p: ProxyEntry) => accounts.filter((a) => a.proxy === proxyLabel(p));
  const sortedPool = pool.filter((p) => (countryMatch(p) || proxyCurrent(p).length > 0
    || pendingProxy === proxyLabel(p) || route === `proxy:${proxyLabel(p)}`
    || focusProxy === proxyLabel(p))
    && (showUnavailable || proxyReady(p) || proxyCurrent(p).length > 0
    || pendingProxy === proxyLabel(p) || route === `proxy:${proxyLabel(p)}`
    || focusProxy === proxyLabel(p))).sort((a, b) =>
    Number(proxyCurrent(b).length > 0) - Number(proxyCurrent(a).length > 0) ||
    Number(focusProxy === proxyLabel(b)) - Number(focusProxy === proxyLabel(a)) ||
    Number(pendingProxy === proxyLabel(b)) - Number(pendingProxy === proxyLabel(a)) ||
    Number(route === `proxy:${proxyLabel(b)}`) - Number(route === `proxy:${proxyLabel(a)}`) ||
    Number(!!proxyCheck(b)?.ok) - Number(!!proxyCheck(a)?.ok) ||
    (proxyCheck(a)?.latencyMs ?? Infinity) - (proxyCheck(b)?.latencyMs ?? Infinity));

  const syncProfile = async (accountId: number) => {
    const res = await run('USERBOT_SYNC_PROFILE', { accountId });
    if (res) setNotice('Profile applied to the account.');
  };

  const checkHealth = async (accountId?: number) => {
    if (accountId) setChecking((s) => ({ ...s, [accountId]: true }));
    else setChecking(Object.fromEntries(accounts.map((a) => [a.accountId, true])));
    try {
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
    } finally {
      setChecking({});
    }
  };

  const removeAccount = async (accountId: number) => {
    const res = await run('USERBOT_REMOVE', { accountId, logout: false });
    if (res) {
      setNotice('Account removed. Its Helper number is freed for the next account.');
      await refresh();
    }
  };

  const saveName = async (account: UserbotAccount) => {
    const label = editName.trim();
    setEditingId(null);
    if (!label || label === account.label) return;
    const res = await run('USERBOT_ACCOUNT_UPDATE', { accountId: account.accountId, label });
    if (res?.account) {
      const applied = res.profileNameApplied;
      setNotice(
        applied === true
          ? `Renamed to ${res.account.label} - the Telegram profile shows the new name.`
          : applied === 'offline' || applied === 'pending'
            ? `Renamed to ${res.account.label}. The account is offline - the Telegram name updates when it reconnects.`
            : `Renamed to ${res.account.label}, but Telegram could not be updated: ${applied || 'unknown error'}`,
      );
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
          Real Telegram accounts that lift Bot API limits. Add each Helper to your groups or channels so the
          bot can use it there.
        </p>
        {error && (
          <div role="alert" className="mb-3 flex items-center gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-300">
            <ShieldAlert className="h-4 w-4" /> {error}
          </div>
        )}
        {notice && (
          <div role="status" className="mb-3 flex items-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-300">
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
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead>
              <tr className="border-b border-surface-border text-xs uppercase tracking-wide text-sc-muted">
                <th className="py-2 pr-4">Account</th>
                <th className="py-2 pr-4">Phone</th>
                <th className="py-2 pr-4">Next Login Route</th>
                <th className="py-2 pr-4">Status</th>
                <th className="py-2 pr-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {accounts.map((a) => {
                const st = statusLabel(health[a.accountId]?.status ?? a.status);
                if (editingId === a.accountId) {
                  return (
                  <tr key={a.accountId} className="border-b border-surface-border/60">
                    <td colSpan={5} className="py-3">
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                        <input
                          className={inputCls + ' flex-1 !min-h-9 py-1.5'}
                          value={editName}
                          autoFocus
                          maxLength={64}
                          placeholder="Helper name"
                          onChange={(e) => setEditName(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') void saveName(a);
                            if (e.key === 'Escape') setEditingId(null);
                          }}
                        />
                        <div className="flex gap-2">
                          <button className={ghostBtnCls + ' flex-1 justify-center sm:flex-none'} disabled={busy}
                            onClick={() => void saveName(a)} aria-label="Save name" title="Save name">
                            <Check className="h-3.5 w-3.5" /> Save
                          </button>
                          <button className={ghostBtnCls + ' flex-1 justify-center sm:flex-none'} disabled={busy}
                            onClick={() => setEditingId(null)} aria-label="Cancel rename" title="Cancel">
                            <X className="h-3.5 w-3.5" /> Cancel
                          </button>
                        </div>
                      </div>
                    </td>
                  </tr>
                  );
                }
                return (
                <tr key={a.accountId} className="border-b border-surface-border/60">
                  <td className="py-2.5 pr-4 font-medium text-sc-text">
                    {a.label || a.firstName || 'Helper'}{' '}
                    <button
                      className="inline p-0.5 text-sc-dim transition hover:text-sc-text"
                      aria-label={`Rename ${a.label || 'account'}`}
                      title={`Rename ${a.label || 'account'}`}
                      onClick={() => { setEditingId(a.accountId); setEditName(a.label || a.firstName || ''); }}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>{' '}
                    <span className="text-sc-muted">{a.username ? `@${a.username}` : `#${a.userId ?? a.accountId}`}</span>
                  </td>
                  <td className="py-2.5 pr-4 text-sc-muted">
                    {a.phone}
                  </td>
                  <td className="py-2.5 pr-4 text-sc-muted">
                    <span className="font-mono text-xs">{a.proxy || 'Auto Pick'}</span>
                  </td>
                  <td className="py-2.5 pr-4">
                    <span
                      className={
                        st.ok
                          ? 'inline-block rounded bg-emerald-500/15 px-2 py-0.5 text-xs text-emerald-300'
                          : 'inline-block rounded bg-red-500/15 px-2 py-0.5 text-xs text-red-300'
                      }
                    >
                      {st.text}
                    </span>
                    {checking[a.accountId] && (
                      <Loader2 className="ml-2 inline h-3.5 w-3.5 animate-spin text-sc-muted" aria-label="Checking" />
                    )}
                    {a.profilePending && (
                      <span className="ml-2 rounded bg-brand-500/15 px-1.5 py-0.5 text-[10px] text-brand-300"
                        title="The saved name/profile will be pushed to Telegram on the next connect">
                        pending
                      </span>
                    )}
                    {health[a.accountId]?.restricted && (
                      <span className="ml-2 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-300">
                        restricted
                      </span>
                    )}
                    {health[a.accountId]?.detail && (
                      <span className="ml-2 text-xs text-sc-muted">{health[a.accountId]?.detail}</span>
                    )}
                    {!!a.updated && a.updated > 0 && (
                      <span className="mt-1 block text-[10px] text-sc-dim">
                        last check {fmtAgo(a.updated, clock)}
                      </span>
                    )}
                  </td>
                  <td className="py-3 pr-4 text-right">
                    <DropdownMenu.Root>
                      <DropdownMenu.Trigger asChild>
                        <button
                          disabled={busy}
                          className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-surface-border bg-surface-hover px-2.5 py-1 text-xs text-sc-muted transition-colors hover:border-sc-line hover:text-sc-text disabled:opacity-50"
                        >
                          Actions <ChevronDown className="h-3 w-3" />
                        </button>
                      </DropdownMenu.Trigger>
                      <DropdownMenu.Portal>
                        <DropdownMenu.Content
                          align="end"
                          sideOffset={4}
                          className="z-50 min-w-[170px] rounded-lg border border-surface-border bg-surface p-1 shadow-xl"
                        >
                          <DropdownMenu.Item
                            disabled={busy || !!pendingId}
                            className={menuItemCls}
                            onSelect={() => prepareRelogin(a)}
                          >
                            <KeyRound className="h-3.5 w-3.5" /> Re-login
                          </DropdownMenu.Item>
                          <DropdownMenu.Item
                            disabled={busy}
                            className={menuItemCls}
                            onSelect={() => void checkHealth(a.accountId)}
                          >
                            <Activity className="h-3.5 w-3.5" /> Check
                          </DropdownMenu.Item>
                          <DropdownMenu.Item
                            disabled={busy}
                            className={menuItemCls}
                            onSelect={() => void syncProfile(a.accountId)}
                          >
                            <UserCog className="h-3.5 w-3.5" /> Sync profile
                          </DropdownMenu.Item>
                          <DropdownMenu.Item
                            disabled={busy}
                            className={`${menuItemCls} text-red-400`}
                            onSelect={() => void removeAccount(a.accountId)}
                          >
                            <Trash2 className="h-3.5 w-3.5" /> Remove
                          </DropdownMenu.Item>
                        </DropdownMenu.Content>
                      </DropdownMenu.Portal>
                    </DropdownMenu.Root>
                  </td>
                </tr>
              );
              })}
              {accounts.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-4 text-center text-sc-muted">
                    No helper accounts yet. Add one below.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section id="helper-login" className="card-glass rounded-xl border border-surface-border p-5">
        <div className="mb-3 flex items-center gap-2">
          <Plus className="h-5 w-5 text-brand-400" />
          <h3 className="text-base font-semibold text-sc-text">
            {reloginAccount ? `Re-login: ${reloginAccount.phone}` : 'Add an Account'}
          </h3>
        </div>
        {!pendingId ? (
          <div className="grid gap-3 sm:grid-cols-3">
            {!reloginAccount && <>
            <input aria-label="API ID" className={inputCls} placeholder="API ID (my.telegram.org)" value={apiId}
              onChange={(e) => setApiId(e.target.value)} inputMode="numeric" />
            <input aria-label="API hash" className={inputCls} placeholder="API hash" value={apiHash} type="password"
              onChange={(e) => setApiHash(e.target.value)} />
            <input aria-label="Phone" className={inputCls} placeholder="Phone (+1234567890)" value={phone}
              onChange={(e) => setPhone(e.target.value)} />
            </>}
            {reloginAccount && <p className="text-sm text-sc-muted sm:col-span-3">
              Stored API credentials are reused. Continue checks the saved session first.
              A new code is requested only when a replacement login is needed.
            </p>}
            <div className="sm:col-span-3 rounded-lg border border-surface-border p-3">
              <label className="mb-2 block text-sm text-sc-muted">
                Connection for Next Login
                <select className={inputCls + ' mt-1'} value={route} disabled={busy}
                  onChange={(e) => setRoute(e.target.value)}>
                  {reloginAccount?.proxy && <option value="current">Keep Current: {reloginAccount.proxy}</option>}
                  <option value="auto">Auto: fastest working proxy matching the phone country</option>
                  <option value="direct">Direct: no proxy (server&apos;s own IP)</option>
                  <option value="manual">Manual Proxy</option>
                  {pool.filter((p) => p.inPool !== false && countryMatch(p)
                    && (proxyReady(p) || route === `proxy:${proxyLabel(p)}`)).map((p) =>
                    <option key={proxyLabel(p)} disabled={!proxyReady(p)} value={`proxy:${proxyLabel(p)}`}>{proxyLabel(p)}{proxyCountry(p) ? ` [${proxyCountry(p)}]` : ''}{!proxyReady(p) ? ' (Test Again)' : ''}</option>)}
                </select>
              </label>
              <p className="mb-3 text-xs text-sc-muted">
                {route === 'direct'
                  ? 'Direct uses this server\'s own IP for the login and every later connection. Best when the server sits in the same country as the phone - a foreign server IP can get fresh logins flagged.'
                  : 'Auto picks the fastest verified proxy matching the phone\'s country, used for the login only. Never falls back to a foreign exit.'}
              </p>
              {route === 'manual' && (
                <div className="grid gap-2 sm:grid-cols-5">
                  <select aria-label="Proxy type" className={inputCls} value={proxyType}
                    onChange={(e) => setProxyType(e.target.value)}>
                    <option value="socks5">SOCKS5</option>
                    <option value="socks4">SOCKS4</option>
                    <option value="http">HTTP</option>
                  </select>
                  <input aria-label="Proxy host" className={inputCls + ' sm:col-span-2'} placeholder="Proxy host"
                    value={proxyHost} onChange={(e) => setProxyHost(e.target.value)} />
                  <input aria-label="Proxy port" className={inputCls} placeholder="Port" value={proxyPort} inputMode="numeric"
                    onChange={(e) => setProxyPort(e.target.value)} />
                  <input aria-label="Proxy username" className={inputCls} placeholder="User (optional)" value={proxyUser}
                    onChange={(e) => setProxyUser(e.target.value)} />
                  <input aria-label="Proxy password" className={inputCls + ' sm:col-span-4 sm:col-start-1'} type="password"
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
              <button className={btnCls} disabled={busy || (!reloginAccount && (!apiId || !apiHash || !phone))
                || (route === 'manual' && (!proxyHost.trim() || !proxyPort))}
                onClick={() => void startLogin()}>
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Phone className="h-4 w-4" />}
                {reloginAccount ? 'Continue Re-login' : 'Send Login Code'}
              </button>
              {reloginAccount && <button className={ghostBtnCls + ' ml-2'} onClick={resetWizard} disabled={busy}>Cancel</button>}
              <p className="mt-2 text-xs text-sc-muted">
                The code arrives in the Telegram app on that phone, not by SMS. API credentials come from my.telegram.org.
              </p>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-sm text-sc-muted">Login Connection: <strong>{pendingProxy || 'Unknown'}</strong>. Kept fixed until login completes.</p>
            {!needPassword ? (
              <div className="flex flex-wrap items-end gap-3">
                <input aria-label="Telegram login code" className={inputCls + ' max-w-xs'} placeholder="Login code from Telegram"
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
                <input aria-label="Two-step verification password" className={inputCls + ' max-w-xs'} type="password"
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
          <h3 className="text-base font-semibold text-sc-text">Proxy Pool</h3>
          <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-xs text-sc-muted">
            Country
            <select aria-label="Country filter" className={ghostBtnCls} value={countryFilter} disabled={busy}
              onChange={(e) => setCountryFilter(e.target.value)}>
              {countries.map((c) => <option key={c} value={c}>{c === 'ALL' ? 'All Countries' : c}</option>)}
            </select>
          </label>
          <button className={ghostBtnCls} disabled={busy} onClick={() => void findWorkingProxies()}>
            <Plus className="h-3.5 w-3.5" /> Find Working
          </button>
          <button className={ghostBtnCls} disabled={busy || pool.length === 0}
            onClick={() => void testAllProxies()}>
            <Activity className="h-3.5 w-3.5" /> Test All
          </button>
          </div>
        </div>
        <p className="mb-3 text-xs text-sc-muted">
          Proxies are only spent on logins, so they last. Auto rotates verified {countryFilter !== 'ALL' ? `${countryFilter} ` : ''}exits with a response under 5 seconds.
        </p>
        <div className="mb-3 grid gap-2 sm:grid-cols-4">
          <label className="text-xs text-sc-muted">Proxy Address
          <input className={inputCls + ' mt-1'} placeholder="http://host:port"
            value={newProxy} onChange={(e) => setNewProxy(e.target.value)} />
          </label>
          <label className="text-xs text-sc-muted">Username (Optional)
            <input className={inputCls + ' mt-1'} value={newProxyUser}
              onChange={(e) => setNewProxyUser(e.target.value)} autoComplete="off" />
          </label>
          <label className="text-xs text-sc-muted">Password (Optional)
            <input type="password" className={inputCls + ' mt-1'} value={newProxyPass}
              onChange={(e) => setNewProxyPass(e.target.value)} autoComplete="new-password" />
          </label>
          <button className={btnCls} disabled={busy || !newProxy.trim()}
            onClick={() => void addProxy()}>
            <Plus className="h-4 w-4" /> Save Proxy
          </button>
        </div>
        {proxyNote && <p role="status" className="mb-3 text-sm text-sc-muted">{proxyNote}</p>}
        <label className="mb-3 flex items-center gap-2 text-sm text-sc-muted">
          <input type="checkbox" checked={showUnavailable} onChange={(e) => setShowUnavailable(e.target.checked)} />
          Show Failed, Slow And Untested Candidates
        </label>
        <div className="max-h-96 overflow-auto">
          <table className="w-full min-w-[680px] text-left text-sm">
            <thead>
              <tr className="border-b border-surface-border text-xs text-sc-muted">
                <th scope="col" className="p-2">Proxy</th>
                <th scope="col" className="p-2">Assignment</th>
                <th scope="col" className="p-2">Status / Error</th>
                <th scope="col" className="p-2">Last Checked</th>
                <th scope="col" className="p-2">Network / Auth</th>
                <th scope="col" className="p-2">Actions</th>
              </tr>
            </thead>
            <tbody>
              {sortedPool.map((p) => {
                const label = proxyLabel(p);
                const probe = proxyCheck(p);
                const current = proxyCurrent(p);
                const status = proxyStatus(p);
                const selected = route === `proxy:${label}`;
                return (
                  <tr key={label} className="border-b border-surface-border/60">
                    <td className="p-2 font-mono text-xs text-sc-text">{label}</td>
                    <td className="p-2 text-xs text-sc-muted">
                      {current.map((a) => <span key={a.accountId} className="mr-1 inline-block rounded bg-brand-500/15 p-1 text-brand-400">
                        Current: {a.firstName || `Account ${a.accountId}`}
                      </span>)}
                      {selected && <span className="rounded bg-amber-500/15 p-1 text-amber-300">Next Login</span>}
                      {pendingProxy === label && <span className="ml-1">Login In Progress</span>}
                      {!current.length && !selected && pendingProxy !== label && 'Available'}
                      {p.inPool === false && <span className="block">Saved On Account Only</span>}
                    </td>
                    <td className="p-2 text-xs text-sc-muted">
                      <span className={`inline-block rounded px-2 py-1 font-medium ${
                        status === 'Working' ? 'bg-emerald-500/15 text-emerald-300' :
                          status === 'Failed' ? 'bg-red-500/15 text-red-300' : 'bg-amber-500/15 text-amber-300'
                      }`}>{status}</span>
                      {probe?.latencyMs != null && <span className="mt-1 block">{probe.latencyMs} ms</span>}
                      {probe?.error && <span className="mt-1 block text-red-300">{probe.error}</span>}
                    </td>
                    <td className="p-2 text-xs text-sc-muted">
                      {probe?.checkedAt ? new Date(probe.checkedAt * 1000).toLocaleString() : 'Never'}
                    </td>
                    <td className="p-2 text-xs text-sc-muted">
                      {p.countryName || p.countryCode || 'Unknown'} / {p.hasAuth ? 'Credentials Saved' : 'No Auth'}
                    </td>
                    <td className="p-2 text-right">
                      <DropdownMenu.Root>
                        <DropdownMenu.Trigger asChild>
                          <button
                            disabled={busy}
                            className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-surface-border bg-surface-hover px-2.5 py-1 text-xs text-sc-muted transition-colors hover:border-sc-line hover:text-sc-text disabled:opacity-50"
                          >
                            Actions <ChevronDown className="h-3 w-3" />
                          </button>
                        </DropdownMenu.Trigger>
                        <DropdownMenu.Portal>
                          <DropdownMenu.Content
                            align="end"
                            sideOffset={4}
                            className="z-50 min-w-[150px] rounded-lg border border-surface-border bg-surface p-1 shadow-xl"
                          >
                            <DropdownMenu.Item
                              disabled={busy}
                              className={menuItemCls}
                              onSelect={() => void testPoolProxy(p)}
                            >
                              <Activity className="h-3.5 w-3.5" /> Test
                            </DropdownMenu.Item>
                            <DropdownMenu.Item
                              disabled={busy || !!pendingId || p.inPool === false || !proxyReady(p)}
                              className={menuItemCls}
                              onSelect={() => setRoute(`proxy:${label}`)}
                            >
                              <Check className="h-3.5 w-3.5" /> Use First
                            </DropdownMenu.Item>
                            <DropdownMenu.Item
                              disabled={busy || p.inPool === false}
                              className={`${menuItemCls} text-red-400`}
                              onSelect={() => void removeProxy(p)}
                            >
                              <Trash2 className="h-3.5 w-3.5" /> Remove
                            </DropdownMenu.Item>
                          </DropdownMenu.Content>
                        </DropdownMenu.Portal>
                      </DropdownMenu.Root>
                    </td>
                  </tr>
                );
              })}
              {sortedPool.length === 0 && (
                <tr><td colSpan={6} className="py-3 text-center text-sc-muted">No verified working proxies. Run Test All or add a trusted proxy. Login stays blocked until a proxy passes.</td></tr>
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
              <span className="mb-1 block text-xs text-sc-muted">
                Short description (shows after the name on the Telegram profile, up to 64 chars)
              </span>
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
