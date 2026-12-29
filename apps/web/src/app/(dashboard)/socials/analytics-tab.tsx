'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Eye, Heart, Loader2, MessageCircle, Repeat2 } from 'lucide-react';

import {
  PLATFORM_LABEL,
  socialApi,
  type SocialWorkspace,
} from './social-api';
import { PlatformIcon } from '@/components/platform-icon';

const RANGES = [7, 30, 90];

function Stat({ label, value, icon: Icon }: { label: string; value: number | string; icon: typeof Eye }) {
  return (
    <div className="card-glass rounded-xl border border-surface-border p-4">
      <div className="flex items-center gap-2 text-sc-dim">
        <Icon className="h-4 w-4" />
        <span className="text-xs font-medium uppercase tracking-wide">{label}</span>
      </div>
      <p className="mt-2 text-2xl font-bold text-sc-text">{value}</p>
    </div>
  );
}

export function AnalyticsTab({ workspace }: { workspace: SocialWorkspace }) {
  const [days, setDays] = useState(30);
  const analytics = useQuery({
    queryKey: ['social', 'analytics', workspace.id, days],
    queryFn: () => socialApi.analytics(workspace.id, days),
  });
  const a = analytics.data;

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold text-sc-text">Overview</h2>
        <div className="flex gap-1.5">
          {RANGES.map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => setDays(d)}
              className={`rounded-full border px-3 py-1.5 text-xs font-medium ${
                days === d
                  ? 'border-brand-500/60 bg-brand-500/15 text-sc-text'
                  : 'border-surface-border text-sc-muted hover:bg-surface-hover'
              }`}
            >
              {d}d
            </button>
          ))}
        </div>
      </div>

      {analytics.isLoading && (
        <div className="flex justify-center py-12">
          <Loader2 className="h-6 w-6 animate-spin text-sc-dim" />
        </div>
      )}

      {a && (
        <>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <Stat label="Views" value={a.engagement.views} icon={Eye} />
            <Stat label="Reactions" value={a.engagement.reactions} icon={Heart} />
            <Stat label="Comments" value={a.engagement.comments} icon={MessageCircle} />
            <Stat label="Shares" value={a.engagement.shares} icon={Repeat2} />
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <div className="card-glass rounded-xl border border-surface-border p-5">
              <h3 className="text-sm font-semibold text-sc-text">Posts</h3>
              <div className="mt-3 space-y-2">
                {(['IDEA', 'DRAFT', 'SCHEDULED', 'PUBLISHED', 'FAILED'] as const).map((st) => (
                  <div key={st} className="flex items-center justify-between text-sm">
                    <span className="text-sc-muted">{st.charAt(0) + st.slice(1).toLowerCase()}</span>
                    <span className="font-semibold text-sc-text">{a.posts.byStatus[st] ?? 0}</span>
                  </div>
                ))}
                <div className="flex items-center justify-between border-t border-surface-border pt-2 text-sm">
                  <span className="text-sc-muted">Published in range</span>
                  <span className="font-semibold text-green-300">{a.posts.publishedInRange}</span>
                </div>
              </div>
            </div>

            <div className="card-glass rounded-xl border border-surface-border p-5">
              <h3 className="text-sm font-semibold text-sc-text">Per platform</h3>
              <div className="mt-3 space-y-2">
                {Object.keys(a.perPlatform).length === 0 && (
                  <p className="text-sm text-sc-muted">No post targets yet.</p>
                )}
                {Object.entries(a.perPlatform).map(([platform, s]) => (
                  <div key={platform} className="flex items-center gap-3 text-sm">
                    <PlatformIcon platform={platform} className="h-4 w-4" />
                    <span className="w-28 text-sc-muted">{PLATFORM_LABEL[platform as keyof typeof PLATFORM_LABEL] ?? platform}</span>
                    <span className="text-green-300">{s.published} published</span>
                    <span className="text-amber-300">{s.pending} pending</span>
                    <span className="text-red-300">{s.failed} failed</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="card-glass rounded-xl border border-surface-border p-5">
            <h3 className="text-sm font-semibold text-sc-text">Accounts</h3>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-surface-border text-xs uppercase tracking-wide text-sc-dim">
                    <th className="pb-2 pr-4 font-medium">Account</th>
                    <th className="pb-2 pr-4 font-medium">Platform</th>
                    <th className="pb-2 pr-4 font-medium">Status</th>
                    <th className="pb-2 font-medium">Followers</th>
                  </tr>
                </thead>
                <tbody>
                  {a.accounts.map((acc) => (
                    <tr key={acc.id} className="border-b border-surface-border/50 last:border-0">
                      <td className="py-2.5 pr-4 text-sc-text">
                        {acc.displayName}
                        {acc.username && <span className="ml-1.5 text-xs text-sc-dim">{acc.username}</span>}
                      </td>
                      <td className="py-2.5 pr-4">
                        <span className="inline-flex items-center gap-1.5 text-sc-muted">
                          <PlatformIcon platform={acc.platform} className="h-3.5 w-3.5" />
                          {PLATFORM_LABEL[acc.platform]}
                        </span>
                      </td>
                      <td className="py-2.5 pr-4 text-sc-muted">{acc.status.replace('_', ' ')}</td>
                      <td className="py-2.5 font-medium text-sc-text">
                        {acc.followers == null ? 'Not synced' : acc.followers.toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
