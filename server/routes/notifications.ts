import { Router } from 'express';
import { z } from 'zod';
import { listNotifications, markAllRead, markRead, unreadCount } from '../../db/queries/notifications';
import type { DB } from '../../db/types';
import { asyncHandler } from '../lib/http';
import { requireAuth } from '../middleware/auth';

const listQuery = z.object({
  unread: z.preprocess((v) => (v === 'true' || v === '1' ? true : v === 'false' || v === '0' || v === '' || v === undefined ? false : v), z.boolean()),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});
const idParam = z.uuid();

/** Mounted at /api/notifications. Login only: every query is filtered by the caller's own id, so there is no id of someone else to guess. */
export function notificationsRouter(db: DB) {
  const r = Router();
  r.use(requireAuth);

  // GET /api/notifications?unread=true&page=1&pageSize=20
  r.get('/', asyncHandler(async (req, res) => {
    res.json(await listNotifications(db, req.user!.id, listQuery.parse(req.query)));
  }));

  // GET /api/notifications/count -> { unread }
  r.get('/count', asyncHandler(async (req, res) => {
    res.json({ unread: await unreadCount(db, req.user!.id) });
  }));

  // POST /api/notifications/read-all -> 204 (declared before /:id/read)
  r.post('/read-all', asyncHandler(async (req, res) => {
    await markAllRead(db, req.user!.id);
    res.status(204).end();
  }));

  // POST /api/notifications/:id/read -> 204 · not yours / unknown -> 404
  r.post('/:id/read', asyncHandler(async (req, res) => {
    await markRead(db, req.user!.id, idParam.parse(req.params.id));
    res.status(204).end();
  }));

  return r;
}
