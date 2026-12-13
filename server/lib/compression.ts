import type { NextFunction, Request, Response } from 'express';
import { gzip } from 'node:zlib';
import { promisify } from 'node:util';

const gzipAsync = promisify(gzip);

/**
 * Response compression, without a dependency.
 *
 * Every Nexta read is JSON, and the big ones (a lead pool page, the analytics
 * funnel, a month of proof-of-work logs) are 40-200 KB of repetitive keys that
 * gzip takes down by roughly 80%. The server previously sent all of it raw over
 * the wire, so the slowest part of a view was moving text the client already
 * knew how to expand.
 *
 * Rules kept deliberately conservative, because a compressing proxy is a class
 * of bug on its own:
 *   - only bodies of at least `threshold` bytes (default 1 KB), so a 60-byte
 *     `{ok:true}` does not pay for a gzip header;
 *   - only compressible types (JSON, text, JS, CSS, SVG, XML);
 *   - never when the client did not ask for gzip;
 *   - never a second time (an upstream `Content-Encoding` is respected), and
 *     never on `Cache-Control: no-transform`;
 *   - never on HEAD/204/304, and no streamed/pipe() responses;
 *   - `Vary: Accept-Encoding` so caches keep the two forms apart.
 *
 * It hooks `res.send` (which `res.json` and `res.render` go through), so the
 * body is compressed after the route produced it and the route code is
 * untouched.
 */
export function compress(opts: { threshold?: number } = {}) {
  const threshold = opts.threshold ?? 1024;

  return function compressMiddleware(req: Request, res: Response, next: NextFunction): void {
    const accepted = String(req.headers['accept-encoding'] ?? '');
    if (req.method === 'HEAD' || !/\bgzip\b/.test(accepted)) {
      next();
      return;
    }

    const send = res.send.bind(res) as (body?: unknown) => Response;

    res.send = function sendCompressed(this: Response, body?: unknown): Response {
      const self = this;
      if (res.headersSent || res.getHeader('Content-Encoding')) return send(body);
      if (body === undefined || body === null || typeof body !== 'string' && !Buffer.isBuffer(body)) return send(body);

      const buf = Buffer.isBuffer(body) ? body : Buffer.from(body, 'utf8');
      const type = String(res.getHeader('Content-Type') ?? '');
      const compressible = /^text\/|json|javascript|css|svg|xml/i.test(type);
      const cacheControl = String(res.getHeader('Cache-Control') ?? '');
      if (!compressible || buf.length < threshold || /no-transform/i.test(cacheControl)) return send(body);

      gzipAsync(buf, { level: 6 })
        .then((gz) => {
          if (res.headersSent) return; // a slow gzip lost the race; the route already answered
          res.setHeader('Content-Encoding', 'gzip');
          res.setHeader('Content-Length', String(gz.length));
          res.append('Vary', 'Accept-Encoding');
          send.apply(self, [gz]);
        })
        .catch(() => {
          if (!res.headersSent) send.apply(self, [body]);
        });

      return self;
    } as Response['send'];

    next();
  };
}
