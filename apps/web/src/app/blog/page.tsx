import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { innerPageJsonLd, jsonLdScript } from '@/lib/jsonld';
import { PublicFooter, PublicHeader } from '@/components/public-chrome';
import { EmailOff } from '@/components/email-off';
import { listPublishedPosts } from '@/lib/blog';
import type { BlogListItem } from '@/lib/blog';
import { SearchablePosts } from './search-list';

export const revalidate = 60;

const DESCRIPTION =
  'Plain guides and updates for creators who want to grow their pages. We say what we checked and what we could not confirm.';

const OG_IMAGES = [
  {
    url: '/brand/social-1200x630.png',
    width: 1200,
    height: 630,
    alt: 'Engganyo: Small Taps. Big Crowds.',
  },
];

export async function generateMetadata({
  searchParams,
}: {
  searchParams: { page?: string };
}): Promise<Metadata> {
  const page = Math.max(1, parseInt(searchParams.page ?? '1', 10) || 1);
  const canonical = page > 1 ? `https://engganyo.com/blog?page=${page}` : 'https://engganyo.com/blog';
  const title = page > 1 ? `Blog, page ${page}` : 'Blog';
  return {
    title,
    description: DESCRIPTION,
    alternates: {
      canonical,
      types: { 'application/rss+xml': 'https://engganyo.com/blog/rss.xml' },
    },
    robots: { index: true, follow: true },
    openGraph: {
      title: `${title} | Engganyo`,
      description: DESCRIPTION,
      url: canonical,
      images: OG_IMAGES,
    },
    twitter: {
      card: 'summary_large_image',
      images: ['/brand/social-1200x630.png'],
      title: `${title} | Engganyo`,
      description: DESCRIPTION,
    },
  };
}

const BASE_LD = innerPageJsonLd({
  type: 'WebPage',
  path: '/blog',
  name: 'Engganyo Blog',
  description: DESCRIPTION,
  breadcrumb: 'Blog',
});

function blogIndexJsonLd(items: BlogListItem[]) {
  const graph = BASE_LD['@graph'] as Record<string, unknown>[];
  return {
    ...BASE_LD,
    '@graph': [
      ...graph,
      {
        '@type': 'Blog',
        '@id': 'https://engganyo.com/blog#blog',
        url: 'https://engganyo.com/blog',
        name: 'Engganyo Blog',
        blogPost: items.map((p) => ({
          '@type': 'BlogPosting',
          headline: p.title,
          url: `https://engganyo.com/blog/${p.slug}`,
          ...(p.publishedAt ? { datePublished: p.publishedAt } : {}),
        })),
      },
    ],
  };
}

export default async function BlogIndex({
  searchParams,
}: {
  searchParams: { page?: string };
}) {
  const pageParam = searchParams.page;
  const page = Math.max(1, parseInt(pageParam ?? '1', 10) || 1);
  // At request time a fetch failure throws so ISR keeps serving the
  // last good render. Only a build-time prerender (no API yet) falls
  // back to an explicit unavailable state - never a fake empty index.
  let items: BlogListItem[] = [];
  let total = 0;
  let limit = 12;
  let loadFailed = false;
  try {
    ({ items, total, limit } = await listPublishedPosts(page, 12));
  } catch (err) {
    if (process.env.NEXT_PHASE !== 'phase-production-build') throw err;
    loadFailed = true;
  }
  const totalPages = Math.max(1, Math.ceil(total / limit));
  if (!loadFailed && page > totalPages) notFound();

  return (
    <div className="min-h-screen bg-sc text-sc-text">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLdScript(blogIndexJsonLd(items)) }}
      />
      <PublicHeader />
      <main id="main-content">

      <div className="max-w-3xl mx-auto px-4 py-12">
        <h1 className="text-3xl font-bold text-white mb-3">Engganyo Blog</h1>
        <p className="text-zinc-300 leading-relaxed mb-3">
          Plain guides and updates for creators who want to grow their pages. We say what we
          checked and what we could not confirm.
        </p>
        <p className="text-zinc-400 text-sm leading-relaxed mb-8">
          What you will find here: guides for new members, plain explanations of how credits
          work, safety tips for doing tasks on any exchange site, and product updates. New
          posts are added as we learn what members ask for. Have a topic you want covered?
          Write to{' '}
          <EmailOff>
            <a href="mailto:contact@engganyo.com" className="text-brand-400 underline underline-offset-2 hover:text-brand-300">
              contact@engganyo.com
            </a>
          </EmailOff>{' '}
          or join the community on Telegram at{' '}
          <a
            href="https://t.me/Engganyo"
            target="_blank"
            rel="noopener noreferrer"
            className="text-brand-400 underline underline-offset-2 hover:text-brand-300"
          >
            t.me/Engganyo
          </a>
          .
        </p>

        {loadFailed ? (
          <p className="text-zinc-400">
            Articles could not be loaded right now. Please check back shortly.
          </p>
        ) : items.length === 0 ? (
          <p className="text-zinc-400">No articles yet. Check back soon.</p>
        ) : (
          <SearchablePosts items={items} />
        )}

        {totalPages > 1 && (
          <nav className="mt-8 flex items-center justify-between" aria-label="Blog pagination">
            {page > 1 ? (
              <Link
                href={`/blog?page=${page - 1}`}
                className="card-glass rounded-xl px-5 py-2.5 text-sm font-medium text-brand-400 hover:border-brand-500/40 transition-colors"
              >
                Newer posts
              </Link>
            ) : <span />}
            {page < totalPages && (
              <Link
                href={`/blog?page=${page + 1}`}
                className="card-glass rounded-xl px-5 py-2.5 text-sm font-medium text-brand-400 hover:border-brand-500/40 transition-colors"
              >
                Older posts
              </Link>
            )}
          </nav>
        )}
      </div>
      </main>

      <PublicFooter />
    </div>
  );
}
