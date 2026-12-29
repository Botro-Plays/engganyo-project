'use client';

import { useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BarChart3,
  CalendarDays,
  LayoutList,
  Link2,
  Loader2,
  PenSquare,
  Plus,
  Users,
} from 'lucide-react';

import { socialApi, type SocialWorkspace } from './social-api';
import { AccountsTab } from './accounts-tab';
import { CalendarTab } from './calendar-tab';
import { PostsTab } from './posts-tab';
import { AnalyticsTab } from './analytics-tab';
import { MembersTab } from './members-tab';
import { ComposerModal } from './composer-modal';

type TabKey = 'accounts' | 'calendar' | 'posts' | 'analytics' | 'members';

const tabs: Array<{ key: TabKey; label: string; icon: typeof Link2 }> = [
  { key: 'accounts', label: 'Social Accounts', icon: Link2 },
  { key: 'calendar', label: 'Calendar', icon: CalendarDays },
  { key: 'posts', label: 'Posts', icon: LayoutList },
  { key: 'analytics', label: 'Analytics', icon: BarChart3 },
  { key: 'members', label: 'Members', icon: Users },
];

function WorkspaceAvatar({ ws }: { ws: SocialWorkspace }) {
  return (
    <span
      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-xs font-bold text-white"
      style={{ backgroundColor: ws.color }}
    >
      {ws.name.slice(0, 2).toUpperCase()}
    </span>
  );
}

export default function SocialStudioPage() {
  const qc = useQueryClient();
  const [workspaceId, setWorkspaceId] = useState<string | null>(null);
  const [tab, setTab] = useState<TabKey>('accounts');
  const [composerOpen, setComposerOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const params = useSearchParams();
  const oauthNotice = useMemo(() => {
    const err = params.get('oauth_error');
    if (err) return { kind: 'error' as const, text: err };
    const connected = params.get('connected');
    if (connected) {
      const n = params.get('count') ?? '1';
      return { kind: 'ok' as const, text: `Connected ${n} ${connected.toLowerCase()} account${n === '1' ? '' : 's'}.` };
    }
    return null;
  }, [params]);

  const workspaces = useQuery({ queryKey: ['social', 'workspaces'], queryFn: socialApi.workspaces });
  const current = useMemo(() => {
    const list = workspaces.data ?? [];
    return list.find((w) => w.id === workspaceId) ?? list[0] ?? null;
  }, [workspaces.data, workspaceId]);
  const list = workspaces.data ?? [];

  const createWs = useMutation({
    mutationFn: (name: string) => socialApi.createWorkspace(name),
    onSuccess: (ws) => {
      void qc.invalidateQueries({ queryKey: ['social', 'workspaces'] });
      setWorkspaceId(ws.id);
      setCreating(false);
      setNewName('');
    },
  });

  return (
    <div className="space-y-6">
      {oauthNotice && (
        <div
          role="status"
          className={`rounded-lg border px-4 py-2.5 text-sm ${
            oauthNotice.kind === 'ok'
              ? 'border-green-500/30 bg-green-500/10 text-green-300'
              : 'border-red-500/30 bg-red-500/10 text-red-300'
          }`}
        >
          {oauthNotice.text}
        </div>
      )}
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold text-sc-text">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/engganyo-loop-96.gif" alt="" className="h-8 w-8 rounded-lg" />
            Social Studio
          </h1>
          <p className="mt-1 text-sm text-sc-muted">
            Plan, schedule and publish across every connected account from one place.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setComposerOpen(true)}
          disabled={!current}
          className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-400 disabled:opacity-50"
        >
          <PenSquare className="h-4 w-4" />
          Create Post
        </button>
      </div>

      {/* Workspace switcher */}
      <div className="card-glass rounded-xl border border-surface-border p-4">
        <div className="flex flex-wrap items-center gap-2">
          {workspaces.isLoading && <Loader2 className="h-4 w-4 animate-spin text-sc-dim" />}
          {list.map((ws) => (
            <button
              key={ws.id}
              type="button"
              onClick={() => setWorkspaceId(ws.id)}
              className={`inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium transition-colors ${
                current?.id === ws.id
                  ? 'border-brand-500/50 bg-brand-500/15 text-sc-text'
                  : 'border-surface-border text-sc-muted hover:bg-surface-hover hover:text-sc-text'
              }`}
            >
              <WorkspaceAvatar ws={ws} />
              {ws.name}
              <span className="text-xs text-sc-dim">
                {ws._count.accounts} acc · {ws._count.posts} posts
              </span>
            </button>
          ))}
          {creating ? (
            <form
              className="flex items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (newName.trim()) createWs.mutate(newName.trim());
              }}
            >
              <input
                autoFocus
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Workspace name"
                className="rounded-lg border border-surface-border bg-surface-hover px-3 py-2 text-sm text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500"
              />
              <button
                type="submit"
                disabled={createWs.isPending || !newName.trim()}
                className="rounded-lg bg-brand-600 px-3 py-2 text-sm font-medium text-white hover:bg-brand-500 disabled:opacity-50"
              >
                {createWs.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Create'}
              </button>
              <button
                type="button"
                onClick={() => setCreating(false)}
                className="rounded-lg border border-surface-border px-3 py-2 text-sm text-sc-muted hover:bg-surface-hover"
              >
                Cancel
              </button>
            </form>
          ) : (
            <button
              type="button"
              onClick={() => setCreating(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-surface-border px-3 py-2 text-sm text-sc-muted hover:bg-surface-hover hover:text-sc-text"
            >
              <Plus className="h-4 w-4" />
              New Workspace
            </button>
          )}
        </div>
        {workspaces.data && list.length === 0 && (
          <p className="mt-3 text-sm text-sc-muted">
            No workspaces yet. Create one to start connecting accounts.
          </p>
        )}
      </div>

      {current && (
        <>
          {/* Tabs */}
          <div className="flex flex-wrap gap-1 border-b border-surface-border">
            {tabs.map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => setTab(t.key)}
                className={`inline-flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-medium transition-colors ${
                  tab === t.key
                    ? 'border-brand-500 text-sc-text'
                    : 'border-transparent text-sc-muted hover:text-sc-text'
                }`}
              >
                <t.icon className="h-4 w-4" />
                {t.label}
              </button>
            ))}
          </div>

          {tab === 'accounts' && <AccountsTab workspace={current} />}
          {tab === 'calendar' && <CalendarTab workspace={current} onCreate={() => setComposerOpen(true)} />}
          {tab === 'posts' && <PostsTab workspace={current} />}
          {tab === 'analytics' && <AnalyticsTab workspace={current} />}
          {tab === 'members' && <MembersTab workspace={current} />}
        </>
      )}

      {composerOpen && current && (
        <ComposerModal workspace={current} onClose={() => setComposerOpen(false)} />
      )}
    </div>
  );
}
