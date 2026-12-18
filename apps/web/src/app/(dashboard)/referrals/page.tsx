'use client';

import { useQuery } from '@tanstack/react-query';
import { Copy, Users, Trophy, CreditCard, Search } from 'lucide-react';
import { apiClient } from '@/lib/api';
import { useAuthStore } from '@/store/auth.store';
import { useMemo, useState } from 'react';

interface ReferralData {
  total: number;
  qualified: number;
  pending: number;
  totalCreditsEarned: number;
  referrals: {
    id: string;
    isQualified: boolean;
    creditsAwarded: number;
    createdAt: string;
    referee: { id: string; username: string; displayName: string | null };
    milestones?: Record<string, boolean>;
  }[];
}

const MILESTONE_LABELS: Record<string, string> = {
  sign_up: 'Signed Up',
  first_task: 'First Task',
  ten_tasks: '10 Tasks',
  deposit: 'First Deposit',
  silver_tier: 'Silver Tier',
};

export default function ReferralsPage() {
  const { user } = useAuthStore();
  const [copied, setCopied] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [sortOrder, setSortOrder] = useState<'newest' | 'oldest' | 'credits'>('newest');

  const referralUrl = user?.referralCode
    ? `${typeof window !== 'undefined' ? window.location.origin : ''}/register?ref=${user.referralCode}`
    : '';

  const { data } = useQuery<ReferralData>({
    queryKey: ['referrals'],
    queryFn: async () => {
      const res = await apiClient.get('/referrals/my');
      return res.data.data;
    },
  });

  const handleCopy = () => {
    void navigator.clipboard.writeText(referralUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const filteredReferrals = useMemo(() => {
    let list = data?.referrals ?? [];
    const term = searchTerm.trim().toLowerCase();
    if (term) {
      list = list.filter((r) =>
        r.referee.username.toLowerCase().includes(term) ||
        r.referee.displayName?.toLowerCase().includes(term));
    }
    const sorted = [...list];
    if (sortOrder === 'oldest') sorted.sort((a, b) => +new Date(a.createdAt) - +new Date(b.createdAt));
    else if (sortOrder === 'credits') sorted.sort((a, b) => b.creditsAwarded - a.creditsAwarded);
    else sorted.sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt));
    return sorted;
  }, [data, searchTerm, sortOrder]);

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-sc-text">Referrals</h1>
        <p className="text-sc-muted text-sm mt-1">Invite friends and earn rewards at every milestone.</p>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="card-glass rounded-xl p-5">
          <div className="flex items-center gap-2 mb-2">
            <Users className="w-4 h-4 text-emerald-400" />
            <span className="text-xs text-sc-dim">Total Invited</span>
          </div>
          <p className="text-2xl font-bold text-sc-text">{data?.total ?? 0}</p>
        </div>
        <div className="card-glass rounded-xl p-5">
          <div className="flex items-center gap-2 mb-2">
            <Trophy className="w-4 h-4 text-yellow-400" />
            <span className="text-xs text-sc-dim">Qualified</span>
          </div>
          <p className="text-2xl font-bold text-sc-text">{data?.qualified ?? 0}</p>
        </div>
        <div className="card-glass rounded-xl p-5">
          <div className="flex items-center gap-2 mb-2">
            <CreditCard className="w-4 h-4 text-brand-400" />
            <span className="text-xs text-sc-dim">Credits Earned</span>
          </div>
          <p className="text-2xl font-bold text-sc-text">{data?.totalCreditsEarned ?? 0}</p>
        </div>
      </div>

      {/* Referral Link */}
      <div className="card-glass rounded-xl p-6">
        <h2 className="font-semibold text-sc-text mb-3">Your Referral Link</h2>
        <div className="flex items-center gap-2">
          <div className="flex-1 bg-sc-panel-2/50 rounded-lg px-4 py-2.5 text-sm text-sc-text truncate">
            {referralUrl || 'Loading...'}
          </div>
          <button
            onClick={handleCopy}
            className="flex items-center gap-2 px-4 py-2.5 rounded-lg bg-brand-500/10 border border-brand-500/20 text-brand-400 hover:bg-brand-500/20 text-sm font-medium transition-all"
          >
            <Copy className="w-4 h-4" />
            {copied ? 'Copied!' : 'Copy'}
          </button>
        </div>
        <p className="text-xs text-sc-dim mt-2">
          Share this link. You earn credits when friends hit milestones: sign up, first task, 10 tasks, deposit, and Silver tier.
        </p>
      </div>

      {/* Referral List */}
      <div className="card-glass rounded-xl p-6">
        <h2 className="font-semibold text-sc-text mb-4">Your Invited Friends</h2>
        {(data?.referrals?.length ?? 0) > 0 && (
          <div className="flex flex-col sm:flex-row gap-2 mb-4">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-sc-dim pointer-events-none" />
              <input
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search invited friends..."
                className="w-full pl-9 pr-3 py-2 bg-surface-hover border border-surface-border rounded-lg text-sm text-sc-text placeholder-sc-dim focus:outline-none focus:ring-2 focus:ring-brand-500"
              />
            </div>
            <select
              value={sortOrder}
              onChange={(e) => setSortOrder(e.target.value as 'newest' | 'oldest' | 'credits')}
              className="px-3 py-2 bg-surface-hover border border-surface-border rounded-lg text-sm text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500"
              aria-label="Sort referrals"
            >
              <option value="newest">Newest first</option>
              <option value="oldest">Oldest first</option>
              <option value="credits">Most credits earned</option>
            </select>
          </div>
        )}
        {(!data?.referrals || data.referrals.length === 0) ? (
          <p className="text-sm text-sc-dim">No referrals yet. Share your link to get started!</p>
        ) : filteredReferrals.length === 0 ? (
          <p className="text-sm text-sc-dim">No friends match &quot;{searchTerm}&quot;.</p>
        ) : (
          <div className="space-y-3">
            {filteredReferrals.map((r) => (
              <div key={r.id} className="flex items-center justify-between p-3 rounded-lg bg-sc-panel-2/30">
                <div>
                  <p className="text-sm text-sc-text font-medium">@{r.referee.username}</p>
                  <p className="text-xs text-sc-dim">
                    {r.isQualified ? 'Qualified' : 'Pending'} · {r.creditsAwarded} credits earned
                  </p>
                  {r.milestones && Object.keys(r.milestones).length > 0 && (
                    <div className="flex flex-wrap gap-1 mt-1.5">
                      {Object.entries(r.milestones)
                        .filter(([, v]) => v)
                        .map(([key]) => (
                          <span key={key} className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                            {MILESTONE_LABELS[key] ?? key}
                          </span>
                        ))}
                    </div>
                  )}
                </div>
                <span className={`text-xs font-medium ${r.isQualified ? 'text-emerald-400' : 'text-sc-dim'}`}>
                  {r.isQualified ? 'Active' : 'Pending'}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
