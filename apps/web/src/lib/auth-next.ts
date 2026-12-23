/**
 * Pending deep link for unauthenticated visitors.
 *
 * When an anonymous visitor hits a guarded page (e.g. /campaigns?new=1 from a
 * promo email), the AuthGuard stashes the URL here instead of dropping it.
 * It survives the full signup journey - including the verify-email link that
 * opens in a different tab - because it lives in localStorage with a TTL.
 *
 * - Returning users: login consumes it and lands on the target page.
 * - Fresh signups: register sets a flag; login sends them to the dashboard so
 *   the onboarding tour still runs, then the tour hand-off below consumes the
 *   pending URL and lands them on the target page.
 */

const NEXT_KEY = 'eng:auth-next';
const NEW_SIGNUP_KEY = 'eng:new-signup';
const TTL_MS = 2 * 60 * 60 * 1000;

function safeUrl(url: unknown): string | null {
  return typeof url === 'string' && url.startsWith('/') && !url.startsWith('//') ? url : null;
}

export function stashAuthNext(url: string): void {
  try {
    localStorage.setItem(NEXT_KEY, JSON.stringify({ url, ts: Date.now() }));
  } catch {
    /* private mode etc. - the deep link simply won't survive */
  }
}

/** Read the pending URL without consuming it (used when routing new signups to the tour first). */
export function peekAuthNext(): string | null {
  try {
    const raw = localStorage.getItem(NEXT_KEY);
    if (!raw) return null;
    const { url, ts } = JSON.parse(raw) as { url?: string; ts?: number };
    if (typeof ts !== 'number' || Date.now() - ts > TTL_MS) {
      localStorage.removeItem(NEXT_KEY);
      return null;
    }
    return safeUrl(url);
  } catch {
    return null;
  }
}

/** Read and consume the pending URL. */
export function takeAuthNext(): string | null {
  try {
    const raw = localStorage.getItem(NEXT_KEY);
    localStorage.removeItem(NEXT_KEY);
    if (!raw) return null;
    const { url, ts } = JSON.parse(raw) as { url?: string; ts?: number };
    if (typeof ts !== 'number' || Date.now() - ts > TTL_MS) return null;
    return safeUrl(url);
  } catch {
    return null;
  }
}

export function markNewSignup(): void {
  try {
    localStorage.setItem(NEW_SIGNUP_KEY, String(Date.now()));
  } catch {
    /* best effort */
  }
}

/** True once per fresh signup; cleared on read and after TTL. */
export function takeNewSignupFlag(): boolean {
  try {
    const raw = localStorage.getItem(NEW_SIGNUP_KEY);
    localStorage.removeItem(NEW_SIGNUP_KEY);
    if (!raw) return false;
    const ts = Number(raw);
    return Number.isFinite(ts) && Date.now() - ts <= TTL_MS;
  } catch {
    return false;
  }
}
