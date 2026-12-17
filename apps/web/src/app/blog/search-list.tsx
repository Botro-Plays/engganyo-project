'use client';

import Link from 'next/link';
import { useState } from 'react';
import type { BlogListItem } from '@/lib/blog';

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-GB', {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  });
}

export function SearchablePosts({ items }: { items: BlogListItem[] }) {
  const [q, setQ] = useState('');
  const needle = q.trim().toLowerCase();
  const shown = needle
    ? items.filter((p) =>
        `${p.title} ${p.excerpt ?? ''}`.toLowerCase().includes(needle))
    : items;

  return (
    <>
      <input
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Search articles"
        aria-label="Search articles"
        className="w-full card-glass rounded-xl px-4 py-3 mb-6 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-brand-500/50 transition-colors"
      />
      {shown.length === 0 ? (
        <p className="text-zinc-400">No articles match your search.</p>
      ) : (
        <div className="space-y-4">
          {shown.map((post) => (
            <Link
              key={post.slug}
              href={`/blog/${post.slug}`}
              className="block card-glass rounded-xl p-6 hover:border-brand-500/40 transition-colors"
            >
              <h2 className="text-xl font-semibold text-white mb-2">{post.title}</h2>
              <p className="text-zinc-300 text-sm leading-relaxed mb-2">{post.excerpt}</p>
              <time dateTime={post.publishedAt} className="text-xs text-zinc-400">
                {formatDate(post.publishedAt)}
              </time>
            </Link>
          ))}
        </div>
      )}
    </>
  );
}
