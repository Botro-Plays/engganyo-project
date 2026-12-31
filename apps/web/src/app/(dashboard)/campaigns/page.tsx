'use client';

import { useState, useEffect, useRef } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuthStore } from '@/store/auth.store';
import Link from 'next/link';
import {
  Plus, Loader2, Pause, Play, X, ExternalLink,
  CheckCircle2, Clock, AlertCircle, Ban, Zap, Eye, Globe, AlertTriangle, ChevronDown, ChevronUp, BarChart2, Swords, Pencil, Trophy,
} from 'lucide-react';

import { apiClient, getApiErrorMessage } from '@/lib/api';
import { useSocketEvent } from '@/hooks/use-socket';
import { useRefetchOnVisible } from '@/hooks/use-refetch-on-visible';
import { formatCredits, creditLabel, formatDate } from '@/lib/utils';
import { UserLink } from '@/components/user-link';
import { useCosmeticsMap } from '@/hooks/use-cosmetics-map';
import { PlatformSelect } from '@/components/platform-select';
import { ChallengeFormModal } from '@/components/challenge-form-modal';
import { MyChallenges } from '@/components/my-challenges';
import type { ApiResponse } from '@/types';
import { taskUrlError, taskUrlPlaceholder, resolveTaskTypeForUrl } from '@/lib/task-url';

// ─── Task type → platform map ─────────────────────────────────
const TASK_TYPE_TO_PLATFORM: Record<string, string> = {
  YOUTUBE_SUBSCRIBE: 'YOUTUBE', YOUTUBE_LIKE: 'YOUTUBE', YOUTUBE_COMMENT: 'YOUTUBE', YOUTUBE_WATCH: 'YOUTUBE',
  TIKTOK_FOLLOW: 'TIKTOK', TIKTOK_LIKE: 'TIKTOK', TIKTOK_COMMENT: 'TIKTOK',
  INSTAGRAM_FOLLOW: 'INSTAGRAM', INSTAGRAM_LIKE: 'INSTAGRAM', INSTAGRAM_COMMENT: 'INSTAGRAM',
  TWITTER_FOLLOW: 'TWITTER', TWITTER_LIKE: 'TWITTER', TWITTER_RETWEET: 'TWITTER', TWITTER_REPLY: 'TWITTER',
  FACEBOOK_PAGE_LIKE: 'FACEBOOK', FACEBOOK_POST_LIKE: 'FACEBOOK', FACEBOOK_SHARE: 'FACEBOOK', FACEBOOK_GROUP_JOIN: 'FACEBOOK',
  TWITCH_FOLLOW: 'TWITCH',
  SPOTIFY_FOLLOW: 'SPOTIFY', SPOTIFY_STREAM: 'SPOTIFY',
  TELEGRAM_JOIN_CHANNEL: 'TELEGRAM', TELEGRAM_JOIN_GROUP: 'TELEGRAM', TELEGRAM_START_BOT: 'TELEGRAM',
  DISCORD_JOIN_SERVER: 'DISCORD',
  WHATSAPP_JOIN_GROUP: 'WHATSAPP', WHATSAPP_JOIN_COMMUNITY: 'WHATSAPP', WHATSAPP_JOIN_CHANNEL: 'WHATSAPP',
  TRUSTPILOT_REVIEW: 'TRUSTPILOT',
  GOOGLE_REVIEW: 'GOOGLE',
  WEBSITE_VISIT: 'WEBSITE',
  CUSTOM_LINK: 'CUSTOM',
};

const ALL_TASK_TYPES = [
  { value: 'WEBSITE_VISIT',        label: 'Website · Visit' },
  { value: 'CUSTOM_LINK',          label: 'Custom · Link' },
  { value: 'YOUTUBE_SUBSCRIBE',    label: 'YouTube · Subscribe' },
  { value: 'YOUTUBE_LIKE',         label: 'YouTube · Like' },
  { value: 'YOUTUBE_COMMENT',      label: 'YouTube · Comment' },
  { value: 'TIKTOK_FOLLOW',        label: 'TikTok · Follow' },
  { value: 'TIKTOK_LIKE',          label: 'TikTok · Like' },
  { value: 'TIKTOK_COMMENT',       label: 'TikTok · Comment' },
  { value: 'INSTAGRAM_FOLLOW',     label: 'Instagram · Follow' },
  { value: 'INSTAGRAM_LIKE',       label: 'Instagram · Like' },
  { value: 'INSTAGRAM_COMMENT',    label: 'Instagram · Comment' },
  { value: 'TWITTER_FOLLOW',       label: 'Twitter · Follow' },
  { value: 'TWITTER_LIKE',         label: 'Twitter · Like' },
  { value: 'TWITTER_RETWEET',      label: 'Twitter · Retweet' },
  { value: 'TWITTER_REPLY',        label: 'Twitter · Reply' },
  { value: 'FACEBOOK_PAGE_LIKE',   label: 'Facebook · Page Like' },
  { value: 'FACEBOOK_POST_LIKE',   label: 'Facebook · Post Like' },
  { value: 'FACEBOOK_SHARE',       label: 'Facebook · Share' },
  { value: 'FACEBOOK_GROUP_JOIN',  label: 'Facebook · Join Group' },
  { value: 'TWITCH_FOLLOW',        label: 'Twitch · Follow' },
  { value: 'SPOTIFY_FOLLOW',       label: 'Spotify · Follow' },
  { value: 'TELEGRAM_JOIN_CHANNEL',label: 'Telegram · Join Channel' },
  { value: 'TELEGRAM_JOIN_GROUP',  label: 'Telegram · Join Group' },
  { value: 'TELEGRAM_START_BOT',   label: 'Telegram · Start Bot' },
  { value: 'DISCORD_JOIN_SERVER',  label: 'Discord · Join Server' },
  { value: 'WHATSAPP_JOIN_GROUP',  label: 'WhatsApp · Join Group' },
  { value: 'WHATSAPP_JOIN_COMMUNITY', label: 'WhatsApp · Join Community' },
  { value: 'WHATSAPP_JOIN_CHANNEL',label: 'WhatsApp · Join Channel' },
  { value: 'TRUSTPILOT_REVIEW',    label: 'TrustPilot · Write Review' },
  { value: 'GOOGLE_REVIEW',        label: 'Google · Write Review' },
];

const STATUS_CONFIG: Record<string, { label: string; color: string; bg: string; icon: React.ElementType }> = {
  ACTIVE:         { label: 'Active',          color: 'text-green-400',  bg: 'bg-green-500/10',  icon: CheckCircle2 },
  PAUSED:         { label: 'Paused',          color: 'text-yellow-400', bg: 'bg-yellow-500/10', icon: Pause },
  COMPLETED:      { label: 'Completed',       color: 'text-sky-400',    bg: 'bg-sky-500/10',    icon: CheckCircle2 },
  CANCELLED:      { label: 'Cancelled',       color: 'text-red-400',    bg: 'bg-red-500/10',    icon: Ban },
  PENDING_REVIEW: { label: 'Under review',    color: 'text-sc-muted',   bg: 'bg-sc-soft/10',   icon: Clock },
  DRAFT:          { label: 'Draft',           color: 'text-sc-muted',   bg: 'bg-sc-soft/10',   icon: AlertCircle },
  REJECTED:       { label: 'Rejected',        color: 'text-red-400',    bg: 'bg-red-500/10',    icon: X },
};

interface Campaign {
  id: string;
  title: string;
  description: string | null;
  taskType: string;
  targetUrl: string;
  totalSlots: number;
  completedSlots: number;
  pendingSlots: number;
  creditPerTask: number;
  totalCost: number;
  feeAmount: number;
  status: string;
  requiresProof: boolean;
  autoVerify: boolean;
  proofInstructions: string | null;
  targetCountries: string[];
  isPlatformTask: boolean;
  createdAt: string;
}

interface Submission {
  id: string;
  proofUrl: string | null;
  submittedAt: string;
  reviewDeadline: string | null;
  escalated: boolean;
  assignedAt: string;
  completionSeconds: number | null;
  ipAddress: string | null;
  user: {
    id: string;
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
    reputationScore: number;
    level: number;
  };
}

interface CampaignsResponse {
  items: Campaign[];
  meta: { total: number; page: number; totalPages: number };
}

// ─── Country list (ISO 3166-1 alpha-2) ──────────────────────
const COUNTRIES: Record<string, string> = {
  'AE': 'UAE', 'AR': 'Argentina', 'AU': 'Australia', 'AT': 'Austria',
  'BD': 'Bangladesh', 'BE': 'Belgium', 'BR': 'Brazil', 'CA': 'Canada',
  'CL': 'Chile', 'CN': 'China', 'CO': 'Colombia', 'CZ': 'Czech Republic',
  'DK': 'Denmark', 'EG': 'Egypt', 'FI': 'Finland', 'FR': 'France',
  'DE': 'Germany', 'GH': 'Ghana', 'GR': 'Greece', 'HK': 'Hong Kong',
  'HU': 'Hungary', 'IN': 'India', 'ID': 'Indonesia', 'IE': 'Ireland',
  'IL': 'Israel', 'IT': 'Italy', 'JP': 'Japan', 'KE': 'Kenya',
  'KR': 'South Korea', 'LB': 'Lebanon', 'MY': 'Malaysia', 'MX': 'Mexico',
  'MA': 'Morocco', 'NL': 'Netherlands', 'NZ': 'New Zealand', 'NG': 'Nigeria',
  'NO': 'Norway', 'PK': 'Pakistan', 'PE': 'Peru', 'PH': 'Philippines',
  'PL': 'Poland', 'PT': 'Portugal', 'RO': 'Romania', 'RU': 'Russia',
  'SA': 'Saudi Arabia', 'SG': 'Singapore', 'ZA': 'South Africa', 'ES': 'Spain',
  'SE': 'Sweden', 'CH': 'Switzerland', 'TW': 'Taiwan', 'TH': 'Thailand',
  'TR': 'Turkey', 'UA': 'Ukraine', 'GB': 'United Kingdom', 'US': 'United States',
  'VN': 'Vietnam',
};

// ─── Create form schema ───────────────────────────────────────
// Auto-verify is the default for every task type (like4like model: the
// worker opens the link, does the action, claims, gets paid instantly).
const getAutoVerifyDefault = (_taskType: string) => true;

const createSchema = z.object({
  title: z.string().min(5).max(100),
  description: z.string().max(500).optional().or(z.literal('')),
  taskType: z.string().min(1, 'Select a task type'),
  targetUrl: z.string().url('Must be a valid URL'),
  totalSlots: z.coerce.number().int().min(1).max(10000),
  creditPerTask: z.coerce.number().int().min(10).max(10000),
  requiresProof: z.boolean().default(true),
  autoVerify: z.boolean().default(true),
  proofInstructions: z.string().max(500).optional().or(z.literal('')),
}).superRefine((data, ctx) => {
  const err = taskUrlError(data.taskType, data.targetUrl);
  if (err) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['targetUrl'], message: err });
});

// Funded edits: slots can never drop below completed + pending claims, and
// pool changes are settled against the wallet by the server. The target
// link stays locked; task type locks once workers hold live reservations.
const editSchema = z.object({
  title: z.string().min(5).max(100),
  description: z.string().max(500).optional().or(z.literal('')),
  taskType: z.string().min(1, 'Select a task type'),
  proofInstructions: z.string().max(500).optional().or(z.literal('')),
  totalSlots: z.coerce.number().int().min(1).max(10000),
  creditPerTask: z.coerce.number().int().min(10).max(10000),
  requiresProof: z.boolean().default(true),
  autoVerify: z.boolean().default(true),
});

type CreateFormData = z.infer<typeof createSchema>;
type EditFormData = z.infer<typeof editSchema>;
type EditSaveData = EditFormData & { targetCountries?: string[] };

export default function CampaignsPage() {
  const queryClient = useQueryClient();
  const { user: authUser } = useAuthStore();

  // Refetch when tab becomes visible after background
  useRefetchOnVisible([['campaigns'], ['campaign-submissions'], ['public-config']]);

  // Real-time: refresh campaigns + submissions on backend events
  useSocketEvent('campaign:updated', () => {
    void queryClient.invalidateQueries({ queryKey: ['campaigns'], type: 'all' });
    void queryClient.invalidateQueries({ queryKey: ['wallet'], type: 'all' });
  });
  useSocketEvent('submission:new', () => {
    void queryClient.invalidateQueries({ queryKey: ['campaign-submissions'], type: 'all' });
    void queryClient.invalidateQueries({ queryKey: ['campaigns'], type: 'all' });
  });

  const [showCreate, setShowCreate] = useState(false);
  const [showChallengeForm, setShowChallengeForm] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [selectedCountries, setSelectedCountries] = useState<string[]>([]);
  const [showCountryPicker, setShowCountryPicker] = useState(false);
  const [countrySearch, setCountrySearch] = useState('');
  const [page, setPage] = useState(1);
  const [activeTab, setActiveTab] = useState<'all' | 'active' | 'finished' | 'cancelled'>('all');
  const [reviewingCampaign, setReviewingCampaign] = useState<Campaign | null>(null);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [editingCampaign, setEditingCampaign] = useState<Campaign | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [cancelTarget, setCancelTarget] = useState<Campaign | null>(null);
  const [releaseMessage, setReleaseMessage] = useState<string | null>(null);
  const editingIdRef = useRef<string | null>(null);
  editingIdRef.current = editingCampaign?.id ?? null;
  const [viewingProof, setViewingProof] = useState<{ id: string; proofUrl: string; user: Submission['user']; submittedAt: string } | null>(null);
  const [proofImageUrl, setProofImageUrl] = useState<string | null>(null);
  const [proofLoading, setProofLoading] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [rejReasons, setRejReasons] = useState<Record<string, string>>({});

  // Fetch public config to know which platforms are enabled
  const { data: publicConfig } = useQuery({
    queryKey: ['public-config'],
    queryFn: async () => {
      const res = await apiClient.get<ApiResponse<{
        recaptchaEnabled: boolean;
        recaptchaVersion: string;
        recaptchaV3SiteKey: string | null;
        recaptchaV2SiteKey: string | null;
        enabledPlatforms: string[];
        feeBaseRate: number;
        feePromoEnabled: boolean;
        feePromoRate: number;
        feePromoUntil: string;
        campaignMinBudget: number;
      }>>('auth/public-config');
      return res.data.data;
    },
    staleTime: 60_000,
  });

  const enabledPlatforms = publicConfig?.enabledPlatforms ?? null;
  // Platforms tracked in oAuthConfig - all others (TRUSTPILOT, GOOGLE, unmapped) are always shown
  const MANAGED_PLATFORMS = new Set(['YOUTUBE', 'TIKTOK', 'INSTAGRAM', 'FACEBOOK', 'TWITTER', 'TWITCH', 'SPOTIFY', 'TELEGRAM', 'DISCORD', 'TRUSTPILOT', 'GOOGLE']);
  const TASK_TYPES = ALL_TASK_TYPES.filter((t) => {
    const platform = TASK_TYPE_TO_PLATFORM[t.value];
    if (!platform || !MANAGED_PLATFORMS.has(platform)) return true; // not managed by oAuthConfig → always show
    return enabledPlatforms === null || enabledPlatforms.includes(platform);
  });

  const { data, isLoading, isError, refetch } = useQuery({
    // Keyed by user id so an account switch can never show the previous
    // user's cached campaign list.
    queryKey: ['campaigns', 'my', authUser?.id, page],
    queryFn: async () => {
      const res = await apiClient.get<ApiResponse<CampaignsResponse>>(
        `campaigns?page=${page}&limit=50`,
      );
      return res.data.data;
    },
    enabled: !!authUser?.id,
    refetchInterval: 60_000,
  });

  const form = useForm<CreateFormData>({
    resolver: zodResolver(createSchema),
    defaultValues: { requiresProof: true, autoVerify: true, creditPerTask: 50, totalSlots: 100 },
  });

  useEffect(() => {   // /campaigns?new=1&task=X&url=Y - the dashboard nudge and bot announcements land on a prefilled form
    const params = new URLSearchParams(window.location.search);
    if (params.get('new') === '1') setShowCreate(true);
    const task = params.get('task');
    if (task && ALL_TASK_TYPES.some((t) => t.value === task)) {
      form.setValue('taskType', task as CreateFormData['taskType']);
    }
    const url = params.get('url');
    if (url && /^https?:\/\//i.test(url)) form.setValue('targetUrl', url);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const watchedTaskType = form.watch('taskType');
  const watchedAutoVerify = form.watch('autoVerify');
  const totalSlots = form.watch('totalSlots') || 0;
  const creditPerTask = form.watch('creditPerTask') || 0;
  const totalCost = totalSlots * creditPerTask;

  // Soft starter caps mirror the API trust gate: NEW < 250, LOW < 500.
  // trustScore is absent on sessions cached before this shipped - the
  // server-side gate still enforces in that case.
  const trustLevel = authUser?.trustScore?.level;
  const isAdminRole = authUser?.role === 'ADMIN' || authUser?.role === 'SUPER_ADMIN';
  const starterCap = isAdminRole || !trustLevel ? null
    : trustLevel === 'NEW' ? 250
    : trustLevel === 'LOW' ? 500
    : null;

  // Fee calculation - mirrors getFeeConfig() on the API: VIP discount applies
  // on top of the base/promo rate with a 1% floor
  const baseRate = publicConfig?.feePromoEnabled && publicConfig.feePromoUntil
    ? new Date(publicConfig.feePromoUntil) > new Date()
      ? publicConfig.feePromoRate
      : publicConfig.feeBaseRate
    : publicConfig?.feeBaseRate ?? 0.10;
  const vipDiscount = authUser?.vipTier?.perks.feeDiscountPercent ?? 0;
  const vipRate = vipDiscount > 0 ? Math.max(baseRate * (1 - vipDiscount / 100), 0.01) : baseRate;
  const feeRate = Math.min(baseRate, vipRate);
  const feeAmount = Math.round(totalCost * feeRate);
  const totalDebit = totalCost + feeAmount;
  const minBudget = publicConfig?.campaignMinBudget ?? 100;

  // Recommended fill from wallet balance: largest pool the balance can fund
  // after the fee, split into a sensible credit-per-task.
  const walletBalance = authUser?.creditBalance ?? 0;
  const maxPool = Math.max(0, Math.floor(walletBalance / (1 + feeRate)));
  const recCredit = Math.min(50, Math.max(10, maxPool));
  const recSlots = Math.min(10000, Math.floor(maxPool / recCredit));
  const showRecommendation = showCreate && maxPool >= Math.max(minBudget, 10) && recSlots >= 1;
  const applyRecommendation = () => {
    form.setValue('totalSlots', recSlots, { shouldValidate: true });
    form.setValue('creditPerTask', recCredit, { shouldValidate: true });
  };
  // Quick-spend: fund the pool with a share of the wallet (fee-inclusive cap).
  const applyPoolPercent = (pct: number) => {
    const target = Math.floor((maxPool * pct) / 100);
    const cpt = Math.max(10, Number(form.getValues('creditPerTask')) || 50);
    form.setValue('creditPerTask', cpt, { shouldValidate: true });
    form.setValue('totalSlots', Math.max(1, Math.floor(target / cpt)), { shouldValidate: true });
  };

  // Auto-set autoVerify when task type changes
  useEffect(() => {
    if (watchedTaskType) {
      form.setValue('autoVerify', getAutoVerifyDefault(watchedTaskType));
    }
  }, [watchedTaskType, form]);

  // Auto-correct task type when the URL shape names exactly one type
  // (e.g. a t.me bot link picked as Join Channel becomes Start Bot).
  const watchedTargetUrl = form.watch('targetUrl');
  useEffect(() => {
    if (!watchedTaskType || !watchedTargetUrl?.startsWith('http')) return;
    try {
      const resolved = resolveTaskTypeForUrl(watchedTaskType, watchedTargetUrl);
      if (resolved !== watchedTaskType) {
        form.setValue('taskType', resolved as CreateFormData['taskType'], { shouldValidate: true });
      }
    } catch {
      // Ambiguous or invalid - validation messages surface on submit.
    }
  }, [watchedTaskType, watchedTargetUrl, form]);

  const createMutation = useMutation({
    mutationFn: (d: CreateFormData) =>
      apiClient.post<ApiResponse<Campaign>>('campaigns', {
        ...d,
        requiresProof: !d.autoVerify,
        description: d.description || undefined,
        proofInstructions: d.proofInstructions || undefined,
        targetCountries: selectedCountries.length > 0 ? selectedCountries : undefined,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['campaigns'], type: 'all' });
      void queryClient.invalidateQueries({ queryKey: ['wallet'], type: 'all' });
      // Refresh user to update nav credit balance
      apiClient.get<ApiResponse<import('@/store/auth.store').AuthUser>>('auth/me')
        .then((res) => { if (res.data.data) useAuthStore.getState().setUser(res.data.data); })
        .catch(() => {/* silent */});
      form.reset({ requiresProof: true, autoVerify: true, creditPerTask: 50, totalSlots: 100 });
      setSelectedCountries([]);
      setShowCountryPicker(false);
      setCountrySearch('');
      setShowCreate(false);
      setCreateError(null);
    },
    onError: (err) => setCreateError(getApiErrorMessage(err)),
  });

  const { data: submissions, isLoading: submissionsLoading } = useQuery({
    queryKey: ['campaign-submissions', reviewingCampaign?.id],
    queryFn: async () => {
      const res = await apiClient.get<ApiResponse<{ items: Submission[]; meta: { total: number } }>>(
        `campaigns/${reviewingCampaign!.id}/submissions`,
      );
      return res.data.data;
    },
    enabled: !!reviewingCampaign,
  });

  const cosmeticsMap = useCosmeticsMap((submissions?.items ?? []).map((s) => s.user?.id));

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const reviewMutation = useMutation({
    mutationFn: ({ completionId, action, reason }: { completionId: string; action: 'approve' | 'reject'; reason?: string }) =>
      apiClient.patch(`campaigns/${reviewingCampaign!.id}/submissions/${completionId}/review`, { action, reason }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['campaign-submissions'], type: 'all' });
      void queryClient.invalidateQueries({ queryKey: ['campaigns'], type: 'all' });
      void queryClient.invalidateQueries({ queryKey: ['wallet'], type: 'all' });
      // Refresh user to update nav credit balance for affected parties
      apiClient.get<ApiResponse<import('@/store/auth.store').AuthUser>>('auth/me')
        .then((res) => { if (res.data.data) useAuthStore.getState().setUser(res.data.data); })
        .catch(() => {/* silent */});
      setReviewError(null);
    },
    onError: (err) => setReviewError(getApiErrorMessage(err)),
  });

  const editMutation = useMutation({
    mutationFn: ({ id, ...fields }: EditSaveData & { id: string }) =>
      apiClient.patch(`campaigns/${id}`, fields),
    onSuccess: (_data, variables) => {
      void queryClient.invalidateQueries({ queryKey: ['campaigns'], type: 'all' });
      // Fence to the exact editor instance: a delayed response for one
      // campaign must not close or clear a different campaign's editor.
      if (editingIdRef.current === variables.id) {
        setEditingCampaign(null);
        setEditError(null);
      }
    },
    onError: (err, variables) => {
      if (editingIdRef.current === variables.id) {
        setEditError(getApiErrorMessage(err));
      }
    },
  });

  const statusMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) =>
      apiClient.patch(`campaigns/${id}`, { status }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['campaigns'], type: 'all' }),
  });

  const cancelMutation = useMutation({
    mutationFn: (id: string) => apiClient.delete(`campaigns/${id}`),
    onSuccess: () => {
      setCancelTarget(null);
      void queryClient.invalidateQueries({ queryKey: ['campaigns'], type: 'all' });
      void queryClient.invalidateQueries({ queryKey: ['wallet'], type: 'all' });
      // Refresh user to update nav credit balance
      apiClient.get<ApiResponse<import('@/store/auth.store').AuthUser>>('auth/me')
        .then((res) => { if (res.data.data) useAuthStore.getState().setUser(res.data.data); })
        .catch(() => {/* silent */});
    },
  });

  const releaseMutation = useMutation({
    mutationFn: (id: string) => apiClient.post(`campaigns/${id}/slots/release`),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ['campaigns'], type: 'all' });
      const released = (res.data as { data?: { released?: number } })?.data?.released ?? 0;
      setReleaseMessage(
        released > 0
          ? `Released ${released} held slot${released === 1 ? '' : 's'}.`
          : 'No held slots to release.',
      );
    },
    onError: (err) => setReleaseMessage(getApiErrorMessage(err)),
  });

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 mb-8">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold text-sc-text">My Campaigns</h1>
          <p className="text-sc-muted text-sm mt-1">Promote your content by creating engagement campaigns.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/rooms"
            className="flex items-center gap-2 bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-300 text-sm font-medium px-4 py-2 rounded-lg transition-all"
          >
            <Trophy className="w-4 h-4" />
            P2P Room
          </Link>
          <button
            onClick={() => setShowChallengeForm(true)}
            className="flex items-center gap-2 bg-surface-hover hover:bg-surface-border border border-brand-500/30 text-brand-300 text-sm font-medium px-4 py-2 rounded-lg transition-all"
          >
            <Swords className="w-4 h-4" />
            1v1 challenge
          </button>
          <button
            onClick={() => setShowCreate(true)}
            className="flex items-center gap-2 bg-brand-500 hover:bg-brand-600 text-sc-text text-sm font-medium px-4 py-2 rounded-lg transition-all"
          >
            <Plus className="w-4 h-4" />
            New campaign
          </button>
        </div>
      </div>

      {showChallengeForm && (
        <ChallengeFormModal onClose={() => setShowChallengeForm(false)} />
      )}

      {releaseMessage && (
        <div className="fixed bottom-4 right-4 z-50 flex items-center gap-3 card-glass rounded-lg px-4 py-3 border border-surface-border shadow-lg">
          <p className="text-sm text-sc-text">{releaseMessage}</p>
          <button onClick={() => setReleaseMessage(null)} className="text-sc-dim hover:text-sc-text">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* ── Cancel confirmation ── */}
      {cancelTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="w-full max-w-sm card-glass rounded-2xl p-6">
            <h2 className="text-lg font-semibold text-sc-text mb-2">Cancel campaign?</h2>
            <p className="text-sm text-sc-muted leading-relaxed">
              Stops &quot;{cancelTarget.title}&quot; now. Reserved slots are released and the
              unused pool plus its fee is refunded.
            </p>
            <div className="flex items-center gap-3 mt-5">
              <button
                onClick={() => setCancelTarget(null)}
                className="flex-1 px-4 py-2 rounded-lg border border-surface-border text-sc-muted hover:text-sc-text text-sm transition-colors"
              >
                Keep running
              </button>
              <button
                onClick={() => cancelMutation.mutate(cancelTarget.id)}
                disabled={cancelMutation.isPending}
                className="flex-1 flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-red-500 hover:bg-red-600 disabled:opacity-60 text-white text-sm font-medium transition-colors"
              >
                {cancelMutation.isPending && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Cancel & refund
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Create modal ── */}
      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="w-full max-w-lg card-glass rounded-2xl p-6 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-6">
              <h2 className="text-lg font-semibold text-sc-text">Create Campaign</h2>
              <button onClick={() => { setShowCreate(false); setShowCountryPicker(false); setCountrySearch(''); }} className="text-sc-dim hover:text-sc-text transition-colors">
                <X className="w-5 h-5" />
              </button>
            </div>

            {createError && (
              <div className="mb-4 px-4 py-2.5 rounded-lg bg-red-500/10 border border-red-500/30 text-red-400 text-sm">
                {createError}
              </div>
            )}

            <form onSubmit={form.handleSubmit((d) => createMutation.mutate(d))} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-sc-muted mb-1.5">Campaign title</label>
                <input
                  {...form.register('title')}
                  className="w-full bg-surface-hover border border-surface-border rounded-lg px-3 py-2 text-sm text-sc-text placeholder-sc-dim focus:outline-none focus:ring-2 focus:ring-brand-500"
                  placeholder="Subscribe to my YouTube channel"
                />
                {form.formState.errors.title && (
                  <p className="text-xs text-red-400 mt-1">{form.formState.errors.title.message}</p>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-sc-muted mb-1.5">Task type</label>
                  <PlatformSelect
                    id="taskType"
                    options={TASK_TYPES.map((t) => ({
                      value: t.value,
                      label: t.label,
                      platform: TASK_TYPE_TO_PLATFORM[t.value],
                    }))}
                    value={form.watch('taskType')}
                    onChange={(v) => form.setValue('taskType', v, { shouldValidate: true })}
                    placeholder="Select type"
                  />
                  {form.formState.errors.taskType && (
                    <p className="text-xs text-red-400 mt-1">{form.formState.errors.taskType.message}</p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium text-sc-muted mb-1.5">Target URL</label>
                  <input
                    {...form.register('targetUrl')}
                    className="w-full bg-surface-hover border border-surface-border rounded-lg px-3 py-2 text-sm text-sc-text placeholder-sc-dim focus:outline-none focus:ring-2 focus:ring-brand-500"
                    placeholder={taskUrlPlaceholder(watchedTaskType || 'WEBSITE_VISIT')}
                  />
                  {form.formState.errors.targetUrl && (
                    <p className="text-xs text-red-400 mt-1">{form.formState.errors.targetUrl.message}</p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-sc-muted mb-1.5">Total slots</label>
                  <input
                    {...form.register('totalSlots')}
                    type="number"
                    min={1}
                    className="w-full bg-surface-hover border border-surface-border rounded-lg px-3 py-2 text-sm text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500"
                  />
                  {form.formState.errors.totalSlots && (
                    <p className="text-xs text-red-400 mt-1">{form.formState.errors.totalSlots.message}</p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium text-sc-muted mb-1.5">Credits per task</label>
                  <input
                    {...form.register('creditPerTask')}
                    type="number"
                    min={10}
                    className="w-full bg-surface-hover border border-surface-border rounded-lg px-3 py-2 text-sm text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500"
                  />
                  {form.formState.errors.creditPerTask && (
                    <p className="text-xs text-red-400 mt-1">{form.formState.errors.creditPerTask.message}</p>
                  )}
                </div>
              </div>

              {showRecommendation && (
                <div className="flex items-center justify-between gap-3 px-3 py-2 rounded-lg bg-brand-500/10 border border-brand-500/20">
                  <p className="text-xs text-sc-muted">
                    Balance: <span className="text-sc-text font-medium">{formatCredits(walletBalance)}</span> · suggested: {recSlots} slots × {recCredit} credits
                  </p>
                  <button
                    type="button"
                    onClick={applyRecommendation}
                    className="shrink-0 text-xs font-medium text-brand-300 hover:text-brand-200 border border-brand-500/30 hover:border-brand-500/50 rounded-md px-2.5 py-1 transition-colors"
                  >
                    Apply
                  </button>
                </div>
              )}

              {/* Cost breakdown */}
              <div className="px-4 py-3 rounded-lg bg-surface-hover border border-surface-border space-y-2">
                {walletBalance > 0 && (
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-sc-dim">Quick spend</span>
                    <div className="flex gap-1.5">
                      {[25, 50, 100].map((pct) => (
                        <button
                          key={pct}
                          type="button"
                          onClick={() => applyPoolPercent(pct)}
                          className="px-2.5 py-1 rounded-md text-xs font-medium border border-brand-500/30 text-brand-300 hover:border-brand-500/50 hover:text-brand-200 transition-colors"
                        >
                          {pct}%
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                <div className="flex items-center justify-between">
                  <span className="text-xs text-sc-dim">Campaign budget (pool)</span>
                  <span className="text-sm font-medium text-sc-text">{formatCredits(totalCost)} {creditLabel(totalCost)}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-xs text-sc-dim">
                    Platform fee ({Math.round(feeRate * 100)}%)
                    {publicConfig?.feePromoEnabled && new Date(publicConfig.feePromoUntil) > new Date() && (
                      <span className="ml-1 text-[10px] text-green-400">PROMO</span>
                    )}
                    {authUser?.vipTier && authUser.vipTier.perks.feeDiscountPercent > 0 && (
                      <span className="ml-1 text-[10px] text-brand-400">VIP -{authUser.vipTier.perks.feeDiscountPercent}%</span>
                    )}
                  </span>
                  <span className="text-sm font-medium text-sc-text">{formatCredits(feeAmount)} {creditLabel(feeAmount)}</span>
                </div>
                <div className="border-t border-surface-border pt-2 flex items-center justify-between">
                  <span className="text-xs font-medium text-sc-text">Total to deduct</span>
                  <span className="text-sm font-bold text-brand-300">{formatCredits(totalDebit)} {creditLabel(totalDebit)}</span>
                </div>
                {totalCost > 0 && totalCost < minBudget && (
                  <p className="text-xs text-red-400">Minimum budget is {minBudget} credits.</p>
                )}
                {starterCap !== null && totalCost > starterCap && (
                  <p className="text-xs text-amber-400">
                    Campaigns up to {starterCap} credits are open at your trust level. Create a small campaign and let it complete: every completed campaign raises your trust score and unlocks larger budgets.
                  </p>
                )}
                {starterCap !== null && totalCost > 0 && totalCost <= starterCap && (
                  <p className="text-xs text-sc-dim">Your trust level allows campaigns up to {starterCap} credits.</p>
                )}
                {totalDebit > walletBalance && (
                  <p className="text-xs text-red-400">Exceeds your balance of {formatCredits(walletBalance)} credits.</p>
                )}
                {authUser?.vipTier && (
                  <div className="flex items-center gap-1.5 text-xs text-brand-400 bg-brand-500/5 border border-brand-500/10 rounded-md px-2 py-1">
                    <span style={{ color: authUser.vipTier.perks.color }}>{authUser.vipTier.displayName}</span>
                    <span> - Fee discount: {authUser.vipTier.perks.feeDiscountPercent}% · Task limit bonus: +{authUser.vipTier.perks.taskLimitBonus}</span>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-sc-muted mb-1.5">Proof instructions (optional)</label>
                <textarea
                  {...form.register('proofInstructions')}
                  rows={2}
                  className="w-full bg-surface-hover border border-surface-border rounded-lg px-3 py-2 text-sm text-sc-text placeholder-sc-dim focus:outline-none focus:ring-2 focus:ring-brand-500 resize-none"
                  placeholder="e.g. Take a screenshot showing you subscribed."
                />
              </div>

              {/* ── Geo filter ── */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-medium text-sc-muted">Target countries</label>
                  <span className="text-xs text-sc-dim">Leave empty for worldwide</span>
                </div>
                {selectedCountries.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 mb-2">
                    {selectedCountries.map((code) => (
                      <span key={code} className="flex items-center gap-1 text-xs px-2 py-0.5 rounded-full bg-brand-500/10 text-brand-300 border border-brand-500/20">
                        {COUNTRIES[code] ?? code} <span className="text-sc-dim">{code}</span>
                        <button
                          type="button"
                          onClick={() => setSelectedCountries((prev) => prev.filter((c) => c !== code))}
                          className="text-sc-dim hover:text-sc-text ml-0.5"
                        >
                          <X className="w-2.5 h-2.5" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => setShowCountryPicker((v) => !v)}
                  className="w-full flex items-center justify-between px-3 py-2 rounded-lg bg-surface-hover border border-surface-border text-sm text-sc-muted hover:text-sc-text transition-colors"
                >
                  <span>{selectedCountries.length > 0 ? `${selectedCountries.length} countr${selectedCountries.length === 1 ? 'y' : 'ies'} selected` : 'All countries (worldwide)'}</span>
                  <Globe className="w-3.5 h-3.5" />
                </button>
                {showCountryPicker && (
                  <div className="mt-1 rounded-lg border border-surface-border bg-surface-hover overflow-hidden">
                    <input
                      type="text"
                      value={countrySearch}
                      onChange={(e) => setCountrySearch(e.target.value)}
                      placeholder="Search countries..."
                      className="w-full px-3 py-2 text-sm text-sc-text bg-transparent border-b border-surface-border placeholder-sc-dim focus:outline-none"
                    />
                    <div className="max-h-44 overflow-y-auto">
                      {Object.entries(COUNTRIES)
                        .filter(([code, name]) =>
                          name.toLowerCase().includes(countrySearch.toLowerCase()) ||
                          code.toLowerCase().includes(countrySearch.toLowerCase())
                        )
                        .map(([code, name]) => (
                          <label key={code} className="flex items-center gap-2 px-3 py-1.5 hover:bg-sc-panel-2/50 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={selectedCountries.includes(code)}
                              onChange={() =>
                                setSelectedCountries((prev) =>
                                  prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]
                                )
                              }
                              className="accent-brand-500 shrink-0"
                            />
                            <span className="text-xs text-sc-text flex-1">{name}</span>
                            <span className="text-xs text-sc-dim">{code}</span>
                          </label>
                        ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Verification mode */}
              <div className="p-4 rounded-xl bg-surface-hover border border-surface-border">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-medium text-sc-text flex items-center gap-1.5">
                      {watchedAutoVerify
                        ? <><Zap className="w-3.5 h-3.5 text-green-400" /> Auto-approve</>
                        : <><Eye className="w-3.5 h-3.5 text-amber-400" /> You review</>}
                    </p>
                    <p className="text-xs text-sc-dim mt-0.5">
                      {watchedAutoVerify
                        ? 'Workers get paid right away.'
                        : 'Workers send a screenshot. You approve within 24 hours.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => form.setValue('autoVerify', !watchedAutoVerify)}
                    className={`relative w-10 h-5 rounded-full transition-colors shrink-0 ${
                      watchedAutoVerify ? 'bg-green-500' : 'bg-sc-soft'
                    }`}
                  >
                    <span className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${
                      watchedAutoVerify ? 'translate-x-5' : 'translate-x-0'
                    }`} />
                  </button>
                </div>
                {watchedAutoVerify && (
                  <p className="text-xs text-sc-dim mt-2">
                    You pay on trust. Some actions can be undone later.
                  </p>
                )}
              </div>

              {/* ToS disclaimer */}
              <div className="px-3 py-2 rounded-lg bg-amber-500/10 border border-amber-500/20 flex items-start gap-2">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                <p className="text-xs text-amber-300/70 leading-relaxed">
                  By creating this campaign, you acknowledge that the requested tasks may violate the Terms of Service of the target platform. You are solely responsible for any account actions taken against you or your participants.
                </p>
              </div>

              <div className="flex items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  className="flex-1 px-4 py-2 rounded-lg border border-surface-border text-sc-muted hover:text-sc-text text-sm transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={createMutation.isPending || (totalCost > 0 && totalCost < minBudget)}
                  className="flex-1 flex items-center justify-center gap-2 bg-brand-500 hover:bg-brand-600 disabled:opacity-60 text-sc-text text-sm font-medium px-4 py-2 rounded-lg transition-all"
                >
                  {createMutation.isPending && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Create & pay {formatCredits(totalDebit)} {creditLabel(totalDebit)}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── Tabs ── */}
      {(() => {
        const TAB_GROUPS: Record<string, string[]> = {
          all:       ['ACTIVE','PAUSED','PENDING_REVIEW','DRAFT','COMPLETED','CANCELLED','REJECTED'],
          active:    ['ACTIVE','PAUSED','PENDING_REVIEW','DRAFT'],
          finished:  ['COMPLETED'],
          cancelled: ['CANCELLED','REJECTED'],
        };
        const tabs = [
          { key: 'all',       label: 'All' },
          { key: 'active',    label: 'Active' },
          { key: 'finished',  label: 'Finished' },
          { key: 'cancelled', label: 'Cancelled' },
        ] as const;
        const allItems = data?.items ?? [];
        const filteredItems = allItems.filter((c) => TAB_GROUPS[activeTab].includes(c.status));
        const counts: Record<string, number> = {
          all:       allItems.length,
          active:    allItems.filter((c) => TAB_GROUPS.active.includes(c.status)).length,
          finished:  allItems.filter((c) => TAB_GROUPS.finished.includes(c.status)).length,
          cancelled: allItems.filter((c) => TAB_GROUPS.cancelled.includes(c.status)).length,
        };

        return (
          <>
            <div className="flex gap-1 mb-4 border-b border-sc-line overflow-x-auto pb-0.5">
              {tabs.map(({ key, label }) => (
                <button
                  key={key}
                  onClick={() => setActiveTab(key)}
                  className={`flex items-center gap-1.5 px-4 py-2 text-sm font-medium whitespace-nowrap border-b-2 -mb-px transition-colors ${
                    activeTab === key
                      ? 'border-brand-500 text-sc-text'
                      : 'border-transparent text-sc-dim hover:text-sc-text'
                  }`}
                >
                  {label}
                  {counts[key] > 0 && (
                    <span className={`text-xs px-1.5 py-0.5 rounded-full ${
                      activeTab === key ? 'bg-brand-500/20 text-brand-300' : 'bg-sc-panel-2 text-sc-dim'
                    }`}>
                      {counts[key]}
                    </span>
                  )}
                </button>
              ))}
            </div>

            {/* ── Campaign list ── */}
            {isLoading ? (
              <div className="space-y-3">
                {Array.from({ length: 3 }).map((_, i) => (
                  <div key={i} className="card-glass rounded-xl p-5 animate-pulse h-24" />
                ))}
              </div>
            ) : isError ? (
              <div className="card-glass rounded-2xl p-16 flex flex-col items-center justify-center text-center">
                <AlertTriangle className="w-6 h-6 text-red-400 mb-2" />
                <p className="text-sc-muted text-sm">Couldn&apos;t load your campaigns.</p>
                <button
                  onClick={() => void refetch()}
                  className="mt-3 px-4 py-2 rounded-lg bg-surface-hover text-sc-muted hover:text-sc-text text-sm font-medium transition-colors"
                >
                  Retry
                </button>
              </div>
            ) : !filteredItems.length ? (
              <div className="card-glass rounded-2xl p-16 flex flex-col items-center justify-center text-center">
                <p className="text-sc-dim text-sm">
                  {allItems.length === 0 ? 'No campaigns yet.' : `No ${activeTab === 'all' ? '' : activeTab + ' '}campaigns.`}
                </p>
                {allItems.length === 0 && (
                  <p className="text-sc-dim text-xs mt-1">Create one to start getting real engagement.</p>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                {filteredItems.map((c) => {
            const cfg = STATUS_CONFIG[c.status] ?? STATUS_CONFIG.DRAFT;
            const StatusIcon = cfg.icon;
            const progress = c.totalSlots > 0 ? (c.completedSlots / c.totalSlots) * 100 : 0;
            const available = c.totalSlots - c.completedSlots - c.pendingSlots;
            return (
              <div key={c.id} className="card-glass rounded-xl p-4">
                <div className="flex items-start gap-4 flex-wrap">
                  <div className="flex-1 min-w-0 basis-full sm:basis-auto">
                    <div className="flex items-center gap-2 mb-1 flex-wrap">
                      <span className={`inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full border ${cfg.bg} ${cfg.color} border-current/20`}>
                        <StatusIcon className="w-3 h-3" />
                        {cfg.label}
                      </span>
                      <span className="text-xs text-sc-dim bg-sc-panel-2 px-2 py-0.5 rounded-full">
                        {TASK_TYPES.find((t) => t.value === c.taskType)?.label ?? c.taskType}
                      </span>
                      {c.isPlatformTask ? (
                        <span className="text-xs px-2 py-0.5 rounded-full bg-brand-500/10 text-brand-300 border border-brand-500/20">
                          Platform
                        </span>
                      ) : (
                        <span className="text-xs px-2 py-0.5 rounded-full bg-sc-panel-2 text-sc-muted border border-sc-line">
                          Community
                        </span>
                      )}
                      {!c.autoVerify && (
                        <span className="text-xs px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-300 border border-amber-500/20">
                          Manual review
                        </span>
                      )}
                    </div>
                    <p className="text-sm font-semibold text-sc-text truncate">{c.title}</p>
                    <a
                      href={c.targetUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs text-sc-dim hover:text-brand-400 transition-colors mt-0.5"
                    >
                      {c.targetUrl.length > 50 ? c.targetUrl.slice(0, 50) + '…' : c.targetUrl}
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>

                  {/* Stats - one horizontal row, no stacked column */}
                  <div className="w-full text-xs text-sc-dim flex flex-wrap items-center gap-x-4 gap-y-0.5">
                    <p><span className="text-sc-text font-medium">{c.completedSlots}</span>/{c.totalSlots} done</p>
                    <p>{available} left</p>
                    <p className="text-brand-300 font-medium">{formatCredits(c.creditPerTask)} {creditLabel(c.creditPerTask)}/task</p>
                    {c.feeAmount > 0 && (
                      <p className="text-sc-dim">Fee {formatCredits(c.feeAmount)} {creditLabel(c.feeAmount)}</p>
                    )}
                  </div>
                </div>

                {/* Progress bar */}
                <div className="mt-2.5 h-1.5 bg-sc-panel-2 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-brand-500 to-accent-500 rounded-full transition-all"
                    style={{ width: `${progress}%` }}
                  />
                </div>

                {/* Actions */}
                <div className="flex gap-2 mt-2.5 flex-wrap">
                  <Link
                    href={`/campaigns/${c.id}/analytics`}
                    className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg bg-brand-500/10 border border-brand-500/20 text-brand-400 hover:bg-brand-500/20 transition-colors"
                  >
                    <BarChart2 className="w-3 h-3" /> Analytics
                  </Link>
                  {!c.autoVerify && (
                    <button
                      onClick={() => { setReviewingCampaign(c); setReviewError(null); }}
                      className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg bg-amber-500/10 border border-amber-500/20 text-amber-400 hover:bg-amber-500/20 transition-colors"
                    >
                      <Eye className="w-3 h-3" /> Review submissions
                    </button>
                  )}
                  {(c.status === 'ACTIVE' || c.status === 'PAUSED' || c.status === 'DRAFT') && (
                    <button
                      onClick={() => { setEditingCampaign(c); setEditError(null); }}
                      className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg bg-surface-hover border border-surface-border text-sc-muted hover:text-sc-text transition-colors"
                    >
                      <Pencil className="w-3 h-3" /> Edit
                    </button>
                  )}
                  {(c.status === 'ACTIVE' || c.status === 'PAUSED') && (
                    <>
                      <button
                        onClick={() =>
                          statusMutation.mutate({
                            id: c.id,
                            status: c.status === 'ACTIVE' ? 'PAUSED' : 'ACTIVE',
                          })
                        }
                        disabled={statusMutation.isPending}
                        className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg bg-surface-hover border border-surface-border text-sc-muted hover:text-sc-text transition-colors disabled:opacity-50"
                      >
                        {c.status === 'ACTIVE' ? (
                          <><Pause className="w-3 h-3" /> Pause</>
                        ) : (
                          <><Play className="w-3 h-3" /> Resume</>
                        )}
                      </button>
                      <button
                        onClick={() => setCancelTarget(c)}
                        disabled={cancelMutation.isPending}
                        className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg bg-red-500/10 border border-red-500/20 text-red-400 hover:text-red-300 transition-colors disabled:opacity-50"
                      >
                        <X className="w-3 h-3" /> Cancel
                      </button>
                      {c.pendingSlots > 0 && (
                        <button
                          onClick={() => releaseMutation.mutate(c.id)}
                          disabled={releaseMutation.isPending}
                          title="Free slots held by workers who never submitted"
                          className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg bg-surface-hover border border-surface-border text-sc-muted hover:text-sc-text transition-colors disabled:opacity-50"
                        >
                          <Zap className="w-3 h-3" /> Free {c.pendingSlots} held
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>
            );
          })}
              </div>
            )}
          </>
        );
      })()}

      {/* ── Edit modal ── */}
      {editingCampaign && (
        <EditCampaignModal
          campaign={editingCampaign}
          taskTypes={TASK_TYPES}
          error={editError}
          pending={editMutation.isPending}
          onSave={(d) => editMutation.mutate({ id: editingCampaign.id, ...d })}
          onClose={() => { setEditingCampaign(null); setEditError(null); }}
        />
      )}

      {/* ── My 1v1 challenges (creator tracking + review) ── */}
      <MyChallenges />

      {/* ── Submissions review modal ── */}
      {reviewingCampaign && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="w-full max-w-2xl card-glass rounded-2xl p-6 max-h-[85vh] flex flex-col">
            <div className="flex items-start justify-between mb-4 shrink-0">
              <div>
                <h2 className="text-base font-semibold text-sc-text">Review Submissions</h2>
                <p className="text-xs text-sc-dim mt-0.5 truncate max-w-md">{reviewingCampaign.title}</p>
              </div>
              <button onClick={() => setReviewingCampaign(null)} className="text-sc-dim hover:text-sc-text">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="mb-4 shrink-0 p-3 rounded-lg bg-amber-500/5 border border-amber-500/20 text-xs text-amber-300">
              You have <strong>24 hours</strong> to review each submission. Late ones go to admin.
            </div>

            {reviewError && (
              <div className="mb-3 px-3 py-2 rounded-lg bg-red-500/10 border border-red-500/30 text-red-400 text-xs shrink-0">
                {reviewError}
              </div>
            )}

            <div className="flex-1 overflow-y-auto space-y-3 min-h-0">
              {submissionsLoading ? (
                Array.from({ length: 3 }).map((_, i) => (
                  <div key={i} className="card-glass rounded-xl p-4 animate-pulse h-20" />
                ))
              ) : !submissions?.items.length ? (
                <div className="py-12 text-center">
                  <CheckCircle2 className="w-8 h-8 text-sc-dim mx-auto mb-2" />
                  <p className="text-sc-dim text-sm">No pending submissions.</p>
                </div>
              ) : (
                submissions.items.map((s) => (
                  <div key={s.id} className={`rounded-xl p-4 border ${
                    s.escalated
                      ? 'bg-red-500/5 border-red-500/20'
                      : 'bg-surface-hover border-surface-border'
                  }`}>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <UserLink user={s.user} cosmetics={cosmeticsMap[s.user.id]} />
                          {s.escalated && (
                            <span className="text-xs px-1.5 py-0.5 rounded bg-red-500/20 text-red-400">Escalated</span>
                          )}
                        </div>
                        <p className="text-xs text-sc-dim mt-0.5">
                          Submitted {new Date(s.submittedAt).toLocaleString()}
                          {s.reviewDeadline && !s.escalated && (
                            <> · deadline {new Date(s.reviewDeadline).toLocaleString()}</>
                          )}
                        </p>
                        {s.proofUrl && (
                          <button
                            onClick={() => {
                              setViewingProof({ id: s.id, proofUrl: s.proofUrl!, user: s.user, submittedAt: s.submittedAt });
                              setProofLoading(true);
                              const token = typeof window !== 'undefined' ? localStorage.getItem('access_token') : null;
                              fetch(s.proofUrl!, { headers: token ? { Authorization: `Bearer ${token}` } : {} })
                                .then(async (res) => {
                                  if (!res.ok) throw new Error('Failed to load proof');
                                  const blob = await res.blob();
                                  setProofImageUrl(URL.createObjectURL(blob));
                                })
                                .catch(() => setProofImageUrl(null))
                                .finally(() => setProofLoading(false));
                            }}
                            className="inline-flex items-center gap-1 text-xs text-brand-400 hover:underline mt-1"
                          >
                            View proof <ExternalLink className="w-3 h-3" />
                          </button>
                        )}
                      </div>

                      <div className="flex flex-col items-end gap-1.5 shrink-0">
                        <div className="flex items-center gap-1.5">
                          <button
                            onClick={() => reviewMutation.mutate({ completionId: s.id, action: 'approve' })}
                            disabled={reviewMutation.isPending}
                            className="flex items-center gap-1 text-xs px-3 py-1.5 rounded-lg bg-green-500/10 border border-green-500/20 text-green-400 hover:bg-green-500/20 transition-all disabled:opacity-50"
                          >
                            <CheckCircle2 className="w-3 h-3" /> Approve
                          </button>
                          <button
                            onClick={() => reviewMutation.mutate({ completionId: s.id, action: 'reject', reason: rejReasons[s.id] || 'Does not meet requirements' })}
                            disabled={reviewMutation.isPending}
                            className="flex items-center gap-1 text-xs px-3 py-1.5 rounded-lg bg-red-500/10 border border-red-500/20 text-red-400 hover:bg-red-500/20 transition-all disabled:opacity-50"
                          >
                            <X className="w-3 h-3" /> Reject
                          </button>
                        </div>
                        <input
                          value={rejReasons[s.id] ?? ''}
                          onChange={(e) => setRejReasons((r) => ({ ...r, [s.id]: e.target.value }))}
                          placeholder="Reason (optional)..."
                          className="w-full bg-surface-hover border border-surface-border rounded-lg px-2 py-1 text-[10px] text-sc-text placeholder-sc-dim focus:outline-none focus:ring-1 focus:ring-red-500"
                        />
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
                      <div className="mt-3 pt-3 border-t border-surface-border space-y-2 text-xs text-sc-muted">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <div><span className="text-sc-dim">Assigned:</span> <span className="text-sc-text">{formatDate(s.assignedAt)}</span></div>
                          <div><span className="text-sc-dim">Reputation:</span> <span className="text-sc-text">{s.user.reputationScore} pts · Lv.{s.user.level}</span></div>
                          <div><span className="text-sc-dim">Completion time:</span> <span className="text-sc-text">{s.completionSeconds ? `${Math.floor(s.completionSeconds / 60)}m ${s.completionSeconds % 60}s` : 'N/A'}</span></div>
                          <div><span className="text-sc-dim">IP:</span> <span className="text-sc-text font-mono">{s.ipAddress ?? 'N/A'}</span></div>
                        </div>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── Proof Image Modal ─────────────────────────────── */}
      {viewingProof && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-4" onClick={() => { if (proofImageUrl) URL.revokeObjectURL(proofImageUrl); setProofImageUrl(null); setViewingProof(null); }}>
          <div className="relative bg-surface-card border border-surface-border rounded-2xl max-w-3xl w-full max-h-[90vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-5 py-3 border-b border-surface-border">
              <div className="min-w-0">
                <p className="text-sm font-medium text-sc-text truncate">Proof by @{viewingProof.user.username}</p>
                <p className="text-xs text-sc-dim">{formatDate(viewingProof.submittedAt)}</p>
              </div>
              <button
                onClick={() => { if (proofImageUrl) URL.revokeObjectURL(proofImageUrl); setProofImageUrl(null); setViewingProof(null); }}
                className="text-sc-dim hover:text-sc-text ml-4"
              >
                <X className="w-5 h-5" />
              </button>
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

// ─── Edit campaign modal (safe fields only) ───────────────────
function EditCampaignModal({
  campaign,
  taskTypes,
  error,
  pending,
  onSave,
  onClose,
}: {
  campaign: Campaign;
  taskTypes: { value: string; label: string }[];
  error: string | null;
  pending: boolean;
  onSave: (data: EditSaveData) => void;
  onClose: () => void;
}) {
  const editForm = useForm<EditFormData>({
    resolver: zodResolver(editSchema),
    defaultValues: {
      title: campaign.title,
      description: campaign.description ?? '',
      taskType: campaign.taskType,
      proofInstructions: campaign.proofInstructions ?? '',
      totalSlots: campaign.totalSlots,
      creditPerTask: campaign.creditPerTask,
      requiresProof: campaign.requiresProof,
      autoVerify: campaign.autoVerify,
    },
  });
  const [editCountries, setEditCountries] = useState<string[]>(campaign.targetCountries ?? []);
  const [showEditCountryPicker, setShowEditCountryPicker] = useState(false);
  const [editCountrySearch, setEditCountrySearch] = useState('');

  const dialogRef = useRef<HTMLDivElement>(null);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const restoreFocusRef = useRef<Element | null>(null);
  // Latest-callback refs: the keydown/backdrop handlers read through them so
  // the mount-only effect below never re-runs on parent rerenders.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const pendingRef = useRef(pending);
  pendingRef.current = pending;
  // A live reservation (pending or completed work) freezes the proof terms
  // the workers accepted - the server enforces the same rule.
  const proofFrozen = (campaign.pendingSlots ?? 0) + (campaign.completedSlots ?? 0) > 0;

  const { ref: titleFieldRef, ...titleField } = editForm.register('title');

  // Mount-only: focuses once on open and restores once when the dialog
  // actually unmounts. Parent rerenders (save state, errors, refetches)
  // must not re-focus or re-restore.
  useEffect(() => {
    restoreFocusRef.current = document.activeElement;
    titleInputRef.current?.focus();
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (!pendingRef.current) onCloseRef.current();
        return;
      }
      // Focus containment: keep Tab inside the dialog.
      if (e.key === 'Tab' && dialogRef.current) {
        const focusables = dialogRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      (restoreFocusRef.current as HTMLElement | null)?.focus?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget && !pending) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="edit-campaign-title"
        className="w-full max-w-lg card-glass rounded-2xl p-6 max-h-[90vh] overflow-y-auto"
      >
        <div className="flex items-center justify-between mb-6">
          <h2 id="edit-campaign-title" className="text-lg font-semibold text-sc-text">Edit Campaign</h2>
          <button
            type="button"
            onClick={onClose}
            disabled={pending}
            aria-label="Close"
            className="p-1.5 rounded-lg text-sc-dim hover:text-sc-text hover:bg-surface-hover transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {error && (
          <div role="alert" className="mb-4 px-4 py-2.5 rounded-lg bg-red-500/10 border border-red-500/30 text-red-400 text-sm">
            {error}
          </div>
        )}

        <form onSubmit={editForm.handleSubmit((d) => onSave({ ...d, targetCountries: editCountries }))} className="space-y-4" aria-busy={pending}>
          <div>
            <label htmlFor="edit-campaign-field-title" className="block text-xs font-medium text-sc-muted mb-1.5">Campaign title</label>
            <input
              id="edit-campaign-field-title"
              {...titleField}
              ref={(el) => {
                titleFieldRef(el);
                titleInputRef.current = el;
              }}
              className="w-full bg-surface-hover border border-surface-border rounded-lg px-3 py-2 text-sm text-sc-text placeholder-sc-dim focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
            {editForm.formState.errors.title && (
              <p className="text-xs text-red-400 mt-1">{editForm.formState.errors.title.message}</p>
            )}
          </div>
          <div>
            <label htmlFor="edit-campaign-field-description" className="block text-xs font-medium text-sc-muted mb-1.5">Description</label>
            <textarea
              id="edit-campaign-field-description"
              {...editForm.register('description')}
              rows={3}
              className="w-full bg-surface-hover border border-surface-border rounded-lg px-3 py-2 text-sm text-sc-text placeholder-sc-dim focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
            {editForm.formState.errors.description && (
              <p className="text-xs text-red-400 mt-1">{editForm.formState.errors.description.message}</p>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-sc-muted mb-1.5">Task type</label>
              <PlatformSelect
                id="edit-campaign-field-tasktype"
                options={taskTypes.map((t) => ({
                  value: t.value,
                  label: t.label,
                  platform: TASK_TYPE_TO_PLATFORM[t.value],
                }))}
                value={editForm.watch('taskType')}
                onChange={(v) => editForm.setValue('taskType', v, { shouldValidate: true })}
                placeholder="Select type"
                disabled={proofFrozen}
              />
              {proofFrozen && (
                <p className="text-xs text-amber-400/90 mt-1">
                  Task type is locked because workers already accepted this campaign.
                </p>
              )}
              {editForm.formState.errors.taskType && (
                <p className="text-xs text-red-400 mt-1">{editForm.formState.errors.taskType.message}</p>
              )}
            </div>
            <div>
              <label htmlFor="edit-campaign-field-url" className="block text-xs font-medium text-sc-muted mb-1.5">Target URL</label>
              <input
                id="edit-campaign-field-url"
                value={campaign.targetUrl}
                disabled
                aria-describedby="edit-campaign-url-note"
                className="w-full bg-surface-hover border border-surface-border rounded-lg px-3 py-2 text-sm text-sc-muted focus:outline-none disabled:opacity-50 disabled:cursor-not-allowed truncate"
              />
              <p id="edit-campaign-url-note" className="text-xs text-sc-dim mt-1">
                The link cannot change once a campaign is created.
              </p>
            </div>
          </div>
          <div>
            <label htmlFor="edit-campaign-field-proof" className="block text-xs font-medium text-sc-muted mb-1.5">Proof instructions</label>
            <textarea
              id="edit-campaign-field-proof"
              {...editForm.register('proofInstructions')}
              rows={3}
              disabled={proofFrozen}
              aria-describedby={proofFrozen ? 'edit-campaign-proof-note' : undefined}
              className="w-full bg-surface-hover border border-surface-border rounded-lg px-3 py-2 text-sm text-sc-text placeholder-sc-dim focus:outline-none focus:ring-2 focus:ring-brand-500 disabled:opacity-50 disabled:cursor-not-allowed"
            />
            {proofFrozen && (
              <p id="edit-campaign-proof-note" className="text-xs text-amber-400/90 mt-1">
                Proof instructions are locked because workers already accepted this task.
              </p>
            )}
            {editForm.formState.errors.proofInstructions && (
              <p className="text-xs text-red-400 mt-1">{editForm.formState.errors.proofInstructions.message}</p>
            )}
          </div>
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-medium text-sc-muted">Target countries</label>
              <span className="text-xs text-sc-dim">Leave empty for worldwide</span>
            </div>
            {editCountries.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mb-2">
                {editCountries.map((code) => (
                  <span key={code} className="flex items-center gap-1 text-xs px-2 py-0.5 rounded-full bg-brand-500/10 text-brand-300 border border-brand-500/20">
                    {COUNTRIES[code] ?? code} <span className="text-sc-dim">{code}</span>
                    <button
                      type="button"
                      onClick={() => setEditCountries((prev) => prev.filter((c) => c !== code))}
                      className="text-sc-dim hover:text-sc-text ml-0.5"
                    >
                      <X className="w-2.5 h-2.5" />
                    </button>
                  </span>
                ))}
              </div>
            )}
            <button
              type="button"
              onClick={() => setShowEditCountryPicker((v) => !v)}
              className="w-full flex items-center justify-between px-3 py-2 rounded-lg bg-surface-hover border border-surface-border text-sm text-sc-muted hover:text-sc-text transition-colors"
            >
              <span>{editCountries.length > 0 ? `${editCountries.length} countr${editCountries.length === 1 ? 'y' : 'ies'} selected` : 'All countries (worldwide)'}</span>
              <Globe className="w-3.5 h-3.5" />
            </button>
            {showEditCountryPicker && (
              <div className="mt-1 rounded-lg border border-surface-border bg-surface-hover overflow-hidden">
                <input
                  type="text"
                  value={editCountrySearch}
                  onChange={(e) => setEditCountrySearch(e.target.value)}
                  placeholder="Search countries..."
                  className="w-full px-3 py-2 text-sm text-sc-text bg-transparent border-b border-surface-border placeholder-sc-dim focus:outline-none"
                />
                <div className="max-h-44 overflow-y-auto">
                  {Object.entries(COUNTRIES)
                    .filter(([code, name]) =>
                      name.toLowerCase().includes(editCountrySearch.toLowerCase()) ||
                      code.toLowerCase().includes(editCountrySearch.toLowerCase())
                    )
                    .map(([code, name]) => (
                      <label key={code} className="flex items-center gap-2 px-3 py-1.5 hover:bg-sc-panel-2/50 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={editCountries.includes(code)}
                          onChange={() =>
                            setEditCountries((prev) =>
                              prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]
                            )
                          }
                          className="accent-brand-500 shrink-0"
                        />
                        <span className="text-xs text-sc-text flex-1">{name}</span>
                        <span className="text-xs text-sc-dim">{code}</span>
                      </label>
                    ))}
                </div>
              </div>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="edit-campaign-field-slots" className="block text-xs font-medium text-sc-muted mb-1.5">Completions needed</label>
              <input
                id="edit-campaign-field-slots"
                type="number"
                min={campaign.completedSlots + campaign.pendingSlots || 1}
                {...editForm.register('totalSlots')}
                className="w-full bg-surface-hover border border-surface-border rounded-lg px-3 py-2 text-sm text-sc-text placeholder-sc-dim focus:outline-none focus:ring-2 focus:ring-brand-500"
              />
              {editForm.formState.errors.totalSlots && (
                <p className="text-xs text-red-400 mt-1">{editForm.formState.errors.totalSlots.message}</p>
              )}
            </div>
            <div>
              <label htmlFor="edit-campaign-field-credits" className="block text-xs font-medium text-sc-muted mb-1.5">Credits per task</label>
              <input
                id="edit-campaign-field-credits"
                type="number"
                min={10}
                {...editForm.register('creditPerTask')}
                className="w-full bg-surface-hover border border-surface-border rounded-lg px-3 py-2 text-sm text-sc-text placeholder-sc-dim focus:outline-none focus:ring-2 focus:ring-brand-500"
              />
              {editForm.formState.errors.creditPerTask && (
                <p className="text-xs text-red-400 mt-1">{editForm.formState.errors.creditPerTask.message}</p>
              )}
            </div>
          </div>
          <div className="flex items-center gap-6">
            <label className={`flex items-center gap-2 text-xs ${editForm.watch('autoVerify') ? 'text-sc-dim cursor-not-allowed' : 'text-sc-muted cursor-pointer'}`}>
              <input
                type="checkbox"
                {...editForm.register('requiresProof')}
                disabled={editForm.watch('autoVerify')}
                className="accent-brand-500 disabled:opacity-40"
              />
              Requires proof
            </label>
            <label className="flex items-center gap-2 text-xs text-sc-muted cursor-pointer">
              <input
                type="checkbox"
                {...editForm.register('autoVerify', {
                  onChange: (e) => {
                    if (e.target.checked) editForm.setValue('requiresProof', false);
                  },
                })}
                className="accent-brand-500"
              />
              Instant payout
            </label>
          </div>
          <p className="text-xs text-sc-dim">
            Raising slots or reward charges the difference to your wallet; lowering them refunds it.
            Slots cannot drop below work already done or reserved.
          </p>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={pending}
              className="px-4 py-2 rounded-lg bg-surface-hover text-sc-muted hover:text-sc-text text-sm font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={pending}
              className="flex items-center gap-2 px-5 py-2 rounded-lg bg-brand-500 hover:bg-brand-600 text-sc-text text-sm font-medium transition-all disabled:opacity-50"
            >
              {pending && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
              {pending ? 'Saving…' : 'Save changes'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
