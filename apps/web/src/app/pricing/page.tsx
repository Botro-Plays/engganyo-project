import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { innerPageJsonLd, jsonLdScript } from '@/lib/jsonld';
import { PublicFooter, PublicHeader } from '@/components/public-chrome';

export const revalidate = 3600;

export const metadata: Metadata = {
  title: 'Pricing',
  description:
    'Engganyo is free to start: every member gets 200 credits. Buy credit packages in USD in the wallet if you want to move faster.',
  alternates: { canonical: 'https://engganyo.com/pricing' },
  robots: { index: true, follow: true },
  openGraph: {
    title: 'Pricing | Engganyo',
    description:
      'Engganyo is free to start: every member gets 200 credits. Buy credit packages in USD in the wallet if you want to move faster.',
    url: 'https://engganyo.com/pricing',
      images: [
        {
          url: '/brand/social-1200x630.png',
          width: 1200,
          height: 630,
          alt: 'Engganyo: Small Taps. Big Crowds.',
        },
      ],
  },
  twitter: {
      card: 'summary_large_image',
      images: ['/brand/social-1200x630.png'],
    title: 'Pricing | Engganyo',
    description:
      'Engganyo is free to start: every member gets 200 credits. Buy credit packages in USD in the wallet if you want to move faster.',
  },
};

// WebPage + AggregateOffer range (packages $1-$100 as publicly stated).
// Package contents and rates can change; the wallet is the source of
// truth, so the offer stays a range, not a per-package list.
const jsonLd = innerPageJsonLd({
  type: 'WebPage',
  path: '/pricing',
  name: 'Pricing',
  description:
    'Engganyo pricing: free to start with 200 credits, optional credit packages in USD, and where credits can be spent.',
  breadcrumb: 'Pricing',
  mainEntity: {
    '@type': 'AggregateOffer',
    priceCurrency: 'USD',
    lowPrice: 1,
    highPrice: 100,
    offerCount: 6,
    offeredBy: { '@id': 'https://engganyo.com/#organization' },
  },
});

// Example packages seen in the wallet on 2026-11-21. The table is
// labeled as an example because packages and rates can change.
const EXAMPLE_PACKAGES: [string, string][] = [
  ['$0.01', '40 credits (PayMongo, Philippines)'],
  ['$1', '5,000 credits'],
  ['$5', '25,500 credits (+500 bonus)'],
  ['$10', '51,500 credits (+1,500 bonus)'],
  ['$20', '104,000 credits (+4,000 bonus)'],
  ['$50', '262,500 credits (+12,500 bonus)'],
  ['$100', '530,000 credits (+30,000 bonus)'],
];

export default function PricingPage() {
  return (
    <div className="min-h-screen bg-sc text-sc-text">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(jsonLd) }} />
      <PublicHeader />
      <main id="main-content">

      <div className="max-w-3xl mx-auto px-4 py-12">
        <h1 className="text-3xl font-bold text-white mb-10">Pricing</h1>

        <div className="space-y-6">
          <section className="card-glass rounded-xl p-6">
            <h2 className="text-xl font-semibold text-white mb-3">Free to start</h2>
            <p className="text-zinc-300 leading-relaxed">
              Joining Engganyo is free and no card is needed. Every member starts with 200 free
              credits. You can earn more credits by completing tasks for other creators and through
              daily rewards inside the app.
            </p>
            <p className="text-zinc-300 leading-relaxed mt-3">
              If you want to move faster, paid packages start at $1 for 5,000 credits, and you set
              the credit reward per task in your campaign.
            </p>
          </section>

        <section className="card-glass rounded-xl p-6 mt-6">
          <h2 className="text-xl font-semibold text-white mb-3">Free rewards</h2>
          <p className="text-zinc-300 leading-relaxed">
            The dashboard also shows a daily streak reward and a free daily spin, so active members
            can keep earning credits without buying anything. Credits for a 1v1 challenge are
            reserved up front when you create it, so you always know what is on the line.
          </p>
        </section>

          <section className="card-glass rounded-xl p-6">
            <h2 className="text-xl font-semibold text-white mb-3">Buy credits to move faster</h2>
            <p className="text-zinc-300 leading-relaxed mb-4">
              Credits can be bought in the Wallet. Packages are priced in USD from $1 to $100, larger
              packages include bonus credits, and a peso equivalent is shown at a live rate where
              supported. A ₱1 Starter option is also available for PayMongo users. See the Wallet for
              current packages and payment options.
            </p>
            <div className="rounded-lg border border-surface-border overflow-hidden mb-4">
              <table className="w-full text-sm">
                <thead className="bg-surface-hover">
                  <tr>
                    <th className="text-left px-4 py-2.5 font-medium text-zinc-400">Package (example)</th>
                    <th className="text-left px-4 py-2.5 font-medium text-zinc-400">Credits</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-border">
                  {EXAMPLE_PACKAGES.map(([price, credits]) => (
                    <tr key={price}>
                      <td className="px-4 py-2.5 text-zinc-300">{price}</td>
                      <td className="px-4 py-2.5 text-zinc-300">{credits}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-sm text-zinc-400 leading-relaxed">
              Example packages shown from the Wallet. Prices and bonuses can change. Purchased
              credits and earned credits are used the same way. Credits are used inside Engganyo and
              cannot be withdrawn as money.
            </p>
            <figure className="mt-4 rounded-lg border border-surface-border bg-surface-card overflow-hidden">
              <Image
                src="/brand/product-wallet-v2.webp"
                alt="Engganyo Wallet page showing credit packages"
                width={1200}
                height={750}
                loading="lazy"
                sizes="(max-width: 768px) 100vw, 720px"
                className="w-full h-auto"
              />
              <figcaption className="px-3 py-2 text-xs text-zinc-400">
                Credit packages in the Wallet deposit flow.
              </figcaption>
            </figure>
          </section>

          <section className="card-glass rounded-xl p-6">
            <h2 className="text-xl font-semibold text-white mb-3">Where credits go</h2>
            <ul className="list-disc list-inside space-y-2 text-zinc-300">
              <li>Campaigns: fund tasks for your own accounts and choose the reward per completion.</li>
              <li>1v1 challenges: challenge another member with a credits reward reserved up front.</li>
              <li>The store: spend credits on cosmetic and account items.</li>
            </ul>
            <p className="text-zinc-300 leading-relaxed mt-4">
              New here? Read{' '}
              <Link href="/howitworks" className="text-brand-400 underline underline-offset-2 hover:text-brand-300">how Engganyo
              works</Link>, check the{' '}
              <Link href="/faq" className="text-brand-400 underline underline-offset-2 hover:text-brand-300">FAQ</Link>, or{' '}
              <Link href="/register" className="text-brand-400 underline underline-offset-2 hover:text-brand-300">create a free
              account</Link> to start with 200 credits.
            </p>
            <p className="text-zinc-300 leading-relaxed mt-4">
              If you are not sure how much to buy, start with the free 200 credits, do a few
              tasks, and see how approval works before you decide. You can read how the whole
              loop works on the{' '}
              <Link href="/howitworks" className="text-brand-400 underline underline-offset-2 hover:text-brand-300">how Engganyo
              works</Link> page, and you can find answers to common questions in the{' '}
              <Link href="/faq" className="text-brand-400 underline underline-offset-2 hover:text-brand-300">FAQ</Link>.
            </p>
          </section>

          <section className="card-glass rounded-xl p-6 text-center">
            <h2 className="text-xl font-semibold text-white mb-3">Try it free first</h2>
            <p className="text-zinc-300 leading-relaxed mb-5">
              You do not have to buy anything to see how Engganyo works. Make a free account, get 200
              credits, and run your first task with those.
            </p>
            <Link
              href="/register"
              className="inline-block rounded-lg bg-brand-500 px-6 py-3 font-medium text-white hover:bg-brand-400 transition-colors"
            >
              Create a free account
            </Link>
          </section>
        </div>
      </div>
      </main>

      <PublicFooter />
    </div>
  );
}
