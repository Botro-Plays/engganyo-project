'use client';

import { useParams } from 'next/navigation';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import {
  BarChart, Bar, AreaChart, Area,
  XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell,
} from 'recharts';
import { ArrowLeft, CheckSquare, Clock, XCircle, TrendingUp } from 'lucide-react';
import { apiClient } from '@/lib/api';

interface CompletionRow {
  id: string;
  userId: string;
  username: string | null;
  status: string;
  country: string | null;
  creditsEarned: number;
  assignedAt: string;
  submittedAt: string | null;
  verifiedAt: string | null;
}

interface CampaignAnalyticsData {
  campaign: Record<string, unknown>;
  funnel: { assigned: number; submitted: number; verified: number; rejected: number; total: number; completionRate: number; creditsSpent: number; costPerAction: number };
  dailyCompletions: { day: string; count: number }[];
  countries: { country: string; count: number }[];
  completions: CompletionRow[];
}

const STATUS_STYLES: Record<string, string> = {
  VERIFIED: 'text-emerald-400',
  SUBMITTED: 'text-amber-400',
  REJECTED: 'text-red-400',
  ASSIGNED: 'text-sc-muted',
  IN_PROGRESS: 'text-brand-400',
  EXPIRED: 'text-sc-dim',
  CANCELLED: 'text-sc-dim',
  DISPUTED: 'text-orange-400',
};

const FUNNEL_COLORS = ['#1F62F0', '#f59e0b', '#22c55e', '#ef4444'];

export default function CampaignAnalyticsPage() {
  const { id } = useParams<{ id: string }>();

  const { data, isLoading, isError } = useQuery({
    queryKey: ['campaign-analytics', id],
    queryFn: () => apiClient.get<{ data: CampaignAnalyticsData }>(`/analytics/campaigns/${id}`).then((r) => r.data.data),
  });

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="w-6 h-6 border-2 border-brand-500 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (isError || !data) {
    return (
      <div className="text-center py-16">
        <p className="text-sc-muted">Campaign not found or access denied.</p>
        <Link href="/campaigns" className="text-brand-400 text-sm mt-2 inline-block">← Back to campaigns</Link>
      </div>
    );
  }

  const { campaign, funnel, dailyCompletions, countries = [], completions = [] } = data;
  const maxCountryCount = countries.length > 0 ? Math.max(...countries.map((c) => c.count)) : 0;

  const funnelData = [
    { name: 'Assigned', value: funnel.assigned, icon: Clock },
    { name: 'Submitted', value: funnel.submitted, icon: TrendingUp },
    { name: 'Verified', value: funnel.verified, icon: CheckSquare },
    { name: 'Rejected', value: funnel.rejected, icon: XCircle },
  ];

  const trendData = dailyCompletions.map((d) => ({
    date: new Date(d.day).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
    Verified: d.count,
  }));

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <Link href="/campaigns" className="p-2 rounded-lg hover:bg-surface-hover text-sc-muted hover:text-sc-text transition-all">
          <ArrowLeft className="w-4 h-4" />
        </Link>
        <div>
          <h1 className="text-xl font-bold text-sc-text">{String(campaign.title)}</h1>
          <p className="text-sm text-sc-muted">
            Campaign Analytics · Targeting: {Array.isArray(campaign.targetCountries) && campaign.targetCountries.length
              ? (campaign.targetCountries as string[]).join(', ')
              : 'Worldwide'}
          </p>
        </div>
      </div>

      {/* KPI cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="card-glass rounded-xl p-5">
          <p className="text-xs text-sc-dim mb-1">Completion Rate</p>
          <p className="text-2xl font-bold text-sc-text">{funnel.completionRate}%</p>
          <p className="text-xs text-sc-dim mt-0.5">of all tasks verified</p>
        </div>
        <div className="card-glass rounded-xl p-5">
          <p className="text-xs text-sc-dim mb-1">Tasks Verified</p>
          <p className="text-2xl font-bold text-emerald-400">{funnel.verified.toLocaleString()}</p>
          <p className="text-xs text-sc-dim mt-0.5">of {Number(campaign.totalSlots).toLocaleString()} slots</p>
        </div>
        <div className="card-glass rounded-xl p-5">
          <p className="text-xs text-sc-dim mb-1">Credits Spent</p>
          <p className="text-2xl font-bold text-yellow-400">{funnel.creditsSpent.toLocaleString()}</p>
          <p className="text-xs text-sc-dim mt-0.5">of {Number(campaign.totalCost).toLocaleString()} budget</p>
        </div>
        <div className="card-glass rounded-xl p-5">
          <p className="text-xs text-sc-dim mb-1">Cost per Action</p>
          <p className="text-2xl font-bold text-sc-text">{funnel.costPerAction}</p>
          <p className="text-xs text-sc-dim mt-0.5">credits per verified task</p>
        </div>
      </div>

      {/* Funnel chart */}
      <div className="card-glass rounded-xl p-6">
        <h2 className="text-sm font-semibold text-sc-text mb-4">Task Funnel</h2>
        <ResponsiveContainer width="100%" height={220}>
          <BarChart data={funnelData} layout="vertical">
            <CartesianGrid strokeDasharray="3 3" stroke="#27407A" horizontal={false} />
            <XAxis type="number" tick={{ fill: '#6E7CA3', fontSize: 11 }} tickLine={false} axisLine={false} />
            <YAxis dataKey="name" type="category" tick={{ fill: '#A9B6D8', fontSize: 12 }} tickLine={false} axisLine={false} width={70} />
            <Tooltip contentStyle={{ background: '#121C38', border: '1px solid #27407A', borderRadius: 0, fontSize: 12 }} />
            <Bar dataKey="value" radius={[0, 4, 4, 0]}>
              {funnelData.map((_, i) => (
                <Cell key={i} fill={FUNNEL_COLORS[i]} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>

      {/* Daily completions trend */}
      {trendData.length > 0 && (
        <div className="card-glass rounded-xl p-6">
          <h2 className="text-sm font-semibold text-sc-text mb-4">Daily Verified Completions</h2>
          <ResponsiveContainer width="100%" height={200}>
            <AreaChart data={trendData}>
              <defs>
                <linearGradient id="gradVerified" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#22c55e" stopOpacity={0.3} />
                  <stop offset="95%" stopColor="#22c55e" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#27407A" />
              <XAxis dataKey="date" tick={{ fill: '#6E7CA3', fontSize: 11 }} tickLine={false} axisLine={false} />
              <YAxis tick={{ fill: '#6E7CA3', fontSize: 11 }} tickLine={false} axisLine={false} />
              <Tooltip contentStyle={{ background: '#121C38', border: '1px solid #27407A', borderRadius: 0, fontSize: 12 }} />
              <Area type="monotone" dataKey="Verified" stroke="#22c55e" fill="url(#gradVerified)" strokeWidth={2} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}

      {/* Completions by country */}
      {countries.length > 0 && (
        <div className="card-glass rounded-xl p-6">
          <h2 className="text-sm font-semibold text-sc-text mb-4">Completions by Country</h2>
          <div className="space-y-2">
            {countries.map((row) => (
              <div key={row.country} className="flex items-center gap-3">
                <span className="w-10 shrink-0 text-xs font-medium text-sc-muted uppercase">{row.country}</span>
                <div className="flex-1 h-2 rounded-full bg-surface-hover overflow-hidden">
                  <div
                    className="h-full rounded-full bg-brand-500"
                    style={{ width: `${Math.max(4, Math.round((row.count / maxCountryCount) * 100))}%` }}
                  />
                </div>
                <span className="w-10 shrink-0 text-right text-xs text-sc-text">{row.count}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Recent completers */}
      <div className="card-glass rounded-xl p-6">
        <h2 className="text-sm font-semibold text-sc-text mb-4">Recent Task Activity</h2>
        {completions.length === 0 ? (
          <p className="text-sm text-sc-muted">No one has claimed this task yet.</p>
        ) : (
          <div className="overflow-x-auto -mx-2 px-2">
            <table className="w-full min-w-[560px] text-sm">
              <thead>
                <tr className="text-left text-xs text-sc-dim border-b border-sc-border">
                  <th className="py-2 pr-4 font-medium">User</th>
                  <th className="py-2 pr-4 font-medium">Country</th>
                  <th className="py-2 pr-4 font-medium">Status</th>
                  <th className="py-2 pr-4 font-medium">Credits</th>
                  <th className="py-2 font-medium">Latest activity</th>
                </tr>
              </thead>
              <tbody>
                {completions.map((row) => (
                  <tr key={row.id} className="border-b border-sc-border/40 last:border-0">
                    <td className="py-2.5 pr-4 text-sc-text">{row.username ?? row.userId.slice(0, 8)}</td>
                    <td className="py-2.5 pr-4 text-sc-muted uppercase">{row.country ?? '—'}</td>
                    <td className={`py-2.5 pr-4 font-medium ${STATUS_STYLES[row.status] ?? 'text-sc-muted'}`}>
                      {row.status}
                    </td>
                    <td className="py-2.5 pr-4 text-sc-text">{row.creditsEarned}</td>
                    <td className="py-2.5 text-sc-muted text-xs">
                      {new Date(row.verifiedAt ?? row.submittedAt ?? row.assignedAt).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
