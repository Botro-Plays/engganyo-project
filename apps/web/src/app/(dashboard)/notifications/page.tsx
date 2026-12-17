'use client';

import { useEffect, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import {
  Bell,
  AtSign,
  Search,
  MessageSquare,
  Trash2,
  Check,
  CheckCheck,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  X,
  Trophy,
  TrendingUp,
  DollarSign,
  CheckCircle,
  XCircle,
  Flame,
  Megaphone,
  ClipboardList,
  Sparkles,
} from 'lucide-react';
import { apiClient } from '@/lib/api';
import { formatRelativeTime } from '@/lib/utils';
import type { ApiResponse } from '@/types';
import { useSocketEvent } from '@/hooks/use-socket';

interface AppNotification {
  id: string;
  type: string;
  title: string;
  body: string;
  data: {
    topicId?: string;
    replyId?: string;
    reportId?: string;
    targetUserId?: string;
    targetUsername?: string;
    replyTopicId?: string;
    href?: string;
  } | null;
  isRead: boolean;
  createdAt: string;
}

interface NotificationsResponse {
  items: AppNotification[];
  unreadCount: number;
  meta: { total: number; page: number; limit: number; totalPages: number };
}

function notificationIcon(type: string) {
  if (type === 'FORUM_MENTION') return <AtSign className="w-5 h-5 text-brand-400" />;
  if (type === 'REPORT_RESOLVED') return <MessageSquare className="w-5 h-5 text-green-400" />;
  if (type === 'ACCOUNT_WARNING') return <AlertTriangle className="w-5 h-5 text-amber-400" />;
  if (type === 'SECURITY_ALERT') return <AlertTriangle className="w-5 h-5 text-red-400" />;
  if (type === 'ACHIEVEMENT_UNLOCKED') return <Trophy className="w-5 h-5 text-yellow-400" />;
  if (type === 'LEVEL_UP') return <TrendingUp className="w-5 h-5 text-emerald-400" />;
  if (type === 'CREDIT_EARNED') return <DollarSign className="w-5 h-5 text-green-400" />;
  if (type === 'TASK_COMPLETED') return <CheckCircle className="w-5 h-5 text-green-400" />;
  if (type === 'TASK_REJECTED') return <XCircle className="w-5 h-5 text-red-400" />;
  if (type === 'STREAK_BROKEN') return <Flame className="w-5 h-5 text-orange-400" />;
  if (type === 'CAMPAIGN_ACTIVE' || type === 'CAMPAIGN_COMPLETED') return <Megaphone className="w-5 h-5 text-blue-400" />;
  if (type === 'CAMPAIGN_REJECTED') return <XCircle className="w-5 h-5 text-red-400" />;
  if (type === 'TASK_ASSIGNED') return <ClipboardList className="w-5 h-5 text-brand-400" />;
  if (type === 'WELCOME') return <Sparkles className="w-5 h-5 text-brand-400" />;
  return <Bell className="w-5 h-5 text-sc-muted" />;
}

function getNotificationHref(n: AppNotification): string {
  let data: Record<string, string> = {};
  try {
    data =
      typeof n.data === 'string'
        ? (JSON.parse(n.data) as Record<string, string>)
        : ((n.data as Record<string, string>) ?? {});
  } catch {
    /* malformed payload - fall through to the default target */
  }

  if (data.href && data.href.startsWith('/')) return data.href;
  if (data.topicId) return `/forum/${data.topicId}`;
  if (data.replyTopicId) return `/forum/${data.replyTopicId}`;
  if (data.targetUsername) return `/users/${data.targetUsername}`;
  if (n.type === 'ACCOUNT_WARNING' || n.type === 'SECURITY_ALERT') return '/profile';
  if (
    n.type === 'ACHIEVEMENT_UNLOCKED' ||
    n.type === 'LEVEL_UP' ||
    n.type === 'CREDIT_EARNED' ||
    n.type === 'TASK_COMPLETED' ||
    n.type === 'TASK_REJECTED' ||
    n.type === 'STREAK_BROKEN' ||
    n.type === 'CAMPAIGN_ACTIVE' ||
    n.type === 'CAMPAIGN_REJECTED' ||
    n.type === 'CAMPAIGN_COMPLETED' ||
    n.type === 'TASK_ASSIGNED' ||
    n.type === 'WELCOME'
  ) return '/dashboard';
  return '/dashboard';
}

export default function NotificationsPage() {
  const [page, setPage] = useState(1);
  const [searchTerm, setSearchTerm] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const limit = 20;
  const queryClient = useQueryClient();
  const router = useRouter();

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchTerm), 300);
    return () => clearTimeout(t);
  }, [searchTerm]);
  useEffect(() => setPage(1), [debouncedSearch]);

  const { data, isLoading } = useQuery<NotificationsResponse>({
    queryKey: ['notifications', 'list', page, limit, debouncedSearch],
    queryFn: async () => {
      const params = new URLSearchParams({ page: String(page), limit: String(limit) });
      if (debouncedSearch) params.set('search', debouncedSearch);
      const res = await apiClient.get<ApiResponse<NotificationsResponse>>(
        `notifications?${params}`,
      );
      return res.data.data ?? { items: [], unreadCount: 0, meta: { total: 0, page, limit, totalPages: 1 } };
    },
    refetchInterval: 30_000,
  });

  useSocketEvent('notification:new', () => {
    void queryClient.invalidateQueries({ queryKey: ['notifications'] });
  });
  useSocketEvent('notification:deleted', () => {
    void queryClient.invalidateQueries({ queryKey: ['notifications'] });
  });
  useSocketEvent('notification:read', () => {
    void queryClient.invalidateQueries({ queryKey: ['notifications'] });
  });
  useSocketEvent('notification:all-read', () => {
    void queryClient.invalidateQueries({ queryKey: ['notifications'] });
  });
  useSocketEvent('notification:all-deleted', () => {
    void queryClient.invalidateQueries({ queryKey: ['notifications'] });
  });

  const markReadMutation = useMutation({
    mutationFn: (id: string) => apiClient.patch(`notifications/${id}/read`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
  });

  const markAllMutation = useMutation({
    mutationFn: () => apiClient.patch('notifications/mark-all-read'),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiClient.delete(`notifications/${id}`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
  });

  const clearAllMutation = useMutation({
    mutationFn: () => apiClient.delete('notifications'),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
  });

  const unread = data?.unreadCount ?? 0;
  const meta = data?.meta;

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold text-sc-text">Notifications</h1>
          <p className="text-sc-muted text-sm mt-1">
            {unread > 0 ? `${unread} unread notification${unread === 1 ? '' : 's'}` : 'All caught up'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {unread > 0 && (
            <button
              onClick={() => markAllMutation.mutate()}
              disabled={markAllMutation.isPending}
              className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-brand-500/10 text-brand-300 text-sm hover:bg-brand-500/20 disabled:opacity-50 transition-all"
            >
              <CheckCheck className="w-4 h-4" />
              Mark all read
            </button>
          )}
          {(data?.items.length ?? 0) > 0 && (
            <button
              onClick={() => clearAllMutation.mutate()}
              disabled={clearAllMutation.isPending}
              className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-red-500/10 text-red-400 text-sm hover:bg-red-500/20 disabled:opacity-50 transition-all"
            >
              <X className="w-4 h-4" />
              Clear all
            </button>
          )}
        </div>
      </div>

      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-sc-dim pointer-events-none" />
        <input
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          placeholder="Search notifications..."
          className="w-full pl-9 pr-3 py-2 bg-surface-hover border border-surface-border rounded-lg text-sm text-sc-text placeholder-sc-dim focus:outline-none focus:ring-2 focus:ring-brand-500"
        />
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center py-12">
          <div className="w-8 h-8 border-2 border-brand-500 border-t-transparent rounded-full animate-spin" />
        </div>
      ) : (
        <>
          <div className="card-glass rounded-xl divide-y divide-surface-border overflow-hidden">
            {data?.items.length === 0 && (
              <div className="px-6 py-16 text-center">
                <Bell className="w-12 h-12 text-sc-dim mx-auto mb-3" />
                <p className="text-sc-muted font-medium">
                  {debouncedSearch ? `No notifications match "${debouncedSearch}"` : 'No notifications yet'}
                </p>
                {!debouncedSearch && (
                  <p className="text-sc-dim text-sm mt-1">
                    You will see activity here when something happens.
                  </p>
                )}
              </div>
            )}
            {data?.items.map((n) => {
              const href = getNotificationHref(n);
              return (
                <div
                  key={n.id}
                  onClick={() => {
                    if (!n.isRead) markReadMutation.mutate(n.id);
                    router.push(href);
                  }}
                  className={`flex items-start gap-4 px-5 py-4 transition-colors group cursor-pointer ${
                    !n.isRead ? 'bg-brand-500/[0.03]' : ''
                  }`}
                >
                  <div className="mt-0.5 flex-shrink-0">{notificationIcon(n.type)}</div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-sc-text leading-snug group-hover:text-brand-300 transition-colors">
                      {n.title}
                    </p>
                    <p className="text-sm text-sc-muted leading-snug mt-0.5">{n.body}</p>
                    <p className="text-xs text-sc-dim mt-1.5">{formatRelativeTime(n.createdAt)}</p>
                  </div>
                  <div className="flex items-center gap-1 flex-shrink-0 opacity-0 group-hover:opacity-100 transition-opacity">
                    {!n.isRead && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          markReadMutation.mutate(n.id);
                        }}
                        disabled={markReadMutation.isPending}
                        className="p-1.5 rounded-md text-sc-dim hover:text-green-400 hover:bg-green-500/10 transition-all"
                        title="Mark as read"
                      >
                        <Check className="w-4 h-4" />
                      </button>
                    )}
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        deleteMutation.mutate(n.id);
                      }}
                      disabled={deleteMutation.isPending}
                      className="p-1.5 rounded-md text-sc-dim hover:text-red-400 hover:bg-red-500/10 transition-all"
                      title="Delete"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                  {!n.isRead && (
                    <div className="w-2 h-2 rounded-full bg-brand-400 mt-2 flex-shrink-0" />
                  )}
                </div>
              );
            })}
          </div>

          {/* Pagination */}
          {meta && meta.totalPages > 1 && (
            <div className="flex items-center justify-center gap-2">
              <button
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page <= 1}
                className="p-2 rounded-lg border border-surface-border text-sc-muted hover:text-sc-text hover:bg-surface-hover disabled:opacity-30 disabled:cursor-not-allowed transition-all"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="text-sm text-sc-muted">
                Page {meta.page} of {meta.totalPages}
              </span>
              <button
                onClick={() => setPage((p) => Math.min(meta.totalPages, p + 1))}
                disabled={page >= meta.totalPages}
                className="p-2 rounded-lg border border-surface-border text-sc-muted hover:text-sc-text hover:bg-surface-hover disabled:opacity-30 disabled:cursor-not-allowed transition-all"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
