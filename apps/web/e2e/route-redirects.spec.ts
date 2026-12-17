import { test, expect } from '@playwright/test';

test.use({ storageState: { cookies: [], origins: [] } });

// ── /how-it-works -> /howitworks permanent redirect ────────────────────
test('old URL issues a path-preserving-style 301 to /howitworks', async ({
  page,
}) => {
  const resp = await page.request.get('/how-it-works', {
    maxRedirects: 0,
  });
  expect(resp.status()).toBe(301);
  expect(resp.headers()['location']).toBe('/howitworks');
});

test('/howitworks serves the page; sitemap drops the old path', async ({
  page,
}) => {
  const resp = await page.goto('/howitworks');
  expect(resp!.status()).toBe(200);
  await expect(page.locator('h1')).toHaveCount(1);
  const sitemap = await (await page.request.get('/sitemap.xml')).text();
  expect(sitemap).toContain('/howitworks');
  expect(sitemap).not.toContain('how-it-works');
});

test('no internal link or canonical still points at the old path', async ({
  page,
}) => {
  for (const p of ['/', '/howitworks', '/pricing', '/safety', '/about', '/faq', '/contact']) {
    const resp = await page.request.get(p);
    const html = await resp.text();
    expect(html, `${p} must not reference the old path`).not.toMatch(
      /href="\/how-it-works|canonical" content="[^"]*how-it-works|og:url" content="[^"]*how-it-works/,
    );
  }
});

// ── /bot/*.html -> clean /bot/* permanent redirects ────────────────────
// The docs pages exist on disk as .html files and via clean-URL rewrites;
// without redirects both copies were live duplicates. Next.js permanent
// redirects are 308s (same semantics as 301 for crawlers).
test('bot doc .html URLs permanently redirect to the clean path', async ({
  page,
}) => {
  for (const [from, to] of [
    ['/bot/index.html', '/bot'],
    ['/bot/portal.html', '/bot/portal'],
    ['/bot/start.html', '/bot/start'],
  ]) {
    const resp = await page.request.get(from, { maxRedirects: 0 });
    expect(resp.status(), `${from} should redirect permanently`).toBe(308);
    expect(resp.headers()['location']).toBe(to);
  }
});

test('bot docs serve at clean URLs with self-canonicals', async ({ page }) => {
  for (const p of ['/bot', '/bot/portal', '/bot/verify']) {
    const resp = await page.request.get(p);
    expect(resp.status(), `${p} should serve`).toBe(200);
    const html = await resp.text();
    expect(html, `${p} needs a canonical`).toContain(
      `rel="canonical" href="https://engganyo.com${p}"`,
    );
  }
});

test('sitemap lists bot docs at clean paths only', async ({ page }) => {
  const sitemap = await (await page.request.get('/sitemap.xml')).text();
  for (const p of ['/bot', '/bot/portal', '/bot/verify', '/bot/start']) {
    expect(sitemap).toContain(`<loc>https://engganyo.com${p}</loc>`);
  }
  expect(sitemap).not.toMatch(/<loc>[^<]*\.html<\/loc>/);
});

test('main-site footer links crawlers to the bot docs', async ({ page }) => {
  const resp = await page.request.get('/');
  const html = await resp.text();
  expect(html).toMatch(/href="\/bot"/);
});

// -- hyphenated slugs -> dehyphenated permanent redirects -----------------
// Owner URL rule: no hyphens in page slugs (same convention as /howitworks
// and /admin/telegrambot). Old links must keep resolving forever, and
// query strings (verify/reset tokens in emails) must survive the hop.
test('hyphenated page slugs permanently redirect to dehyphenated paths', async ({
  page,
}) => {
  for (const [from, to] of [
    ['/check-email', '/checkemail'],
    ['/forgot-password', '/forgotpassword'],
    ['/reset-password', '/resetpassword'],
    ['/verify-email', '/verifyemail'],
    ['/settings/connected-accounts', '/settings/connectedaccounts'],
    ['/admin/telegram-bot', '/admin/telegrambot'],
    ['/admin/ai-support', '/admin/aisupport'],
    ['/admin/audit-log', '/admin/auditlog'],
    ['/admin/chat-moderation', '/admin/chatmoderation'],
    ['/admin/server-config', '/admin/serverconfig'],
  ]) {
    const resp = await page.request.get(from, { maxRedirects: 0 });
    expect(resp.status(), `${from} should redirect permanently`).toBe(308);
    expect(resp.headers()['location'], `${from} target`).toBe(to);
  }
});

test('verify-email redirect preserves the token query string', async ({
  page,
}) => {
  const resp = await page.request.get('/verify-email?token=abc123', {
    maxRedirects: 0,
  });
  expect(resp.status()).toBe(308);
  expect(resp.headers()['location']).toContain('/verifyemail');
  expect(resp.headers()['location']).toContain('token=abc123');
});
