import path from 'node:path';
import fs from 'node:fs';
import express, { type Express } from 'express';

/**
 * Serve the built SPA (production only).
 *
 * Two things were wrong with the plain `express.static(dist)` + `sendFile`
 * fallback this replaces:
 *
 *   1. every file went out with Express's default `Cache-Control: public,
 *      max-age=0`, so a returning visitor revalidated each hashed bundle (a
 *      304 round trip per asset, per visit) even though the filename changes
 *      whenever the content does. Vite writes content-hashed files under
 *      `assets/`, which is exactly what immutable caching is for.
 *   2. `index.html` was served with the same policy. It must NOT be cached: it
 *      is the file that names the current hashes, so a stale copy pins a user to
 *      an old build. `no-cache` makes the browser revalidate it (cheap 304) and
 *      pick up a new deploy immediately.
 *
 * A missing asset still falls through to `index.html` (SPA routing), but only
 * for non-API paths, so an unmapped `/api/*` keeps returning the JSON 404 the
 * router set up instead of an HTML page.
 */
export function mountStatic(app: Express, distDir: string): boolean {
  if (!fs.existsSync(distDir)) return false;

  app.use(
    express.static(distDir, {
      index: false,
      etag: true,
      lastModified: true,
      setHeaders: (res, filePath) => {
        // Content-hashed build output can be cached forever; everything else
        // (index.html, a favicon copied in by hand) must revalidate.
        const hashed = /[\\/]assets[\\/]/.test(filePath) && /[-.][A-Za-z0-9_]{8,}\.(?:js|css|woff2?|svg|png|jpg|jpeg|webp|avif|ico)$/.test(filePath);
        res.setHeader('Cache-Control', hashed ? 'public, max-age=31536000, immutable' : 'no-cache');
      },
    }),
  );

  const indexFile = path.join(distDir, 'index.html');
  app.get(/^\/(?!api(\/|$)).*/, (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(indexFile);
  });

  return true;
}
