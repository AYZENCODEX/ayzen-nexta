/**
 * CSRF token plumbing for the standalone SPA.
 *
 * Mirrors client/src/csrfFetch.ts: the API issues a readable `nexta_csrf` cookie
 * and requires it back in `x-csrf-token` on state-changing requests. One fetch
 * wrapper at boot beats editing every adapter call, and covers the ad-hoc
 * fetches in DevLogin/Boundary too.
 */
export const CSRF_COOKIE = 'nexta_csrf';
export const CSRF_HEADER = 'x-csrf-token';

const SAFE = ['GET', 'HEAD', 'OPTIONS', 'TRACE'];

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
      if (!SAFE.includes(method) && isApiRequest(rawUrl)) {
        const token = readCookie(CSRF_COOKIE);
        if (token) {
          const headers = new Headers(init?.headers ?? (typeof input === 'object' && 'headers' in input ? input.headers : undefined));
          headers.set(CSRF_HEADER, token);
          return original(input, { ...init, headers });
        }
      }
    } catch {
      // a missing token must not break the request path
    }
    return original(input, init);
  };
}

installCsrfFetch();
