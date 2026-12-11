import { Router } from 'express';
import { asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { changeLeadStatus } from '../../db/queries/leads';
import { claimForIntern, listMyLeads, mySummary } from '../../db/queries/myLeads';
import { DomainError } from '../../db/errors';
import { leadActivities, leads } from '../../db/schema';
import type { DB } from '../../db/types';
import { LEAD_STATUSES } from '../../shared/dots';
import { bumpDailyOutreach } from '../jobs/dailyTasks';
import { audit } from '../lib/audit';
import { asyncHandler } from '../lib/http';
import { pagingQuery } from '../lib/paging';
import { requireAuth } from '../middleware/auth';
import { requirePerm } from '../middleware/rbac';

const emptyToUndef = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);

const claimBody = z.strictObject({
  count: z.number().int().min(1).max(50),
  batchId: z.uuid().optional(),
  source: z.preprocess(emptyToUndef, z.string().trim().max(80).optional()),
});

const listQuery = pagingQuery.extend({
  status: z.union([z.enum(LEAD_STATUSES), z.literal('red')]).optional(),
  group: z.enum(['batch', 'source', 'none']).default('batch'),
  source: z.string().trim().min(1).max(80).optional(),
  batchId: z.uuid().optional(),
  q: z.string().trim().min(1).max(100).optional(),
});

const statusBody = z.strictObject({
  to: z.enum(LEAD_STATUSES),
  note: z.preprocess(emptyToUndef, z.string().trim().max(500).optional()),
  redReason: z.preprocess(emptyToUndef, z.string().trim().max(200).optional()),
  proofUploadId: z.uuid().optional(),
});

const activityCols = {
  fromStatus: leadActivities.fromStatus,
  toStatus: leadActivities.toStatus,
  dotDelta: leadActivities.dotDelta,
  redReason: leadActivities.redReason,
  note: leadActivities.note,
  createdAt: leadActivities.createdAt,
};

const leadNotFound = () => new DomainError('not_found', 'Lead not found');

/** The intern's own leads. Every query is pinned to `req.user.id`: there is no id from the client to trust. */
export function meLeadsRouter(db: DB) {
  const r = Router();

  // POST /api/me/leads/claim — "Pick users"
  r.post('/claim', requireAuth, requirePerm('lead:claim'), asyncHandler(async (req, res) => {
    const body = claimBody.parse(req.body);
    const claimed = await claimForIntern(db, req.user!.id, body);
    res.json({ claimed });
  }));

  // GET /api/me/leads/summary — must stay above nothing else with a path param
  r.get('/summary', requireAuth, requirePerm('lead:work'), asyncHandler(async (req, res) => {
    res.json(await mySummary(db, req.user!.id));
  }));

  // GET /api/me/leads — my leads, filtered + paged + group counts
  r.get('/', requireAuth, requirePerm('lead:work'), asyncHandler(async (req, res) => {
    const f = listQuery.parse(req.query);
    res.json(await listMyLeads(db, req.user!.id, f));
  }));

  // POST /api/me/leads/:id/status — record what happened with this lead (core enforces the rules)
  r.post('/:id/status', requireAuth, requirePerm('lead:work'), asyncHandler(async (req, res) => {
    const id = z.uuid().safeParse(req.params.id);
    if (!id.success) throw leadNotFound();
    const body = statusBody.parse(req.body);
    const { fromStatus, ...result } = await changeLeadStatus(db, {
      leadId: id.data,
      internId: req.user!.id,
      to: body.to,
      note: body.note,
      redReason: body.redReason,
      proofUploadId: body.proofUploadId,
    });
    await audit(req, 'lead.status', 'lead', id.data, {
      to: body.to, dotDelta: result.dotDelta, redReason: body.redReason ?? null,
    });
    // first touch (assigned -> anything) = +1 on today's auto outreach task; must never fail the status change
    if (fromStatus === 'assigned') {
      try { await bumpDailyOutreach(db, req.user!.id); } catch (e) { console.error('bumpDailyOutreach failed', e); }
    }
    res.json(result);
  }));

  // GET /api/me/leads/:id/activities — this intern's own activity timeline for one lead
  r.get('/:id/activities', requireAuth, requirePerm('lead:work'), asyncHandler(async (req, res) => {
    const id = z.uuid().safeParse(req.params.id);
    if (!id.success) throw leadNotFound();
    const [lead] = await db.select({ assignedTo: leads.assignedTo }).from(leads).where(eq(leads.id, id.data));
    if (!lead || lead.assignedTo !== req.user!.id) throw leadNotFound(); // not yours looks missing, not forbidden
    const rows = await db.select(activityCols).from(leadActivities)
      .where(eq(leadActivities.leadId, id.data)).orderBy(asc(leadActivities.createdAt));
    res.json(rows);
  }));

  return r;
}
