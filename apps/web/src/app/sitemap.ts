import type { MetadataRoute } from 'next';
import { listAllPublishedPosts } from '@/lib/blog';

const BASE_URL = 'https://engganyo.com';

// Dynamic so publish/unpublish revalidation (tag 'blog' on the inner
// fetch) is the only cache mechanism. The 60s data cache inside the
// paged fetch still bounds upstream API load. A fetch failure throws:
// better a sitemap 500 than silently omitting posts.
export const dynamic = 'force-dynamic';

// Real per-page content dates. Update when a page's substance changes.
// Google ignores changefreq/priority, so they are omitted.
const PAGES: Array<{ path: string; lastModified: string }> = [
  // All six pages last substantively changed 2026-11-21 (factual copy
  // corrections, shared chrome, honest verification claims). Update
  // these when page content actually changes. Never stamp the deploy
  // date.
  { path: '', lastModified: '2026-11-21' },
  { path: '/about', lastModified: '2026-11-21' },
  { path: '/faq', lastModified: '2026-11-21' },
  { path: '/contact', lastModified: '2026-11-21' },
  { path: '/privacy', lastModified: '2026-11-21' },
  { path: '/terms', lastModified: '2026-11-21' },
  { path: '/howitworks', lastModified: '2026-11-21' },
  { path: '/pricing', lastModified: '2026-11-21' },
  { path: '/safety', lastModified: '2026-11-21' },
  { path: '/blog', lastModified: '2026-11-22' },
];

// Bot documentation (static pages under public/bot). Last substantively
// changed 2026-12-05 (docs site launch + pixel restyle, commits 13bad1c
// and 2efe930). Update when page content actually changes.
const BOT_PAGES: Array<{ path: string; lastModified: string }> = [
  { path: '/bot', lastModified: '2026-12-05' },
  { path: '/bot/announce', lastModified: '2026-12-05' },
  { path: '/bot/antispam', lastModified: '2026-12-05' },
  { path: '/bot/contest', lastModified: '2026-12-05' },
  { path: '/bot/faq', lastModified: '2026-12-05' },
  { path: '/bot/filters', lastModified: '2026-12-05' },
  { path: '/bot/greetings', lastModified: '2026-12-05' },
  { path: '/bot/guide', lastModified: '2026-12-05' },
  { path: '/bot/linking', lastModified: '2026-12-05' },
  { path: '/bot/moderation', lastModified: '2026-12-05' },
  { path: '/bot/mybots', lastModified: '2026-12-05' },
  { path: '/bot/portal', lastModified: '2026-12-05' },
  { path: '/bot/settings', lastModified: '2026-12-05' },
  { path: '/bot/staff', lastModified: '2026-12-05' },
  { path: '/bot/start', lastModified: '2026-12-05' },
  { path: '/bot/verify', lastModified: '2026-12-05' },
];

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const staticEntries: MetadataRoute.Sitemap = [...PAGES, ...BOT_PAGES].map(
    ({ path, lastModified }) => ({
      url: `${BASE_URL}${path}`,
      lastModified: new Date(lastModified),
    }),
  );

  // Pages through every published post; a >50-post catalog is never
  // silently truncated out of the sitemap. At request time a fetch
  // failure throws (better a 500 than a partial sitemap); a build-time
  // prerender without the API emits the static routes only.
  let items: Awaited<ReturnType<typeof listAllPublishedPosts>> = [];
  try {
    items = await listAllPublishedPosts();
  } catch (err) {
    if (process.env.NEXT_PHASE !== 'phase-production-build') throw err;
  }
  const postEntries: MetadataRoute.Sitemap = items.map((post) => ({
    url: `${BASE_URL}/blog/${post.slug}`,
    // Real content modification time, never earlier than the publish
    // date (a seeded contentModifiedAt can precede it).
    lastModified: new Date(
      post.contentModifiedAt && post.contentModifiedAt > post.publishedAt
        ? post.contentModifiedAt
        : post.publishedAt
    ),
  }));

  return [...staticEntries, ...postEntries];
}
