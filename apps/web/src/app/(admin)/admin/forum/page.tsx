'use client';

import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Lock, Pin, Eye, Trash2, ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { apiClient, getApiErrorMessage } from '@/lib/api';
import { formatRelativeTime } from '@/lib/utils';
import type { ApiResponse } from '@/types';
import Link from 'next/link';

interface ForumTopic {
  id: string;
  title: string;
  content: string;
  status: string;
  isPinned: boolean;
  viewCount: number;
  replyCount: number;
  createdAt: string;
  author: {
    id: string;
    username: string;
    displayName: string | null;
  };
}

export default function AdminForumPage() {
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [searchTerm, setSearchTerm] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [sort, setSort] = useState('latest');
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchTerm), 300);
    return () => clearTimeout(t);
  }, [searchTerm]);
  useEffect(() => setPage(1), [debouncedSearch, statusFilter, sort]);

  const { data, isLoading } = useQuery({
    queryKey: ['admin', 'forum', page, debouncedSearch, statusFilter, sort],
    queryFn: async () => {
      const params = new URLSearchParams({ page: String(page), limit: '20', sort });
      if (debouncedSearch) params.set('search', debouncedSearch);
      if (statusFilter !== 'ALL') params.set('status', statusFilter);
      const res = await apiClient.get<ApiResponse<{ items: ForumTopic[]; meta: { total: number; totalPages: number } }>>(
        `forum/admin/topics?${params}`,
      );
      return res.data.data;
    },
  });

  const lockMutation = useMutation({
    mutationFn: (id: string) => apiClient.patch(`forum/admin/topics/${id}/lock`),
    onSuccess: () => {
      setActionError(null);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'forum'] });
    },
    onError: (err) => setActionError(getApiErrorMessage(err)),
  });

  const unlockMutation = useMutation({
    mutationFn: (id: string) => apiClient.patch(`forum/admin/topics/${id}/unlock`),
    onSuccess: () => {
      setActionError(null);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'forum'] });
    },
    onError: (err) => setActionError(getApiErrorMessage(err)),
  });

  const pinMutation = useMutation({
    mutationFn: (id: string) => apiClient.patch(`forum/admin/topics/${id}/pin`),
    onSuccess: () => {
      setActionError(null);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'forum'] });
    },
    onError: (err) => setActionError(getApiErrorMessage(err)),
  });

  const hideMutation = useMutation({
    mutationFn: (id: string) => apiClient.patch(`forum/admin/topics/${id}/hide`),
    onSuccess: () => {
      setActionError(null);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'forum'] });
    },
    onError: (err) => setActionError(getApiErrorMessage(err)),
  });

  const unhideMutation = useMutation({
    mutationFn: (id: string) => apiClient.patch(`forum/admin/topics/${id}/unhide`),
    onSuccess: () => {
      setActionError(null);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'forum'] });
    },
    onError: (err) => setActionError(getApiErrorMessage(err)),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiClient.delete(`forum/admin/topics/${id}`),
    onSuccess: () => {
      setActionError(null);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'forum'] });
    },
    onError: (err) => setActionError(getApiErrorMessage(err)),
  });

  return (
    <div>
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-sc-text">Forum Management</h1>
        <p className="text-sc-muted text-sm mt-1">Moderate forum topics and content</p>
      </div>

      {actionError && (
        <div className="mb-4 px-4 py-2.5 rounded-lg bg-red-500/10 border border-red-500/30 text-red-400 text-sm">{actionError}</div>
      )}

      <div className="flex flex-col sm:flex-row gap-2 mb-4">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-sc-dim pointer-events-none" />
          <input
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search title, content, or @author..."
            className="w-full pl-9 pr-3 py-2 bg-surface-hover border border-surface-border rounded-lg text-sm text-sc-text placeholder-sc-dim focus:outline-none focus:ring-2 focus:ring-brand-500"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-3 py-2 bg-surface-hover border border-surface-border rounded-lg text-sm text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500"
          aria-label="Filter by status"
        >
          <option value="ALL">All statuses</option>
          <option value="OPEN">Open</option>
          <option value="PINNED">Pinned</option>
          <option value="LOCKED">Locked</option>
          <option value="HIDDEN">Hidden</option>
        </select>
        <select
          value={sort}
          onChange={(e) => setSort(e.target.value)}
          className="px-3 py-2 bg-surface-hover border border-surface-border rounded-lg text-sm text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500"
          aria-label="Sort topics"
        >
          <option value="latest">Latest</option>
          <option value="oldest">Oldest</option>
          <option value="most_replies">Most replies</option>
          <option value="most_views">Most views</option>
        </select>
      </div>

      {isLoading ? (
        <div className="space-y-3">
          {Array.from({ length: 5 }).map((_, i) => <div key={i} className="card-glass rounded-xl p-5 animate-pulse h-28" />)}
        </div>
      ) : !data?.items.length ? (
        <div className="card-glass rounded-2xl p-12 text-center">
          {debouncedSearch || statusFilter !== 'ALL' ? (
            <>
              <p className="text-sc-text font-medium mb-1">No topics match your filters.</p>
              <p className="text-sc-dim text-sm">Try a different search or set filters to All.</p>
            </>
          ) : (
            <>
              <p className="text-sc-text font-medium mb-1">No forum topics</p>
              <p className="text-sc-dim text-sm">Forum is empty</p>
            </>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {data.items.map((topic) => (
            <div key={topic.id} className="card-glass rounded-xl p-5">
              <div className="flex items-start justify-between gap-3">
                <div className="flex-1">
                  <div className="flex items-center gap-2 mb-1">
                    {topic.isPinned && <Pin className="w-4 h-4 text-brand-400" />}
                    {topic.status === 'LOCKED' && <Lock className="w-4 h-4 text-yellow-400" />}
                    {topic.status === 'HIDDEN' && <span className="text-xs px-2 py-0.5 rounded-full bg-red-500/10 text-red-400 font-medium">HIDDEN</span>}
                    <h3 className="text-sc-text font-medium">{topic.title}</h3>
                  </div>
                  <p className="text-sc-muted text-sm mb-2 line-clamp-2">{topic.content}</p>
                  <div className="flex items-center gap-3 text-xs text-sc-dim">
                    <span>by @{topic.author.username}</span>
                    <span>·</span>
                    <span>{formatRelativeTime(topic.createdAt)}</span>
                    <span>·</span>
                    <div className="flex items-center gap-1">
                      <Eye className="w-3 h-3" />
                      {topic.viewCount}
                    </div>
                    <span>·</span>
                    <span>{topic.replyCount} replies</span>
                  </div>
                </div>
                <div className="flex gap-2">
                  <Link
                    href={`/forum/${topic.id}`}
                    className="px-3 py-1.5 bg-sc-panel-2 hover:bg-sc-soft text-sc-text rounded-lg text-sm transition-colors"
                    target="_blank"
                  >
                    View
                  </Link>
                  {topic.status === 'LOCKED' ? (
                    <button
                      onClick={() => unlockMutation.mutate(topic.id)}
                      disabled={unlockMutation.isPending}
                      className="p-1.5 bg-yellow-500/10 hover:bg-yellow-500/20 text-yellow-400 rounded-lg transition-colors disabled:opacity-50"
                      title="Unlock"
                    >
                      <Lock className="w-4 h-4" />
                    </button>
                  ) : (
                    <button
                      onClick={() => lockMutation.mutate(topic.id)}
                      disabled={lockMutation.isPending}
                      className="p-1.5 bg-sc-panel-2 hover:bg-sc-soft text-sc-text rounded-lg transition-colors disabled:opacity-50"
                      title="Lock"
                    >
                      <Lock className="w-4 h-4" />
                    </button>
                  )}
                  <button
                    onClick={() => pinMutation.mutate(topic.id)}
                    disabled={pinMutation.isPending}
                    className="p-1.5 bg-sc-panel-2 hover:bg-sc-soft text-sc-text rounded-lg transition-colors disabled:opacity-50"
                    title={topic.isPinned ? 'Unpin' : 'Pin'}
                  >
                    <Pin className="w-4 h-4" />
                  </button>
                  {topic.status === 'HIDDEN' ? (
                    <button
                      onClick={() => unhideMutation.mutate(topic.id)}
                      disabled={unhideMutation.isPending}
                      className="p-1.5 bg-green-500/10 hover:bg-green-500/20 text-green-400 rounded-lg transition-colors disabled:opacity-50"
                      title="Unhide"
                    >
                      <Eye className="w-4 h-4" />
                    </button>
                  ) : (
                    <button
                      onClick={() => hideMutation.mutate(topic.id)}
                      disabled={hideMutation.isPending}
                      className="p-1.5 bg-sc-panel-2 hover:bg-sc-soft text-sc-text rounded-lg transition-colors disabled:opacity-50"
                      title="Hide"
                    >
                      <Eye className="w-4 h-4" />
                    </button>
                  )}
                  <button
                    onClick={() => {
                      if (confirm('Are you sure you want to delete this topic?')) {
                        deleteMutation.mutate(topic.id);
                      }
                    }}
                    disabled={deleteMutation.isPending}
                    className="p-1.5 bg-red-500/10 hover:bg-red-500/20 text-red-400 rounded-lg transition-colors disabled:opacity-50"
                    title="Delete"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {data && data.meta.totalPages > 1 && (
        <div className="flex items-center justify-center gap-2 mt-6">
          <button
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            disabled={page === 1}
            className="px-3 py-1.5 rounded-lg bg-sc-panel-2 text-sc-muted hover:bg-sc-panel-2 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <span className="text-sc-muted text-sm">
            Page {page} of {data.meta.totalPages}
          </span>
          <button
            onClick={() => setPage((p) => Math.min(data.meta.totalPages, p + 1))}
            disabled={page === data.meta.totalPages}
            className="px-3 py-1.5 rounded-lg bg-sc-panel-2 text-sc-muted hover:bg-sc-panel-2 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
}
