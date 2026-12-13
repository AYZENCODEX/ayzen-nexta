/**
 * CSRF token plumbing for the browser client.
 *
 * The server issues a readable `nexta_csrf` cookie and rejects any state-changing
 * /api request that does not echo it in `x-csrf-token` (see server/middleware/csrf.ts).
 * Rather than touch every call site, wrap `fetch` once at boot: same-origin /api
 * calls that are not GET/HEAD/OPTIONS get the header, everything else is passed
 * through untouched. The token is read at request time, so a login that rotates
 * it is picked up by the very next request.
 */
export const CSRF_COOKIE = 'nexta_csrf';
export const CSRF_HEADER = 'x-csrf-token';

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS', 'TRACE']);

export function readCookie(name: string, cookie = typeof document === 'undefined' ? '' : document.cookie): string {
  for (const part of cookie.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    if (part.slice(0, i).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(i + 1).trim());
    } catch {
      return part.slice(i + 1).trim();
    }
  }
  return '';
}

/** Same-origin /api URL? Absolute URLs to another host are left alone. */
export function isApiRequest(url: string, origin = typeof location === 'undefined' ? '' : location.origin): boolean {
  try {
    const u = new URL(url, origin || 'http://localhost');
    if (origin && u.origin !== origin) return false;
    return u.pathname === '/api' || u.pathname.startsWith('/api/');
  } catch {
    return false;
  }
}

export function installCsrfFetch(): void {
  if (typeof window === 'undefined' || typeof window.fetch !== 'function') return;
  const w = window as unknown as { __nextaCsrf?: boolean };
  if (w.__nextaCsrf) return;
  w.__nextaCsrf = true;

  const original = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    try {
      const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const method = (init?.method ?? (typeof input === 'object' && 'method' in input ? input.method : 'GET')).toUpperCase();
      if (!SAFE.has(method) && isApiRequest(rawUrl)) {
        const token = readCookie(CSRF_COOKIE);
        if (token) {
          const headers = new Headers(init?.headers ?? (typeof input === 'object' && 'headers' in input ? input.headers : undefined));
          headers.set(CSRF_HEADER, token);
          return original(input, { ...init, headers });
        }
      }
    } catch {
      // never break the request because the token could not be attached
    }
    return original(input, init);
  };
}

installCsrfFetch();
