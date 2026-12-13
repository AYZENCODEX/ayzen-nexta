/**
 * CSRF defence for the cookie-authenticated API.
 *
 * The session cookie is SameSite=Lax, which already stops a cross-site POST from
 * carrying it. That is not the whole story: Lax is a *site* boundary, not an
 * *origin* one, so any sibling origin on the same registrable domain (a preview
 * deploy, a marketing subdomain, an XSS on one of them) is "same-site" and would
 * get the cookie attached. HttpOnly does not help there either, because the
 * attacker is not stealing the token, it is riding the browser's.
 *
 * So: a double-submit token. A random value lives in a readable cookie; every
 * unsafe request must echo it in `x-csrf-token`. A same-site attacker can make
 * the browser send the cookie but cannot read it (same-origin policy), so it
 * cannot produce the header.
 *
 * Deliberately conservative about breaking real clients:
 *  - safe methods are never checked,
 *  - a request with no session cookie is never checked (login must work, and
 *    there is nothing to ride yet),
 *  - a request from a non-browser client (no cookie pair to compare, e.g. curl
 *    or a server-to-server job) is not rejected for a missing header, but a
 *    missing cookie triggers a bootstrap issue so the *next* unsafe call is
 *    checked. This keeps the first request after a deploy working for users
 *    holding a session cookie issued before this guard existed.
 *  - a request the browser marks `Sec-Fetch-Site: cross-site` is rejected outright.
 *  - `ALLOWED_ORIGINS` additionally enforces an Origin/Referer allowlist, but
 *    only when the operator sets it: behind a proxy the browser origin and the
 *    Host header legitimately differ (Vercel SPA -> Render API), and guessing
 *    that mapping is how you get a self-inflicted outage.
 */
import { randomBytes } from 'node:crypto';
import type { Request, RequestHandler, Response } from 'express';
import { cookieName } from '../lib/session';
import { logger } from '../lib/logger';

export const CSRF_COOKIE = process.env.CSRF_COOKIE_NAME || 'nexta_csrf';
export const CSRF_HEADER = 'x-csrf-token';
export const CSRF_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

const csrfCookieOpts = () => ({
  httpOnly: false, // the SPA has to read it to echo it back
  sameSite: 'lax' as const,
  secure: process.env.NODE_ENV === 'production',
  path: '/',
});

const newToken = () => randomBytes(32).toString('base64url');

/** Ensure a readable CSRF token cookie exists. Returns the token now in play. */
export function ensureCsrfCookie(req: Request, res: Response): string {
  const existing = (req.cookies as Record<string, unknown> | undefined)?.[CSRF_COOKIE];
  if (typeof existing === 'string' && existing.length >= 20) return existing;
  const token = newToken();
  res.cookie(CSRF_COOKIE, token, { ...csrfCookieOpts(), maxAge: CSRF_TTL_MS });
  return token;
}

/** Issue a *fresh* token (on login: the old cookie may predate the session). */
export function rotateCsrfCookie(res: Response): string {
  const token = newToken();
  res.cookie(CSRF_COOKIE, token, { ...csrfCookieOpts(), maxAge: CSRF_TTL_MS });
  return token;
}

const cookieOf = (req: Request, name: string) => {
  const v = (req.cookies as Record<string, unknown> | undefined)?.[name];
  return typeof v === 'string' && v ? v : null;
};

/** Origin of a URL-ish header value, or null when it is not parseable. */
export function originOf(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const u = new URL(value);
    return `${u.protocol}//${u.host}`.toLowerCase();
  } catch {
    return null;
  }
}

export function allowedOrigins(): string[] {
  return (process.env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => originOf(s) ?? s.toLowerCase());
}

/**
 * Is this request allowed through? Exported so the rule set is unit-testable
 * without spinning up the middleware chain.
 */
export function csrfVerdict(
  req: { method?: string; headers: Record<string, unknown>; cookies?: Record<string, unknown> },
  opts: { allowedOrigins?: string[]; host?: string | null } = {},
): { ok: true } | { ok: false; reason: 'origin' | 'token'; detail: string } {
  const method = (req.method ?? 'GET').toUpperCase();
  if (SAFE_METHODS.has(method)) return { ok: true };

  // Sec-Fetch-Site is set by the browser itself and cannot be forged from script,
  // so it is a cheaper, earlier "this is a cross-site write" signal than the token.
  const site = typeof req.headers['sec-fetch-site'] === 'string' ? (req.headers['sec-fetch-site'] as string).toLowerCase() : null;
  if (site === 'cross-site') return { ok: false, reason: 'origin', detail: 'sec-fetch-site:cross-site' };

  const origin = originOf(typeof req.headers.origin === 'string' ? req.headers.origin : undefined)
    ?? originOf(typeof req.headers.referer === 'string' ? req.headers.referer : undefined);

  const allow = opts.allowedOrigins ?? [];
  if (allow.length) {
    // A same-origin request is defined by the Host the proxy delivered, which is
    // the best available signal when no explicit allowlist entry matches.
    const self = opts.host ? `https://${opts.host}`.toLowerCase() : null;
    const selfHttp = opts.host ? `http://${opts.host}`.toLowerCase() : null;
    if (origin && !allow.includes(origin) && origin !== self && origin !== selfHttp) {
      return { ok: false, reason: 'origin', detail: origin };
    }
  }

  const session = cookieOf(req as Request, cookieName());
  if (!session) return { ok: true }; // login / anonymous: nothing to ride

  const csrfCookie = cookieOf(req as Request, CSRF_COOKIE);
  const header = typeof req.headers[CSRF_HEADER] === 'string' ? (req.headers[CSRF_HEADER] as string) : null;
  if (!csrfCookie) return { ok: true }; // bootstrap: cookie issued by the guard, checked from next call on
  if (!header || header !== csrfCookie) {
    return { ok: false, reason: 'token', detail: header ? 'mismatch' : 'missing' };
  }
  return { ok: true };
}

export const csrfGuard: RequestHandler = (req, res, next) => {
  const verdict = csrfVerdict(req, {
    allowedOrigins: allowedOrigins(),
    host: req.get('host') ?? null,
  });
  if (verdict.ok) {
    // Keep the token present so the very next unsafe call can be checked. Login
    // rotates it itself, so don't emit a second Set-Cookie for the same name.
    if (!(req.method === 'POST' && req.path.replace(/\/+$/, '') === '/auth/login')) ensureCsrfCookie(req, res);
    return next();
  }
  logger.warn('csrf rejected', {
    requestId: (req as Request & { requestId?: string }).requestId,
    reason: verdict.reason,
    detail: verdict.detail,
    method: req.method,
    path: req.path,
    userId: (req as Request & { user?: { id?: string } }).user?.id,
  });
  res.status(403).json({
    error: {
      code: 'csrf_rejected',
      message: verdict.reason === 'origin'
        ? 'Request origin is not allowed'
        : 'Missing or invalid CSRF token',
    },
  });
};
