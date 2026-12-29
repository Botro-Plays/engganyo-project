'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarX, Loader2, Pencil, Send, Trash2 } from 'lucide-react';

import { getApiErrorMessage } from '@/lib/api';
import { ComposerModal } from './composer-modal';
import {
  PLATFORM_LABEL,
  socialApi,
  type PostStatus,
  type SocialPost,
  type SocialWorkspace,
} from './social-api';
import { PlatformIcon } from '@/components/platform-icon';

const FILTERS: Array<{ key: PostStatus | 'ALL'; label: string }> = [
  { key: 'ALL', label: 'All' },
  { key: 'IDEA', label: 'Ideas' },
  { key: 'DRAFT', label: 'Drafts' },
  { key: 'SCHEDULED', label: 'Scheduled' },
  { key: 'PUBLISHED', label: 'Published' },
  { key: 'FAILED', label: 'Failed' },
];

const STATUS_PILL: Record<PostStatus, string> = {
  IDEA: 'border-purple-500/40 bg-purple-500/10 text-purple-300',
  DRAFT: 'border-surface-border bg-surface-hover text-sc-muted',
  SCHEDULED: 'border-brand-500/50 bg-brand-500/10 text-brand-300',
  PUBLISHED: 'border-green-500/40 bg-green-500/10 text-green-300',
  FAILED: 'border-red-500/40 bg-red-500/10 text-red-300',
};

const TARGET_PILL: Record<string, string> = {
  PENDING: 'border-amber-500/40 bg-amber-500/10 text-amber-300',
  PUBLISHED: 'border-green-500/40 bg-green-500/10 text-green-300',
  FAILED: 'border-red-500/40 bg-red-500/10 text-red-300',
  SKIPPED: 'border-surface-border bg-surface-hover text-sc-muted',
};

function PostCard({
  post,
  workspace,
  onEdit,
}: {
  post: SocialPost;
  workspace: SocialWorkspace;
  onEdit: (post: SocialPost) => void;
}) {
  const qc = useQueryClient();
  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ['social', 'posts', workspace.id] });
    void qc.invalidateQueries({ queryKey: ['social', 'workspaces'] });
  };
  const publish = useMutation({ mutationFn: () => socialApi.publishNow(post.id), onSuccess: invalidate });
  const unschedule = useMutation({ mutationFn: () => socialApi.unschedule(post.id), onSuccess: invalidate });
  const del = useMutation({ mutationFn: () => socialApi.deletePost(post.id), onSuccess: invalidate });
  const actionError = publish.error ?? unschedule.error ?? del.error;

  return (
    <div className="card-glass rounded-xl border border-surface-border p-4">
      <div className="flex items-start justify-between gap-3">
        <p className="whitespace-pre-wrap text-sm text-sc-text">{post.text}</p>
        <span className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${STATUS_PILL[post.status]}`}>
          {post.status}
        </span>
      </div>

      {post.mediaUrls.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {post.mediaUrls.map((u) => (
            <img
              key={u}
              src={u}
              alt="post media"
              className="h-14 w-14 rounded-lg border border-surface-border object-cover"
              onError={(e) => ((e.target as HTMLImageElement).style.display = 'none')}
            />
          ))}
        </div>
      )}

      {post.labels.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {post.labels.map((l) => (
            <span key={l} className="rounded-full bg-surface-hover px-2 py-0.5 text-[11px] text-sc-muted">
              {l}
            </span>
          ))}
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        {post.targets.map((t) => (
          <span
            key={t.id}
            title={t.error ?? t.platformPostId ?? t.status}
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] ${TARGET_PILL[t.status]}`}
          >
            <PlatformIcon platform={t.account.platform} className="h-3.5 w-3.5" />
            {t.account.displayName}
          </span>
        ))}
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-surface-border pt-3">
        <p className="text-xs text-sc-dim">
          {post.status === 'SCHEDULED' && post.scheduledAt
            ? `Scheduled for ${new Date(post.scheduledAt).toLocaleString()}`
            : post.publishedAt
              ? `Published ${new Date(post.publishedAt).toLocaleString()}`
              : `Created ${new Date(post.createdAt).toLocaleString()}`}
        </p>
        <div className="flex items-center gap-2">
          {post.status !== 'PUBLISHED' && (
            <button
              type="button"
              onClick={() => onEdit(post)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-surface-border px-3 py-1.5 text-xs text-sc-muted hover:bg-surface-hover hover:text-sc-text"
            >
              <Pencil className="h-3.5 w-3.5" />
              Edit
            </button>
          )}
          {(post.status === 'DRAFT' || post.status === 'IDEA' || post.status === 'FAILED') && (
            <button
              type="button"
              disabled={publish.isPending}
              onClick={() => {
                if (
                  window.confirm(
                    'Publish now? Once it is live on the selected networks, it cannot be edited or deleted from here.',
                  )
                ) {
                  publish.mutate();
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-500 disabled:opacity-50"
            >
              {publish.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
              Publish Now
            </button>
          )}
          {post.status === 'SCHEDULED' && (
            <button
              type="button"
              disabled={unschedule.isPending}
              onClick={() => unschedule.mutate()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-surface-border px-3 py-1.5 text-xs text-sc-muted hover:bg-surface-hover hover:text-sc-text disabled:opacity-50"
            >
              <CalendarX className="h-3.5 w-3.5" />
              Unschedule
            </button>
          )}
          <button
            type="button"
            disabled={del.isPending}
            onClick={() => {
              const msg =
                post.status === 'PUBLISHED'
                  ? 'Delete this post from Social Studio? This will not remove it from the social network.'
                  : 'Delete this post? This removes it for every selected account.';
              if (window.confirm(msg)) del.mutate();
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-surface-border px-3 py-1.5 text-xs text-sc-muted hover:bg-red-500/10 hover:text-red-300 disabled:opacity-50"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Delete
          </button>
        </div>
      </div>
      {actionError && (
        <p role="alert" className="mt-2 text-xs text-red-300">
          {getApiErrorMessage(actionError)}
        </p>
      )}
    </div>
  );
}

export function PostsTab({ workspace }: { workspace: SocialWorkspace }) {
  const [filter, setFilter] = useState<PostStatus | 'ALL'>('ALL');
  const [editing, setEditing] = useState<SocialPost | null>(null);
  const posts = useQuery({
    queryKey: ['social', 'posts', workspace.id, filter],
    queryFn: () => socialApi.posts(workspace.id, filter === 'ALL' ? {} : { status: filter }),
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-1.5">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            type="button"
            onClick={() => setFilter(f.key)}
            className={`rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors ${
              filter === f.key
                ? 'border-brand-500/60 bg-brand-500/15 text-sc-text'
                : 'border-surface-border text-sc-muted hover:bg-surface-hover hover:text-sc-text'
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {posts.isLoading && (
        <div className="flex justify-center py-12">
          <Loader2 className="h-6 w-6 animate-spin text-sc-dim" />
        </div>
      )}
      {posts.data?.length === 0 && (
        <p className="rounded-xl border border-dashed border-surface-border py-12 text-center text-sm text-sc-muted">
          Nothing here yet. Hit Create Post to get started.
        </p>
      )}
      <div className="grid gap-4 xl:grid-cols-2">
        {(posts.data ?? []).map((p) => (
          <PostCard key={p.id} post={p} workspace={workspace} onEdit={setEditing} />
        ))}
      </div>

      {editing && (
        <ComposerModal workspace={workspace} post={editing} onClose={() => setEditing(null)} />
      )}
    </div>
  );
}
