/**
 * Request identity + access log.
 *
 * Every request gets a short id, taken from `x-request-id` when the caller sent
 * something sane (so an id from the edge proxy survives the hop) and generated
 * otherwise. It is echoed in the response header, attached to `req.requestId`,
 * and printed on the one access line each request produces. Without this, two
 * concurrent 500s in a platform log are indistinguishable, and the id in a
 * support report ("it failed at 14:02") cannot be tied to anything.
 *
 * The access line records method, the route *pattern* when Express knows it
 * (never the raw path with ids in it), status, duration and the user id. It
 * never logs bodies, query strings or headers.
 */
import { randomUUID } from 'node:crypto';
import type { Request, RequestHandler } from 'express';
import { requestLogger, type Logger } from '../lib/logger';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      requestId?: string;
      log?: Logger;
    }
  }
}

const INBOUND_RE = /^[A-Za-z0-9._:-]{8,64}$/;

export const requestContext: RequestHandler = (req, res, next) => {
  const inbound = req.get('x-request-id');
  const id = inbound && INBOUND_RE.test(inbound) ? inbound : randomUUID();
  req.requestId = id;
  req.log = requestLogger({ requestId: id });
  res.setHeader('x-request-id', id);

  const started = process.hrtime.bigint();
  let logged = false;
  const done = () => {
    if (logged) return;
    logged = true;
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    // req.route is only set after a handler matched; the pattern beats the raw
    // path because the raw path carries user ids and tokens.
    const route = (req.route as { path?: string } | undefined)?.path;
    const path = route ? `${req.baseUrl || ''}${route}` : shortPath(req.path);
    req.log!.info('request', {
      method: req.method,
      path,
      status: res.statusCode,
      ms: Math.round(ms * 10) / 10,
      userId: req.user?.id,
      ip: req.ip,
    });
  };
  res.on('finish', done);
  res.on('close', done);
  next();
};

/**
 * Keep the path shape but drop ids: `/api/uploads/<uuid>` becomes
 * `/api/uploads/:id`, so log lines aggregate instead of exploding per entity.
 */
export function shortPath(p: string): string {
  const parts = (p || '/').split('/').filter(Boolean);
  const out = parts.map((seg) => {
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(seg)) return ':id';
    if (/^\d+$/.test(seg)) return ':n';
    if (/^[A-Za-z0-9_-]{24,}$/.test(seg)) return ':token';
    return seg.slice(0, 40);
  });
  const joined = `/${out.join('/')}`;
  return joined.length > 120 ? `${joined.slice(0, 120)}…` : joined;
}

/** Slow requests are the signal that a view is about to feel broken. */
export const SLOW_REQUEST_MS = Number(process.env.SLOW_REQUEST_MS ?? 1500);

export const slowRequestWatch: RequestHandler = (req, res, next) => {
  const started = process.hrtime.bigint();
  res.on('finish', () => {
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    if (ms < SLOW_REQUEST_MS) return;
    req.log?.warn('slow request', {
      method: req.method,
      path: shortPath(req.path),
      status: res.statusCode,
      ms: Math.round(ms),
    });
  });
  next();
};
