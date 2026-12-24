'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Mail, Megaphone, Loader2 } from 'lucide-react';
import { apiClient, getApiErrorMessage } from '@/lib/api';

interface PreferencesResponse {
  weeklyDigestEnabled: boolean;
  marketingEmailsEnabled: boolean;
}

type PrefKey = keyof PreferencesResponse;

export default function NotificationsSettingsPage() {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<{ key: PrefKey; text: string; ok: boolean } | null>(null);
  const [pending, setPending] = useState<{ key: PrefKey; value: boolean } | null>(null);

  const { data: prefs, isLoading } = useQuery({
    queryKey: ['preferences'],
    queryFn: async () => {
      const res = await apiClient.get<{ data: PreferencesResponse }>('users/me/preferences');
      return res.data.data;
    },
  });

  const mutation = useMutation({
    mutationFn: async (change: { key: PrefKey; value: boolean }) => {
      const res = await apiClient.patch<{ data: PreferencesResponse }>('users/me/preferences', {
        [change.key]: change.value,
      });
      return res.data.data;
    },
    onSuccess: (_data, change) => {
      setPending(null);
      setStatus({ key: change.key, text: change.value ? 'Turned on' : 'Turned off', ok: true });
      void queryClient.invalidateQueries({ queryKey: ['preferences'] });
      setTimeout(() => setStatus(null), 3000);
    },
    onError: (err, change) => {
      setPending(null);
      setStatus({ key: change.key, text: getApiErrorMessage(err), ok: false });
      setTimeout(() => setStatus(null), 3000);
    },
  });

  const valueOf = (key: PrefKey) => (pending?.key === key ? pending.value : prefs?.[key] ?? true);

  const toggle = (key: PrefKey) => {
    const next = !valueOf(key);
    setPending({ key, value: next });
    mutation.mutate({ key, value: next });
  };

  const rows: { key: PrefKey; icon: typeof Mail; title: string; body: string; on: string; off: string }[] = [
    {
      key: 'weeklyDigestEnabled',
      icon: Mail,
      title: 'Weekly Digest',
      body: 'Receive a weekly summary of your activity: tasks completed, credits earned, current balance, and new campaigns.',
      on: 'Enabled - sent every Monday',
      off: 'Disabled',
    },
    {
      key: 'marketingEmailsEnabled',
      icon: Megaphone,
      title: 'Product emails',
      body: 'Occasional invites and tips, like how to launch your first campaign. Account emails such as sign-in codes and password resets are always sent.',
      on: 'Enabled',
      off: 'Disabled - you will not get promotional emails',
    },
  ];

  return (
    <div>
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-sc-text">Notifications</h1>
        <p className="text-sc-muted text-sm mt-1">Manage your email and notification preferences.</p>
      </div>

      <div className="space-y-4 max-w-lg">
        {rows.map((row) => {
          const enabled = valueOf(row.key);
          const busy = mutation.isPending && pending?.key === row.key;
          const message = status?.key === row.key ? status : null;
          return (
            <div key={row.key} className="card-glass rounded-xl p-6">
              <div className="flex items-start gap-4 mb-6">
                <div className="w-10 h-10 rounded-xl bg-brand-500/10 flex items-center justify-center shrink-0">
                  <row.icon className="w-5 h-5 text-brand-400" />
                </div>
                <div>
                  <p className="font-semibold text-sc-text text-sm">{row.title}</p>
                  <p className="text-xs text-sc-dim mt-0.5 leading-relaxed">{row.body}</p>
                </div>
              </div>

              {isLoading ? (
                <div className="flex items-center gap-2 text-sc-dim text-sm">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Loading preferences...
                </div>
              ) : (
                <div className="flex items-center justify-between">
                  <div className="space-y-1">
                    <span className="text-sm text-sc-muted block">{enabled ? row.on : row.off}</span>
                    {message && (
                      <span className={`text-xs block ${message.ok ? 'text-green-400' : 'text-red-400'}`}>
                        {message.text}
                      </span>
                    )}
                  </div>
                  <button
                    onClick={() => toggle(row.key)}
                    disabled={busy}
                    aria-label={`${row.title}: ${enabled ? 'on' : 'off'}`}
                    className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                      enabled ? 'bg-brand-500' : 'bg-sc-soft'
                    } ${busy ? 'opacity-60 cursor-wait' : 'cursor-pointer'}`}
                  >
                    <span
                      className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                        enabled ? 'translate-x-6' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
