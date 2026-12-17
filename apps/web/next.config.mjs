import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  compress: true,
  output: 'standalone',
  experimental: {
    outputFileTracingRoot: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'),
  },
  images: {
    domains: ['localhost', 'engganyo.com', 'www.engganyo.com', 'avatars.githubusercontent.com'],
    formats: ['image/avif', 'image/webp'],
  },
  async redirects() {
    return [
      // The bot docs exist on disk as .html files AND via the clean-URL
      // rewrites below, which used to give Google two live copies of
      // every page. 301 the file URLs onto the canonical clean ones.
      { source: '/bot/index.html', destination: '/bot', permanent: true },
      { source: '/bot/:slug.html', destination: '/bot/:slug', permanent: true },
      { source: '/admin/ai-support', destination: '/admin/aisupport', permanent: true },
      { source: '/admin/ai-support/:path*', destination: '/admin/aisupport/:path*', permanent: true },
      { source: '/admin/audit-log', destination: '/admin/auditlog', permanent: true },
      { source: '/admin/audit-log/:path*', destination: '/admin/auditlog/:path*', permanent: true },
      { source: '/admin/chat-moderation', destination: '/admin/chatmoderation', permanent: true },
      { source: '/admin/chat-moderation/:path*', destination: '/admin/chatmoderation/:path*', permanent: true },
      { source: '/admin/server-config', destination: '/admin/serverconfig', permanent: true },
      { source: '/admin/server-config/:path*', destination: '/admin/serverconfig/:path*', permanent: true },
      { source: '/check-email', destination: '/checkemail', permanent: true },
      { source: '/forgot-password', destination: '/forgotpassword', permanent: true },
      { source: '/reset-password', destination: '/resetpassword', permanent: true },
      { source: '/verify-email', destination: '/verifyemail', permanent: true },
      { source: '/settings/connected-accounts', destination: '/settings/connectedaccounts', permanent: true },
      { source: '/admin/telegram-bot', destination: '/admin/telegrambot', permanent: true },
      { source: '/admin/telegram-bot/:path*', destination: '/admin/telegrambot/:path*', permanent: true },
    ];
  },
  async rewrites() {
    // The bot docs live as static files in public/bot; map the clean URL
    // onto the index page so /bot and /bot/ resolve instead of 404ing.
    return [
      { source: '/bot', destination: '/bot/index.html' },
      { source: '/bot/', destination: '/bot/index.html' },
      { source: '/bot/:slug', destination: '/bot/:slug.html' },
      { source: '/bot/:slug/', destination: '/bot/:slug.html' },
    ];
  },
  async headers() {
    return [
      {
        // Build assets are resources, not documents. noindex keeps them
        // out of the coverage report while remaining crawlable for
        // rendering (X-Robots-Tag controls indexing of the URL only).
        source: '/_next/static/:path*',
        headers: [
          { key: 'X-Robots-Tag', value: 'noindex' },
        ],
      },
      {
        // Versioned font files: content-addressed by build, safe to pin.
        // _next/static gets its own immutable header from Next already.
        source: '/fonts/:path*',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=31536000, immutable' },
          { key: 'X-Robots-Tag', value: 'noindex' },
        ],
      },
      {
        // Brand assets are NOT name-versioned (files can change in
        // place), so caching stays bounded — one day, not immutable.
        source: '/brand/:path*',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=86400' },
        ],
      },
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), interest-cohort=()' },
          // Enforced after live violation review on public AND
          // authenticated pages (simulated enforcement via response
          // rewriting). Two legitimate origins were observed blocked:
          //   - static.cloudflareinsights.com: Cloudflare Web Analytics
          //     beacon, owner retains -> added to script-src.
          //   - reCAPTCHA v3 runtime resources: it injects a
          //     www.gstatic.com stylesheet and fonts.gstatic.com Roboto
          //     woff2 on authenticated pages -> added to style-src and
          //     font-src. Without these, enforcing the policy breaks
          //     reCAPTCHA rendering on login, register and every
          //     authenticated page.
          // unsafe-inline stays: Next.js injects inline bootstrap/inline
          // JSON payloads. unsafe-eval stays: retained for libraries that
          // still use new Function/eval paths in production bundles.
          // CSP_REPORT_ONLY stays available for environments where the
          // enforced policy cannot apply (emergency diagnostic escape
          // hatch only). CSP_TEST_CONNECT_SRC narrows the opposite
          // direction: the e2e job sets it to the test API origin so the
          // suite runs under the ENFORCED policy while still reaching
          // http://localhost:3001 cross-origin over plain HTTP, which
          // connect-src 'self' https: wss: would otherwise block.
          // Production never sets either variable.
          {
            key: process.env['CSP_REPORT_ONLY'] === 'true'
              ? 'Content-Security-Policy-Report-Only'
              : 'Content-Security-Policy',
            value:
              "default-src 'self'; " +
              "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://www.google.com https://www.gstatic.com https://static.cloudflareinsights.com; " +
              "frame-src https://www.google.com https://recaptcha.google.com; " +
              `connect-src 'self' https: wss:${process.env['CSP_TEST_CONNECT_SRC'] ? ' ' + process.env['CSP_TEST_CONNECT_SRC'] : ''}; ` +
              "img-src 'self' data: https: blob:; " +
              "style-src 'self' 'unsafe-inline' https://www.gstatic.com; " +
              "font-src 'self' data: https://fonts.gstatic.com; " +
              "object-src 'none'; base-uri 'self'; form-action 'self'",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
