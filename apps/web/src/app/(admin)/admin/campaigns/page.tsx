'use client';

import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, ExternalLink, CheckCircle2, XCircle, Plus, X, Loader2, Clock, AlertTriangle, Eye, ChevronDown, ChevronUp, BarChart3, Search } from 'lucide-react';
import Link from 'next/link';
import { apiClient, getApiErrorMessage } from '@/lib/api';
import { useSocketEvent } from '@/hooks/use-socket';
import { formatCredits, creditLabel, formatDate, formatDateTime, formatRelativeTime } from '@/lib/utils';
import type { ApiResponse } from '@/types';
import { taskUrlError } from '@/lib/task-url';

const TASK_TYPES = [
  // YouTube engagement task types are disabled for platform-policy compliance.
  'WEBSITE_VISIT',
  'CUSTOM_LINK',
  'TIKTOK_FOLLOW','TIKTOK_LIKE','TIKTOK_COMMENT',
  'INSTAGRAM_FOLLOW','INSTAGRAM_LIKE','INSTAGRAM_COMMENT',
  'TWITTER_FOLLOW','TWITTER_LIKE','TWITTER_RETWEET',
  'FACEBOOK_PAGE_LIKE','TWITCH_FOLLOW','SPOTIFY_FOLLOW','SPOTIFY_STREAM',
  'TELEGRAM_JOIN_CHANNEL','TELEGRAM_JOIN_GROUP','DISCORD_JOIN_SERVER',
  'WHATSAPP_JOIN_GROUP','WHATSAPP_JOIN_COMMUNITY','WHATSAPP_JOIN_CHANNEL',
  'TRUSTPILOT_REVIEW','GOOGLE_REVIEW',
] as const;

interface Submission {
  id: string;
  proofUrl: string;
  submittedAt: string;
  reviewDeadline: string | null;
  escalated: boolean;
  campaign: {
    id: string;
    title: string;
    description: string | null;
    taskType: string;
    targetUrl: string;
    creditPerTask: number;
    totalSlots: number;
    completedSlots: number;
    pendingSlots: number;
    requiresProof: boolean;
    proofInstructions: string | null;
    user: { username: string };
  };
  user: { id: string; username: string };
}

const createTaskSchema = z.object({
  title: z.string().min(5).max(120),
  description: z.string().max(1000).optional(),
  taskType: z.enum(TASK_TYPES),
  targetUrl: z.string().url('Must be a valid URL'),
  totalSlots: z.coerce.number().int().min(1).max(10000),
  creditPerTask: z.coerce.number().int().min(1).max(10000),
  proofInstructions: z.string().max(500).optional(),
  requiresProof: z.boolean().default(true),
  autoVerify: z.boolean().default(true),
}).superRefine((data, ctx) => {
  const err = taskUrlError(data.taskType, data.targetUrl);
  if (err) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['targetUrl'], message: err });
});
type CreateTaskForm = z.infer<typeof createTaskSchema>;

interface PlatformTask {
  id: string; title: string; description: string | null; taskType: string;
  targetUrl: string; totalSlots: number; completedSlots: number; pendingSlots: number;
  creditPerTask: number; requiresProof: boolean; autoVerify: boolean; proofInstructions: string | null;
  createdAt: string; user: { username: string; role: string };
}

interface UserCampaign {
  id: string; title: string; description: string | null; taskType: string; targetUrl: string;
  totalSlots: number; completedSlots: number; pendingSlots: number;
  creditPerTask: number; totalCost: number; status: string; createdAt: string;
  requiresProof: boolean; autoVerify: boolean; proofInstructions: string | null;
  targetCountries: string[]; targetLanguages: string[];
  user: { username: string; role: string };
}

const editTaskSchema = z.object({
  title: z.string().min(5).max(120),
  description: z.string().max(1000).optional(),
  targetUrl: z.string().url('Must be a valid URL'),
  totalSlots: z.coerce.number().int().min(1).max(10000),
  creditPerTask: z.coerce.number().int().min(1).max(10000),
  proofInstructions: z.string().max(500).optional(),
  requiresProof: z.boolean(),
  autoVerify: z.boolean(),
});
type EditTaskForm = z.infer<typeof editTaskSchema>;

// Safe-field edit for user campaigns: funded terms (slots, credits) stay
// locked because the pool was already debited from the creator's wallet.
const editUserCampaignSchema = z.object({
  title: z.string().min(5).max(120),
  description: z.string().max(1000).optional(),
  targetUrl: z.string().url('Must be a valid URL'),
  proofInstructions: z.string().max(500).optional(),
  requiresProof: z.boolean(),
  autoVerify: z.boolean(),
});
type EditUserCampaignForm = z.infer<typeof editUserCampaignSchema>;

const USER_CAMPAIGN_EDITABLE = new Set(['ACTIVE', 'PAUSED', 'DRAFT', 'PENDING_REVIEW']);

const SORT_OPTIONS = [
  { value: 'newest', label: 'Newest first' },
  { value: 'oldest', label: 'Oldest first' },
  { value: 'progress', label: 'Most done' },
  { value: 'slots', label: 'Most slots' },
  { value: 'credits', label: 'Biggest budget' },
] as const;

const SUB_SORT_OPTIONS = [
  { value: 'oldest', label: 'Oldest first' },
  { value: 'newest', label: 'Newest first' },
] as const;

const UC_STATUS_OPTIONS = ['ALL', 'ACTIVE', 'PAUSED', 'PENDING_REVIEW', 'DRAFT', 'COMPLETED', 'CANCELLED', 'REJECTED', 'EXPIRED'] as const;

const STATUS_CHIP: Record<string, string> = {
  ACTIVE: 'bg-green-500/10 text-green-400 border-green-500/20',
  PAUSED: 'bg-amber-500/10 text-amber-400 border-amber-500/20',
  PENDING_REVIEW: 'bg-sky-500/10 text-sky-400 border-sky-500/20',
  DRAFT: 'bg-surface-hover text-sc-muted border-surface-border',
  COMPLETED: 'bg-brand-500/10 text-brand-300 border-brand-500/20',
  CANCELLED: 'bg-red-500/10 text-red-400 border-red-500/20',
};

export default function AdminCampaignsPage() {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<'platform' | 'user' | 'submissions'>('submissions');
  const [ptPage, setPtPage] = useState(1);
  const [ucPage, setUcPage] = useState(1);
  const [subPage, setSubPage] = useState(1);
  const [rejReasons, setRejReasons] = useState<Record<string, string>>({});
  const [actionError, setActionError] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [editing, setEditing] = useState<PlatformTask | null>(null);
  const [editingUserCampaign, setEditingUserCampaign] = useState<UserCampaign | null>(null);
  const [viewingProof, setViewingProof] = useState<Submission | null>(null);
  const [proofImageUrl, setProofImageUrl] = useState<string | null>(null);
  const [proofLoading, setProofLoading] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [ptSearch, setPtSearch] = useState('');
  const [ptSort, setPtSort] = useState('newest');
  const [ucSearch, setUcSearch] = useState('');
  const [ucSort, setUcSort] = useState('newest');
  const [ucStatus, setUcStatus] = useState('ALL');
  const [subSearch, setSubSearch] = useState('');
  const [subSort, setSubSort] = useState('oldest');
  const [ptDebounced, setPtDebounced] = useState('');
  const [ucDebounced, setUcDebounced] = useState('');
  const [subDebounced, setSubDebounced] = useState('');

  useEffect(() => {
    const t = setTimeout(() => setPtDebounced(ptSearch), 300);
    return () => clearTimeout(t);
  }, [ptSearch]);
  useEffect(() => {
    const t = setTimeout(() => setUcDebounced(ucSearch), 300);
    return () => clearTimeout(t);
  }, [ucSearch]);
  useEffect(() => {
    const t = setTimeout(() => setSubDebounced(subSearch), 300);
    return () => clearTimeout(t);
  }, [subSearch]);
  useEffect(() => setPtPage(1), [ptDebounced, ptSort]);
  useEffect(() => setUcPage(1), [ucDebounced, ucSort, ucStatus]);
  useEffect(() => setSubPage(1), [subDebounced, subSort]);

  const inputCls = 'w-full bg-surface-hover border border-surface-border rounded-lg px-3 py-2 text-sm text-sc-text placeholder-sc-dim focus:outline-none focus:ring-2 focus:ring-brand-500';
  const labelCls = 'block text-xs text-sc-muted mb-1';
  const errorCls = 'text-xs text-red-400 mt-0.5';

  // ─── Real-time: refresh on backend events ─────────────────
  useSocketEvent('submission:new', () => {
    void queryClient.invalidateQueries({ queryKey: ['admin', 'submissions'], type: 'all' });
  });
  useSocketEvent('task:reviewed', () => {
    void queryClient.invalidateQueries({ queryKey: ['admin', 'submissions'], type: 'all' });
  });
  useSocketEvent('campaign:updated', () => {
    void queryClient.invalidateQueries({ queryKey: ['admin', 'campaigns', 'user'], type: 'all' });
    void queryClient.invalidateQueries({ queryKey: ['admin', 'tasks'], type: 'all' });
    void queryClient.invalidateQueries({ queryKey: ['discover'], type: 'all' });
    void queryClient.invalidateQueries({ queryKey: ['tasks'], type: 'all' });
  });

  // ─── Create form ──────────────────────────────────────────
  const { register, handleSubmit, reset, watch, setValue, formState: { errors } } = useForm<CreateTaskForm>({
    resolver: zodResolver(createTaskSchema),
    defaultValues: { requiresProof: true, autoVerify: true, totalSlots: 100, creditPerTask: 25 },
  });

  // ─── Edit form ────────────────────────────────────────────
  const { register: regEdit, handleSubmit: handleEdit, reset: resetEdit, setError: setEditError, watch: watchEdit, setValue: setEditValue, formState: { errors: editErrors } } = useForm<EditTaskForm>({
    resolver: zodResolver(editTaskSchema),
  });

  // ─── User campaign edit form ──────────────────────────────
  const { register: regUserEdit, handleSubmit: handleUserEdit, reset: resetUserEdit, setError: setUserEditError, watch: watchUserEdit, setValue: setUserEditValue, formState: { errors: userEditErrors } } = useForm<EditUserCampaignForm>({
    resolver: zodResolver(editUserCampaignSchema),
  });

  const openEdit = (task: PlatformTask) => {
    setEditing(task);
    resetEdit({
      title: task.title,
      description: task.description ?? '',
      targetUrl: task.targetUrl,
      totalSlots: task.totalSlots,
      creditPerTask: task.creditPerTask,
      proofInstructions: task.proofInstructions ?? '',
      requiresProof: task.requiresProof,
      autoVerify: task.autoVerify,
    });
  };

  const openUserCampaignEdit = (c: UserCampaign) => {
    setEditingUserCampaign(c);
    resetUserEdit({
      title: c.title,
      description: c.description ?? '',
      targetUrl: c.targetUrl,
      proofInstructions: c.proofInstructions ?? '',
      requiresProof: c.requiresProof,
      autoVerify: c.autoVerify,
    });
  };

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const openProofModal = async (submission: Submission) => {
    setViewingProof(submission);
    setProofLoading(true);
    try {
      const token = typeof window !== 'undefined' ? localStorage.getItem('access_token') : null;
      const res = await fetch(submission.proofUrl, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error('Failed to load proof');
      const blob = await res.blob();
      setProofImageUrl(URL.createObjectURL(blob));
    } catch {
      setProofImageUrl(null);
    } finally {
      setProofLoading(false);
    }
  };

  const closeProofModal = () => {
    if (proofImageUrl) URL.revokeObjectURL(proofImageUrl);
    setProofImageUrl(null);
    setViewingProof(null);
    setProofLoading(false);
  };

  // ─── Queries ──────────────────────────────────────────────
  const { data: subData, isLoading: subLoading } = useQuery({
    queryKey: ['admin', 'submissions', subPage, subDebounced, subSort],
    queryFn: async () => {
      const res = await apiClient.get<ApiResponse<{ items: Submission[]; meta: { total: number; totalPages: number } }>>(
        `admin/submissions?page=${subPage}&limit=20&search=${encodeURIComponent(subDebounced)}&sort=${subSort}`,
      );
      return res.data.data;
    },
    enabled: tab === 'submissions',
  });

  const reviewSubmissionMutation = useMutation({
    mutationFn: ({ id, action, reason }: { id: string; action: 'approve' | 'reject'; reason?: string }) =>
      apiClient.patch(`admin/submissions/${id}/review`, { action, reason }),
    onMutate: async ({ id }) => {
      // Optimistically remove the reviewed submission from the current page
      await queryClient.cancelQueries({ queryKey: ['admin', 'submissions'], type: 'all' });
      const previousPages = queryClient.getQueriesData<{ items: Submission[]; meta: { total: number; totalPages: number } }>({ queryKey: ['admin', 'submissions'], type: 'all' });
      queryClient.setQueriesData<{ items: Submission[]; meta: { total: number; totalPages: number } }>({ queryKey: ['admin', 'submissions'], type: 'all' }, (old) => {
        if (!old) return old;
        const filtered = old.items.filter((item) => item.id !== id);
        return {
          ...old,
          items: filtered,
          meta: { ...old.meta, total: Math.max(0, old.meta.total - 1) },
        };
      });
      return { previousPages };
    },
    onSuccess: () => {
      setActionError(null);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'submissions'], type: 'all' });
    },
    onError: (err, _vars, context) => {
      setActionError(getApiErrorMessage(err));
      // Rollback optimistic removal
      if (context?.previousPages) {
        for (const [queryKey, data] of context.previousPages) {
          queryClient.setQueryData(queryKey, data);
        }
      }
    },
  });

  const { data: ptData, isLoading: ptLoading } = useQuery({
    queryKey: ['admin', 'tasks', ptPage, ptDebounced, ptSort],
    queryFn: async () => {
      const res = await apiClient.get<ApiResponse<{ items: PlatformTask[]; meta: { total: number; totalPages: number } }>>(
        `admin/tasks?page=${ptPage}&limit=20&search=${encodeURIComponent(ptDebounced)}&sort=${ptSort}`,
      );
      return res.data.data;
    },
    enabled: tab === 'platform',
  });

  const { data: ucData, isLoading: ucLoading } = useQuery({
    queryKey: ['admin', 'campaigns', 'user', ucPage, ucDebounced, ucSort, ucStatus],
    queryFn: async () => {
      const res = await apiClient.get<ApiResponse<{ items: UserCampaign[]; meta: { total: number; totalPages: number } }>>(
        `admin/campaigns/user?page=${ucPage}&limit=20&search=${encodeURIComponent(ucDebounced)}&sort=${ucSort}&status=${ucStatus}`,
      );
      return res.data.data;
    },
    enabled: tab === 'user',
  });

  // ─── Mutations ────────────────────────────────────────────
  const createMutation = useMutation({
    mutationFn: (data: CreateTaskForm) => apiClient.post('admin/tasks', data),
    onSuccess: () => {
      reset();
      setShowCreate(false);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'tasks'] });
      void queryClient.invalidateQueries({ queryKey: ['discover'] });
      void queryClient.invalidateQueries({ queryKey: ['tasks'] });
    },
    onError: (err) => setActionError(getApiErrorMessage(err)),
  });

  const editMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: EditTaskForm }) =>
      apiClient.patch(`admin/tasks/${id}`, data),
    onSuccess: () => {
      setEditing(null);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'tasks'] });
      void queryClient.invalidateQueries({ queryKey: ['discover'] });
      void queryClient.invalidateQueries({ queryKey: ['tasks'] });
    },
    onError: (err) => setActionError(getApiErrorMessage(err)),
  });

  const cancelMutation = useMutation({
    mutationFn: (id: string) => apiClient.delete(`admin/tasks/${id}`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'tasks'] });
      void queryClient.invalidateQueries({ queryKey: ['discover'] });
      void queryClient.invalidateQueries({ queryKey: ['tasks'] });
    },
    onError: (err) => setActionError(getApiErrorMessage(err)),
  });

  const editUserCampaignMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: EditUserCampaignForm }) =>
      apiClient.patch(`admin/campaigns/${id}`, data),
    onSuccess: () => {
      setEditingUserCampaign(null);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'campaigns', 'user'] });
      void queryClient.invalidateQueries({ queryKey: ['discover'] });
      void queryClient.invalidateQueries({ queryKey: ['tasks'] });
    },
    onError: (err) => setActionError(getApiErrorMessage(err)),
  });

  const cancelUserCampaignMutation = useMutation({
    mutationFn: (id: string) => apiClient.delete(`admin/campaigns/${id}`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'campaigns', 'user'] });
      void queryClient.invalidateQueries({ queryKey: ['discover'] });
      void queryClient.invalidateQueries({ queryKey: ['tasks'] });
    },
    onError: (err) => setActionError(getApiErrorMessage(err)),
  });

  return (
    <div>
      {/* Header */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-sc-text">Campaigns</h1>
          <p className="text-sc-muted text-sm mt-1">Review user campaigns or manage platform tasks.</p>
        </div>
        <button
          onClick={() => setShowCreate(true)}
          className="flex items-center gap-2 px-4 py-2 rounded-lg bg-brand-600 hover:bg-brand-700 text-sc-text text-sm font-medium transition-colors"
        >
          <Plus className="w-4 h-4" /> Create Platform Task
        </button>
      </div>

      {/* Tabs */}
      <div className="flex gap-1 mb-6 bg-surface-hover rounded-lg p-1 w-fit max-w-full overflow-x-auto">
        {(['platform', 'user', 'submissions'] as const).map((t) => (
          <button key={t} onClick={() => setTab(t)}
            className={`whitespace-nowrap px-4 py-1.5 rounded-md text-sm font-medium transition-all ${tab === t ? 'bg-surface-card text-sc-text shadow' : 'text-sc-dim hover:text-sc-text'}`}>
            {t === 'platform' ? 'Platform Tasks' : t === 'user' ? 'User Campaigns' : 'Proof Review'}
          </button>
        ))}
      </div>

      {actionError && (
        <div className="mb-4 px-4 py-2.5 rounded-lg bg-red-500/10 border border-red-500/30 text-red-400 text-sm">{actionError}</div>
      )}

      {/* ── Platform Tasks tab ─────────────────────────────── */}
      {tab === 'platform' && (
        <>
          <div className="flex flex-col sm:flex-row gap-2 mb-4">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-sc-dim pointer-events-none" />
              <input
                value={ptSearch}
                onChange={(e) => setPtSearch(e.target.value)}
                placeholder="Search by title, URL, or description..."
                className="w-full bg-surface-hover border border-surface-border rounded-lg pl-9 pr-3 py-2 text-sm text-sc-text placeholder-sc-dim focus:outline-none focus:ring-2 focus:ring-brand-500"
              />
            </div>
            <select
              value={ptSort}
              onChange={(e) => setPtSort(e.target.value)}
              className="bg-surface-hover border border-surface-border rounded-lg px-3 py-2 text-sm text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500"
              aria-label="Sort platform tasks"
            >
              {SORT_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </div>
          {ptLoading ? (
            <div className="space-y-3">
              {Array.from({ length: 4 }).map((_, i) => <div key={i} className="card-glass rounded-xl p-5 animate-pulse h-24" />)}
            </div>
          ) : !ptData?.items.length ? (
            <div className="card-glass rounded-2xl p-12 text-center">
              {ptDebounced ? (
                <>
                  <p className="text-sc-text font-medium mb-1">No tasks match &quot;{ptDebounced}&quot;.</p>
                  <p className="text-sc-dim text-sm">Try a different search term or clear the search.</p>
                </>
              ) : (
                <>
                  <p className="text-sc-text font-medium mb-1">No platform tasks yet.</p>
                  <p className="text-sc-dim text-sm">Click &quot;Create Platform Task&quot; to add one.</p>
                </>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              {ptData.items.map((t) => {
                const available = t.totalSlots - t.completedSlots - t.pendingSlots;
                return (
                  <div key={t.id} className="card-glass rounded-xl p-5 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-sc-text truncate">{t.title}</p>
                      <dl className="mt-1.5 grid grid-cols-1 sm:grid-cols-3 gap-x-4 gap-y-1 text-xs">
                        <div className="min-w-0 break-words"><dt className="inline text-sc-dim">Type: </dt><dd className="inline text-sc-text">{t.taskType.replace(/_/g, ' ')}</dd></div>
                        <div className="min-w-0 break-words"><dt className="inline text-sc-dim">Reward: </dt><dd className="inline text-sc-text">{formatCredits(t.creditPerTask)} {creditLabel(t.creditPerTask)} / completion</dd></div>
                        <div className="min-w-0 break-words"><dt className="inline text-sc-dim">Slots: </dt><dd className="inline text-sc-text">{t.completedSlots} done · {t.pendingSlots} pending · {available} free of {t.totalSlots}</dd></div>
                        <div className="min-w-0 break-words"><dt className="inline text-sc-dim">Created by: </dt><dd className="inline text-sc-text">@{t.user.username}</dd></div>
                        <div className="min-w-0 break-words"><dt className="inline text-sc-dim">Created: </dt><dd className="inline text-sc-text">{formatDateTime(t.createdAt)}</dd></div>
                      </dl>
                      <a href={t.targetUrl} target="_blank" rel="noopener noreferrer"
                        className="inline-flex max-w-full items-center gap-1 break-all text-xs text-sc-dim hover:text-brand-400 mt-1.5 transition-colors">
                        {t.targetUrl.slice(0, 55)}{t.targetUrl.length > 55 ? '…' : ''}
                        <ExternalLink className="w-3 h-3 shrink-0" />
                      </a>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <a
                        href={t.targetUrl} target="_blank" rel="noopener noreferrer"
                        className="shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-brand-500/10 text-brand-400 hover:bg-brand-500/20 text-xs font-medium transition-all"
                      >
                        <ExternalLink className="w-3.5 h-3.5" /> Open
                      </a>
                      <button onClick={() => openEdit(t)}
                        className="shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-brand-500/10 text-brand-400 hover:bg-brand-500/20 text-xs font-medium transition-all">
                        <Loader2 className="w-3 h-3 hidden" /> Edit
                      </button>
                      <button onClick={() => cancelMutation.mutate(t.id)}
                        disabled={cancelMutation.isPending}
                        className="shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-500/10 text-red-400 hover:bg-red-500/20 text-xs font-medium transition-all disabled:opacity-50">
                        <Loader2 className="w-3 h-3 animate-spin hidden" /> Cancel
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          {(ptData?.meta.totalPages ?? 0) > 1 && (
            <div className="flex items-center justify-between mt-4 text-sm text-sc-dim">
              <span>{ptData?.meta.total} tasks</span>
              <div className="flex items-center gap-2">
                <button onClick={() => setPtPage((p) => p - 1)} disabled={ptPage <= 1} className="p-1 rounded hover:bg-surface-hover disabled:opacity-40"><ChevronLeft className="w-4 h-4" /></button>
                <span>Page {ptPage} / {ptData?.meta.totalPages}</span>
                <button onClick={() => setPtPage((p) => p + 1)} disabled={ptPage >= (ptData?.meta.totalPages ?? 1)} className="p-1 rounded hover:bg-surface-hover disabled:opacity-40"><ChevronRight className="w-4 h-4" /></button>
              </div>
            </div>
          )}
        </>
      )}

      {/* ── User Campaigns tab ─────────────────────────────── */}
      {tab === 'user' && (
        <>
          <div className="flex flex-col sm:flex-row gap-2 mb-4">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-sc-dim pointer-events-none" />
              <input
                value={ucSearch}
                onChange={(e) => setUcSearch(e.target.value)}
                placeholder="Search by title, URL, or @username..."
                className="w-full bg-surface-hover border border-surface-border rounded-lg pl-9 pr-3 py-2 text-sm text-sc-text placeholder-sc-dim focus:outline-none focus:ring-2 focus:ring-brand-500"
              />
            </div>
            <select
              value={ucStatus}
              onChange={(e) => setUcStatus(e.target.value)}
              className="bg-surface-hover border border-surface-border rounded-lg px-3 py-2 text-sm text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500"
              aria-label="Filter by status"
            >
              {UC_STATUS_OPTIONS.map((s) => <option key={s} value={s}>{s === 'ALL' ? 'All statuses' : s.replace(/_/g, ' ')}</option>)}
            </select>
            <select
              value={ucSort}
              onChange={(e) => setUcSort(e.target.value)}
              className="bg-surface-hover border border-surface-border rounded-lg px-3 py-2 text-sm text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500"
              aria-label="Sort user campaigns"
            >
              {SORT_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </div>
          {ucLoading ? (
            <div className="space-y-3">
              {Array.from({ length: 4 }).map((_, i) => <div key={i} className="card-glass rounded-xl p-5 animate-pulse h-24" />)}
            </div>
          ) : !ucData?.items.length ? (
            <div className="card-glass rounded-2xl p-12 text-center">
              {ucDebounced || ucStatus !== 'ALL' ? (
                <>
                  <p className="text-sc-text font-medium mb-1">No campaigns match your filters.</p>
                  <p className="text-sc-dim text-sm">Try a different search or set the status filter to All.</p>
                </>
              ) : (
                <>
                  <p className="text-sc-text font-medium mb-1">No user campaigns yet.</p>
                  <p className="text-sc-dim text-sm">Campaigns created by users will appear here.</p>
                </>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              {ucData.items.map((c) => {
                const available = c.totalSlots - c.completedSlots - c.pendingSlots;
                return (
                  <div key={c.id} className="card-glass rounded-xl p-5 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="font-semibold text-sc-text break-words">{c.title}</p>
                        <span className={`inline-flex items-center px-1.5 py-0.5 rounded border text-[10px] font-semibold ${STATUS_CHIP[c.status] ?? 'bg-surface-hover text-sc-muted border-surface-border'}`}>
                          {c.status.replace(/_/g, ' ')}
                        </span>
                      </div>
                      <dl className="mt-1.5 grid grid-cols-1 sm:grid-cols-3 gap-x-4 gap-y-1 text-xs">
                        <div className="min-w-0 break-words"><dt className="inline text-sc-dim">Type: </dt><dd className="inline text-sc-text">{c.taskType.replace(/_/g, ' ')}</dd></div>
                        <div className="min-w-0 break-words"><dt className="inline text-sc-dim">Reward: </dt><dd className="inline text-sc-text">{formatCredits(c.creditPerTask)} {creditLabel(c.creditPerTask)} / completion</dd></div>
                        <div className="min-w-0 break-words"><dt className="inline text-sc-dim">Slots: </dt><dd className="inline text-sc-text">{c.completedSlots} done · {c.pendingSlots} pending · {available} free of {c.totalSlots}</dd></div>
                        <div className="min-w-0 break-words"><dt className="inline text-sc-dim">Budget: </dt><dd className="inline text-sc-text">{formatCredits(c.totalCost)} {creditLabel(c.totalCost)}</dd></div>
                        <div className="min-w-0 break-words"><dt className="inline text-sc-dim">Verify: </dt><dd className={`inline font-medium ${c.autoVerify ? 'text-green-400' : 'text-amber-400'}`}>{c.autoVerify ? 'Auto verify' : 'Manual review'}</dd></div>
                        <div className="min-w-0 break-words"><dt className="inline text-sc-dim">Created by: </dt><dd className="inline text-sc-text">@{c.user.username}</dd></div>
                        <div className="min-w-0 break-words"><dt className="inline text-sc-dim">Created: </dt><dd className="inline text-sc-text">{formatDateTime(c.createdAt)}</dd></div>
                        <div className="sm:col-span-3 min-w-0 break-words"><dt className="inline text-sc-dim">Targeting: </dt><dd className="inline text-sc-text">
                          {(c.targetCountries ?? []).length ? `Countries: ${c.targetCountries.join(', ')}` : 'Worldwide'}
                          {c.targetLanguages?.length ? ` · Languages: ${c.targetLanguages.join(', ')}` : ''}
                        </dd></div>
                      </dl>
                      <a href={c.targetUrl} target="_blank" rel="noopener noreferrer"
                        className="inline-flex max-w-full items-center gap-1 break-all text-xs text-sc-dim hover:text-brand-400 mt-1.5 transition-colors">
                        {c.targetUrl.slice(0, 55)}{c.targetUrl.length > 55 ? '…' : ''}
                        <ExternalLink className="w-3 h-3 shrink-0" />
                      </a>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <a
                        href={c.targetUrl} target="_blank" rel="noopener noreferrer"
                        className="shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-brand-500/10 text-brand-400 hover:bg-brand-500/20 text-xs font-medium transition-all"
                      >
                        <ExternalLink className="w-3.5 h-3.5" /> Open
                      </a>
                      <Link
                        href={`/campaigns/${c.id}/analytics`}
                        className="shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-surface-hover text-sc-muted hover:text-sc-text text-xs font-medium transition-all"
                      >
                        <BarChart3 className="w-3.5 h-3.5" /> Analytics
                      </Link>
                      {USER_CAMPAIGN_EDITABLE.has(c.status) && (
                        <button onClick={() => openUserCampaignEdit(c)}
                          className="shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-brand-500/10 text-brand-400 hover:bg-brand-500/20 text-xs font-medium transition-all">
                          Edit
                        </button>
                      )}
                      {USER_CAMPAIGN_EDITABLE.has(c.status) && (
                        <button onClick={() => cancelUserCampaignMutation.mutate(c.id)}
                          disabled={cancelUserCampaignMutation.isPending}
                          className="shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-500/10 text-red-400 hover:bg-red-500/20 text-xs font-medium transition-all disabled:opacity-50">
                          <Loader2 className="w-3 h-3 animate-spin hidden" /> Cancel
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          {(ucData?.meta.totalPages ?? 0) > 1 && (
            <div className="flex items-center justify-between mt-4 text-sm text-sc-dim">
              <span>{ucData?.meta.total} campaigns</span>
              <div className="flex items-center gap-2">
                <button onClick={() => setUcPage((p) => p - 1)} disabled={ucPage <= 1} className="p-1 rounded hover:bg-surface-hover disabled:opacity-40"><ChevronLeft className="w-4 h-4" /></button>
                <span>Page {ucPage} / {ucData?.meta.totalPages}</span>
                <button onClick={() => setUcPage((p) => p + 1)} disabled={ucPage >= (ucData?.meta.totalPages ?? 1)} className="p-1 rounded hover:bg-surface-hover disabled:opacity-40"><ChevronRight className="w-4 h-4" /></button>
              </div>
            </div>
          )}
        </>
      )}

      {/* ── Proof Review tab ──────────────────────────────── */}
      {tab === 'submissions' && (
        <>
          <div className="flex flex-col sm:flex-row gap-2 mb-4">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-sc-dim pointer-events-none" />
              <input
                value={subSearch}
                onChange={(e) => setSubSearch(e.target.value)}
                placeholder="Search by campaign title or @username..."
                className="w-full bg-surface-hover border border-surface-border rounded-lg pl-9 pr-3 py-2 text-sm text-sc-text placeholder-sc-dim focus:outline-none focus:ring-2 focus:ring-brand-500"
              />
            </div>
            <select
              value={subSort}
              onChange={(e) => setSubSort(e.target.value)}
              className="bg-surface-hover border border-surface-border rounded-lg px-3 py-2 text-sm text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500"
              aria-label="Sort submissions"
            >
              {SUB_SORT_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </div>
          {subLoading ? (
            <div className="space-y-3">{Array.from({ length: 4 }).map((_, i) => <div key={i} className="card-glass rounded-xl p-5 animate-pulse h-24" />)}</div>
          ) : !subData?.items.length ? (
            <div className="card-glass rounded-2xl p-12 text-center">
              <CheckCircle2 className="w-10 h-10 text-green-400 mx-auto mb-3" />
              {subDebounced ? (
                <>
                  <p className="text-sc-text font-medium mb-1">No submissions match &quot;{subDebounced}&quot;.</p>
                  <p className="text-sc-dim text-sm">Try a different search term or clear the search.</p>
                </>
              ) : (
                <>
                  <p className="text-sc-text font-medium mb-1">All caught up!</p>
                  <p className="text-sc-dim text-sm">No proof submissions awaiting review.</p>
                </>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              {subData.items.map((s) => (
                <div key={s.id} className="card-glass rounded-xl p-5">
                  <div className="flex items-start justify-between gap-4">
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-sc-text truncate">{s.campaign.title}</p>
                      <p className="text-xs text-sc-dim mt-0.5">
                        by @{s.user.username} · {s.campaign.taskType.replace(/_/g, ' ')} · {formatCredits(s.campaign.creditPerTask)} {creditLabel(s.campaign.creditPerTask)}
                      </p>
                      <div className="flex items-center gap-2 mt-1.5">
                        <span className="flex items-center gap-1 text-[11px] text-sc-muted">
                          <Clock className="w-3 h-3" />
                          {formatRelativeTime(s.submittedAt)}
                        </span>
                        {s.escalated && (
                          <span className="flex items-center gap-1 text-[11px] font-medium px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-400 border border-amber-500/20">
                            <AlertTriangle className="w-3 h-3" />
                            Escalated
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        onClick={() => openProofModal(s)}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-surface-hover text-sc-muted hover:text-sc-text text-xs transition-colors"
                      >
                        <Eye className="w-3.5 h-3.5" /> View Proof
                      </button>
                      <button
                        onClick={() => toggleExpand(s.id)}
                        className="p-1.5 rounded-lg text-sc-dim hover:text-sc-text hover:bg-surface-hover transition-colors"
                        title="Toggle details"
                      >
                        {expandedIds.has(s.id) ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  {expandedIds.has(s.id) && (
                    <div className="mt-4 pt-4 border-t border-surface-border space-y-2 text-xs text-sc-muted">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div><span className="text-sc-dim">Campaign:</span> <span className="text-sc-text">{s.campaign.title}</span></div>
                        <div><span className="text-sc-dim">Creator:</span> <span className="text-sc-text">@{s.campaign.user.username}</span></div>
                        <div><span className="text-sc-dim">Target:</span> <a href={s.campaign.targetUrl} target="_blank" rel="noopener noreferrer" className="text-brand-400 hover:underline">{s.campaign.targetUrl.slice(0, 50)}{s.campaign.targetUrl.length > 50 ? '…' : ''}</a></div>
                        <div><span className="text-sc-dim">Task Type:</span> <span className="text-sc-text">{s.campaign.taskType.replace(/_/g, ' ')}</span></div>
                        <div><span className="text-sc-dim">Slots:</span> <span className="text-sc-text">{s.campaign.completedSlots}/{s.campaign.totalSlots} done · {s.campaign.pendingSlots} pending</span></div>
                        <div><span className="text-sc-dim">Submitted:</span> <span className="text-sc-text">{formatDate(s.submittedAt)}</span></div>
                      </div>
                      {s.campaign.proofInstructions && (
                        <div className="mt-1"><span className="text-sc-dim">Instructions:</span> <span className="text-sc-text">{s.campaign.proofInstructions}</span></div>
                      )}
                    </div>
                  )}

                  <div className="flex flex-wrap gap-2 items-center mt-3">
                    <input
                      value={rejReasons[s.id] ?? ''}
                      onChange={(e) => setRejReasons((r) => ({ ...r, [s.id]: e.target.value }))}
                      placeholder="Rejection reason (optional)..."
                      className="flex-1 min-w-[10rem] bg-surface-hover border border-surface-border rounded-lg px-3 py-1.5 text-xs text-sc-text placeholder-sc-dim focus:outline-none focus:ring-1 focus:ring-red-500"
                    />
                    <button
                      onClick={() => reviewSubmissionMutation.mutate({ id: s.id, action: 'approve' })}
                      disabled={reviewSubmissionMutation.isPending}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-green-500/10 text-green-400 hover:bg-green-500/20 text-xs font-medium transition-all disabled:opacity-50">
                      <CheckCircle2 className="w-3.5 h-3.5" /> Approve
                    </button>
                    <button
                      onClick={() => reviewSubmissionMutation.mutate({ id: s.id, action: 'reject', reason: rejReasons[s.id] })}
                      disabled={reviewSubmissionMutation.isPending}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-500/10 text-red-400 hover:bg-red-500/20 text-xs font-medium transition-all disabled:opacity-50">
                      <XCircle className="w-3.5 h-3.5" /> Reject
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
          {(subData?.meta.totalPages ?? 0) > 1 && (
            <div className="flex items-center justify-between mt-4 text-sm text-sc-dim">
              <span>{subData?.meta.total} pending</span>
              <div className="flex items-center gap-2">
                <button onClick={() => setSubPage((p) => p - 1)} disabled={subPage <= 1} className="p-1 rounded hover:bg-surface-hover disabled:opacity-40"><ChevronLeft className="w-4 h-4" /></button>
                <span>Page {subPage} / {subData?.meta.totalPages}</span>
                <button onClick={() => setSubPage((p) => p + 1)} disabled={subPage >= (subData?.meta.totalPages ?? 1)} className="p-1 rounded hover:bg-surface-hover disabled:opacity-40"><ChevronRight className="w-4 h-4" /></button>
              </div>
            </div>
          )}
        </>
      )}

      {/* ── Create Modal ──────────────────────────────────── */}
      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="bg-surface-card border border-surface-border rounded-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto p-6">
            <div className="flex items-center justify-between mb-5">
              <h2 className="text-lg font-semibold text-sc-text">Create Platform Task</h2>
              <button onClick={() => { setShowCreate(false); reset(); setActionError(null); }} className="text-sc-dim hover:text-sc-text"><X className="w-5 h-5" /></button>
            </div>
            <form onSubmit={handleSubmit((d) => createMutation.mutate(d))} className="space-y-4">
              <div>
                <label className={labelCls}>Task Type *</label>
                <select {...register('taskType')} className={inputCls}>
                  {TASK_TYPES.map((t) => <option key={t} value={t}>{t.replace(/_/g, ' ')}</option>)}
                </select>
                {errors.taskType && <p className={errorCls}>{errors.taskType.message}</p>}
              </div>
              <div>
                <label className={labelCls}>Title *</label>
                <input {...register('title')} placeholder="Subscribe to our YouTube channel" className={inputCls} />
                {errors.title && <p className={errorCls}>{errors.title.message}</p>}
              </div>
              <div>
                <label className={labelCls}>Description</label>
                <textarea {...register('description')} rows={2} placeholder="Optional description..." className={inputCls} />
              </div>
              <div>
                <label className={labelCls}>Target URL *</label>
                <input {...register('targetUrl')} placeholder="https://youtube.com/@channel" className={inputCls} />
                {errors.targetUrl && <p className={errorCls}>{errors.targetUrl.message}</p>}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className={labelCls}>Total Slots *</label>
                  <input {...register('totalSlots')} type="number" min={1} className={inputCls} />
                  {errors.totalSlots && <p className={errorCls}>{errors.totalSlots.message}</p>}
                </div>
                <div>
                  <label className={labelCls}>Credits per Task *</label>
                  <input {...register('creditPerTask')} type="number" min={1} className={inputCls} />
                  {errors.creditPerTask && <p className={errorCls}>{errors.creditPerTask.message}</p>}
                </div>
              </div>
              <div>
                <label className={labelCls}>Proof Instructions</label>
                <textarea {...register('proofInstructions')} rows={2} placeholder="e.g. Screenshot showing you are subscribed." className={inputCls} />
              </div>
              <div className="flex flex-col gap-2">
                <label className={`flex items-center gap-2 ${watch('autoVerify') ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}>
                  <input {...register('requiresProof')} type="checkbox" disabled={watch('autoVerify')} className="rounded" />
                  <span className="text-sm text-sc-text">Requires screenshot proof</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input {...register('autoVerify', { onChange: (e) => { if (e.target.checked) setValue('requiresProof', false); } })} type="checkbox" className="rounded" />
                  <span className="text-sm text-sc-text">Auto-verify <span className="text-sc-dim">(uncheck = admin manually reviews proof before credits are paid)</span></span>
                </label>
              </div>
              {createMutation.isError && <p className="text-xs text-red-400">{getApiErrorMessage(createMutation.error)}</p>}
              <div className="flex justify-end gap-3 pt-2">
                <button type="button" onClick={() => { setShowCreate(false); reset(); }} className="px-4 py-2 rounded-lg bg-surface-hover text-sc-text hover:text-sc-text text-sm transition-colors">Cancel</button>
                <button type="submit" disabled={createMutation.isPending} className="flex items-center gap-2 px-5 py-2 rounded-lg bg-brand-600 hover:bg-brand-700 text-sc-text text-sm font-medium transition-colors disabled:opacity-50">
                  {createMutation.isPending && <Loader2 className="w-4 h-4 animate-spin" />} Create & Publish
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── Edit Modal ────────────────────────────────────── */}
      {editing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="bg-surface-card border border-surface-border rounded-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto p-6">
            <div className="flex items-center justify-between mb-5">
              <h2 className="text-lg font-semibold text-sc-text">Edit Platform Task</h2>
              <button onClick={() => setEditing(null)} className="text-sc-dim hover:text-sc-text"><X className="w-5 h-5" /></button>
            </div>
            <p className="text-xs text-sc-dim mb-4 px-3 py-2 rounded-lg bg-surface-hover border border-surface-border">
              Task Type: <span className="text-sc-text font-medium">{editing.taskType.replace(/_/g, ' ')}</span> - task type cannot be changed after creation.
            </p>
            <form onSubmit={handleEdit((d) => {
              const urlErr = taskUrlError(editing.taskType, d.targetUrl);
              if (urlErr) { setEditError('targetUrl', { message: urlErr }); return; }
              editMutation.mutate({ id: editing.id, data: d });
            })} className="space-y-4">
              <div>
                <label className={labelCls}>Title *</label>
                <input {...regEdit('title')} placeholder="Subscribe to our YouTube channel" className={inputCls} />
                {editErrors.title && <p className={errorCls}>{editErrors.title.message}</p>}
              </div>
              <div>
                <label className={labelCls}>Description</label>
                <textarea {...regEdit('description')} rows={2} placeholder="Optional description..." className={inputCls} />
              </div>
              <div>
                <label className={labelCls}>Target URL *</label>
                <input {...regEdit('targetUrl')} placeholder="https://youtube.com/@channel" className={inputCls} />
                {editErrors.targetUrl && <p className={errorCls}>{editErrors.targetUrl.message}</p>}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className={labelCls}>Total Slots *</label>
                  <input {...regEdit('totalSlots')} type="number" min={1} className={inputCls} />
                  {editErrors.totalSlots && <p className={errorCls}>{editErrors.totalSlots.message}</p>}
                </div>
                <div>
                  <label className={labelCls}>Credits per Task *</label>
                  <input {...regEdit('creditPerTask')} type="number" min={1} className={inputCls} />
                  {editErrors.creditPerTask && <p className={errorCls}>{editErrors.creditPerTask.message}</p>}
                </div>
              </div>
              <div>
                <label className={labelCls}>Proof Instructions</label>
                <textarea {...regEdit('proofInstructions')} rows={2} placeholder="e.g. Screenshot showing you are subscribed." className={inputCls} />
              </div>
              <div className="flex flex-col gap-2">
                <label className={`flex items-center gap-2 ${watchEdit('autoVerify') ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}>
                  <input {...regEdit('requiresProof')} type="checkbox" disabled={watchEdit('autoVerify')} className="rounded" />
                  <span className="text-sm text-sc-text">Requires screenshot proof</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input {...regEdit('autoVerify', { onChange: (e) => { if (e.target.checked) setEditValue('requiresProof', false); } })} type="checkbox" className="rounded" />
                  <span className="text-sm text-sc-text">Auto-verify <span className="text-sc-dim">(uncheck = admin manually reviews proof before credits are paid)</span></span>
                </label>
              </div>
              {editMutation.isError && <p className="text-xs text-red-400">{getApiErrorMessage(editMutation.error)}</p>}
              <div className="flex justify-end gap-3 pt-2">
                <button type="button" onClick={() => setEditing(null)} className="px-4 py-2 rounded-lg bg-surface-hover text-sc-text hover:text-sc-text text-sm transition-colors">Cancel</button>
                <button type="submit" disabled={editMutation.isPending} className="flex items-center gap-2 px-5 py-2 rounded-lg bg-brand-600 hover:bg-brand-700 text-sc-text text-sm font-medium transition-colors disabled:opacity-50">
                  {editMutation.isPending && <Loader2 className="w-4 h-4 animate-spin" />} Save Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── User Campaign Edit Modal ──────────────────────── */}
      {editingUserCampaign && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="bg-surface-card border border-surface-border rounded-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto p-6">
            <div className="flex items-center justify-between mb-5">
              <h2 className="text-lg font-semibold text-sc-text">Edit User Campaign</h2>
              <button onClick={() => setEditingUserCampaign(null)} className="text-sc-dim hover:text-sc-text"><X className="w-5 h-5" /></button>
            </div>
            <p className="text-xs text-sc-dim mb-4 px-3 py-2 rounded-lg bg-surface-hover border border-surface-border">
              {editingUserCampaign.taskType.replace(/_/g, ' ')} · by @{editingUserCampaign.user.username} - slots, credits, and budget are locked because the campaign is already funded.
            </p>
            <form onSubmit={handleUserEdit((d) => {
              const urlErr = taskUrlError(editingUserCampaign.taskType, d.targetUrl);
              if (urlErr) { setUserEditError('targetUrl', { message: urlErr }); return; }
              editUserCampaignMutation.mutate({ id: editingUserCampaign.id, data: d });
            })} className="space-y-4">
              <div>
                <label className={labelCls}>Title *</label>
                <input {...regUserEdit('title')} placeholder="Campaign title" className={inputCls} />
                {userEditErrors.title && <p className={errorCls}>{userEditErrors.title.message}</p>}
              </div>
              <div>
                <label className={labelCls}>Description</label>
                <textarea {...regUserEdit('description')} rows={2} placeholder="Optional description..." className={inputCls} />
              </div>
              <div>
                <label className={labelCls}>Target URL *</label>
                <input {...regUserEdit('targetUrl')} placeholder="https://example.com/page" className={inputCls} />
                {userEditErrors.targetUrl && <p className={errorCls}>{userEditErrors.targetUrl.message}</p>}
              </div>
              <div>
                <label className={labelCls}>Proof Instructions</label>
                <textarea {...regUserEdit('proofInstructions')} rows={2} placeholder="e.g. Screenshot showing you completed the task." className={inputCls} />
              </div>
              <div className="flex flex-col gap-2">
                <label className={`flex items-center gap-2 ${watchUserEdit('autoVerify') ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}>
                  <input {...regUserEdit('requiresProof')} type="checkbox" disabled={watchUserEdit('autoVerify')} className="rounded" />
                  <span className="text-sm text-sc-text">Requires screenshot proof</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input {...regUserEdit('autoVerify', { onChange: (e) => { if (e.target.checked) setUserEditValue('requiresProof', false); } })} type="checkbox" className="rounded" />
                  <span className="text-sm text-sc-text">Auto-verify <span className="text-sc-dim">(uncheck = proof reviewed before credits are paid)</span></span>
                </label>
              </div>
              {editUserCampaignMutation.isError && <p className="text-xs text-red-400">{getApiErrorMessage(editUserCampaignMutation.error)}</p>}
              <div className="flex justify-end gap-3 pt-2">
                <button type="button" onClick={() => setEditingUserCampaign(null)} className="px-4 py-2 rounded-lg bg-surface-hover text-sc-text hover:text-sc-text text-sm transition-colors">Cancel</button>
                <button type="submit" disabled={editUserCampaignMutation.isPending} className="flex items-center gap-2 px-5 py-2 rounded-lg bg-brand-600 hover:bg-brand-700 text-sc-text text-sm font-medium transition-colors disabled:opacity-50">
                  {editUserCampaignMutation.isPending && <Loader2 className="w-4 h-4 animate-spin" />} Save Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── Proof Image Modal ─────────────────────────────── */}
      {viewingProof && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4" onClick={closeProofModal}>
          <div className="relative bg-surface-card border border-surface-border rounded-2xl max-w-3xl w-full max-h-[90vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-5 py-3 border-b border-surface-border">
              <div className="min-w-0">
                <p className="text-sm font-medium text-sc-text truncate">{viewingProof.campaign.title}</p>
                <p className="text-xs text-sc-dim">by @{viewingProof.user.username} · {formatDate(viewingProof.submittedAt)}</p>
              </div>
              <button onClick={closeProofModal} className="text-sc-dim hover:text-sc-text ml-4"><X className="w-5 h-5" /></button>
            </div>
            <div className="flex-1 flex items-center justify-center p-4 overflow-auto min-h-[200px]">
              {proofLoading ? (
                <Loader2 className="w-8 h-8 animate-spin text-sc-dim" />
              ) : proofImageUrl ? (
                <img src={proofImageUrl} alt="Proof" className="max-w-full max-h-[70vh] rounded-lg object-contain" />
              ) : (
                <div className="text-center">
                  <p className="text-sc-muted text-sm">Failed to load proof image.</p>
                  <p className="text-sc-dim text-xs mt-1">{viewingProof.proofUrl}</p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
