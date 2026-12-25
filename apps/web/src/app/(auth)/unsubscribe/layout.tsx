import type { Metadata } from 'next';

// Email-footer utility page with a token param - not content, stays noindex.
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default function UnsubscribeLayout({ children }: { children: React.ReactNode }) {
  return children;
}
