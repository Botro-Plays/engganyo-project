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

type Kind = 'all' | 'bots' | 'groups' | 'channels' | 'people';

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
  const [kind, setKind] = useState<Kind>('all');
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
  useEffect(() => setPage(1), [kind, bot, q, sort, dir, limit]);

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
    type: kind === 'all' ? undefined : kind,
  };
  const list = useQuery({
    queryKey: ['admin', 'telegram-bot', 'directory', 'all', params],
    queryFn: () => directoryGet<any>('all', params),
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
  const botIds = new Set(selection.botIds);
  const rowKey = (row: any) => row.key as string;
  const isSelected = (row: any) =>
    row.selectable === 'bot'
      ? selection.allBots || botIds.has(Number(row.botId))
      : row.selectable === 'group'
        ? selection.allGroups || groupIds.has(Number(row.ref))
        : row.selectable === 'person'
          ? userKeys.has(row.key)
          : false;
  const eligible = (row: any) =>
    row.selectable === 'bot'
      ? row.active
      : row.selectable === 'group'
        ? row.active && !row.banned
        : row.selectable === 'person'
          ? row.started
          : false;

  const toggleRow = (row: any) => {
    setNotice(null);
    if (row.selectable === 'bot') {
      const next = new Set(botIds);
      const id = Number(row.botId);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      setSelection({ ...selection, allBots: false, botIds: [...next].sort((a, b) => a - b) });
    } else if (row.selectable === 'group') {
      const id = Number(row.ref);
      const next = new Set(groupIds);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      setSelection({ ...selection, allGroups: false, groupIds: [...next].sort((a, b) => a - b) });
    } else if (row.selectable === 'person') {
      const next = new Set(userKeys);
      if (next.has(row.key)) next.delete(row.key);
      else next.add(row.key);
      setSelection({ ...selection, userKeys: [...next].sort() });
    }
  };

  const pageRows = rows.filter(eligible);
  const pageAllSelected = pageRows.length > 0 && pageRows.every(isSelected);
  const togglePage = () => {
    setNotice(null);
    const bots = new Set(botIds);
    const groups = new Set(groupIds);
    const people = new Set(userKeys);
    pageRows.forEach((r) => {
      if (r.selectable === 'bot') {
        const id = Number(r.botId);
        if (pageAllSelected) bots.delete(id);
        else bots.add(id);
      } else if (r.selectable === 'group') {
        const id = Number(r.ref);
        if (pageAllSelected) groups.delete(id);
        else groups.add(id);
      } else if (r.selectable === 'person') {
        if (pageAllSelected) people.delete(r.key);
        else people.add(r.key);
      }
    });
    setSelection({
      ...selection,
      allBots: false,
      allGroups: false,
      botIds: [...bots].sort((a, b) => a - b),
      groupIds: [...groups].sort((a, b) => a - b),
      userKeys: [...people].sort(),
    });
  };

  const [busy, setBusy] = useState(false);
  const selectAllMatching = async () => {
    setBusy(true);
    setNotice(null);
    try {
      if (kind === 'people') {
        const res = await directoryGet<any>('users/keys', { bot, q: q || undefined, started: 'true' });
        if (res.total > res.keys.length) {
          setNotice(
            `${res.total} people match, more than the ${res.limit} that can be picked one by one. Narrow the search, or select a whole bot from the table.`,
          );
          return;
        }
        setSelection({
          ...selection,
          userKeys: [...new Set([...selection.userKeys, ...res.keys])].sort(),
        });
        setNotice(`Selected all ${res.keys.length} matching people.`);
      } else if (kind === 'groups') {
        const res = await directoryGet<any>('groups/ids', { bot, q: q || undefined });
        if (res.total > res.chatIds.length) {
          setNotice(
            `${res.total} groups match, more than the ${res.limit} that can be picked. Narrow the search, or tick Every group below.`,
          );
          return;
        }
        setSelection({
          ...selection,
          allGroups: false,
          groupIds: [...new Set([...selection.groupIds, ...res.chatIds])].sort((a, b) => a - b),
        });
        setNotice(`Selected all ${res.chatIds.length} matching groups.`);
      } else if (kind === 'bots') {
        const next = new Set(botIds);
        rows.forEach((r) => {
          if (r.selectable === 'bot' && r.active) next.add(Number(r.botId));
        });
        setSelection({ ...selection, allBots: false, botIds: [...next].sort((a, b) => a - b) });
        setNotice('Selected every bot on this page.');
      }
    } catch (error) {
      setNotice(getApiErrorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const kindLabel = (r: any): string =>
    r.kind === 'bot'
      ? r.isMain
        ? 'Main bot'
        : r.active
          ? 'Clone bot'
          : 'Clone, stopped'
      : r.kind === 'group'
        ? r.subtype === 'supergroup'
          ? 'Supergroup'
          : 'Group'
        : r.kind === 'channel'
          ? 'Channel'
          : 'Person';

  const kindBadge = (r: any) => {
    const cls =
      r.kind === 'bot'
        ? r.isMain
          ? 'bg-brand-500/20 text-brand-200'
          : 'bg-surface-hover text-sc-dim'
        : r.kind === 'channel'
          ? 'bg-surface-hover text-sc-dim'
          : 'bg-green-500/15 text-green-300';
    return (
      <span className={`inline-block whitespace-nowrap rounded px-1.5 py-0.5 text-[10px] font-medium ${cls}`}>
        {kindLabel(r)}
      </span>
    );
  };

  const stateLabel = (r: any) =>
    r.kind === 'bot' ? (
      r.active ? (
        'Live'
      ) : (
        <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-200">
          Stopped
        </span>
      )
    ) : r.kind === 'person' ? (
      r.started ? (
        'Can receive'
      ) : (
        <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-200">
          Unavailable: blocked or deleted the bot
        </span>
      )
    ) : (
      <span>
        {r.active ? (
          r.kind === 'channel' ? 'Listed' : 'Active'
        ) : (
          <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-200">
            Unavailable: bot removed
          </span>
        )}
        {r.banned ? ', banned' : ''}
      </span>
    );

  const columns: Column[] = [
    { key: 'type', label: 'Type', sort: 'type', render: kindBadge },
    {
      key: 'name',
      label: 'Name',
      sort: 'name',
      render: (r) => (
        <span className="text-sc-text">
          {r.label}
          {r.kind === 'bot' && r.isMain ? ' (main)' : ''}
          {r.sub ? (
            <span className="ml-1 text-xs text-sc-dim">
              {r.kind === 'bot' ? `Owner: ${r.sub}` : r.kind === 'person' ? `@${r.sub}` : r.sub}
            </span>
          ) : null}
        </span>
      ),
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
      render: (r) => (r.kind === 'person' ? '—' : r.members ?? 0),
    },
    {
      key: 'id',
      label: 'ID',
      className: 'hidden lg:table-cell',
      render: (r) => <code>{r.ref}</code>,
    },
    { key: 'state', label: 'State', render: stateLabel },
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

      {!bots.length && !summary.isLoading && (
        <p className="mt-4 rounded-lg border border-dashed border-surface-border p-4 text-sm text-sc-dim">
          No bots have synced yet. The running Telegram bot publishes its audience here within a
          few seconds of starting.
        </p>
      )}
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
            ['all', 'Everything'],
            ['bots', `Bots (${bots.length})`],
            ['groups', `Groups (${summary.data?.totals?.groups ?? 0})`],
            ['channels', `Channels, view only (${summary.data?.totals?.channels ?? 0})`],
            ['people', `People (${summary.data?.totals?.users ?? 0})`],
          ] as Array<[Kind, string]>
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={kind === key}
            onClick={() => {
              setKind(key);
              setSort(key === 'all' ? 'type' : 'seen');
              setDir(key === 'all' ? 'asc' : 'desc');
              setNotice(null);
            }}
            className={`min-h-10 rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500 ${kind === key ? 'border-brand-500/50 bg-brand-500/10 text-sc-text' : 'border-surface-border text-sc-muted hover:bg-surface-hover'}`}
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
              placeholder="Name, @username, title, ID, or bot"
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
            disabled={busy || !total || kind === 'all' || kind === 'channels'}
            title={kind === 'all' || kind === 'channels' ? 'Pick a kind above to select everything matching it' : undefined}
            className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-brand-600 px-3 py-2 text-sm font-medium text-white hover:bg-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-400 disabled:opacity-40"
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            Select all {total || ''} matching
          </button>
        </div>
      </div>

      <div className="mt-3 max-h-[65vh] overflow-auto rounded-lg border border-surface-border">
        <table className="min-w-full divide-y divide-surface-border text-sm">
          <thead className="sticky top-0 z-10 bg-surface-hover">
            <tr>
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
                  <td className="px-3 py-2">
                    {row.selectable ? (
                      <input
                        type="checkbox"
                        aria-label={`Select ${row.label}`}
                        checked={isSelected(row)}
                        disabled={!eligible(row) || (row.selectable === 'bot' && selection.allBots) || (row.selectable === 'group' && selection.allGroups)}
                        onChange={() => toggleRow(row)}
                        className="h-4 w-4 rounded border-surface-border"
                      />
                    ) : null}
                  </td>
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
                  colSpan={columns.length + 1}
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
          {total} {kind === 'all' ? 'entries' : kind} · page {Math.min(page, pages)} of {pages}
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
