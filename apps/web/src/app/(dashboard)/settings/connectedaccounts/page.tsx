'use client';

import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Link2, Unlink, CheckCircle2, AlertCircle, Loader2, Send } from 'lucide-react';
import { apiClient, getApiErrorMessage } from '@/lib/api';
import type { ApiResponse } from '@/types';
import { useAuthStore } from '@/store/auth.store';

interface TelegramLinkStatus {
  enabled: boolean;
  botUsername: string;
  linked: {
    telegramUserId: string;
    telegramUsername: string | null;
    telegramFirstName: string | null;
    linkedAt: string;
  } | null;
  pendingClaim: {
    claimId: string;
    telegramUserId: string | null;
    telegramUsername: string | null;
    telegramFirstName: string | null;
    claimedAt: string | null;
    expiresAt: string;
  } | null;
  activeChallenge: {
    claimId: string;
    code: string;
    deepLink: string;
    expiresAt: string;
  } | null;
}

// Timezone-explicit formatting: users must see which clock a timestamp uses.
const fmtWhen = (iso: string | Date) =>
  `${new Date(iso).toLocaleString()} ${Intl.DateTimeFormat().resolvedOptions().timeZone}`;

/** Telegram bot link only. Accepting tasks never needs a linked account; this
 *  is just for people who want the Engganyo bot to message them. */
export default function TelegramSettingsPage() {
  const queryClient = useQueryClient();
  const { user, isAuthenticated } = useAuthStore();
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);

  const { data: tg, isLoading } = useQuery({
    queryKey: ['telegram-link-status', user?.id],
    queryFn: async () => {
      const res = await apiClient.get<ApiResponse<TelegramLinkStatus>>('telegram/linking/status');
      return res.data.data ?? null;
    },
    enabled: !!user && isAuthenticated,
    staleTime: 0,
    retry: false,
    refetchInterval: (q) => {
      const d = q.state.data as TelegramLinkStatus | null | undefined;
      return d?.enabled && !d.linked && (d.activeChallenge || d.pendingClaim) ? 3000 : false;
    },
  });

  const invalidate = () => void queryClient.invalidateQueries({ queryKey: ['telegram-link-status', user?.id] });
  const onError = (err: unknown) => setNotice({ type: 'error', msg: getApiErrorMessage(err) });

  const challengeMutation = useMutation({
    mutationFn: () => apiClient.post('telegram/linking/challenge'),
    onSuccess: invalidate,
    onError,
  });

  const confirmMutation = useMutation({
    mutationFn: (claimId: string) => apiClient.post('telegram/linking/confirm', { claimId }),
    onSuccess: () => {
      invalidate();
      setNotice({ type: 'success', msg: 'Telegram account linked.' });
    },
    onError,
  });

  const declineMutation = useMutation({
    mutationFn: (claimId: string) => apiClient.post('telegram/linking/decline', { claimId }),
    onSuccess: invalidate,
    onError,
  });

  const unlinkMutation = useMutation({
    mutationFn: () => apiClient.delete('telegram/linking/link'),
    onSuccess: (res) => {
      invalidate();
      const reservedUntil = (res.data?.data as { reservedUntil?: string } | undefined)?.reservedUntil;
      const when = reservedUntil ? new Date(reservedUntil) : null;
      setNotice({
        type: 'success',
        msg:
          when && !Number.isNaN(when.getTime())
            ? `Telegram unlinked. You can relink it anytime; other accounts may claim it after ${fmtWhen(when)}.`
            : 'Telegram unlinked.',
      });
    },
    onError,
  });

  const claim = tg?.pendingClaim ?? null;
  const claimName = claim?.telegramUsername ? `@${claim.telegramUsername}` : claim?.telegramFirstName ?? 'this account';
  // Names are not unique - the numeric id disambiguates.
  const claimIdText = claim?.telegramUserId ? ` (id ${claim.telegramUserId})` : '';

  return (
    <div>
      <div className="mb-8">
        <h1 className="text-2xl font-bold text-sc-text">Telegram</h1>
        <p className="text-sc-muted text-sm mt-1">
          Optional. Link Telegram if you want the Engganyo bot to message you. You do not need to link anything to accept tasks.
        </p>
      </div>

      {notice && (
        <div className={`mb-6 flex items-start gap-3 px-4 py-3 rounded-xl border text-sm ${
          notice.type === 'success'
            ? 'bg-green-500/10 border-green-500/30 text-green-400'
            : 'bg-red-500/10 border-red-500/30 text-red-400'
        }`}>
          {notice.type === 'success'
            ? <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            : <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />}
          <span>{notice.msg}</span>
          <button onClick={() => setNotice(null)} className="ml-auto text-sc-dim hover:text-sc-text">✕</button>
        </div>
      )}

      {isLoading ? (
        <div className="card-glass rounded-xl p-5 animate-pulse h-20" />
      ) : !tg?.enabled ? (
        <div className="card-glass rounded-xl p-5 text-sm text-sc-muted">
          Telegram linking is not available right now.
        </div>
      ) : (
        <div className="card-glass rounded-xl p-5 border border-sky-400/20">
          <div className="flex items-center gap-4">
            <div className="w-10 h-10 rounded-xl bg-sky-400/10 flex items-center justify-center shrink-0">
              <Send className="w-5 h-5 text-sky-300" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <p className="font-semibold text-sc-text text-sm">Telegram</p>
                {tg.linked && (
                  <span className="flex items-center gap-1 text-xs text-green-400">
                    <CheckCircle2 className="w-3 h-3" /> Verified
                  </span>
                )}
              </div>
              {tg.linked ? (
                <p className="text-xs text-sc-muted mt-0.5">
                  {tg.linked.telegramUsername ? `@${tg.linked.telegramUsername}` : tg.linked.telegramFirstName ?? 'Linked account'}
                </p>
              ) : (
                <p className="text-xs text-sc-dim mt-0.5">
                  Official bot @{tg.botUsername} verifies your Telegram identity only -
                  it never posts or messages on your behalf.
                </p>
              )}
            </div>

            {tg.linked ? (
              <button
                onClick={() => unlinkMutation.mutate()}
                disabled={unlinkMutation.isPending}
                className="shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-500/10 text-red-400 hover:bg-red-500/20 text-xs font-medium transition-all disabled:opacity-50"
              >
                {unlinkMutation.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Unlink className="w-3.5 h-3.5" />}
                Disconnect
              </button>
            ) : !tg.activeChallenge && !tg.pendingClaim ? (
              <button
                onClick={() => challengeMutation.mutate()}
                disabled={challengeMutation.isPending}
                className="shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-400/10 text-sky-300 hover:opacity-80 text-xs font-medium transition-all disabled:opacity-50"
              >
                {challengeMutation.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Link2 className="w-3.5 h-3.5" />}
                Link via @{tg.botUsername}
              </button>
            ) : null}
          </div>

          {tg.activeChallenge && !tg.pendingClaim && (
            <div className="mt-3 border-t border-surface-border pt-3 flex flex-wrap items-center gap-2 text-xs">
              <span className="text-sc-muted">
                Open @{tg.botUsername} and press <strong className="text-sc-text">Start</strong> if Telegram asks -
                it claims code <code className="px-1.5 py-0.5 rounded bg-surface-hover text-sc-text font-mono">{tg.activeChallenge.code}</code> for you.
                Or send <code className="px-1.5 py-0.5 rounded bg-surface-hover text-sc-text font-mono">/connect {tg.activeChallenge.code}</code> to the bot.
                Expires {fmtWhen(tg.activeChallenge.expiresAt)}.
              </span>
              <a
                href={tg.activeChallenge.deepLink}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-400/10 text-sky-300 font-medium"
              >
                <Send className="w-3.5 h-3.5" /> Open @{tg.botUsername}
              </a>
              <button
                onClick={() => declineMutation.mutate(tg.activeChallenge!.claimId)}
                disabled={declineMutation.isPending}
                className="px-3 py-1.5 rounded-lg bg-surface-hover text-sc-muted hover:text-sc-text font-medium transition-all disabled:opacity-50"
              >
                Cancel
              </button>
            </div>
          )}

          {claim && (
            <div className="mt-3 border-t border-surface-border pt-3 flex flex-wrap items-center gap-2 text-xs">
              <span className="text-sc-muted">
                Telegram account <strong className="text-sc-text">{claimName}{claimIdText}</strong> asked to link.
                Is this your account?
              </span>
              <button
                onClick={() => confirmMutation.mutate(claim.claimId)}
                disabled={confirmMutation.isPending}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-green-500/10 text-green-400 font-medium transition-all disabled:opacity-50"
              >
                {confirmMutation.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                Yes, link it
              </button>
              <button
                onClick={() => declineMutation.mutate(claim.claimId)}
                disabled={declineMutation.isPending}
                className="px-3 py-1.5 rounded-lg bg-surface-hover text-sc-muted hover:text-sc-text font-medium transition-all disabled:opacity-50"
              >
                Not mine
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
