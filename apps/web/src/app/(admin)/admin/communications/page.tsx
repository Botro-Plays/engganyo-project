'use client';

import { useState, useMemo } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  Mail, Send, Loader2, CheckCircle2, AlertTriangle,
  Play, Users, Eye, XCircle, Activity,
  Megaphone, Palette, FileText, Type, MousePointerClick,
  Calendar,
} from 'lucide-react';
import { apiClient, getApiErrorMessage } from '@/lib/api';
import { ConfirmDialog } from '@/components/confirm-dialog';

interface DigestPreview {
  username: string;
  tasksCompleted: number;
  creditsEarned: number;
  currentBalance: number;
  newCampaigns: number;
  weekStart: string;
  weekEnd: string;
  xpEarned: number;
  tasksInProgress: number;
  tasksPending: number;
  totalTasksCompleted: number;
  weeklyRank: number;
  allTimeRank: number;
  streak: number;
}

interface DigestStats {
  totalUsers: number;
  weeklyDigestEnabled: number;
  weeklyDigestDisabled: number;
}

interface TemplatePlaceholder {
  key: string;
  label: string;
  type: 'text' | 'textarea' | 'date';
  example: string;
}

interface AnnouncementTemplate {
  id: string;
  name: string;
  subject: string;
  title: string;
  bodyHtml: string;
  theme: 'blue' | 'amber' | 'rose';
  placeholders: TemplatePlaceholder[];
}

const KNOWN_ROUTES = [
  { label: 'Dashboard', value: 'https://engganyo.com/dashboard' },
  { label: 'Wallet', value: 'https://engganyo.com/wallet' },
  { label: 'Tasks', value: 'https://engganyo.com/tasks' },
  { label: 'Campaigns', value: 'https://engganyo.com/campaigns' },
  { label: 'Leaderboard', value: 'https://engganyo.com/leaderboard' },
  { label: 'Achievements', value: 'https://engganyo.com/achievements' },
  { label: 'Missions', value: 'https://engganyo.com/missions' },
  { label: 'Forum', value: 'https://engganyo.com/forum' },
  { label: 'Settings', value: 'https://engganyo.com/settings' },
  { label: 'Profile', value: 'https://engganyo.com/profile' },
  { label: 'Discover', value: 'https://engganyo.com/discover' },
  { label: 'Custom URL', value: 'custom' },
];

export default function CommunicationsPage() {
  const [status, setStatus] = useState<{ type: 'success' | 'error' | null; message: string } | null>(null);
  const [confirmTrigger, setConfirmTrigger] = useState(false);

  const { data: preview, isLoading: previewLoading } = useQuery({
    queryKey: ['admin', 'digest-preview'],
    queryFn: async () => {
      const res = await apiClient.get<{ data: DigestPreview }>('admin/email/digest-preview');
      return res.data.data;
    },
  });

  const { data: stats, isLoading: statsLoading } = useQuery({
    queryKey: ['admin', 'digest-stats'],
    queryFn: async () => {
      const res = await apiClient.get<{ data: DigestStats }>('admin/email/digest-stats');
      return res.data.data;
    },
  });

  const testDigestMutation = useMutation({
    mutationFn: async () => {
      const res = await apiClient.post<{ data: { sent: boolean; to: string } }>('admin/email/test-digest');
      return res.data.data;
    },
    onSuccess: (data) => {
      setStatus({ type: 'success', message: `Test digest queued to ${data.to}` });
      setTimeout(() => setStatus(null), 5000);
    },
    onError: (err) => {
      setStatus({ type: 'error', message: getApiErrorMessage(err) });
      setTimeout(() => setStatus(null), 5000);
    },
  });

  const triggerMutation = useMutation({
    mutationFn: async () => {
      const res = await apiClient.post<{ data: { queued: number; total: number } }>('admin/email/trigger-digest');
      return res.data.data;
    },
    onSuccess: (data) => {
      setStatus({ type: 'success', message: `Digest queued for ${data.queued}/${data.total} users` });
      setTimeout(() => setStatus(null), 5000);
    },
    onError: (err) => {
      setStatus({ type: 'error', message: getApiErrorMessage(err) });
      setTimeout(() => setStatus(null), 5000);
    },
  });

  return (
    <div>
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-sc-text">Communications</h1>
        <p className="text-sc-muted text-sm mt-1">Email templates, test sends, and delivery controls.</p>
      </div>

      {/* Status banner */}
      {status && (
        <div className={`mb-6 flex items-center gap-2 text-sm px-4 py-3 rounded-lg border ${
          status.type === 'success'
            ? 'bg-green-500/10 border-green-500/20 text-green-400'
            : 'bg-red-500/10 border-red-500/20 text-red-400'
        }`}>
          {status.type === 'success' ? <CheckCircle2 className="w-4 h-4" /> : <AlertTriangle className="w-4 h-4" />}
          {status.message}
        </div>
      )}

      {/* Stats cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
        <div className="card-glass rounded-xl p-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-brand-500/10 flex items-center justify-center">
              <Users className="w-4 h-4 text-brand-400" />
            </div>
            <div>
              <p className="text-xs text-sc-dim">Active Users</p>
              <p className="text-lg font-semibold text-sc-text">
                {statsLoading ? '…' : stats?.totalUsers ?? 0}
              </p>
            </div>
          </div>
        </div>
        <div className="card-glass rounded-xl p-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-green-500/10 flex items-center justify-center">
              <CheckCircle2 className="w-4 h-4 text-green-400" />
            </div>
            <div>
              <p className="text-xs text-sc-dim">Digest Enabled</p>
              <p className="text-lg font-semibold text-sc-text">
                {statsLoading ? '…' : stats?.weeklyDigestEnabled ?? 0}
              </p>
            </div>
          </div>
        </div>
        <div className="card-glass rounded-xl p-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-red-500/10 flex items-center justify-center">
              <XCircle className="w-4 h-4 text-red-400" />
            </div>
            <div>
              <p className="text-xs text-sc-dim">Digest Disabled</p>
              <p className="text-lg font-semibold text-sc-text">
                {statsLoading ? '…' : stats?.weeklyDigestDisabled ?? 0}
              </p>
            </div>
          </div>
        </div>
      </div>

      <AnnouncementComposer onStatus={(s) => setStatus(s)} />

      {/* Preview section */}
      <div className="card-glass rounded-xl p-6 mb-6">
        <div className="flex items-start gap-4 mb-4">
          <div className="w-10 h-10 rounded-xl bg-brand-500/10 flex items-center justify-center shrink-0">
            <Eye className="w-5 h-5 text-brand-400" />
          </div>
          <div>
            <h2 className="font-semibold text-sc-text text-base">Your Digest Preview</h2>
            <p className="text-xs text-sc-dim mt-0.5">
              This is what your weekly digest would look like with your real stats.
            </p>
          </div>
        </div>

        {previewLoading ? (
          <div className="flex items-center gap-2 text-sc-dim text-sm">
            <Loader2 className="w-4 h-4 animate-spin" />
            Loading preview…
          </div>
        ) : preview ? (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <StatBox label="Tasks Done" value={preview.tasksCompleted} color="text-green-400" />
            <StatBox label="Credits" value={preview.creditsEarned} color="text-blue-400" />
            <StatBox label="Balance" value={preview.currentBalance} color="text-accent-400" />
            <StatBox label="New Campaigns" value={preview.newCampaigns} color="text-amber-400" />
            <StatBox label="XP Earned" value={preview.xpEarned} color="text-brand-400" />
            <StatBox label="In Progress" value={preview.tasksInProgress} color="text-cyan-400" />
            <StatBox label="Pending Review" value={preview.tasksPending} color="text-orange-400" />
            <StatBox label="Streak" value={`${preview.streak}d`} color="text-rose-400" />
            <StatBox label="Weekly Rank" value={preview.weeklyRank ? `#${preview.weeklyRank}` : 'Unranked'} color="text-emerald-400" />
            <StatBox label="All-Time Rank" value={preview.allTimeRank ? `#${preview.allTimeRank}` : 'Unranked'} color="text-brand-400" />
            <StatBox label="Total Done" value={preview.totalTasksCompleted} color="text-teal-400" />
            <StatBox label="Period" value={`${preview.weekStart} – ${preview.weekEnd}`} color="text-sc-text" />
          </div>
        ) : (
          <p className="text-sm text-sc-dim">No preview data available.</p>
        )}
      </div>

      {/* Actions section */}
      <div className="card-glass rounded-xl p-6 mb-6">
        <div className="flex items-start gap-4 mb-4">
          <div className="w-10 h-10 rounded-xl bg-brand-500/10 flex items-center justify-center shrink-0">
            <Mail className="w-5 h-5 text-brand-400" />
          </div>
          <div>
            <h2 className="font-semibold text-sc-text text-base">Weekly Digest Controls</h2>
            <p className="text-xs text-sc-dim mt-0.5 leading-relaxed max-w-md">
              Automated email sent every Monday at 9:00 AM UTC to active users.
              Includes personalized task stats, credits earned, balance, leaderboard ranks, and new campaigns.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            onClick={() => testDigestMutation.mutate()}
            disabled={testDigestMutation.isPending}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-brand-500/10 border border-brand-500/20 text-brand-300 hover:bg-brand-500/20 text-sm font-medium transition-all disabled:opacity-50"
          >
            {testDigestMutation.isPending ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Send className="w-4 h-4" />
            )}
            Send test digest to me
          </button>

          <button
            onClick={() => setConfirmTrigger(true)}
            disabled={triggerMutation.isPending}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-amber-500/10 border border-amber-500/20 text-amber-300 hover:bg-amber-500/20 text-sm font-medium transition-all disabled:opacity-50"
          >
            {triggerMutation.isPending ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Play className="w-4 h-4" />
            )}
            Trigger digest now
          </button>
        </div>
      </div>

      {/* Template test sends */}
      <TemplateTestSends onStatus={(s) => setStatus(s)} />

      {/* Live email queue */}
      <QueueStatusCard onStatus={(s) => setStatus(s)} />

      <ConfirmDialog
        open={confirmTrigger}
        title="Trigger Weekly Digest"
        description="This will immediately queue the weekly digest email for all opted-in users. Are you sure?"
        confirmLabel="Trigger"
        isLoading={triggerMutation.isPending}
        onConfirm={() => triggerMutation.mutate()}
        onCancel={() => setConfirmTrigger(false)}
      />
    </div>
  );
}

const TESTABLE_TEMPLATES = [
  { key: 'verification', label: 'Verify email' },
  { key: 'password-reset', label: 'Password reset' },
  { key: 'two-factor', label: 'Sign-in code (2FA)' },
  { key: 'weekly-digest', label: 'Weekly digest' },
  { key: 'announcement', label: 'Announcement' },
  { key: 'campaign-invite', label: 'Campaign invite' },
] as const;

function TemplateTestSends({
  onStatus,
}: {
  onStatus: (s: { type: 'success' | 'error'; message: string }) => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const send = async (template: string) => {
    setBusy(template);
    try {
      const res = await apiClient.post<{ data: { sent: boolean; to: string } }>(
        'admin/email/test-template',
        { template },
      );
      onStatus({ type: 'success', message: `${template} sample sent to ${res.data.data.to}` });
    } catch (err) {
      onStatus({ type: 'error', message: getApiErrorMessage(err) });
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="card-glass rounded-xl p-6 mb-6">
      <div className="flex items-start gap-4 mb-4">
        <div className="w-10 h-10 rounded-xl bg-brand-500/10 flex items-center justify-center shrink-0">
          <Mail className="w-5 h-5 text-brand-400" />
        </div>
        <div>
          <h2 className="font-semibold text-sc-text text-base">Template test sends</h2>
          <p className="text-xs text-sc-dim mt-0.5 leading-relaxed max-w-md">
            Sends a sample of each system template to your own inbox so you can check the theme.
          </p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {TESTABLE_TEMPLATES.map((t) => (
          <button
            key={t.key}
            onClick={() => void send(t.key)}
            disabled={busy !== null}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-brand-500/10 border border-brand-500/20 text-brand-300 hover:bg-brand-500/20 text-xs font-medium transition-all disabled:opacity-50"
          >
            {busy === t.key ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
            {t.label}
          </button>
        ))}
      </div>
    </div>
  );
}

interface QueueStatus {
  paused: boolean;
  counts: { waiting: number; active: number; delayed: number; completed: number; failed: number };
  failed: { id: string; type: string; to: string; attempts: number; reason: string; failedAt: number | null }[];
}

function QueueStatusCard({
  onStatus,
}: {
  onStatus: (s: { type: 'success' | 'error'; message: string }) => void;
}) {
  const { data, isLoading, isError, refetch, isFetching } = useQuery({
    queryKey: ['admin', 'email-queue-status'],
    queryFn: async () => {
      const res = await apiClient.get<{ data: QueueStatus }>('admin/email/queue-status');
      return res.data.data;
    },
    refetchInterval: 10_000,
  });

  const retryMutation = useMutation({
    mutationFn: async () => {
      const res = await apiClient.post<{ data: { retried: number } }>('admin/email/queue-retry-failed', undefined, { skipRetry: true });
      return res.data.data;
    },
    onSuccess: (d) => {
      onStatus({ type: 'success', message: `Re-queued ${d.retried} failed email${d.retried === 1 ? '' : 's'}` });
      void refetch();
    },
    onError: (err) => onStatus({ type: 'error', message: getApiErrorMessage(err) }),
  });

  return (
    <div className="card-glass rounded-xl p-6">
      <div className="flex items-start justify-between gap-4 mb-4 flex-wrap">
        <div className="flex items-start gap-4">
          <div className="w-10 h-10 rounded-xl bg-brand-500/10 flex items-center justify-center shrink-0">
            <Activity className="w-5 h-5 text-brand-400" />
          </div>
          <div>
            <h2 className="font-semibold text-sc-text text-base">Email queue status</h2>
            <p className="text-xs text-sc-dim mt-0.5">
              Live queue depth, refreshed every 10 seconds.{' '}
              <a href="/admin/queues" className="text-brand-400 hover:text-brand-300">All queues</a>
            </p>
          </div>
        </div>
        {data?.paused && (
          <span className="text-xs px-2 py-1 rounded-md bg-amber-500/10 border border-amber-500/20 text-amber-300">Paused</span>
        )}
      </div>

      {isLoading ? (
        <div className="flex items-center gap-2 text-sc-dim text-sm">
          <Loader2 className="w-4 h-4 animate-spin" />
          Loading queue...
        </div>
      ) : isError || !data ? (
        <p className="text-sm text-red-400">Could not load the email queue. Check that Redis is reachable.</p>
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 mb-4">
            <StatBox label="Waiting" value={data.counts.waiting} color="text-sc-text" />
            <StatBox label="Active" value={data.counts.active} color="text-cyan-400" />
            <StatBox label="Delayed" value={data.counts.delayed} color="text-amber-400" />
            <StatBox label="Completed" value={data.counts.completed} color="text-green-400" />
            <StatBox label="Failed" value={data.counts.failed} color={data.counts.failed > 0 ? 'text-red-400' : 'text-sc-text'} />
          </div>

          {data.failed.length > 0 ? (
            <div>
              <div className="flex items-center justify-between mb-2 gap-3 flex-wrap">
                <p className="text-xs text-sc-dim">Most recent failures (recipients masked)</p>
                <button
                  onClick={() => retryMutation.mutate()}
                  disabled={retryMutation.isPending}
                  className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-amber-500/10 border border-amber-500/20 text-amber-300 hover:bg-amber-500/20 text-xs font-medium transition-all disabled:opacity-50"
                >
                  {retryMutation.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                  Retry failed
                </button>
              </div>
              <div className="space-y-2">
                {data.failed.map((job) => (
                  <div key={job.id} className="bg-surface-hover rounded-lg p-3 border border-surface-border text-xs">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span className="text-sc-text font-medium">{job.type}</span>
                      <span className="text-sc-muted">{job.to}</span>
                      <span className="text-sc-dim">{job.attempts} attempt{job.attempts === 1 ? '' : 's'}</span>
                      {job.failedAt && <span className="text-sc-dim">{new Date(job.failedAt).toLocaleString()}</span>}
                    </div>
                    {job.reason && <p className="text-red-400 mt-1 break-words">{job.reason}</p>}
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <p className="text-sm text-sc-dim">No failed emails.</p>
          )}
          {isFetching && !isLoading && <p className="text-[10px] text-sc-dim mt-3">Refreshing...</p>}
        </>
      )}
    </div>
  );
}

const CAMPAIGN_INVITE_TEMPLATE = '__campaign_invite__';

interface InvitePreview {
  segment: string;
  audience: number;
  alreadySent: number;
  wouldSend: number;
}

function CampaignInviteControls({
  onStatus,
}: {
  onStatus: (s: { type: 'success' | 'error'; message: string }) => void;
}) {
  const [segment, setSegment] = useState<'NO_CAMPAIGN' | 'ALL_ACTIVE'>('NO_CAMPAIGN');
  const [limit, setLimit] = useState('200');
  const [preview, setPreview] = useState<InvitePreview | null>(null);
  const [confirming, setConfirming] = useState(false);

  const runLimit = Math.min(1000, Math.max(1, parseInt(limit, 10) || 200));

  const previewMutation = useMutation({
    mutationFn: async () => {
      const res = await apiClient.post<{ data: InvitePreview }>('admin/email/campaign-invite', { segment, dryRun: true });
      return res.data.data;
    },
    onSuccess: (d) => setPreview(d),
    onError: (err) => onStatus({ type: 'error', message: getApiErrorMessage(err) }),
  });

  const sendMutation = useMutation({
    mutationFn: async () => {
      const res = await apiClient.post<{ data: { queued: number; remaining: number; estimatedMinutes: number } }>(
        'admin/email/campaign-invite',
        { segment, limit: runLimit },
        { skipRetry: true },
      );
      return res.data.data;
    },
    onSuccess: (d) => {
      setConfirming(false);
      setPreview(null);
      onStatus({
        type: 'success',
        message: `Campaign invite queued for ${d.queued} users (${d.remaining} still to send, about ${d.estimatedMinutes} min to deliver)`,
      });
    },
    onError: (err) => {
      setConfirming(false);
      onStatus({ type: 'error', message: getApiErrorMessage(err) });
    },
  });

  const sendCount = preview ? Math.min(runLimit, preview.wouldSend) : 0;

  return (
    <div className="rounded-lg border border-surface-border bg-surface-hover/40 p-4 mb-4">
      <p className="text-xs text-sc-dim leading-relaxed max-w-md mb-4">
        Sends the campaign invite email to real users. Every email carries an unsubscribe link, people who opted out
        are skipped, and nobody receives it twice. Use the Campaign invite test send below to check it first.
      </p>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-4">
        <div>
          <label className="flex items-center gap-1.5 text-xs text-sc-dim mb-1.5">
            <Users className="w-3 h-3" /> Audience
          </label>
          <select
            value={segment}
            onChange={(e) => {
              setSegment(e.target.value as 'NO_CAMPAIGN' | 'ALL_ACTIVE');
              setPreview(null);
            }}
            className="w-full bg-surface-hover border border-surface-border rounded-lg px-3 py-2 text-sm text-sc-text focus:outline-none focus:ring-1 focus:ring-brand-500/50"
          >
            <option value="NO_CAMPAIGN">Active users who have not created a campaign</option>
            <option value="ALL_ACTIVE">All active users</option>
          </select>
        </div>
        <div>
          <label className="flex items-center gap-1.5 text-xs text-sc-dim mb-1.5">
            <Send className="w-3 h-3" /> Max recipients this run (1 to 1000)
          </label>
          <input
            type="number"
            min={1}
            max={1000}
            value={limit}
            onChange={(e) => setLimit(e.target.value)}
            className="w-full bg-surface-hover border border-surface-border rounded-lg px-3 py-2 text-sm text-sc-text focus:outline-none focus:ring-1 focus:ring-brand-500/50"
          />
        </div>
      </div>

      {preview && (
        <div className="mb-4 grid grid-cols-3 gap-3">
          <StatBox label="In audience" value={preview.audience} color="text-sc-text" />
          <StatBox label="Already sent" value={preview.alreadySent} color="text-amber-400" />
          <StatBox label="Can receive now" value={preview.wouldSend} color="text-green-400" />
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <button
          onClick={() => previewMutation.mutate()}
          disabled={previewMutation.isPending}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-brand-500/10 border border-brand-500/20 text-brand-300 hover:bg-brand-500/20 text-sm font-medium transition-all disabled:opacity-50"
        >
          {previewMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Eye className="w-4 h-4" />}
          Count recipients
        </button>
        <button
          onClick={() => setConfirming(true)}
          disabled={!preview || sendCount === 0 || sendMutation.isPending}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-amber-500/10 border border-amber-500/20 text-amber-300 hover:bg-amber-500/20 text-sm font-medium transition-all disabled:opacity-40"
        >
          {sendMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
          {preview && sendCount > 0 ? `Send to ${sendCount} users` : 'Send invite'}
        </button>
        {!preview && <span className="text-xs text-sc-dim">Count recipients first to unlock sending.</span>}
      </div>

      <ConfirmDialog
        open={confirming}
        title="Send campaign invite"
        description={`This queues the invite for ${sendCount} real users, spread out over a few minutes. It cannot be recalled once sent. Continue?`}
        confirmLabel="Send invite"
        isLoading={sendMutation.isPending}
        onConfirm={() => sendMutation.mutate()}
        onCancel={() => setConfirming(false)}
      />
    </div>
  );
}

function StatBox({ label, value, color }: { label: string; value: string | number; color: string }) {
  return (
    <div className="bg-surface-hover rounded-lg p-3 border border-surface-border">
      <p className="text-[10px] text-sc-dim uppercase tracking-wider mb-1">{label}</p>
      <p className={`text-lg font-bold ${color}`}>{value}</p>
    </div>
  );
}

function AnnouncementComposer({
  onStatus,
}: {
  onStatus: (s: { type: 'success' | 'error'; message: string }) => void;
}) {
  const [subject, setSubject] = useState('');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [theme, setTheme] = useState<'blue' | 'amber' | 'rose'>('blue');
  const [recipientType, setRecipientType] = useState<'ALL_ACTIVE' | 'DIGEST_ENABLED'>('ALL_ACTIVE');
  const [ctaLabel, setCtaLabel] = useState('');
  const [ctaUrl, setCtaUrl] = useState('');
  const [ctaRoute, setCtaRoute] = useState('');
  const [selectedTemplate, setSelectedTemplate] = useState('');
  const [templateValues, setTemplateValues] = useState<Record<string, string>>({});
  const [showPreview, setShowPreview] = useState(false);
  const [confirmSend, setConfirmSend] = useState(false);

  const templatesQuery = useQuery({
    queryKey: ['admin', 'announcement-templates'],
    queryFn: async () => {
      const res = await apiClient.get<{ data: AnnouncementTemplate[] }>('admin/email/announcement-templates');
      return res.data.data;
    },
  });

  const isInviteBroadcast = selectedTemplate === CAMPAIGN_INVITE_TEMPLATE;
  const currentTemplate = templatesQuery.data?.find((t) => t.id === selectedTemplate);

  const finalValues = useMemo(() => {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(templateValues)) {
      const ph = currentTemplate?.placeholders.find((p) => p.key === k);
      out[k] = ph?.type === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(v)
        ? new Date(`${v}T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
        : v;
    }
    return out;
  }, [templateValues, currentTemplate]);

  const ctaError = ctaLabel.trim() && !ctaUrl.trim()
    ? 'Pick a destination page for the CTA button, or clear the label.'
    : null;

  const buildPayload = () => ({
    subject,
    title,
    bodyHtml: body,
    recipientType,
    theme,
    ctaLabel: ctaLabel.trim() || undefined,
    ctaUrl: ctaLabel.trim() ? ctaUrl.trim() || undefined : undefined,
    templateValues: Object.keys(finalValues).length > 0 ? finalValues : undefined,
  });

  const sendMutation = useMutation({
    mutationFn: async () => {
      const res = await apiClient.post<{ data: { queued: number } }>('admin/email/announcement', buildPayload());
      return res.data.data;
    },
    onSuccess: (data) => {
      onStatus({ type: 'success', message: `Announcement queued for ${data.queued} users` });
      setShowPreview(false);
    },
    onError: (err) => {
      onStatus({ type: 'error', message: getApiErrorMessage(err) });
    },
  });

  const testMutation = useMutation({
    mutationFn: async () => {
      const res = await apiClient.post<{ data: { sent: boolean; to: string } }>('admin/email/test-announcement', buildPayload());
      return res.data.data;
    },
    onSuccess: (data) => {
      onStatus({ type: 'success', message: `Test announcement queued to ${data.to}` });
    },
    onError: (err) => {
      onStatus({ type: 'error', message: getApiErrorMessage(err) });
    },
  });

  const applyTemplate = (id: string) => {
    if (id === CAMPAIGN_INVITE_TEMPLATE) {
      setSelectedTemplate(id);
      setTemplateValues({});
      setShowPreview(false);
      return;
    }
    const tmpl = templatesQuery.data?.find((t) => t.id === id);
    if (!tmpl) {
      // Clear all fields when switching to Custom
      setSubject('');
      setTitle('');
      setBody('');
      setTheme('blue');
      setTemplateValues({});
      setSelectedTemplate('');
      return;
    }
    setSubject(tmpl.subject);
    setTitle(tmpl.title);
    setBody(tmpl.bodyHtml);
    setTheme(tmpl.theme);
    setSelectedTemplate(id);
    // Pre-fill templateValues with empty strings for each placeholder
    const initialValues: Record<string, string> = {};
    tmpl.placeholders.forEach((p) => { initialValues[p.key] = ''; });
    setTemplateValues(initialValues);
  };

  const themeActive = {
    blue: 'border-blue-500/30 bg-blue-500/10 text-blue-300',
    amber: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
    rose: 'border-rose-500/30 bg-rose-500/10 text-rose-300',
  };

  // Compute preview text with placeholders replaced
  const previewSubject = useMemo(() => {
    let s = subject;
    for (const [key, value] of Object.entries(finalValues)) {
      s = s.replace(new RegExp(`\\{\\{\\s*${key}\\s*\\}\\}`, 'g'), () => value || `{{${key}}}`);
    }
    return s;
  }, [subject, finalValues]);

  const previewTitle = useMemo(() => {
    let s = title;
    for (const [key, value] of Object.entries(finalValues)) {
      s = s.replace(new RegExp(`\\{\\{\\s*${key}\\s*\\}\\}`, 'g'), () => value || `{{${key}}}`);
    }
    return s;
  }, [title, finalValues]);

  const canSend = subject.trim() && title.trim() && body.trim();
  const hasUnfilledPlaceholders = currentTemplate
    ? currentTemplate.placeholders.some((p) => !templateValues[p.key]?.trim())
    : /\{\{[^}]+\}\}/.test(subject) || /\{\{[^}]+\}\}/.test(title) || /\{\{[^}]+\}\}/.test(body);

  const renderPlaceholderInput = (p: TemplatePlaceholder) => {
    const value = templateValues[p.key] ?? '';
    const setValue = (v: string) => setTemplateValues((prev) => ({ ...prev, [p.key]: v }));

    if (p.type === 'date') {
      return (
        <div key={p.key}>
          <label className="flex items-center gap-1.5 text-xs text-sc-dim mb-1.5">
            <Calendar className="w-3 h-3" /> {p.label}
          </label>
          <input
            type="date"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            className="w-full bg-surface-hover border border-surface-border rounded-lg px-3 py-2 text-sm text-sc-text focus:outline-none focus:ring-1 focus:ring-brand-500/50 [color-scheme:dark]"
          />
          <p className="text-[10px] text-sc-dim mt-1">Example: {p.example}</p>
        </div>
      );
    }
    if (p.type === 'textarea') {
      return (
        <div key={p.key}>
          <label className="flex items-center gap-1.5 text-xs text-sc-dim mb-1.5">
            <FileText className="w-3 h-3" /> {p.label}
          </label>
          <textarea
            value={value}
            onChange={(e) => setValue(e.target.value)}
            rows={3}
            placeholder={p.example}
            className="w-full bg-surface-hover border border-surface-border rounded-lg px-3 py-2 text-sm text-sc-text placeholder-sc-dim focus:outline-none focus:ring-1 focus:ring-brand-500/50 leading-relaxed"
          />
        </div>
      );
    }
    return (
      <div key={p.key}>
        <label className="flex items-center gap-1.5 text-xs text-sc-dim mb-1.5">
          <Type className="w-3 h-3" /> {p.label}
        </label>
        <input
          type="text"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={p.example}
          className="w-full bg-surface-hover border border-surface-border rounded-lg px-3 py-2 text-sm text-sc-text placeholder-sc-dim focus:outline-none focus:ring-1 focus:ring-brand-500/50"
        />
      </div>
    );
  };

  return (
    <div className="card-glass rounded-xl p-6 mb-6">
      <div className="flex items-start gap-4 mb-5">
        <div className="w-10 h-10 rounded-xl bg-amber-500/10 flex items-center justify-center shrink-0">
          <Megaphone className="w-5 h-5 text-amber-400" />
        </div>
        <div>
          <h2 className="font-semibold text-sc-text text-base">Send Announcement</h2>
          <p className="text-xs text-sc-dim mt-0.5 leading-relaxed max-w-md">
            Compose a maintenance notice, feature launch, or custom broadcast to active users.
          </p>
        </div>
      </div>

      {/* Template selector */}
      <div className="mb-4">
        <label className="block text-xs text-sc-dim mb-1.5">
          Pre-made template <span className="text-sc-dim">(or leave as Custom)</span>
        </label>
        <select
          value={selectedTemplate}
          onChange={(e) => applyTemplate(e.target.value)}
          className="w-full bg-surface-hover border border-surface-border rounded-lg px-3 py-2 text-sm text-sc-text focus:outline-none focus:ring-1 focus:ring-brand-500/50"
        >
          <option value="">Custom (manual compose)</option>
          {templatesQuery.data?.map((t) => (
            <option key={t.id} value={t.id}>{t.name}</option>
          ))}
          <option value={CAMPAIGN_INVITE_TEMPLATE}>Campaign Invite (broadcast)</option>
        </select>
      </div>

      {isInviteBroadcast ? (
        <CampaignInviteControls onStatus={onStatus} />
      ) : (
      <>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-4">
        <div>
          <label className="flex items-center gap-1.5 text-xs text-sc-dim mb-1.5">
            <FileText className="w-3 h-3" /> Subject line
          </label>
          <input
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="e.g. Scheduled Maintenance Tonight"
            className="w-full bg-surface-hover border border-surface-border rounded-lg px-3 py-2 text-sm text-sc-text placeholder-sc-dim focus:outline-none focus:ring-1 focus:ring-brand-500/50"
          />
        </div>
        <div>
          <label className="flex items-center gap-1.5 text-xs text-sc-dim mb-1.5">
            <Type className="w-3 h-3" /> Email title
          </label>
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Scheduled Maintenance"
            className="w-full bg-surface-hover border border-surface-border rounded-lg px-3 py-2 text-sm text-sc-text placeholder-sc-dim focus:outline-none focus:ring-1 focus:ring-brand-500/50"
          />
        </div>
      </div>

      <div className="mb-4">
        <label className="flex items-center gap-1.5 text-xs text-sc-dim mb-1.5">
          <FileText className="w-3 h-3" /> Body (HTML supported)
        </label>
        <textarea
          value={body}
          onChange={(e) => setBody(e.target.value)}
          rows={5}
          placeholder="<p>Write your announcement here. <strong>Bold</strong> and <a href='...'>links</a> are supported.</p>"
          className="w-full bg-surface-hover border border-surface-border rounded-lg px-3 py-2 text-sm text-sc-text placeholder-sc-dim focus:outline-none focus:ring-1 focus:ring-brand-500/50 font-mono leading-relaxed"
        />
      </div>

      {/* Placeholder input fields */}
      {currentTemplate && currentTemplate.placeholders.length > 0 && (
        <div className="mb-4 p-4 rounded-lg bg-surface-hover/50 border border-surface-border/50">
          <h3 className="text-xs font-medium text-sc-muted mb-3 flex items-center gap-1.5">
            <Type className="w-3 h-3" /> Template variables
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {currentTemplate.placeholders.map((p) => renderPlaceholderInput(p))}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-4">
        <div>
          <label className="flex items-center gap-1.5 text-xs text-sc-dim mb-1.5">
            <Palette className="w-3 h-3" /> Theme
          </label>
          <div className="flex gap-2">
            {(['blue', 'amber', 'rose'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTheme(t)}
                className={`flex-1 px-3 py-2 rounded-lg text-xs font-medium border transition-all capitalize ${
                  theme === t ? themeActive[t] : 'border-surface-border bg-surface-hover text-sc-dim'
                }`}
              >
                {t}
              </button>
            ))}
          </div>
        </div>
        <div>
          <label className="flex items-center gap-1.5 text-xs text-sc-dim mb-1.5">
            <Users className="w-3 h-3" /> Recipients
          </label>
          <select
            value={recipientType}
            onChange={(e) => setRecipientType(e.target.value as 'ALL_ACTIVE' | 'DIGEST_ENABLED')}
            className="w-full bg-surface-hover border border-surface-border rounded-lg px-3 py-2 text-sm text-sc-text focus:outline-none focus:ring-1 focus:ring-brand-500/50"
          >
            <option value="ALL_ACTIVE">All active users</option>
            <option value="DIGEST_ENABLED">Digest-enabled only</option>
          </select>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-4">
        <div>
          <label className="flex items-center gap-1.5 text-xs text-sc-dim mb-1.5">
            <MousePointerClick className="w-3 h-3" /> CTA button label
          </label>
          <input
            value={ctaLabel}
            onChange={(e) => {
              setCtaLabel(e.target.value);
              if (!e.target.value.trim()) { setCtaRoute(''); setCtaUrl(''); }
            }}
            placeholder="e.g. Go to Dashboard (optional)"
            className="w-full bg-surface-hover border border-surface-border rounded-lg px-3 py-2 text-sm text-sc-text placeholder-sc-dim focus:outline-none focus:ring-1 focus:ring-brand-500/50"
          />
        </div>
        {ctaLabel && (
          <div>
            <label className="flex items-center gap-1.5 text-xs text-sc-dim mb-1.5">
              <MousePointerClick className="w-3 h-3" /> CTA destination
            </label>
            <select
              value={ctaRoute}
              onChange={(e) => {
                const val = e.target.value;
                setCtaRoute(val);
                if (val === 'custom') {
                  setCtaUrl('');
                } else {
                  setCtaUrl(val);
                }
              }}
              className="w-full bg-surface-hover border border-surface-border rounded-lg px-3 py-2 text-sm text-sc-text focus:outline-none focus:ring-1 focus:ring-brand-500/50"
            >
              <option value="">Select a page…</option>
              {KNOWN_ROUTES.map((r) => (
                <option key={r.value} value={r.value}>{r.label}</option>
              ))}
            </select>
          </div>
        )}
      </div>

      {ctaRoute === 'custom' && (
        <div className="mb-4">
          <label className="flex items-center gap-1.5 text-xs text-sc-dim mb-1.5">
            <MousePointerClick className="w-3 h-3" /> Custom URL
          </label>
          <input
            value={ctaUrl}
            onChange={(e) => setCtaUrl(e.target.value)}
            placeholder="https://engganyo.com/..."
            className="w-full bg-surface-hover border border-surface-border rounded-lg px-3 py-2 text-sm text-sc-text placeholder-sc-dim focus:outline-none focus:ring-1 focus:ring-brand-500/50"
          />
        </div>
      )}

      {/* Preview toggle */}
      {canSend && (
        <div className="mb-4">
          <button
            type="button"
            onClick={() => setShowPreview((v) => !v)}
            className="flex items-center gap-1.5 text-xs text-brand-400 hover:text-brand-300 transition-colors"
          >
            <Eye className="w-3 h-3" />
            {showPreview ? 'Hide preview' : 'Show preview'}
          </button>

          {showPreview && (
            <div className="mt-3 p-4 rounded-lg bg-surface-hover border border-surface-border/50 space-y-2">
              <p className="text-xs text-sc-dim uppercase tracking-wider">Preview</p>
              <p className="text-sm font-medium text-sc-text">{previewSubject}</p>
              <p className="text-sm font-semibold text-sc-text">{previewTitle}</p>
              <div
                className="text-sm text-sc-muted leading-relaxed [&_a]:text-brand-400 [&_a]:underline [&_strong]:text-sc-text"
                dangerouslySetInnerHTML={{ __html: body.replace(/\{\{[^}]+\}\}/g, (m) => {
                  const key = m.replace(/[{}]/g, '').trim();
                  return finalValues[key] || m;
                }) }}
              />
              {ctaLabel && ctaUrl && (
                <div className="pt-2">
                  <span className="inline-block px-4 py-2 rounded-lg text-sm font-medium text-sc-text bg-brand-500/80">
                    {ctaLabel} →
                  </span>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3 pt-1">
        <button
          type="button"
          onClick={() => {
            if (!canSend) return;
            if (hasUnfilledPlaceholders) {
              onStatus({ type: 'error', message: 'Please fill in all template variables before sending.' });
              return;
            }
            if (ctaError) {
              onStatus({ type: 'error', message: ctaError });
              return;
            }
            setConfirmSend(true);
          }}
          disabled={!canSend || sendMutation.isPending || testMutation.isPending}
          className={`inline-flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-medium transition-all disabled:opacity-40 ${
            hasUnfilledPlaceholders
              ? 'bg-rose-500/10 border border-rose-500/20 text-rose-300 hover:bg-rose-500/20'
              : 'bg-amber-500/10 border border-amber-500/20 text-amber-300 hover:bg-amber-500/20'
          }`}
        >
          {sendMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
          Send announcement
        </button>

        <button
          type="button"
          onClick={() => {
            if (!canSend) return;
            if (hasUnfilledPlaceholders) {
              onStatus({ type: 'error', message: 'Please fill in all template variables before sending.' });
              return;
            }
            if (ctaError) {
              onStatus({ type: 'error', message: ctaError });
              return;
            }
            testMutation.mutate();
          }}
          disabled={!canSend || sendMutation.isPending || testMutation.isPending}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-brand-500/10 border border-brand-500/20 text-brand-300 hover:bg-brand-500/20 text-sm font-medium transition-all disabled:opacity-40"
        >
          {testMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Mail className="w-4 h-4" />}
          Send test to me
        </button>

        {!canSend && (
          <p className="text-xs text-sc-dim">Subject, title and body are required.</p>
        )}
        {canSend && hasUnfilledPlaceholders && (
          <p className="text-xs text-rose-500">⚠ Fill in all template variables before sending.</p>
        )}
      </div>

      <ConfirmDialog
        open={confirmSend}
        title="Send Announcement"
        description={`This will send the announcement to all ${recipientType === 'ALL_ACTIVE' ? 'active' : 'digest-enabled'} users. This action cannot be undone.`}
        confirmLabel="Send"
        cancelLabel="Cancel"
        isLoading={sendMutation.isPending}
        onConfirm={() => sendMutation.mutate()}
        onCancel={() => setConfirmSend(false)}
      />
      </>
      )}
    </div>
  );
}
