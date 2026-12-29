import { listPublishedPosts } from '@/lib/blog';

// /llms.txt: a plain-text index of the public site for agents that look
// for it. Written in the llms.txt convention (H1 title, blockquote
// summary, sections of "- [Name](url): description" links) and kept
// fresh: the Blog section lists the latest published posts so new
// entries appear without a code change. Same tagged-fetch caching as
// the RSS route, so revalidateTag on publish updates both.
export const dynamic = 'force-dynamic';

const PAGES: Array<[string, string, string]> = [
  ['Home', 'https://engganyo.com/', 'What Engganyo is and how tasks and credits work.'],
  ['How it works', 'https://engganyo.com/howitworks', 'The task, credit and campaign flow.'],
  ['Pricing', 'https://engganyo.com/pricing', 'Credit packages and what they cost.'],
  ['Safety', 'https://engganyo.com/safety', 'Account-safety rules the platform enforces.'],
  ['About', 'https://engganyo.com/about', 'Who runs Engganyo and why.'],
  ['FAQ', 'https://engganyo.com/faq', 'Common questions about tasks, credits and safety.'],
  ['Contact', 'https://engganyo.com/contact', 'How to reach the team.'],
  ['Privacy', 'https://engganyo.com/privacy', 'What data is stored and why.'],
  ['Terms', 'https://engganyo.com/terms', 'The rules of using the platform.'],
];

const esc = (s: string) => s.replace(/\s+/g, ' ').trim();

export async function GET() {
  let posts: Array<{ slug: string; title: string; excerpt: string }> = [];
  try {
    const { items } = await listPublishedPosts(1, 20);
    posts = items;
  } catch {
    // the blog section is best-effort: the static pages still describe the site
  }
  const lines = [
    '# Engganyo',
    '',
    '> Engganyo is a web platform where creators complete small tasks for each other, earn credits, and spend them on campaigns for their own accounts. Credits are used inside Engganyo and cannot be withdrawn as money.',
    '',
    '## Public pages',
    ...PAGES.map(([name, url, desc]) => `- [${name}](${url}): ${desc}`),
    '',
    '## Telegram bot docs',
    '- [Bot docs](https://engganyo.com/bot): setup, group protection, portal verification, anti-spam and moderation guides for the Engganyo Telegram bot.',
    '',
    '## Blog',
    '- [Blog](https://engganyo.com/blog): plain guides and updates for creators.',
    ...posts.map((p) => `- [${esc(p.title)}](https://engganyo.com/blog/${p.slug}): ${esc(p.excerpt)}`),
    '',
  ];
  return new Response(lines.join('\n'), {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}
