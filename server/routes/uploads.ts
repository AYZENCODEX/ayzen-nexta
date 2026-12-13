import { Router, type RequestHandler } from 'express';
import rateLimit from 'express-rate-limit';
import multer from 'multer';
import { eq, sum } from 'drizzle-orm';
import { z } from 'zod';
import { DomainError } from '../../db/errors';
import { inScope } from '../../db/queries/hierarchy';
import { uploads } from '../../db/schema';
import type { DB } from '../../db/types';
import { asyncHandler } from '../lib/http';
import { chooseStore } from '../lib/rateLimitStore';
import { sniffFile } from '../lib/sniff';
import { getStorage } from '../lib/storage';
import { requireAuth } from '../middleware/auth';
import { getScope } from '../middleware/rbac';

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
export const UPLOAD_WINDOW_MS = 10 * 60 * 1000;
export const DEFAULT_UPLOAD_LIMIT = 60; // per user, per window
export const UPLOAD_KINDS = ['chat_proof', 'task_proof', 'avatar', 'misc'] as const;

const bodySchema = z.strictObject({ kind: z.enum(UPLOAD_KINDS).default('misc') });
const idSchema = z.uuid();

const multipart = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 5, parts: 8 },
}).single('file');

/** multer errors -> our error shape (413 for too big, 400 for malformed multipart). */
const parseMultipart: RequestHandler = (req, res, next) => {
  multipart(req, res, (err?: unknown) => {
    if (!err) return next();
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return void res.status(413).json({ error: { code: 'payload_too_large', message: 'File is larger than 5 MB' } });
      }
      return void res.status(400).json({ error: { code: 'bad_request', message: 'Invalid upload (send one "file" field)' } });
    }
    next(err);
  });
};

/**
 * Per-user upload limiter. Without it a single signed-in account can fill the disk (and the DB) with 5 MB
 * files as fast as it can post them. Keyed on the user id (requireAuth runs first), never on req.ip.
 * Counters move into Postgres when RATE_LIMIT_STORE=postgres, so a second instance does not double the budget.
 */
const uploadLimiter = (db: DB, limit: number) => rateLimit({
  windowMs: UPLOAD_WINDOW_MS,
  limit,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => req.user!.id,
  store: chooseStore(db, 'upload'),
  passOnStoreError: true,
  handler: (_req, res) => {
    res.status(429).json({ error: { code: 'too_many_uploads', message: 'Too many uploads. Try again later.' } });
  },
});

/** Total bytes this owner may store. A per-window count still allows 60 x 5 MB every 10 minutes, forever. */
export const DEFAULT_UPLOAD_QUOTA_BYTES = Number(process.env.UPLOAD_QUOTA_BYTES ?? 200 * 1024 * 1024);

export function uploadsRouter(db: DB, opts: { uploadLimit?: number; quotaBytes?: number } = {}) {
  const storage = getStorage(); // creates ./uploads on boot
  const r = Router();
  const limit = uploadLimiter(db, opts.uploadLimit ?? DEFAULT_UPLOAD_LIMIT);
  const quotaBytes = opts.quotaBytes ?? DEFAULT_UPLOAD_QUOTA_BYTES;

  // POST /api/uploads — multipart: file + kind
  r.post('/', requireAuth, limit, parseMultipart, asyncHandler(async (req, res) => {
    const { kind } = bodySchema.parse({ ...(req.body as Record<string, unknown>) });
    const file = req.file;
    if (!file) throw new DomainError('bad_request', 'Attach a file in the "file" field');
    const sniffed = sniffFile(file.buffer);
    if (!sniffed) throw new DomainError('unprocessable', 'Only PNG, JPEG, WEBP or PDF files are allowed');

    // Storage quota: the rate limit bounds *how often* a user may upload, this bounds *how much* they hold.
    if (quotaBytes > 0) {
      const [used] = await db
        .select({ bytes: sum(uploads.size) })
        .from(uploads)
        .where(eq(uploads.ownerId, req.user!.id));
      const usedBytes = Number(used?.bytes ?? 0);
      if (usedBytes + file.buffer.length > quotaBytes) {
        throw new DomainError('payload_too_large', 'Upload quota reached. Remove old files or contact an admin.');
      }
    }

    const key = await storage.put(file.buffer, { ext: sniffed.ext });
    let row: { id: string };
    try {
      [row] = await db.insert(uploads)
        .values({ ownerId: req.user!.id, kind, path: key, mime: sniffed.mime, size: file.buffer.length })
        .returning({ id: uploads.id }) as [{ id: string }];
    } catch (e) {
      await storage.remove(key).catch(() => {}); // no orphan file if the insert fails
      throw e;
    }
    res.status(201).json({ id: row.id, url: `/api/uploads/${row.id}`, mime: sniffed.mime, size: file.buffer.length });
  }));

  // GET /api/uploads/:id — owner, or owner is in my scope; everything else looks like "missing"
  r.get('/:id', requireAuth, asyncHandler(async (req, res) => {
    const notFound = () => new DomainError('not_found', 'File not found');
    const parsed = idSchema.safeParse(req.params.id);
    if (!parsed.success) throw notFound();
    const [row] = await db.select().from(uploads).where(eq(uploads.id, parsed.data)).limit(1);
    if (!row) throw notFound();
    if (row.ownerId !== req.user!.id && !inScope(await getScope(req), row.ownerId)) throw notFound();

    let stream;
    try {
      stream = storage.stream(row.path);
    } catch (e) {
      req.log?.warn('upload stream failed', { uploadId: row.id, err: e });
      throw notFound();
    }
    // Wait until the file is really open, so a missing file is a clean 404 instead of a half-sent 200.
    await new Promise<void>((resolve, reject) => {
      stream.once('open', () => resolve());
      stream.once('error', reject);
      if (!('fd' in stream)) resolve(); // non-fs drivers (S3): no 'open' event
    }).catch((e) => {
      req.log?.warn('upload open failed', { uploadId: row.id, err: e });
      throw notFound();
    });

    res.status(200);
    res.setHeader('Content-Type', row.mime);
    res.setHeader('Content-Length', String(row.size));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=0');
    // Even though only raster images and PDFs get in, tell the browser what this response may do. `sandbox`
    // means: no script, no plugins, no top-level navigation away from itself, no origin access. A parser bug
    // in an image decoder or a polyglot file then has nothing to escalate into.
    res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox");
    // Private files must not be embeddable or readable by another origin.
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Referrer-Policy', 'no-referrer');
    // Only raster images may render inline on the app origin: a PDF is active content (embedded JS) and would
    // run same-origin against the session cookie if a reviewer opened it in a tab, so it downloads instead.
    const ext = row.path.slice(row.path.lastIndexOf('.') + 1).replace(/[^a-z0-9]/gi, '') || 'bin';
    res.setHeader(
      'Content-Disposition',
      row.mime.startsWith('image/') ? 'inline' : `attachment; filename="upload-${row.id}.${ext}"`,
    );
    stream.on('error', (e) => {
      req.log?.warn('upload stream error', { uploadId: row.id, err: e });
      res.destroy(e);
    });
    stream.pipe(res);
  }));

  return r;
}
