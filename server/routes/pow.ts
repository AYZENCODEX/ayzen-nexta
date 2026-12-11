import { Router } from 'express';
import { z } from 'zod';
import { DomainError } from '../../db/errors';
import { listPow, logPow, resolveRange, reviewableUserIds, reviewPow, summary, variance } from '../../db/queries/pow';
import type { DB } from '../../db/types';
import { POW_KINDS } from '../../shared/pow';
import { can, canAny } from '../../shared/permissions';
import { dhakaDay } from '../../shared/time';
import { audit } from '../lib/audit';
import { asyncHandler } from '../lib/http';
import { onPowReviewed } from '../lib/powNotify';
import { requireAuth } from '../middleware/auth';
import { requirePerm } from '../middleware/rbac';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const logBody = z.object({
  day: day.optional(),
  kind: z.enum(POW_KINDS),
  title: z.string().trim().min(1).max(200),
  detail: z.string().max(5000).nullable().optional(),
  units: z.number().int().min(1).max(1000).optional(),
  proofUploadId: z.uuid().nullable().optional(),
}).strict();
const reviewBody = z.object({ decision: z.enum(['reviewed', 'rejected']), note: z.string().max(2000).nullable().optional() }).strict();
const listQuery = z.object({
  userId: z.uuid().optional(),
  from: day.optional(),
  to: day.optional(),
  status: z.enum(['logged', 'reviewed', 'rejected']).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
const rangeQuery = z.object({ from: day.optional(), to: day.optional() });
const varianceQuery = z.object({ day: day.optional(), from: day.optional(), to: day.optional(), all: z.enum(['0', '1', 'true', 'false']).optional() });

/** Mounted at /api/pow. */
export function powRouter(db: DB) {
  const r = Router();

  // POST /api/pow — pow:log. kind must be allowed for the caller's role (422).
  r.post('/', requireAuth, requirePerm('pow:log'), asyncHandler(async (req, res) => {
    const row = await logPow(db, req.user!, logBody.parse(req.body));
    res.status(201).json(row);
  }));

  // GET /api/pow?userId&from&to&status — pow:log or pow:review. Own log, or (reviewers) the users they may review.
  r.get('/', requireAuth, asyncHandler(async (req, res) => {
    const role = req.user!.role;
    if (!canAny(role, ['pow:log', 'pow:review'])) throw new DomainError('forbidden', 'Not allowed');
    res.json(await listPow(db, req.user!, listQuery.parse(req.query), can(role, 'pow:review')));
  }));

  // GET /api/pow/summary?from&to — pow:review. Units per user per kind (default: last 7 days).
  r.get('/summary', requireAuth, requirePerm('pow:review'), asyncHandler(async (req, res) => {
    const { from, to } = resolveRange(rangeQuery.parse(req.query), dhakaDay(), 7);
    res.json({ from, to, rows: await summary(db, { from, to, userIds: await reviewableUserIds(db, req.user!) }) });
  }));

  // GET /api/pow/variance?day | from&to [&all=1] — pow:review. Users below POW_EXPECT (default: today).
  r.get('/variance', requireAuth, requirePerm('pow:review'), asyncHandler(async (req, res) => {
    const q = varianceQuery.parse(req.query);
    res.json(await variance(db, { day: q.day, from: q.from, to: q.to, includeMet: q.all === '1' || q.all === 'true', userIds: await reviewableUserIds(db, req.user!) }));
  }));

  // POST /api/pow/:id/review {decision, note} — pow:review AND the caller's role is in POW_REVIEWER for that user's role.
  r.post('/:id/review', requireAuth, requirePerm('pow:review'), asyncHandler(async (req, res) => {
    const id = z.uuid().parse(req.params.id);
    const b = reviewBody.parse(req.body);
    const out = await reviewPow(db, req.user!, id, b);
    await audit(req, 'pow.review', 'pow_log', id, { decision: b.decision, subject: out.subject.id });
    await onPowReviewed(db, { log: out.log, subject: out.subject, decision: b.decision, note: out.note });
    res.json(out.log);
  }));

  return r;
}
