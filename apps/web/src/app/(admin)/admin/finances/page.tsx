'use client';

import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  DollarSign, Loader2, Clock, CheckCircle2, XCircle, AlertCircle,
  RefreshCw, CreditCard, Wallet, Bitcoin, ChevronLeft, ChevronRight, ChevronUp, ChevronDown,
  Save, X, Filter, Plus, Pencil, Trash2, Package, Zap,
} from 'lucide-react';
import { apiClient, getApiErrorMessage } from '@/lib/api';
import { formatRelativeTime } from '@/lib/utils';
import type { ApiResponse } from '@/types';

// ─── Types ────────────────────────────────────────────────
interface FinanceStats {
  counts: { total: number; pending: number; processing: number; completed: number; failed: number };
  totals: { creditsDistributed: number; revenueFiat: number };
  byMethod: { method: string; count: number; amountFiat: number; creditsAwarded: number; currency: string }[];
  minDepositUsd: number;
  minDepositPhp: number;
  usdToPhp: number;
}

interface DepositPackage {
  id: string;
  usdAmount: number;
  bonusCredits: number;
  label: string | null;
  isPopular: boolean;
  isActive: boolean;
  sortOrder: number;
  methods: string[];
}

interface DepositUser { id: string; username: string; displayName: string | null; email: string }
interface DepositItem {
  id: string;
  method: string;
  status: string;
  amountFiat: number;
  currency: string;
  creditsToAward: number;
  creditsAwarded: number;
  bonusCredits: number;
  exchangeRate: number | null;
  userWalletAddress: string | null;
  paymentRef: string | null;
  providerFee: number | null;
  providerFeeCurrency: string | null;
  providerNet: number | null;
  providerNetCurrency: string | null;
  providerConverted: number | null;
  providerConvertedCur: string | null;
  gatewayData: Record<string, unknown> | null;
  adminNotes: string | null;
  reviewedBy: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  package: { id: string; usdAmount: number; label: string | null } | null;
  user: DepositUser;
}
interface SettlementFig { currency: string; total: number; count: number }
interface SettlementRow {
  method: string; currency: string; gross: number; count: number;
  fees: SettlementFig[]; nets: SettlementFig[]; converted: SettlementFig[];
  feeCount: number; netCount: number; convertedCount: number;
  feePartial: boolean; netPartial: boolean; convertedPartial: boolean;
}

interface DepositsResponse {
  items: DepositItem[];
  meta: { total: number; page: number; limit: number; totalPages: number; hasNext: boolean; hasPrev: boolean };
}

// ─── Config maps ─────────────────────────────────────────
const STATUS_CFG: Record<string, { label: string; color: string; bg: string; icon: React.ElementType }> = {
  PENDING:    { label: 'Pending',    color: 'text-yellow-400', bg: 'bg-yellow-500/10 border-yellow-500/20', icon: Clock },
  PROCESSING: { label: 'Processing', color: 'text-blue-400',   bg: 'bg-blue-500/10 border-blue-500/20',     icon: RefreshCw },
  COMPLETED:  { label: 'Completed',  color: 'text-green-400',  bg: 'bg-green-500/10 border-green-500/20',   icon: CheckCircle2 },
  FAILED:     { label: 'Failed',     color: 'text-red-400',    bg: 'bg-red-500/10 border-red-500/20',       icon: XCircle },
  CANCELLED:  { label: 'Cancelled',  color: 'text-sc-muted',   bg: 'bg-sc-soft/10 border-sc-border/20',     icon: XCircle },
  REFUNDED:   { label: 'Refunded',   color: 'text-sc-muted',   bg: 'bg-sc-soft/10 border-sc-border/20',     icon: AlertCircle },
};

const PROVIDER_CARD_CFG: Record<string, { title: string; color: string; accent: string }> = {
  PAYPAL:   { title: 'PayPal',   color: 'text-sky-400',     accent: 'border-sky-500/30' },
  PAYMONGO: { title: 'PayMongo', color: 'text-emerald-400', accent: 'border-emerald-500/30' },
};

// One monetary figure row inside a provider card. `verified` distinguishes a
// provider-reported zero from missing data - never substituted silently.
function SettlementFigure({ label, figs, count, currencyHint, prominent }: {
  label: string; figs: SettlementFig[]; count: number; currencyHint?: string; prominent?: boolean;
}) {
  const covered = figs.reduce((n, f) => n + f.count, 0);
  const partial = covered < count;
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
      <span className="text-xs text-sc-dim">{label}</span>
      <span className="text-right">
        {figs.length === 0 ? (
          <span className="text-xs text-sc-dim italic">unavailable</span>
        ) : (
          figs.map((f) => (
            <span key={f.currency} className={`block ${prominent ? 'text-base font-semibold text-sc-text' : 'text-sm text-sc-text'}`}>
              {f.currency === 'USD' ? '$' : f.currency === 'PHP' ? '₱' : `${f.currency} `}{f.total.toFixed(2)}
              <span className="text-[10px] text-sc-dim ml-1">{f.currency !== currencyHint ? f.currency : ''}{partial ? ` · ${f.count} of ${count} deposits` : f.count > 1 ? ` · ${f.count} deposits` : ''}</span>
            </span>
          ))
        )}
      </span>
    </div>
  );
}

const METHOD_CFG: Record<string, { label: string; color: string; bg: string; icon: React.ElementType }> = {
  PAYMONGO:   { label: 'PayMongo',     color: 'text-emerald-400', bg: 'bg-emerald-500/10', icon: CreditCard },
  PAYPAL:     { label: 'PayPal',       color: 'text-blue-400',    bg: 'bg-blue-500/10',    icon: Wallet },
  USDT_BEP20: { label: 'USDT BEP20',  color: 'text-orange-400',  bg: 'bg-orange-500/10',  icon: Bitcoin },
  USDT_BASE:  { label: 'USDT Base',   color: 'text-brand-400',  bg: 'bg-brand-500/10',  icon: Bitcoin },
};

// ─── Review Modal ─────────────────────────────────────────
function ReviewModal({ deposit, onClose, onSave }: {
  deposit: DepositItem;
  onClose: () => void;
  onSave: (dto: { status: 'COMPLETED' | 'FAILED' | 'REFUNDED'; adminNotes?: string; paymentRef?: string }) => void;
}) {
  const [status, setStatus] = useState<'COMPLETED' | 'FAILED' | 'REFUNDED'>('COMPLETED');
  const [notes, setNotes] = useState(deposit.adminNotes ?? '');
  const [paymentRef, setPaymentRef] = useState(deposit.paymentRef ?? '');

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
      <div className="max-h-[90vh] overflow-y-auto w-full max-w-md card-glass rounded-2xl p-6 border border-surface-border">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-base font-semibold text-sc-text">Review Deposit</h2>
          <button onClick={onClose} className="text-sc-dim hover:text-sc-text"><X className="w-5 h-5" /></button>
        </div>

        <div className="space-y-1 mb-4 text-xs text-sc-dim">
          <p>User: <span className="text-sc-text">{deposit.user.username}</span></p>
          <p>Amount: <span className="text-sc-text">{deposit.currency} {deposit.amountFiat.toFixed(2)}</span></p>
          <p>Credits to award: <span className="text-brand-300 font-semibold">{deposit.creditsToAward.toLocaleString()}</span></p>
          <p>Method: <span className="text-sc-text">{METHOD_CFG[deposit.method]?.label ?? deposit.method}</span></p>
        </div>

        <div className="space-y-3">
          <div>
            <label className="block text-xs text-sc-dim mb-1.5">Action</label>
            <div className="grid grid-cols-3 gap-2">
              {(['COMPLETED', 'FAILED', 'REFUNDED'] as const).map((s) => (
                <button
                  key={s}
                  onClick={() => setStatus(s)}
                  className={`px-3 py-2 rounded-lg text-xs font-medium transition-all border ${status === s ? STATUS_CFG[s].bg + ' ' + STATUS_CFG[s].color : 'border-surface-border text-sc-dim hover:text-sc-text hover:bg-surface-hover'}`}
                >
                  {s}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs text-sc-dim mb-1">Payment Ref / TX Hash (optional)</label>
            <input
              value={paymentRef}
              onChange={(e) => setPaymentRef(e.target.value)}
              placeholder="e.g. 0x1a2b3c..."
              className="w-full bg-surface-hover border border-surface-border rounded-lg px-3 py-2 text-xs text-sc-text placeholder-sc-dim focus:outline-none focus:ring-1 focus:ring-brand-500 font-mono"
            />
          </div>

          <div>
            <label className="block text-xs text-sc-dim mb-1">Admin Notes (optional)</label>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={2}
              placeholder="e.g. Verified on BscScan"
              className="w-full bg-surface-hover border border-surface-border rounded-lg px-3 py-2 text-xs text-sc-text placeholder-sc-dim focus:outline-none focus:ring-1 focus:ring-brand-500 resize-none"
            />
          </div>
        </div>

        <div className="flex gap-3 mt-5">
          <button onClick={onClose} className="flex-1 px-4 py-2 rounded-lg border border-surface-border text-sc-muted hover:text-sc-text text-sm transition-colors">Cancel</button>
          <button
            onClick={() => onSave({ status, adminNotes: notes || undefined, paymentRef: paymentRef || undefined })}
            className={`flex-1 flex items-center justify-center gap-2 text-sc-text text-sm font-medium px-4 py-2 rounded-lg transition-all ${status === 'COMPLETED' ? 'bg-green-600 hover:bg-green-700' : status === 'FAILED' ? 'bg-red-600 hover:bg-red-700' : 'bg-sc-soft hover:bg-sc-soft'}`}
          >
            <Save className="w-4 h-4" />
            Confirm {status}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Main Page ────────────────────────────────────────────
export default function FinancesPage() {
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [filterStatus, setFilterStatus] = useState('');
  const [filterMethod, setFilterMethod] = useState('');
  const [reviewing, setReviewing] = useState<DepositItem | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);

  // Package management
  const [editingPkg, setEditingPkg] = useState<DepositPackage | null>(null);
  const [pkgForm, setPkgForm] = useState({ usdAmount: '', bonusCredits: '0', label: '', isPopular: false, sortOrder: '0', methods: [] as string[] });
  const [showPkgForm, setShowPkgForm] = useState(false);

  const { data: pkgs, isLoading: pkgsLoading } = useQuery({
    queryKey: ['admin', 'deposit-packages'],
    queryFn: async () => (await apiClient.get<ApiResponse<DepositPackage[]>>('admin/finances/packages')).data.data,
  });

  const seedPkgMutation = useMutation({
    mutationFn: async () => apiClient.post('admin/finances/packages/seed', {}),
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: ['admin', 'deposit-packages'] }); setNotice({ type: 'success', msg: 'Default packages seeded.' }); setTimeout(() => setNotice(null), 3000); },
    onError: (err) => setNotice({ type: 'error', msg: getApiErrorMessage(err) }),
  });

  const createPkgMutation = useMutation({
    mutationFn: async (data: { usdAmount: number; bonusCredits: number; label?: string; isPopular: boolean; sortOrder: number }) =>
      apiClient.post('admin/finances/packages', data),
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: ['admin', 'deposit-packages'] }); setShowPkgForm(false); setPkgForm({ usdAmount: '', bonusCredits: '0', label: '', isPopular: false, sortOrder: '0', methods: [] }); setNotice({ type: 'success', msg: 'Package created.' }); setTimeout(() => setNotice(null), 3000); },
    onError: (err) => setNotice({ type: 'error', msg: getApiErrorMessage(err) }),
  });

  const updatePkgMutation = useMutation({
    mutationFn: async ({ id, data }: { id: string; data: Partial<{ usdAmount: number; bonusCredits: number; label: string; isPopular: boolean; isActive: boolean; sortOrder: number }> }) =>
      apiClient.patch(`admin/finances/packages/${id}`, data),
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: ['admin', 'deposit-packages'] }); setEditingPkg(null); setNotice({ type: 'success', msg: 'Package updated.' }); setTimeout(() => setNotice(null), 3000); },
    onError: (err) => setNotice({ type: 'error', msg: getApiErrorMessage(err) }),
  });

  const deletePkgMutation = useMutation({
    mutationFn: async (id: string) => apiClient.delete(`admin/finances/packages/${id}`),
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: ['admin', 'deposit-packages'] }); setNotice({ type: 'success', msg: 'Package deleted.' }); setTimeout(() => setNotice(null), 3000); },
    onError: (err) => setNotice({ type: 'error', msg: getApiErrorMessage(err) }),
  });

  const handlePkgSave = () => {
    const data = { usdAmount: parseFloat(pkgForm.usdAmount), bonusCredits: parseInt(pkgForm.bonusCredits), label: pkgForm.label || undefined, isPopular: pkgForm.isPopular, sortOrder: parseInt(pkgForm.sortOrder), methods: pkgForm.methods };
    if (editingPkg) updatePkgMutation.mutate({ id: editingPkg.id, data });
    else createPkgMutation.mutate(data);
  };

  const openEdit = (p: DepositPackage) => { setEditingPkg(p); setPkgForm({ usdAmount: String(p.usdAmount), bonusCredits: String(p.bonusCredits), label: p.label ?? '', isPopular: p.isPopular, sortOrder: String(p.sortOrder), methods: p.methods ?? [] }); setShowPkgForm(true); };
  const openCreate = () => { setEditingPkg(null); setPkgForm({ usdAmount: '', bonusCredits: '0', label: '', isPopular: false, sortOrder: '0', methods: [] }); setShowPkgForm(true); };

  const { data: stats, isLoading: statsLoading } = useQuery({
    queryKey: ['admin', 'finance-stats'],
    queryFn: async () => (await apiClient.get<ApiResponse<FinanceStats>>('admin/finances/stats')).data.data,
    refetchInterval: 15_000,
  });

  const { data: settlementSummary, isLoading: settlementLoading, isError: settlementError, isRefetchError: settlementRefetchError, refetch: refetchSettlement } = useQuery({
    queryKey: ['admin', 'finances-settlement'],
    queryFn: async () => (await apiClient.get<ApiResponse<SettlementRow[]>>('admin/finances/settlement-summary')).data.data,
    retry: 1,
  });

  const { data: deposits, isLoading: depositsLoading } = useQuery({
    queryKey: ['admin', 'finances-deposits', page, filterStatus, filterMethod],
    queryFn: async () => {
      const params = new URLSearchParams({ page: String(page), limit: '25' });
      if (filterStatus) params.set('status', filterStatus);
      if (filterMethod) params.set('method', filterMethod);
      return (await apiClient.get<ApiResponse<DepositsResponse>>(`admin/finances/deposits?${params}`)).data.data;
    },
    refetchInterval: 15_000,
  });

  const reviewMutation = useMutation({
    mutationFn: async ({ id, dto }: { id: string; dto: { status: 'COMPLETED' | 'FAILED' | 'REFUNDED'; adminNotes?: string; paymentRef?: string } }) =>
      apiClient.patch(`admin/finances/deposits/${id}`, dto),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'finances'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'finance-stats'] });
      setReviewing(null);
      setNotice({ type: 'success', msg: 'Deposit reviewed successfully.' });
      setTimeout(() => setNotice(null), 4000);
    },
    onError: (err) => setNotice({ type: 'error', msg: getApiErrorMessage(err) }),
  });

  const statCards = stats ? [
    { label: 'Total Deposits', value: stats.counts.total, color: 'text-sc-text', bg: 'bg-sc-soft/10' },
    { label: 'Pending', value: stats.counts.pending, color: 'text-yellow-400', bg: 'bg-yellow-500/10' },
    { label: 'Processing', value: stats.counts.processing, color: 'text-blue-400', bg: 'bg-blue-500/10' },
    { label: 'Completed', value: stats.counts.completed, color: 'text-green-400', bg: 'bg-green-500/10' },
    { label: 'Failed', value: stats.counts.failed, color: 'text-red-400', bg: 'bg-red-500/10' },
  ] : [];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-green-500/10 border border-green-500/20 flex items-center justify-center">
          <DollarSign className="w-5 h-5 text-green-400" />
        </div>
        <div>
          <h1 className="text-xl font-semibold text-sc-text">Finances</h1>
          <p className="text-xs text-sc-dim">User deposits, credit distribution, and payment method management</p>
        </div>
      </div>

      {/* Notice */}
      {notice && (
        <div className={`px-4 py-2.5 rounded-lg text-sm flex items-center justify-between ${notice.type === 'success' ? 'bg-green-500/10 border border-green-500/20 text-green-400' : 'bg-red-500/10 border border-red-500/20 text-red-400'}`}>
          {notice.msg}
          <button onClick={() => setNotice(null)}><X className="w-4 h-4" /></button>
        </div>
      )}

      {/* Stats */}
      {statsLoading ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
          {[1,2,3,4,5].map((i) => <div key={i} className="card-glass rounded-xl p-5 animate-pulse h-20" />)}
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
          {statCards.map((s) => (
            <div key={s.label} className="card-glass rounded-xl p-5">
              <p className="text-xs text-sc-dim mb-1">{s.label}</p>
              <p className={`text-2xl font-bold ${s.color}`}>{s.value.toLocaleString()}</p>
            </div>
          ))}
        </div>
      )}

      {/* ── Provider settlement - dedicated cards per provider ── */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {(['PAYPAL', 'PAYMONGO'] as const).map((provider) => {
          const rows = (settlementSummary ?? []).filter((r) => r.method === provider);
          const cfg = PROVIDER_CARD_CFG[provider];
          const totalDeposits = rows.reduce((n, r) => n + r.count, 0);
          return (
            <div key={provider} className={`card-glass rounded-xl p-5 border ${cfg.accent}`}>
              <div className="flex items-center justify-between mb-4">
                <h3 className={`text-sm font-semibold ${cfg.color}`}>{cfg.title} settlement</h3>
                {settlementSummary && (
                  <span className="text-xs text-sc-dim">
                    {rows.length === 0 ? 'no settled deposits' : `${totalDeposits} deposit${totalDeposits === 1 ? '' : 's'}`}
                  </span>
                )}
              </div>
              {settlementLoading && !settlementSummary ? (
                <div className="space-y-2 animate-pulse">
                  {[1, 2, 3].map((i) => <div key={i} className="h-4 bg-sc-panel-2/40 rounded" />)}
                </div>
              ) : settlementError && !settlementSummary ? (
                <div className="flex items-center justify-between gap-2 py-2">
                  <p className="text-xs text-sc-dim">Couldn&rsquo;t load settlement totals</p>
                  <button onClick={() => void refetchSettlement()} className="text-xs text-amber-400 hover:text-amber-300 underline">Retry</button>
                </div>
              ) : rows.length === 0 ? (
                <p className="text-xs text-sc-dim">No settled {cfg.title} deposits yet.</p>
              ) : (
                <div className="space-y-4">
                  {settlementRefetchError && settlementSummary && (
                    <p className="text-[10px] text-amber-400/80">refresh failed - showing last loaded figures</p>
                  )}
                  {rows.map((r) => (
                    <div key={`${r.method}-${r.currency}`} className="space-y-1.5">
                      {rows.length > 1 && (
                        <p className="text-[10px] uppercase tracking-wider text-sc-dim">charged in {r.currency}</p>
                      )}
                      <SettlementFigure
                        label="Gross charged"
                        figs={[{ currency: r.currency, total: r.gross, count: r.count }]}
                        count={r.count}
                        currencyHint={r.currency}
                      />
                      <SettlementFigure
                        label="Actual fees deducted"
                        figs={r.fees}
                        count={r.count}
                        currencyHint={r.currency}
                      />
                      <div className="pt-1 border-t border-surface-border/60">
                        <SettlementFigure
                          label="Net received"
                          figs={r.nets}
                          count={r.count}
                          currencyHint={r.currency}
                          prominent
                        />
                      </div>
                      {r.converted.length > 0 && (
                        <div className="pt-0.5">
                          <SettlementFigure
                            label="Converted receivable"
                            figs={r.converted}
                            count={r.count}
                          />
                          <p className="text-[10px] text-sc-dim mt-0.5">settled in the provider&apos;s payout currency - not counted in net</p>
                        </div>
                      )}
                      {(r.feePartial || r.netPartial || r.convertedPartial) && (
                        <p className="text-[10px] text-amber-400/80">partial - some deposits lack provider figures (counts shown per figure)</p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* ── Package management ── */}
      <div className="card-glass rounded-xl border border-surface-border">
        <div className="flex items-center justify-between px-6 py-4 border-b border-surface-border">
          <div className="flex items-center gap-2">
            <Package className="w-4 h-4 text-brand-400" />
            <h2 className="font-semibold text-sc-text">Credit Packages</h2>
            {pkgs && <span className="text-xs text-sc-dim">{pkgs.length} packages</span>}
          </div>
          <div className="flex items-center gap-2">
            {!pkgs?.length && (
              <button onClick={() => seedPkgMutation.mutate()} disabled={seedPkgMutation.isPending}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-lg bg-sc-panel-2 hover:bg-sc-soft text-sc-text transition-all disabled:opacity-50">
                {seedPkgMutation.isPending ? <Loader2 className="w-3 h-3 animate-spin" /> : null}Seed Defaults
              </button>
            )}
            <button onClick={openCreate} className="flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-lg bg-brand-500 hover:bg-brand-600 text-sc-text transition-all">
              <Plus className="w-3 h-3" />New Package
            </button>
          </div>
        </div>

        {pkgsLoading ? (
          <div className="flex items-center justify-center py-8"><Loader2 className="w-5 h-5 animate-spin text-sc-dim" /></div>
        ) : !pkgs?.length ? (
          <div className="flex flex-col items-center justify-center py-8 text-center">
            <p className="text-sc-dim text-sm">No packages yet.</p>
            <p className="text-sc-dim text-xs mt-1">Click &ldquo;Seed Defaults&rdquo; to add the standard $1–$100 packages.</p>
          </div>
        ) : (
          <div className="divide-y divide-surface-border">
            {pkgs.map((p) => (
              <div key={p.id} className="flex items-center gap-4 px-6 py-3">
                <div className="flex-1 flex items-center gap-3 min-w-0">
                  <span className={`w-2 h-2 rounded-full shrink-0 ${p.isActive ? 'bg-green-400' : 'bg-sc-soft'}`} />
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-sc-text">${p.usdAmount}</span>
                      {p.label && <span className="px-1.5 py-0.5 text-[10px] font-bold bg-brand-500/20 text-brand-300 rounded">{p.label}</span>}
                      {p.isPopular && <span className="px-1.5 py-0.5 text-[10px] font-bold bg-yellow-500/20 text-yellow-300 rounded">POPULAR</span>}
                      {!p.isActive && <span className="px-1.5 py-0.5 text-[10px] font-bold bg-sc-panel-2 text-sc-dim rounded">INACTIVE</span>}
                    </div>
                    {p.bonusCredits > 0 && (
                      <span className="flex items-center gap-1 text-xs text-green-400"><Zap className="w-3 h-3" />+{p.bonusCredits.toLocaleString()} bonus credits</span>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button onClick={() => openEdit(p)} className="p-1.5 rounded-lg text-sc-dim hover:text-sc-text hover:bg-surface-hover transition-all">
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  <button onClick={() => { if (confirm('Delete this package?')) deletePkgMutation.mutate(p.id); }}
                    className="p-1.5 rounded-lg text-sc-dim hover:text-red-400 hover:bg-red-500/10 transition-all">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Package form modal */}
      {showPkgForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
          <div className="max-h-[90vh] overflow-y-auto w-full max-w-sm card-glass rounded-2xl p-6 border border-surface-border">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-base font-semibold text-sc-text">{editingPkg ? 'Edit Package' : 'New Package'}</h2>
              <button onClick={() => setShowPkgForm(false)} className="text-sc-dim hover:text-sc-text"><X className="w-5 h-5" /></button>
            </div>
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-sc-dim mb-1">USD Amount</label>
                  <input type="number" min="1" step="1" value={pkgForm.usdAmount} onChange={(e) => setPkgForm({ ...pkgForm, usdAmount: e.target.value })}
                    className="w-full bg-surface-hover border border-surface-border rounded-lg px-3 py-2 text-sm text-sc-text focus:outline-none focus:ring-1 focus:ring-brand-500" />
                </div>
                <div>
                  <label className="block text-xs text-sc-dim mb-1">Bonus Credits</label>
                  <input type="number" min="0" step="100" value={pkgForm.bonusCredits} onChange={(e) => setPkgForm({ ...pkgForm, bonusCredits: e.target.value })}
                    className="w-full bg-surface-hover border border-surface-border rounded-lg px-3 py-2 text-sm text-sc-text focus:outline-none focus:ring-1 focus:ring-brand-500" />
                </div>
              </div>
              <div>
                <label className="block text-xs text-sc-dim mb-1">Badge Label (optional, e.g. &ldquo;Best Value&rdquo;)</label>
                <input type="text" value={pkgForm.label} onChange={(e) => setPkgForm({ ...pkgForm, label: e.target.value })}
                  placeholder="e.g. Best Value" className="w-full bg-surface-hover border border-surface-border rounded-lg px-3 py-2 text-sm text-sc-text placeholder-sc-dim focus:outline-none focus:ring-1 focus:ring-brand-500" />
              </div>
              <div>
                <label className="block text-xs text-sc-dim mb-1.5">Allowed methods <span className="text-sc-dim">(none checked = all)</span></label>
                <div className="flex flex-wrap gap-2">
                  {(['PAYMONGO', 'PAYPAL', 'USDT_BEP20', 'USDT_BASE'] as const).map((m) => (
                    <label key={m} className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer transition-colors ${
                      pkgForm.methods.includes(m) ? 'bg-brand-500/10 border-brand-500/40 text-brand-300' : 'bg-surface-hover border-surface-border text-sc-muted hover:text-sc-text'
                    }`}>
                      <input type="checkbox" className="hidden" checked={pkgForm.methods.includes(m)}
                        onChange={() => setPkgForm({ ...pkgForm, methods: pkgForm.methods.includes(m) ? pkgForm.methods.filter((x) => x !== m) : [...pkgForm.methods, m] })} />
                      {METHOD_CFG[m]?.label ?? m}
                    </label>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-sc-dim mb-1">Sort Order</label>
                  <input type="number" min="0" value={pkgForm.sortOrder} onChange={(e) => setPkgForm({ ...pkgForm, sortOrder: e.target.value })}
                    className="w-full bg-surface-hover border border-surface-border rounded-lg px-3 py-2 text-sm text-sc-text focus:outline-none focus:ring-1 focus:ring-brand-500" />
                </div>
                <div className="flex items-end pb-2">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={pkgForm.isPopular} onChange={(e) => setPkgForm({ ...pkgForm, isPopular: e.target.checked })} className="rounded" />
                    <span className="text-xs text-sc-muted">Mark as Popular</span>
                  </label>
                </div>
              </div>
              {editingPkg && (() => {
                const minUsd = stats?.minDepositUsd ?? 1;
                const minPhp = stats?.minDepositPhp ?? 50;
                const rate   = stats?.usdToPhp ?? 58;
                const phpEq  = Math.ceil(editingPkg.usdAmount * rate);
                const okUsd  = editingPkg.usdAmount >= minUsd;
                const okPhp  = phpEq >= minPhp;
                const canActivate = editingPkg.isActive || okUsd || okPhp;
                const disabledHint = !editingPkg.isActive && !canActivate
                  ? `Below minimum: USD $${minUsd} / PHP ₱${minPhp}`
                  : !editingPkg.isActive && !okUsd && okPhp
                    ? 'PayMongo only (below USD min)'
                    : undefined;
                return (
                  <div>
                    <button
                      disabled={!canActivate}
                      onClick={() => updatePkgMutation.mutate({ id: editingPkg.id, data: { isActive: !editingPkg.isActive } })}
                      className={`w-full px-4 py-2 rounded-lg text-xs font-medium transition-all border ${
                        editingPkg.isActive
                          ? 'border-red-500/30 text-red-400 hover:bg-red-500/10'
                          : canActivate
                            ? 'border-green-500/30 text-green-400 hover:bg-green-500/10'
                            : 'border-sc-line text-sc-dim cursor-not-allowed'
                      }`}>
                      {editingPkg.isActive ? 'Deactivate Package' : 'Activate Package'}
                    </button>
                    {disabledHint && (
                      <p className="text-[10px] text-sc-dim mt-1.5 text-center">{disabledHint}</p>
                    )}
                  </div>
                );
              })()}
            </div>
            <div className="flex gap-3 mt-5">
              <button onClick={() => setShowPkgForm(false)} className="flex-1 px-4 py-2 rounded-lg border border-surface-border text-sc-muted hover:text-sc-text text-sm transition-colors">Cancel</button>
              <button onClick={handlePkgSave} disabled={createPkgMutation.isPending || updatePkgMutation.isPending || !pkgForm.usdAmount}
                className="flex-1 flex items-center justify-center gap-2 bg-brand-500 hover:bg-brand-600 disabled:opacity-50 text-sc-text text-sm font-medium px-4 py-2 rounded-lg transition-all">
                {(createPkgMutation.isPending || updatePkgMutation.isPending) ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                {editingPkg ? 'Update' : 'Create'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Revenue + by-method summary */}
      {stats && (
        <div className="grid sm:grid-cols-2 gap-4">
          <div className="card-glass rounded-xl p-5 border border-surface-border">
            <p className="text-xs text-sc-dim mb-3">Fiat Revenue (Completed)</p>
            <div className="space-y-1">
              {/* Group revenue by currency */}
              {(() => {
                const byCurrency = new Map<string, number>();
                for (const m of stats.byMethod) {
                  byCurrency.set(m.currency, (byCurrency.get(m.currency) ?? 0) + m.amountFiat);
                }
                if (byCurrency.size === 0) {
                  return <p className="text-3xl font-bold text-green-400">None</p>;
                }
                return Array.from(byCurrency.entries()).map(([currency, amount]) => {
                  const symbol = currency === 'USD' ? '$' : currency === 'PHP' ? '₱' : currency;
                  return (
                    <p key={currency} className="text-2xl font-bold text-green-400">
                      {symbol}{amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      <span className="text-xs font-normal text-sc-dim ml-1">{currency}</span>
                    </p>
                  );
                });
              })()}
            </div>
            <p className="text-xs text-sc-dim mt-2">{stats.totals.creditsDistributed.toLocaleString()} credits distributed</p>
          </div>
          <div className="card-glass rounded-xl p-5 border border-surface-border">
            <p className="text-xs text-sc-dim mb-3">By Payment Method</p>
            {stats.byMethod.length === 0 ? (
              <p className="text-xs text-sc-dim">No completed deposits yet.</p>
            ) : (
              <div className="space-y-2">
                {stats.byMethod.map((m) => {
                  const cfg = METHOD_CFG[m.method] ?? { label: m.method, color: 'text-sc-muted', bg: 'bg-sc-soft/10', icon: DollarSign };
                  return (
                    <div key={`${m.method}-${m.currency}`} className="flex items-center justify-between text-xs">
                      <span className={`flex items-center gap-1.5 ${cfg.color}`}>
                        <cfg.icon className="w-3 h-3" />{cfg.label}
                      </span>
                      <span className="text-sc-muted">{m.count} · {m.currency === 'USD' ? '$' : m.currency === 'PHP' ? '₱' : m.currency}{m.amountFiat.toFixed(2)}</span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Deposits table */}


<div className="card-glass rounded-xl">
        <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-b border-surface-border">
          <h2 className="font-semibold text-sc-text">All Deposits</h2>
          <div className="flex items-center gap-2">
            <Filter className="w-3.5 h-3.5 text-sc-dim" />
            <select
              value={filterStatus}
              onChange={(e) => { setFilterStatus(e.target.value); setPage(1); }}
              className="bg-surface-hover border border-surface-border rounded-lg px-2 py-1 text-xs text-sc-text focus:outline-none focus:ring-1 focus:ring-brand-500"
            >
              <option value="">All Statuses</option>
              {['PENDING', 'PROCESSING', 'COMPLETED', 'FAILED', 'REFUNDED'].map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
            <select
              value={filterMethod}
              onChange={(e) => { setFilterMethod(e.target.value); setPage(1); }}
              className="bg-surface-hover border border-surface-border rounded-lg px-2 py-1 text-xs text-sc-text focus:outline-none focus:ring-1 focus:ring-brand-500"
            >
              <option value="">All Methods</option>
              {['PAYMONGO', 'PAYPAL', 'USDT_BEP20', 'USDT_BASE'].map((m) => (
                <option key={m} value={m}>{METHOD_CFG[m]?.label ?? m}</option>
              ))}
            </select>
          </div>
        </div>

        {depositsLoading ? (
          <div className="flex items-center justify-center py-16"><Loader2 className="w-5 h-5 animate-spin text-sc-dim" /></div>
        ) : !deposits?.items.length ? (
          <div className="flex flex-col items-center justify-center py-16 text-center px-4">
            <p className="text-sc-dim text-sm">No deposits found.</p>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[680px] text-sm">
                <thead>
                  <tr className="border-b border-surface-border">
                    {['User', 'Method', 'Amount / Rate', 'Credits', 'Status', 'Date', 'Action'].map((h) => (
                      <th key={h} className="text-left text-xs text-sc-dim font-medium px-4 py-3">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-border">
                  {deposits.items.map((dep) => {
                    const mCfg = METHOD_CFG[dep.method] ?? { label: dep.method, color: 'text-sc-muted', bg: 'bg-sc-soft/10', icon: DollarSign };
                    const sCfg = STATUS_CFG[dep.status] ?? { label: dep.status, color: 'text-sc-muted', bg: 'bg-sc-soft/10 border-sc-border/20', icon: Clock };
                    const StatusIcon = sCfg.icon;
                    const canReview = dep.status === 'PENDING' || dep.status === 'PROCESSING';
                    const isExpanded = expandedId === dep.id;
                    return (
                      <>
                        <tr
                          key={dep.id}
                          className="hover:bg-surface-hover transition-colors cursor-pointer"
                          onClick={() => setExpandedId(isExpanded ? null : dep.id)}
                        >
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-2">
                              {isExpanded ? <ChevronUp className="w-3.5 h-3.5 text-sc-dim" /> : <ChevronDown className="w-3.5 h-3.5 text-sc-dim" />}
                              <div>
                                <p className="text-sc-text font-medium">{dep.user.username}</p>
                                <p className="text-xs text-sc-dim">{dep.user.email}</p>
                              </div>
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <span className={`flex items-center gap-1.5 text-xs ${mCfg.color}`}>
                              <mCfg.icon className="w-3.5 h-3.5" />{mCfg.label}
                            </span>
                          </td>
                          <td className="px-4 py-3">
                            <p className="text-sc-text font-medium">{dep.currency} {dep.amountFiat.toFixed(2)}</p>
                            {dep.exchangeRate && (
                              <p className="text-xs text-sc-dim">at ₱{dep.exchangeRate.toFixed(2)}/$1</p>
                            )}
                            {(dep.method === 'PAYPAL' || dep.method === 'PAYMONGO') && dep.status === 'COMPLETED' && (
                              dep.providerFee != null || dep.providerNet != null ? (
                                <p className="text-[11px] text-sc-dim leading-snug mt-0.5">
                                  {dep.providerFee != null && <>fee {dep.providerFeeCurrency} {dep.providerFee.toFixed(2)} · </>}
                                  {dep.providerNet != null && <>net {dep.providerNetCurrency} {dep.providerNet.toFixed(2)}</>}
                                  {dep.providerConverted != null && <> · recv {dep.providerConvertedCur} {dep.providerConverted.toFixed(2)}</>}
                                </p>
                              ) : (
                                <p className="text-[11px] text-sc-dim mt-0.5">settlement: unavailable</p>
                              )
                            )}
                          </td>
                          <td className="px-4 py-3">
                            <p className="text-brand-300 font-medium">{dep.creditsToAward.toLocaleString()}</p>
                            {dep.creditsAwarded > 0 && dep.creditsAwarded !== dep.creditsToAward && (
                              <p className="text-xs text-sc-dim">awarded: {dep.creditsAwarded.toLocaleString()}</p>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            <span className={`flex items-center gap-1 text-xs px-2 py-0.5 rounded-full border ${sCfg.bg} ${sCfg.color}`}>
                              <StatusIcon className="w-3 h-3" />{sCfg.label}
                            </span>
                            {dep.adminNotes && <p className="text-xs text-sc-dim mt-0.5 max-w-[120px] truncate">{dep.adminNotes}</p>}
                          </td>
                          <td className="px-4 py-3 text-xs text-sc-dim">
                            {formatRelativeTime(dep.createdAt)}
                          </td>
                          <td className="px-4 py-3">
                            {canReview ? (
                              <button
                                onClick={(e) => { e.stopPropagation(); setReviewing(dep); }}
                                className="px-3 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/30 text-amber-400 text-xs font-medium transition-all"
                              >
                                Review
                              </button>
                            ) : (
                              <span className="text-xs text-sc-dim">None</span>
                            )}
                          </td>
                        </tr>
                        {isExpanded && (
                          <tr key={`${dep.id}-detail`}>
                            <td colSpan={7} className="px-4 py-3 bg-surface-hover/50 border-b border-surface-border">
                              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 text-xs">
                                <div>
                                  <p className="text-sc-dim mb-0.5">Deposit ID</p>
                                  <p className="text-sc-text font-mono truncate" title={dep.id}>{dep.id}</p>
                                </div>
                                <div>
                                  <p className="text-sc-dim mb-0.5">User ID</p>
                                  <p className="text-sc-text font-mono truncate" title={dep.user.id}>{dep.user.id}</p>
                                </div>
                                {dep.userWalletAddress && (
                                  <div>
                                    <p className="text-sc-dim mb-0.5">Wallet Address</p>
                                    <p className="text-sc-text font-mono truncate" title={dep.userWalletAddress}>{dep.userWalletAddress}</p>
                                  </div>
                                )}
                                {dep.paymentRef && (
                                  <div>
                                    <p className="text-sc-dim mb-0.5">Payment Ref</p>
                                    <p className="text-sc-text font-mono truncate" title={dep.paymentRef}>{dep.paymentRef}</p>
                                  </div>
                                )}
                                {dep.package && (
                                  <div>
                                    <p className="text-sc-dim mb-0.5">Package</p>
                                    <p className="text-sc-text">{dep.package.label ?? 'Standard'} (${dep.package.usdAmount})</p>
                                  </div>
                                )}
                                <div>
                                  <p className="text-sc-dim mb-0.5">Credits to Award</p>
                                  <p className="text-brand-300">{dep.creditsToAward.toLocaleString()}</p>
                                </div>
                                <div>
                                  <p className="text-sc-dim mb-0.5">Credits Awarded</p>
                                  <p className="text-sc-text">{dep.creditsAwarded.toLocaleString()}</p>
                                </div>
                                {dep.bonusCredits > 0 && (
                                  <div>
                                    <p className="text-sc-dim mb-0.5">Bonus Credits</p>
                                    <p className="text-green-400">+{dep.bonusCredits.toLocaleString()}</p>
                                  </div>
                                )}
                                <div>
                                  <p className="text-sc-dim mb-0.5">Created</p>
                                  <p className="text-sc-text">{new Date(dep.createdAt).toLocaleString()}</p>
                                </div>
                                {dep.completedAt && (
                                  <div>
                                    <p className="text-sc-dim mb-0.5">Completed</p>
                                    <p className="text-sc-text">{new Date(dep.completedAt).toLocaleString()}</p>
                                  </div>
                                )}
                                {dep.updatedAt !== dep.createdAt && (
                                  <div>
                                    <p className="text-sc-dim mb-0.5">Updated</p>
                                    <p className="text-sc-text">{new Date(dep.updatedAt).toLocaleString()}</p>
                                  </div>
                                )}
                                {dep.reviewedBy && (
                                  <div>
                                    <p className="text-sc-dim mb-0.5">Reviewed By</p>
                                    <p className="text-sc-text font-mono truncate">{dep.reviewedBy}</p>
                                  </div>
                                )}
                                {dep.gatewayData && (
                                  <div className="col-span-2 md:col-span-3 lg:col-span-4">
                                    <p className="text-sc-dim mb-0.5">Gateway Data</p>
                                    <pre className="text-sc-text bg-black/20 rounded px-2 py-1 overflow-x-auto max-h-40 text-[10px] font-mono">{JSON.stringify(dep.gatewayData, null, 2)}</pre>
                                  </div>
                                )}
                                {dep.adminNotes && (
                                  <div className="col-span-2 md:col-span-3 lg:col-span-4">
                                    <p className="text-sc-dim mb-0.5">Admin Notes</p>
                                    <p className="text-sc-text bg-black/20 rounded px-2 py-1">{dep.adminNotes}</p>
                                  </div>
                                )}
                              </div>
                            </td>
                          </tr>
                        )}
                      </>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {deposits.meta.totalPages > 1 && (
              <div className="flex items-center justify-between px-6 py-4 border-t border-surface-border">
                <button onClick={() => setPage((p) => p - 1)} disabled={!deposits.meta.hasPrev} className="flex items-center gap-1.5 text-sm text-sc-muted hover:text-sc-text disabled:opacity-30 disabled:cursor-not-allowed transition-colors">
                  <ChevronLeft className="w-4 h-4" />Previous
                </button>
                <span className="text-xs text-sc-dim">Page {deposits.meta.page} of {deposits.meta.totalPages} · {deposits.meta.total} total</span>
                <button onClick={() => setPage((p) => p + 1)} disabled={!deposits.meta.hasNext} className="flex items-center gap-1.5 text-sm text-sc-muted hover:text-sc-text disabled:opacity-30 disabled:cursor-not-allowed transition-colors">
                  Next<ChevronRight className="w-4 h-4" />
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {reviewing && (
        <ReviewModal
          deposit={reviewing}
          onClose={() => setReviewing(null)}
          onSave={(dto) => reviewMutation.mutate({ id: reviewing.id, dto })}
        />
      )}
    </div>
  );
}
