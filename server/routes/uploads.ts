import { Router, type RequestHandler } from 'express';
import multer from 'multer';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { DomainError } from '../../db/errors';
import { inScope } from '../../db/queries/hierarchy';
import { uploads } from '../../db/schema';
import type { DB } from '../../db/types';
import { asyncHandler } from '../lib/http';
import { sniffFile } from '../lib/sniff';
import { getStorage } from '../lib/storage';
import { requireAuth } from '../middleware/auth';
import { getScope } from '../middleware/rbac';

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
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

export function uploadsRouter(db: DB) {
  const storage = getStorage(); // creates ./uploads on boot
  const r = Router();

  // POST /api/uploads — multipart: file + kind
  r.post('/', requireAuth, parseMultipart, asyncHandler(async (req, res) => {
    const { kind } = bodySchema.parse({ ...(req.body as Record<string, unknown>) });
    const file = req.file;
    if (!file) throw new DomainError('bad_request', 'Attach a file in the "file" field');
    const sniffed = sniffFile(file.buffer);
    if (!sniffed) throw new DomainError('unprocessable', 'Only PNG, JPEG, WEBP or PDF files are allowed');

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
      console.error('upload stream failed', row.id, e);
      throw notFound();
    }
    // Wait until the file is really open, so a missing file is a clean 404 instead of a half-sent 200.
    await new Promise<void>((resolve, reject) => {
      stream.once('open', () => resolve());
      stream.once('error', reject);
      if (!('fd' in stream)) resolve(); // non-fs drivers (S3): no 'open' event
    }).catch((e) => {
      console.error('upload open failed', row.id, e);
      throw notFound();
    });

    res.status(200);
    res.setHeader('Content-Type', row.mime);
    res.setHeader('Content-Length', String(row.size));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=0');
    res.setHeader('Content-Disposition', 'inline');
    stream.on('error', (e) => {
      console.error('upload stream error', row.id, e);
      res.destroy(e);
    });
    stream.pipe(res);
  }));

  return r;
}
