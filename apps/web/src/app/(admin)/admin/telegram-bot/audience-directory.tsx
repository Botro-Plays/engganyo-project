'use client';

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Loader2, Radio, Search } from 'lucide-react';
import { apiClient, getApiErrorMessage } from '@/lib/api';

export type SelectionState = {
  allBots: boolean;
  botIds: number[];
  allGroups: boolean;
  groupIds: number[];
  userKeys: string[];
};

export const EMPTY_SELECTION: SelectionState = {
  allBots: false,
  botIds: [],
  allGroups: false,
  groupIds: [],
  userKeys: [],
};

export function selectionPayload(selection: SelectionState) {
  return {
    bots: selection.allBots ? ['all'] : selection.botIds,
    groups: selection.allGroups ? ['all'] : selection.groupIds,
    users: selection.userKeys,
  };
}

export function hasAudience(selection: SelectionState): boolean {
  return (
    selection.allBots ||
    selection.allGroups ||
    selection.botIds.length > 0 ||
    selection.groupIds.length > 0 ||
    selection.userKeys.length > 0
  );
}

type Ctx = { selection: SelectionState; setSelection: (value: SelectionState) => void };
const SelectionContext = createContext<Ctx | null>(null);

export function AudienceSelectionProvider({ children }: { children: ReactNode }) {
  const [selection, setSelection] = useState<SelectionState>(EMPTY_SELECTION);
  const value = useMemo(() => ({ selection, setSelection }), [selection]);
  return <SelectionContext.Provider value={value}>{children}</SelectionContext.Provider>;
}

export function useAudienceSelection(): Ctx {
  const ctx = useContext(SelectionContext);
  if (!ctx) throw new Error('useAudienceSelection must be used inside AudienceSelectionProvider');
  return ctx;
}

const LIVE_MS = 3000;
const PAGE_SIZES = [10, 25, 50, 100];

type Tab = 'users' | 'groups' | 'channels';

async function directoryGet<T>(path: string, params: Record<string, unknown>): Promise<T> {
  const res = await apiClient.get(`admin/telegram-bot/directory/${path}`, { params });
  return res.data.data as T;
}

function useDebounced<T>(value: T, ms = 250): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return debounced;
}

function ago(iso: string | null | undefined, now: number): string {
  if (!iso) return 'never';
  const seconds = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  return `${Math.floor(seconds / 3600)}h ago`;
}

function personName(row: any): string {
  return (
    [row.firstName, row.lastName].filter(Boolean).join(' ') ||
    (row.username ? `@${row.username}` : 'Unknown')
  );
}

type Column = {
  key: string;
  label: string;
  sort?: string;
  className?: string;
  render: (row: any) => ReactNode;
};

function SortHeader({
  column,
  sort,
  dir,
  onSort,
}: {
  column: Column;
  sort: string;
  dir: 'asc' | 'desc';
  onSort: (key: string) => void;
}) {
  const active = column.sort === sort;
  if (!column.sort) {
    return (
      <th
        className={`px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-sc-dim ${column.className ?? ''}`}
      >
        {column.label}
      </th>
    );
  }
  return (
    <th
      aria-sort={active ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'}
      className={`px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-sc-dim ${column.className ?? ''}`}
    >
      <button
        type="button"
        onClick={() => onSort(column.sort as string)}
        className="inline-flex items-center gap-1 uppercase hover:text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500"
      >
        {column.label}
        {active ? (
          dir === 'asc' ? (
            <ArrowUp className="h-3 w-3" aria-hidden="true" />
          ) : (
            <ArrowDown className="h-3 w-3" aria-hidden="true" />
          )
        ) : null}
      </button>
    </th>
  );
}

export function AudienceDirectory() {
  const { selection, setSelection } = useAudienceSelection();
  const [tab, setTab] = useState<Tab>('users');
  const [bot, setBot] = useState('all');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState('seen');
  const [dir, setDir] = useState<'asc' | 'desc'>('desc');
  const [limit, setLimit] = useState(25);
  const [page, setPage] = useState(1);
  const [notice, setNotice] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const q = useDebounced(search.trim());

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => setPage(1), [tab, bot, q, sort, dir, limit]);

  const summary = useQuery({
    queryKey: ['admin', 'telegram-bot', 'directory', 'summary'],
    queryFn: () => directoryGet<any>('summary', {}),
    refetchInterval: LIVE_MS,
    placeholderData: keepPreviousData,
  });

  const params = {
    bot,
    q: q || undefined,
    sort,
    dir,
    page,
    limit,
    type: tab === 'channels' ? 'channel' : tab === 'groups' ? 'groups' : undefined,
  };
  const list = useQuery({
    queryKey: ['admin', 'telegram-bot', 'directory', tab, params],
    queryFn: () => directoryGet<any>(tab === 'users' ? 'users' : 'chats', params),
    refetchInterval: LIVE_MS,
    placeholderData: keepPreviousData,
  });

  const rows: any[] = list.data?.rows ?? [];
  const total: number = list.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / limit));
  const bots: any[] = summary.data?.bots ?? [];

  const onSort = (key: string) => {
    if (key === sort) setDir(dir === 'asc' ? 'desc' : 'asc');
    else {
      setSort(key);
      setDir(key === 'seen' || key === 'members' ? 'desc' : 'asc');
    }
  };

  const userKeys = new Set(selection.userKeys);
  const groupIds = new Set(selection.groupIds);
  const selectable = tab !== 'channels';
  const rowKey = (row: any) => row.key as string;
  const isSelected = (row: any) =>
    tab === 'users' ? userKeys.has(row.key) : groupIds.has(Number(row.chatId));
  const eligible = (row: any) =>
    tab === 'users' ? row.started : row.announceable && row.active && !row.banned;

  const toggleRow = (row: any) => {
    setNotice(null);
    if (tab === 'users') {
      const next = new Set(userKeys);
      if (next.has(row.key)) next.delete(row.key);
      else next.add(row.key);
      setSelection({ ...selection, userKeys: [...next].sort() });
    } else {
      const id = Number(row.chatId);
      const next = new Set(groupIds);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      setSelection({ ...selection, allGroups: false, groupIds: [...next].sort((a, b) => a - b) });
    }
  };

  const pageRows = rows.filter(eligible);
  const pageAllSelected = pageRows.length > 0 && pageRows.every(isSelected);
  const togglePage = () => {
    setNotice(null);
    if (tab === 'users') {
      const next = new Set(userKeys);
      pageRows.forEach((r) => (pageAllSelected ? next.delete(r.key) : next.add(r.key)));
      setSelection({ ...selection, userKeys: [...next].sort() });
    } else {
      const next = new Set(groupIds);
      pageRows.forEach((r) => {
        const id = Number(r.chatId);
        if (pageAllSelected) next.delete(id);
        else next.add(id);
      });
      setSelection({ ...selection, allGroups: false, groupIds: [...next].sort((a, b) => a - b) });
    }
  };

  const [busy, setBusy] = useState(false);
  const selectAllMatching = async () => {
    setBusy(true);
    setNotice(null);
    try {
      if (tab === 'users') {
        const res = await directoryGet<any>('users/keys', { bot, q: q || undefined, started: 'true' });
        if (res.total > res.keys.length) {
          setNotice(
            `${res.total} people match, more than the ${res.limit} that can be picked one by one. Narrow the search, or select the whole bot with its checkbox above.`,
          );
          return;
        }
        setSelection({
          ...selection,
          userKeys: [...new Set([...selection.userKeys, ...res.keys])].sort(),
        });
        setNotice(`Selected all ${res.keys.length} matching people.`);
      } else {
        const res = await directoryGet<any>('groups/ids', { bot, q: q || undefined });
        if (res.total > res.chatIds.length) {
          setNotice(
            `${res.total} groups match, more than the ${res.limit} that can be picked. Narrow the search.`,
          );
          return;
        }
        setSelection({
          ...selection,
          allGroups: false,
          groupIds: [...new Set([...selection.groupIds, ...res.chatIds])].sort((a, b) => a - b),
        });
        setNotice(`Selected all ${res.chatIds.length} matching groups.`);
      }
    } catch (error) {
      setNotice(getApiErrorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const toggleBot = (botId: number) => {
    const set = new Set(selection.botIds);
    if (set.has(botId)) set.delete(botId);
    else set.add(botId);
    setSelection({ ...selection, allBots: false, botIds: [...set].sort((a, b) => a - b) });
  };

  const columns: Column[] =
    tab === 'users'
      ? [
          {
            key: 'name',
            label: 'User',
            sort: 'name',
            render: (r) => (
              <span className="text-sc-text">
                {personName(r)}
                {r.username && r.firstName ? (
                  <span className="ml-1 text-xs text-sc-dim">@{r.username}</span>
                ) : null}
              </span>
            ),
          },
          {
            key: 'id',
            label: 'User ID',
            sort: 'userId',
            className: 'hidden md:table-cell',
            render: (r) => <code>{r.userId}</code>,
          },
          {
            key: 'bot',
            label: 'Bot',
            sort: 'bot',
            render: (r) => (
              <span>
                {r.botLabel}{' '}
                <span
                  className={`ml-1 rounded px-1.5 py-0.5 text-[10px] ${r.isMain ? 'bg-brand-500/20 text-brand-200' : 'bg-surface-hover text-sc-dim'}`}
                >
                  {r.isMain ? 'Main' : 'Clone'}
                </span>
              </span>
            ),
          },
          {
            key: 'lang',
            label: 'Language',
            sort: 'lang',
            className: 'hidden lg:table-cell',
            render: (r) => r.lang ?? '-',
          },
          {
            key: 'started',
            label: 'Can receive',
            sort: 'started',
            render: (r) =>
              r.started ? (
                'Yes'
              ) : (
                <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-200">
                  Unavailable: blocked or deleted the bot
                </span>
              ),
          },
          {
            key: 'seen',
            label: 'Seen',
            sort: 'seen',
            className: 'hidden xl:table-cell',
            render: (r) => new Date(r.seenAt).toLocaleString(),
          },
        ]
      : [
          {
            key: 'title',
            label: tab === 'channels' ? 'Channel' : 'Group',
            sort: 'title',
            render: (r) => <span className="text-sc-text">{r.title ?? 'Untitled'}</span>,
          },
          {
            key: 'type',
            label: 'Type',
            sort: 'type',
            className: 'hidden sm:table-cell',
            render: (r) => r.type,
          },
          {
            key: 'chat',
            label: 'Chat ID',
            sort: 'chatId',
            className: 'hidden lg:table-cell',
            render: (r) => <code>{r.chatId}</code>,
          },
          {
            key: 'bot',
            label: 'Bot',
            sort: 'bot',
            render: (r) => (
              <span>
                {r.botLabel}{' '}
                <span
                  className={`ml-1 rounded px-1.5 py-0.5 text-[10px] ${r.isMain ? 'bg-brand-500/20 text-brand-200' : 'bg-surface-hover text-sc-dim'}`}
                >
                  {r.isMain ? 'Main' : 'Clone'}
                </span>
              </span>
            ),
          },
          {
            key: 'members',
            label: 'Members',
            sort: 'members',
            className: 'hidden md:table-cell',
            render: (r) => r.memberCount ?? 0,
          },
          {
            key: 'state',
            label: 'State',
            sort: 'state',
            render: (r) => (
              <span>
                {r.active ? (
                  'Active'
                ) : (
                  <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-200">
                    Unavailable: bot removed
                  </span>
                )}
                {r.banned ? ', banned' : ''}
              </span>
            ),
          },
          {
            key: 'seen',
            label: 'Seen',
            sort: 'seen',
            className: 'hidden xl:table-cell',
            render: (r) => new Date(r.seenAt).toLocaleString(),
          },
        ];

  const picked =
    selection.userKeys.length +
    selection.botIds.length +
    selection.groupIds.length +
    (selection.allBots ? 1 : 0) +
    (selection.allGroups ? 1 : 0);
  const stale =
    summary.data?.lastSyncAt && now - new Date(summary.data.lastSyncAt).getTime() > 15 * 60_000;

  return (
    <section
      aria-label="Bot audience directory"
      className="card-glass rounded-xl border border-surface-border p-5"
    >
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className="text-base font-semibold text-sc-text">Audience directory</h2>
          <p className="mt-1 text-sm text-sc-muted">
            Everyone and every group or channel the main bot and each clone knows, saved in the
            platform database and refreshed automatically. Pick who receives an announcement: people
            get it in private chat from their own bot, groups get it when an admin uses /mentionall.
            Channels are listed so you can see them, but they are never announced to.
          </p>
        </div>
        <span
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs ${stale ? 'border-amber-500/30 bg-amber-500/10 text-amber-200' : 'border-green-500/30 bg-green-500/10 text-green-300'}`}
          aria-live="polite"
        >
          <Radio className="h-3 w-3" aria-hidden="true" />
          {stale ? 'Bot not syncing' : 'Live'} · synced {ago(summary.data?.lastSyncAt, now)}
        </span>
      </div>

      {summary.error && (
        <p role="alert" className="mt-3 text-xs text-red-300">
          {getApiErrorMessage(summary.error)}
        </p>
      )}

      <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {bots.map((b) => (
          <div
            key={b.botId}
            className={`rounded-lg border p-3 ${bot === b.botId ? 'border-brand-500/50 bg-brand-500/5' : 'border-surface-border bg-surface-hover/30'}`}
          >
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setBot(bot === b.botId ? 'all' : b.botId)}
                className="min-w-0 truncate text-left text-sm font-medium text-sc-text hover:underline focus:outline-none focus:ring-2 focus:ring-brand-500"
                aria-pressed={bot === b.botId}
              >
                {b.label}
              </button>
              <span
                className={`rounded px-1.5 py-0.5 text-[10px] ${b.isMain ? 'bg-brand-500/20 text-brand-200' : 'bg-surface-hover text-sc-dim'}`}
              >
                {b.isMain ? 'Main' : b.active ? 'Clone' : 'Clone, stopped'}
              </span>
            </div>
            <p className="mt-1 text-xs text-sc-muted">
              {b.users} users · {b.groups} groups · {b.channels} channels
            </p>
            {!b.isMain && b.ownerLabel && (
              <p className="mt-1 text-xs text-sc-dim">
                Owner: <span className="text-sc-muted">{b.ownerLabel}</span>
              </p>
            )}
            <label className="mt-2 flex items-center gap-2 text-xs text-sc-muted">
              <input
                type="checkbox"
                checked={selection.allBots || selection.botIds.includes(Number(b.botId))}
                disabled={selection.allBots}
                onChange={() => toggleBot(Number(b.botId))}
                className="h-4 w-4 rounded border-surface-border"
              />
              Send to everyone who uses this bot
            </label>
          </div>
        ))}
        {!bots.length && !summary.isLoading && (
          <p className="rounded-lg border border-dashed border-surface-border p-4 text-sm text-sc-dim md:col-span-2 xl:col-span-3">
            No bots have synced yet. The running Telegram bot publishes its audience here within a
            few seconds of starting.
          </p>
        )}
      </div>
      <div className="mt-2 flex flex-wrap gap-4 text-xs text-sc-muted">
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={selection.allBots}
            onChange={(e) => setSelection({ ...selection, allBots: e.target.checked, botIds: [] })}
            className="h-4 w-4 rounded border-surface-border"
          />
          Every bot (main and all clones)
        </label>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={selection.allGroups}
            onChange={(e) =>
              setSelection({ ...selection, allGroups: e.target.checked, groupIds: [] })
            }
            className="h-4 w-4 rounded border-surface-border"
          />
          Every group (shown through /mentionall only)
        </label>
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-2" role="tablist" aria-label="Directory">
        {(
          [
            ['users', `Users (${summary.data?.totals?.users ?? 0})`],
            ['groups', `Groups (${summary.data?.totals?.groups ?? 0})`],
            ['channels', `Channels, view only (${summary.data?.totals?.channels ?? 0})`],
          ] as Array<[Tab, string]>
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => {
              setTab(key);
              setSort('seen');
              setDir('desc');
              setNotice(null);
            }}
            className={`min-h-10 rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500 ${tab === key ? 'border-brand-500/50 bg-brand-500/10 text-sc-text' : 'border-surface-border text-sc-muted hover:bg-surface-hover'}`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="mt-3 flex flex-wrap items-end gap-3">
        <div className="min-w-40 flex-1">
          <label htmlFor="dir-search" className="block text-xs font-medium text-sc-dim">
            Search
          </label>
          <div className="relative mt-1">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-sc-dim"
              aria-hidden="true"
            />
            <input
              id="dir-search"
              value={search}
              onChange={(e) => setSearch(e.target.value.slice(0, 120))}
              placeholder={
                tab === 'users' ? 'Name, @username, ID, or bot' : 'Title, chat ID, or bot'
              }
              className="min-h-10 w-full rounded-lg border border-surface-border bg-surface-hover py-2 pl-9 pr-3 text-sm text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>
        </div>
        <div>
          <label htmlFor="dir-bot" className="block text-xs font-medium text-sc-dim">
            Bot
          </label>
          <select
            id="dir-bot"
            value={bot}
            onChange={(e) => setBot(e.target.value)}
            className="mt-1 min-h-10 rounded-lg border border-surface-border bg-surface-hover px-3 py-2 text-sm text-sc-text"
          >
            <option value="all">All bots</option>
            <option value="main">Main bot only</option>
            <option value="clones">Clones only</option>
            {bots.map((b) => (
              <option key={b.botId} value={b.botId}>
                {b.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="dir-size" className="block text-xs font-medium text-sc-dim">
            Rows
          </label>
          <select
            id="dir-size"
            value={limit}
            onChange={(e) => setLimit(Number(e.target.value))}
            className="mt-1 min-h-10 rounded-lg border border-surface-border bg-surface-hover px-3 py-2 text-sm text-sc-text"
          >
            {PAGE_SIZES.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </div>
        {selectable && (
          <div className="flex gap-2">
            <button
              type="button"
              onClick={togglePage}
              disabled={!pageRows.length}
              className="min-h-10 rounded-lg border border-surface-border px-3 py-2 text-sm text-sc-muted hover:bg-surface-hover hover:text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500 disabled:opacity-40"
            >
              {pageAllSelected ? 'Unselect page' : 'Select page'}
            </button>
            <button
              type="button"
              onClick={selectAllMatching}
              disabled={busy || !total}
              className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-brand-600 px-3 py-2 text-sm font-medium text-white hover:bg-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-400 disabled:opacity-40"
            >
              {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              Select all {total || ''} matching
            </button>
          </div>
        )}
      </div>

      <div className="mt-3 max-h-[65vh] overflow-auto rounded-lg border border-surface-border">
        <table className="min-w-full divide-y divide-surface-border text-sm">
          <thead className="sticky top-0 z-10 bg-surface-hover">
            <tr>
              {selectable && (
                <th className="w-10 px-3 py-2">
                  <input
                    type="checkbox"
                    aria-label="Select this page"
                    checked={pageAllSelected}
                    disabled={!pageRows.length}
                    onChange={togglePage}
                    className="h-4 w-4 rounded border-surface-border"
                  />
                </th>
              )}
              {columns.map((c) => (
                <SortHeader key={c.key} column={c} sort={sort} dir={dir} onSort={onSort} />
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-surface-border">
            {rows.length ? (
              rows.map((row) => (
                <tr
                  key={rowKey(row)}
                  className={`transition-colors hover:bg-surface-hover/40 ${isSelected(row) ? 'bg-brand-500/5' : ''}`}
                >
                  {selectable && (
                    <td className="px-3 py-2">
                      <input
                        type="checkbox"
                        aria-label={`Select ${tab === 'users' ? personName(row) : (row.title ?? row.chatId)}`}
                        checked={isSelected(row)}
                        disabled={!eligible(row)}
                        onChange={() => toggleRow(row)}
                        className="h-4 w-4 rounded border-surface-border"
                      />
                    </td>
                  )}
                  {columns.map((c) => (
                    <td
                      key={c.key}
                      className={`break-words px-3 py-2 align-top text-sc-muted ${c.className ?? ''}`}
                    >
                      {c.render(row)}
                    </td>
                  ))}
                </tr>
              ))
            ) : (
              <tr>
                <td
                  colSpan={columns.length + (selectable ? 1 : 0)}
                  className="px-3 py-8 text-center text-sc-dim"
                >
                  {list.isLoading ? 'Loading the live directory…' : 'Nothing matches yet.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-xs text-sc-muted">
        <span aria-live="polite">
          {total} {tab === 'users' ? 'people' : tab} · page {Math.min(page, pages)} of {pages}
        </span>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setPage(Math.max(1, page - 1))}
            disabled={page <= 1}
            className="min-h-10 rounded-lg border border-surface-border px-3 py-2 hover:bg-surface-hover hover:text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500 disabled:opacity-40"
          >
            Previous
          </button>
          <button
            type="button"
            onClick={() => setPage(Math.min(pages, page + 1))}
            disabled={page >= pages}
            className="min-h-10 rounded-lg border border-surface-border px-3 py-2 hover:bg-surface-hover hover:text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500 disabled:opacity-40"
          >
            Next
          </button>
        </div>
      </div>

      {list.error && (
        <p role="alert" className="mt-2 text-xs text-red-300">
          {getApiErrorMessage(list.error)}
        </p>
      )}
      {notice && (
        <p role="status" className="mt-2 text-xs text-amber-200">
          {notice}
        </p>
      )}

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-surface-border bg-surface-hover/30 p-3">
        <p className="text-sm text-sc-text" aria-live="polite">
          Selected for the next announcement:{' '}
          <strong>
            {selection.allBots ? 'every bot' : `${selection.botIds.length} whole bot(s)`}
          </strong>
          , <strong>{selection.userKeys.length}</strong> picked people,{' '}
          <strong>
            {selection.allGroups ? 'every group' : `${selection.groupIds.length} group(s)`}
          </strong>
        </p>
        <button
          type="button"
          onClick={() => {
            setSelection(EMPTY_SELECTION);
            setNotice(null);
          }}
          disabled={!picked}
          className="min-h-10 rounded-lg border border-surface-border px-3 py-2 text-sm text-sc-muted hover:bg-surface-hover hover:text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500 disabled:opacity-40"
        >
          Clear selection
        </button>
      </div>
    </section>
  );
}
