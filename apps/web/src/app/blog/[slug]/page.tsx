import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { PublicFooter, PublicHeader } from '@/components/public-chrome';
import { getPublishedPost } from '@/lib/blog';
import { jsonLdScript } from '@/lib/jsonld';

export const revalidate = 60;

const DEFAULT_OG = '/brand/social-1200x630.png';

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-GB', {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  });
}

// Permanent bridge: each post links its closest match on our Bear Blog so
// readers and crawlers can walk the pair both ways.
const BEAR_RELATED: Record<string, { href: string; title: string }[]> = {
  freeinstagramfollowers: [
    { href: 'https://engganyo.bearblog.dev/free-website-traffic/', title: 'Free website traffic: what the numbers actually mean' },
  ],
  freeinstagramlikes: [
    { href: 'https://engganyo.bearblog.dev/free-website-traffic/', title: 'Free website traffic: what the numbers actually mean' },
  ],
  freetiktokfollowers: [
    { href: 'https://engganyo.bearblog.dev/free-website-traffic/', title: 'Free website traffic: what the numbers actually mean' },
  ],
  likeforlike: [
    { href: 'https://engganyo.bearblog.dev/banner-exchange-free-ads/', title: 'Banner exchanges and free ad swaps: still worth it?' },
  ],
  socialmediamarketing: [
    { href: 'https://engganyo.bearblog.dev/banner-exchange-free-ads/', title: 'Banner exchanges and free ad swaps: still worth it?' },
    { href: 'https://engganyo.bearblog.dev/free-backlinks/', title: 'Free backlinks that work, and the ones that waste your weekend' },
  ],
  socialmediamanagementtools: [
    { href: 'https://engganyo.bearblog.dev/free-seo-tools/', title: 'The free SEO tools worth using before you pay' },
    { href: 'https://engganyo.bearblog.dev/facebook-page-vs-competitors/', title: 'Compare your Facebook page against competitors' },
  ],
  instagramengagement: [
    { href: 'https://engganyo.bearblog.dev/ab-testing-small-budget/', title: 'A/B testing when you do not have a testing budget' },
    { href: 'https://engganyo.bearblog.dev/facebook-page-vs-competitors/', title: 'Compare your Facebook page against competitors' },
  ],
  besttimetopostonsocialmedia: [
    { href: 'https://engganyo.bearblog.dev/ab-testing-small-budget/', title: 'A/B testing when you do not have a testing budget' },
  ],
  socialmediacontentideas: [
    { href: 'https://engganyo.bearblog.dev/free-seo-tools/', title: 'The free SEO tools worth using before you pay' },
  ],
};

export async function generateMetadata({
  params,
}: {
  params: { slug: string };
}): Promise<Metadata> {
  const { slug } = params;
  const post = await getPublishedPost(slug);
  if (!post) return { title: 'Blog' };
  const title = post.seoTitle ?? post.title;
  const description = post.seoDescription ?? post.excerpt;
  const ogImage = post.ogImageUrl ?? post.coverImageUrl ?? DEFAULT_OG;
  const canonical = `https://engganyo.com/blog/${post.slug}`;
  return {
    title,
    description,
    alternates: {
      canonical,
      types: { 'application/rss+xml': 'https://engganyo.com/blog/rss.xml' },
    },
    robots: { index: true, follow: true },
    openGraph: {
      type: 'article',
      title,
      description,
      url: canonical,
      images: [
        {
          url: ogImage,
          width: 1200,
          height: 630,
          alt: post.coverImageAlt ?? 'Engganyo: Small Taps. Big Crowds.',
        },
      ],
      ...(post.publishedAt ? { publishedTime: post.publishedAt } : {}),
    },
    twitter: {
      card: 'summary_large_image',
      images: [ogImage],
      title,
      description,
    },
  };
}

export default async function BlogPostPage({
  params,
}: {
  params: { slug: string };
}) {
  const { slug } = params;
  const post = await getPublishedPost(slug);
  if (!post) notFound();

  const canonical = `https://engganyo.com/blog/${post.slug}`;
  const ogImage = post.ogImageUrl ?? post.coverImageUrl ?? DEFAULT_OG;
  const absoluteOg = ogImage.startsWith('http') ? ogImage : `https://engganyo.com${ogImage}`;
  const jsonLd = [
    {
      '@context': 'https://schema.org',
      '@type': 'BlogPosting',
      headline: post.title,
      description: post.seoDescription ?? post.excerpt,
      datePublished: post.publishedAt,
      dateModified: post.contentModifiedAt ?? post.publishedAt,
      author: { '@type': 'Organization', name: post.authorName, url: 'https://engganyo.com' },
      publisher: { '@type': 'Organization', name: 'Engganyo', url: 'https://engganyo.com' },
      image: absoluteOg,
      mainEntityOfPage: canonical,
      isPartOf: { '@id': 'https://engganyo.com/#website' },
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://engganyo.com/' },
        { '@type': 'ListItem', position: 2, name: 'Blog', item: 'https://engganyo.com/blog' },
        { '@type': 'ListItem', position: 3, name: post.title, item: canonical },
      ],
    },
  ];

  return (
    <div className="min-h-screen bg-sc text-sc-text">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLdScript(jsonLd) }}
      />
      <PublicHeader />
      <main id="main-content">

      <article className="max-w-3xl mx-auto px-4 py-12">
        <p className="text-xs text-zinc-400 mb-4">
          <Link href="/blog" className="text-brand-400 hover:underline">Engganyo Blog</Link>
          {post.publishedAt && (
            <>
              {' · '}
              <time dateTime={post.publishedAt}>{formatDate(post.publishedAt)}</time>
            </>
          )}
        </p>
        <h1 className="text-3xl font-bold text-white mb-6">{post.title}</h1>
        {post.coverImageUrl && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={post.coverImageUrl}
            alt={post.coverImageAlt ?? ''}
            width={1200}
            height={630}
            className="w-full rounded-xl mb-6 object-cover"
          />
        )}
        <div
          className="space-y-5 text-zinc-300 leading-relaxed blog-body"
          dangerouslySetInnerHTML={{ __html: post.bodyHtml }}
        />

        <nav className="mt-10 card-glass rounded-xl p-6" aria-label="Related pages">
          <p className="text-sm text-zinc-300">
            Keep reading: the{' '}
            <Link href="/faq" className="text-brand-400 underline underline-offset-2 hover:text-brand-300">FAQ</Link>, the{' '}
            <Link href="/safety" className="text-brand-400 underline underline-offset-2 hover:text-brand-300">safety rules</Link>,
            and{' '}
            <Link href="/pricing" className="text-brand-400 underline underline-offset-2 hover:text-brand-300">pricing</Link>.
          </p>
          {(BEAR_RELATED[slug] ?? []).length > 0 && (
            <p className="text-sm text-zinc-300 mt-3">
              Related on our Bear Blog:{' '}
              {BEAR_RELATED[slug].map((b, i) => (
                <span key={b.href}>
                  {i > 0 && ' · '}
                  <a
                    href={b.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-brand-400 underline underline-offset-2 hover:text-brand-300"
                  >
                    {b.title}
                  </a>
                </span>
              ))}
            </p>
          )}
        </nav>
      </article>
      </main>

      <PublicFooter />
    </div>
  );
}
