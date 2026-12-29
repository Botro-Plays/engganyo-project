'use client';

import { useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, Lightbulb, Loader2, Save, Send, Smile, X } from 'lucide-react';

import { getApiErrorMessage } from '@/lib/api';
import {
  PLATFORM_LABEL,
  PLATFORM_LIMITS,
  socialApi,
  type SocialPost,
  type SocialWorkspace,
} from './social-api';
import { PlatformIcon } from '@/components/platform-icon';

const toLocalInput = (iso: string) => {
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};

const EMOJIS = [
  '😀', '😂', '😍', '🔥', '👍', '🎉', '💡', '🚀', '❤️', '👏',
  '🙌', '🤝', '💪', '✨', '⭐', '🎯', '📈', '📣', '🛠️', '✅',
  '⏰', '📅', '🆕', '💬', '🤔', '😮', '🙏', '🌍', '☕', '🎁',
  '🏆', '💎', '⚡', '🌟', '📱', '💻', '🔗', '📷', '🎬', '🎵',
];

export function ComposerModal({
  workspace,
  onClose,
  draft,
  post,
}: {
  workspace: SocialWorkspace;
  onClose: () => void;
  draft?: { text?: string; scheduledAt?: string };
  post?: SocialPost;
}) {
  const qc = useQueryClient();
  const accounts = useQuery({
    queryKey: ['social', 'accounts', workspace.id],
    queryFn: () => socialApi.accounts(workspace.id),
  });
  const [selected, setSelected] = useState<Set<string>>(new Set(post?.targets.map((t) => t.accountId) ?? []));
  const [text, setText] = useState(post?.text ?? draft?.text ?? '');
  const [media, setMedia] = useState(post?.mediaUrls.join('\n') ?? '');
  const [labels, setLabels] = useState(post?.labels.join(', ') ?? '');
  const [when, setWhen] = useState(post?.scheduledAt ? toLocalInput(post.scheduledAt) : (draft?.scheduledAt ?? ''));
  const [emojiOpen, setEmojiOpen] = useState(false);
  const textRef = useRef<HTMLTextAreaElement>(null);

  const mediaUrls = useMemo(
    () => media.split('\n').map((u) => u.trim()).filter((u) => u.startsWith('https://')),
    [media],
  );
  const labelList = useMemo(
    () => labels.split(',').map((l) => l.trim()).filter(Boolean).slice(0, 10),
    [labels],
  );

  const selectedAccounts = useMemo(
    () => (accounts.data ?? []).filter((a) => selected.has(a.id)),
    [accounts.data, selected],
  );
  const selectedPlatforms = useMemo(
    () => [...new Set(selectedAccounts.map((a) => a.platform))],
    [selectedAccounts],
  );
  const strictestLimit = useMemo(() => {
    const limits = selectedPlatforms.map((p) => PLATFORM_LIMITS[p]).filter((n): n is number => !!n);
    return limits.length ? Math.min(...limits) : 10000;
  }, [selectedPlatforms]);
  const overLimitPlatforms = useMemo(
    () => selectedPlatforms.filter((p) => (PLATFORM_LIMITS[p] ?? Infinity) < text.length),
    [selectedPlatforms, text],
  );

  const insertEmoji = (emoji: string) => {
    const el = textRef.current;
    if (!el) return setText((t) => t + emoji);
    const start = el.selectionStart ?? text.length;
    const end = el.selectionEnd ?? text.length;
    setText((t) => t.slice(0, start) + emoji + t.slice(end));
    setEmojiOpen(false);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + emoji.length, start + emoji.length);
    });
  };

  const save = useMutation({
    mutationFn: (mode: 'IDEA' | 'DRAFT' | 'SCHEDULED' | 'NOW') => {
      const body = {
        text: text.trim(),
        mediaUrls,
        labels: labelList,
        accountIds: [...selected],
        scheduledAt: mode === 'SCHEDULED' ? new Date(when).toISOString() : mode === 'NOW' ? undefined : null,
      };
      if (post) {
        return socialApi.updatePost(post.id, body).then(async (updated) => {
          if (mode === 'NOW') return socialApi.publishNow(updated.id);
          return updated;
        });
      }
      return socialApi.createPost(workspace.id, {
        ...body,
        scheduledAt: mode === 'SCHEDULED' ? new Date(when).toISOString() : undefined,
        status: mode === 'NOW' ? 'SCHEDULED' : mode,
      }).then(async (created) => {
        if (mode === 'NOW') return socialApi.publishNow(created.id);
        return created;
      });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['social', 'posts', workspace.id] });
      void qc.invalidateQueries({ queryKey: ['social', 'workspaces'] });
      onClose();
    },
  });

  const canSubmit = text.trim().length > 0 && selected.size > 0;
  const canPublish = canSubmit && overLimitPlatforms.length === 0;
  const canSchedule = canPublish && when.length > 0 && new Date(when).getTime() > Date.now();

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/60 p-4 py-8" onClick={onClose}>
      <div
        className="card-glass w-full max-w-2xl rounded-xl border border-surface-border"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-surface-border px-6 py-4">
          <h2 className="text-lg font-semibold text-sc-text">{post ? 'Edit Post' : 'Create Post'}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close composer"
            className="rounded-lg p-1.5 text-sc-muted hover:bg-surface-hover hover:text-sc-text"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-5 px-6 py-5">
          {/* Account picker */}
          <div>
            <div className="mb-2 flex items-center justify-between">
              <p className="text-xs font-semibold uppercase tracking-wide text-sc-dim">
                Post to
              </p>
              {(accounts.data?.length ?? 0) > 1 && (
                <button
                  type="button"
                  onClick={() =>
                    setSelected((prev) =>
                      prev.size === (accounts.data?.length ?? 0)
                        ? new Set()
                        : new Set((accounts.data ?? []).map((a) => a.id)),
                    )
                  }
                  className="text-xs font-medium text-brand-300 hover:text-brand-200"
                >
                  {selected.size === (accounts.data?.length ?? 0) ? 'Clear all' : 'Select all'}
                </button>
              )}
            </div>
            {accounts.isLoading && <Loader2 className="h-4 w-4 animate-spin text-sc-dim" />}
            {accounts.data?.length === 0 && (
              <p className="text-sm text-sc-muted">
                No accounts connected yet. Connect one from the Social Accounts tab first.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              {(accounts.data ?? []).map((a) => {
                const on = selected.has(a.id);
                return (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() =>
                      setSelected((prev) => {
                        const next = new Set(prev);
                        if (next.has(a.id)) next.delete(a.id);
                        else next.add(a.id);
                        return next;
                      })
                    }
                    className={`inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm transition-colors ${
                      on
                        ? 'border-brand-500/60 bg-brand-500/15 text-sc-text'
                        : 'border-surface-border text-sc-muted hover:bg-surface-hover hover:text-sc-text'
                    }`}
                  >
                    <PlatformIcon platform={a.platform} className="h-4 w-4" />
                    {a.displayName}
                    <span className="text-xs text-sc-dim">{PLATFORM_LABEL[a.platform]}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Text */}
          <div>
            <div className="mb-1 flex items-center justify-between">
              <p className="text-xs font-semibold uppercase tracking-wide text-sc-dim">Content</p>
              <span
                className={`text-xs ${overLimitPlatforms.length ? 'font-semibold text-red-300' : 'text-sc-dim'}`}
                title={selectedPlatforms
                  .filter((p) => PLATFORM_LIMITS[p])
                  .map((p) => `${PLATFORM_LABEL[p]}: ${PLATFORM_LIMITS[p]}`)
                  .join(' · ')}
              >
                {text.length}/{strictestLimit}
              </span>
            </div>
            <div className="relative">
              <textarea
                ref={textRef}
                autoFocus
                value={text}
                onChange={(e) => setText(e.target.value)}
                rows={6}
                maxLength={10000}
                placeholder="Write once, publish everywhere..."
                className="w-full rounded-lg border border-surface-border bg-surface-hover px-3 py-2.5 pr-10 text-sm text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500"
              />
              <button
                type="button"
                onClick={() => setEmojiOpen((o) => !o)}
                aria-label="Insert emoji"
                className={`absolute right-2 top-2 rounded-lg p-1.5 transition-colors ${
                  emojiOpen ? 'bg-brand-500/20 text-brand-300' : 'text-sc-dim hover:bg-surface-hover hover:text-sc-text'
                }`}
              >
                <Smile className="h-4 w-4" />
              </button>
              {emojiOpen && (
                <div className="absolute right-0 top-10 z-10 grid w-64 grid-cols-8 gap-0.5 rounded-xl border border-surface-border bg-surface p-2 shadow-xl">
                  {EMOJIS.map((e) => (
                    <button
                      key={e}
                      type="button"
                      onClick={() => insertEmoji(e)}
                      className="rounded p-1 text-base hover:bg-surface-hover"
                    >
                      {e}
                    </button>
                  ))}
                </div>
              )}
            </div>
            {overLimitPlatforms.length > 0 && (
              <p role="alert" className="mt-1.5 text-xs text-red-300">
                Too long for {overLimitPlatforms.map((p) => `${PLATFORM_LABEL[p]} (${PLATFORM_LIMITS[p]})`).join(', ')}.
                Shorten it or remove those accounts to publish.
              </p>
            )}
          </div>

          {/* Media */}
          <div>
            <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-sc-dim">
              Media URLs (one per line, https only)
            </p>
            <textarea
              value={media}
              onChange={(e) => setMedia(e.target.value)}
              rows={2}
              placeholder="https://example.com/image.png"
              className="w-full rounded-lg border border-surface-border bg-surface-hover px-3 py-2 text-sm text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
            {mediaUrls.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-2">
                {mediaUrls.map((u) => (
                  <img
                    key={u}
                    src={u}
                    alt="media preview"
                    className="h-16 w-16 rounded-lg border border-surface-border object-cover"
                    onError={(e) => ((e.target as HTMLImageElement).style.display = 'none')}
                  />
                ))}
              </div>
            )}
          </div>

          {/* Labels + schedule */}
          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-sc-dim">
                Labels (comma separated)
              </p>
              <input
                value={labels}
                onChange={(e) => setLabels(e.target.value)}
                placeholder="promo, launch"
                className="w-full rounded-lg border border-surface-border bg-surface-hover px-3 py-2 text-sm text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500"
              />
            </div>
            <div>
              <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-sc-dim">
                Schedule for
              </p>
              <input
                type="datetime-local"
                value={when}
                onChange={(e) => setWhen(e.target.value)}
                className="w-full rounded-lg border border-surface-border bg-surface-hover px-3 py-2 text-sm text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500"
              />
            </div>
          </div>
        </div>

        {save.error && (
          <p role="alert" className="mx-6 mb-4 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
            {getApiErrorMessage(save.error)}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-surface-border px-6 py-4">
          <button
            type="button"
            disabled={!text.trim() || save.isPending}
            onClick={() => save.mutate('IDEA')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-surface-border px-3 py-2 text-sm text-sc-muted hover:bg-surface-hover hover:text-sc-text disabled:opacity-50"
          >
            <Lightbulb className="h-4 w-4" />
            Save Idea
          </button>
          <button
            type="button"
            disabled={!canSubmit || save.isPending}
            onClick={() => save.mutate('DRAFT')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-surface-border px-3 py-2 text-sm text-sc-muted hover:bg-surface-hover hover:text-sc-text disabled:opacity-50"
          >
            <Save className="h-4 w-4" />
            Save Draft
          </button>
          <button
            type="button"
            disabled={!canSchedule || save.isPending}
            onClick={() => save.mutate('SCHEDULED')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-brand-500/50 bg-brand-500/10 px-3 py-2 text-sm font-medium text-brand-300 hover:bg-brand-500/20 disabled:opacity-50"
          >
            <CalendarClock className="h-4 w-4" />
            Schedule
          </button>
          <button
            type="button"
            disabled={!canPublish || save.isPending}
            onClick={() => {
              if (
                window.confirm(
                  'Publish now? Once it is live on the selected networks, it cannot be edited or deleted from here. Check the text, media and accounts before confirming.',
                )
              ) {
                save.mutate('NOW');
              }
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-500 disabled:opacity-50"
          >
            {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            Publish Now
          </button>
        </div>
      </div>
    </div>
  );
}
