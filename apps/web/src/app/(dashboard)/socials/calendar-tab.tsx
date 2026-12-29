'use client';

import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Loader2, Plus, Search } from 'lucide-react';

import {
  socialApi,
  type SocialAccount,
  type SocialPost,
  type SocialWorkspace,
} from './social-api';
import { ComposerModal } from './composer-modal';
import { PlatformIcon } from '@/components/platform-icon';

const STATUS_COLOR: Record<string, string> = {
  IDEA: 'border-purple-500/40 text-purple-300',
  DRAFT: 'border-surface-border text-sc-muted',
  SCHEDULED: 'border-brand-500/50 text-brand-300',
  PUBLISHED: 'border-green-500/40 text-green-300',
  FAILED: 'border-red-500/40 text-red-300',
};

function startOfWeek(d: Date) {
  const day = new Date(d);
  day.setHours(0, 0, 0, 0);
  day.setDate(day.getDate() - ((day.getDay() + 6) % 7)); // monday first
  return day;
}

export function CalendarTab({
  workspace,
  onCreate,
}: {
  workspace: SocialWorkspace;
  onCreate: () => void;
}) {
  const [weekStart, setWeekStart] = useState(() => startOfWeek(new Date()));
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [accountFilter, setAccountFilter] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<SocialPost | null>(null);

  const range = useMemo(() => {
    const from = new Date(weekStart);
    const to = new Date(weekStart);
    to.setDate(to.getDate() + 7);
    return { from: from.toISOString(), to: to.toISOString() };
  }, [weekStart]);

  const posts = useQuery({
    queryKey: ['social', 'posts', workspace.id, 'calendar', range.from],
    queryFn: () => socialApi.posts(workspace.id, range),
  });
  const accounts = useQuery({
    queryKey: ['social', 'accounts', workspace.id],
    queryFn: () => socialApi.accounts(workspace.id),
  });

  const days = useMemo(() => {
    const out: Date[] = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date(weekStart);
      d.setDate(d.getDate() + i);
      out.push(d);
    }
    return out;
  }, [weekStart]);

  const visiblePosts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (posts.data ?? []).filter((p) => {
      if (statusFilter !== 'ALL' && p.status !== statusFilter) return false;
      if (accountFilter.size && !p.targets.some((t) => accountFilter.has(t.account.id))) return false;
      if (q && !p.text.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [posts.data, search, statusFilter, accountFilter]);

  const byDay = useMemo(() => {
    const map = new Map<string, SocialPost[]>();
    for (const p of visiblePosts) {
      const at = p.scheduledAt ?? p.createdAt;
      const key = new Date(at).toDateString();
      const list = map.get(key) ?? [];
      list.push(p);
      map.set(key, list);
    }
    return map;
  }, [visiblePosts]);

  const shift = (n: number) =>
    setWeekStart((w) => {
      const d = new Date(w);
      d.setDate(d.getDate() + n * 7);
      return d;
    });

  const renderChip = (p: SocialPost) => (
    <button
      key={p.id}
      type="button"
      onClick={() => p.status !== 'PUBLISHED' && setEditing(p)}
      className={`w-full rounded-md border px-2 py-1.5 text-left text-[11px] transition-colors ${
        p.status === 'PUBLISHED' ? 'cursor-default' : 'hover:brightness-125'
      } ${STATUS_COLOR[p.status] ?? STATUS_COLOR.DRAFT}`}
      title={p.text}
    >
      <p className="line-clamp-2">{p.text}</p>
      <div className="mt-1 flex items-center gap-1">
        {p.targets.slice(0, 5).map((t) => (
          <span key={t.id} title={t.account.displayName}>
            <PlatformIcon platform={t.account.platform} className="h-3 w-3" />
          </span>
        ))}
        {p.targets.length > 5 && (
          <span className="text-[10px] text-sc-dim">+{p.targets.length - 5}</span>
        )}
        {p.scheduledAt && (
          <span className="ml-auto text-[10px] text-sc-dim">
            {new Date(p.scheduledAt).toLocaleTimeString(undefined, {
              hour: '2-digit',
              minute: '2-digit',
            })}
          </span>
        )}
      </div>
    </button>
  );

  return (
    <div className="card-glass rounded-xl border border-surface-border p-5">
      <div className="mb-3 flex items-center gap-2">
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold text-sc-text">
          {weekStart.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
          {' - '}
          {new Date(weekStart.getTime() + 6 * 86400000).toLocaleDateString(undefined, {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
          })}
        </h2>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => shift(-1)}
            aria-label="Previous week"
            className="rounded-lg border border-surface-border p-1.5 text-sc-muted hover:bg-surface-hover hover:text-sc-text"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setWeekStart(startOfWeek(new Date()))}
            className="rounded-lg border border-surface-border px-3 py-1.5 text-xs font-medium text-sc-muted hover:bg-surface-hover hover:text-sc-text"
          >
            Today
          </button>
          <button
            type="button"
            onClick={() => shift(1)}
            aria-label="Next week"
            className="rounded-lg border border-surface-border p-1.5 text-sc-muted hover:bg-surface-hover hover:text-sc-text"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>
      <div className="mb-3 flex items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-sc-dim" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search posts"
            className="w-full rounded-lg border border-surface-border bg-surface-hover py-1.5 pl-8 pr-2 text-xs text-sc-text placeholder:text-sc-dim focus:outline-none focus:ring-2 focus:ring-brand-500"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          aria-label="Filter by post status"
          className="shrink-0 rounded-lg border border-surface-border bg-surface-hover px-2.5 py-1.5 text-xs text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500"
        >
          <option value="ALL">All posts</option>
          <option value="IDEA">Ideas</option>
          <option value="DRAFT">Drafts</option>
          <option value="SCHEDULED">Scheduled</option>
          <option value="PUBLISHED">Published</option>
          <option value="FAILED">Failed</option>
        </select>
      </div>

      {(accounts.data?.length ?? 0) > 0 && (
        <div className="mb-4 flex items-center gap-1.5 overflow-x-auto pb-1">
          {(accounts.data ?? []).map((a: SocialAccount) => {
            const on = accountFilter.size === 0 || accountFilter.has(a.id);
            return (
              <button
                key={a.id}
                type="button"
                title={a.displayName}
                onClick={() =>
                  setAccountFilter((prev) => {
                    const next = new Set(prev);
                    if (next.has(a.id)) next.delete(a.id);
                    else next.add(a.id);
                    return next;
                  })
                }
                className={`relative shrink-0 rounded-full transition ${
                  on ? '' : 'opacity-30'
                } ${accountFilter.has(a.id) ? 'ring-2 ring-brand-500' : ''}`}
              >
                {a.avatarUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={a.avatarUrl} alt="" className="h-8 w-8 rounded-full object-cover" />
                ) : (
                  <span className="flex h-8 w-8 items-center justify-center rounded-full bg-surface-hover text-xs font-bold text-sc-text">
                    {a.displayName.slice(0, 1).toUpperCase()}
                  </span>
                )}
                <span className="absolute -bottom-0.5 -right-0.5 flex h-3.5 w-3.5 items-center justify-center overflow-hidden rounded-full border border-surface bg-surface">
                  <PlatformIcon platform={a.platform} className="h-3.5 w-3.5" />
                </span>
              </button>
            );
          })}
        </div>
      )}

      {posts.isLoading ? (
        <div className="flex justify-center py-16">
          <Loader2 className="h-6 w-6 animate-spin text-sc-dim" />
        </div>
      ) : (
        <>
          {/* Mobile: vertical day agenda, no horizontal scrolling */}
          <div className="space-y-2 md:hidden">
            {days.map((day) => {
              const key = day.toDateString();
              const dayPosts = byDay.get(key) ?? [];
              const isToday = key === new Date().toDateString();
              return (
                <div
                  key={key}
                  className={`rounded-lg border p-2.5 ${
                    isToday ? 'border-brand-500/50 bg-brand-500/5' : 'border-surface-border bg-surface-hover/20'
                  }`}
                >
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className={`text-xs font-semibold ${isToday ? 'text-brand-300' : 'text-sc-dim'}`}>
                      {day.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' })}
                    </span>
                    <button
                      type="button"
                      onClick={onCreate}
                      aria-label="Create post"
                      className="rounded p-0.5 text-sc-dim hover:bg-surface-hover hover:text-sc-text"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  {dayPosts.length === 0 ? (
                    <p className="text-[11px] text-sc-dim">No posts</p>
                  ) : (
                    <div className="space-y-1.5">{dayPosts.map(renderChip)}</div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Desktop: 7-column week grid, scrolls sideways if narrow */}
          <div className="hidden overflow-x-auto md:block">
            <div className="grid min-w-[56rem] grid-cols-7 gap-2">
              {days.map((day) => {
                const key = day.toDateString();
                const dayPosts = byDay.get(key) ?? [];
                const isToday = key === new Date().toDateString();
                return (
                  <div
                    key={key}
                    className={`min-h-[9rem] rounded-lg border p-2 ${
                      isToday ? 'border-brand-500/50 bg-brand-500/5' : 'border-surface-border bg-surface-hover/20'
                    }`}
                  >
                    <div className="mb-1.5 flex items-center justify-between">
                      <span className={`text-xs font-semibold ${isToday ? 'text-brand-300' : 'text-sc-dim'}`}>
                        {day.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' })}
                      </span>
                      <button
                        type="button"
                        onClick={onCreate}
                        aria-label="Create post"
                        className="rounded p-0.5 text-sc-dim opacity-0 transition-opacity hover:bg-surface-hover hover:text-sc-text [div:hover>&]:opacity-100"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <div className="space-y-1.5">{dayPosts.map(renderChip)}</div>
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}

      {editing && (
        <ComposerModal workspace={workspace} post={editing} onClose={() => setEditing(null)} />
      )}
    </div>
  );
}
