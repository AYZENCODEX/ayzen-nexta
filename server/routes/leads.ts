import { Router } from 'express';
import { and, asc, count, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { DomainError } from '../../db/errors';
import { importLeads } from '../../db/queries/leads';
import { inScope } from '../../db/queries/hierarchy';
import {
  assertAssignableInterns, assignLeads, autoAssign, listAssignableInterns, listLeads, poolStats, unassignLeads,
  visibleLeads, type LeadVisibility,
} from '../../db/queries/leadPool';
import { leadActivities, leadBatches, leads, users } from '../../db/schema';
import type { DB } from '../../db/types';
import { LEAD_STATUSES, type LeadStatus } from '../../shared/dots';
import { LeadParseError, parseLeadText } from '../../shared/leadParse';
import { SCOPE } from '../../shared/roles';
import { audit } from '../lib/audit';
import { asyncHandler } from '../lib/http';
import { onLeadsAssigned } from '../lib/notifyTriggers';
import { pagingQuery } from '../lib/paging';
import { requireAuth } from '../middleware/auth';
import { assertInScope, getScope, requireAnyPerm, requirePerm } from '../middleware/rbac';

const emptyToUndef = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);

const importBody = z.strictObject({
  batchName: z.string().trim().min(1, 'Give the batch a name').max(80),
  source: z.preprocess(emptyToUndef, z.string().trim().max(80).optional()),
  text: z.string().max(500_000),
});

const listQuery = pagingQuery.extend({
  status: z.enum(LEAD_STATUSES).optional(),
  source: z.string().trim().min(1).max(80).optional(),
  batchId: z.uuid().optional(),
  assignedTo: z.uuid().optional(),
  unassigned: z.enum(['true', 'false']).transform((v) => v === 'true').optional(),
  q: z.string().trim().min(1).max(100).optional(),
});

const assignBody = z.strictObject({
  leadIds: z.array(z.uuid()).min(1).max(200),
  internId: z.uuid(),
});
const unassignBody = z.strictObject({ leadIds: z.array(z.uuid()).min(1).max(200) });
const autoAssignBody = z.strictObject({
  perIntern: z.number().int().min(1).max(60),
  batchId: z.uuid().optional(),
  source: z.preprocess(emptyToUndef, z.string().trim().max(80).optional()),
  internIds: z.array(z.uuid()).min(1).max(100).optional(),
});

const notFound = () => new DomainError('not_found', 'Batch not found');

const batchCols = {
  id: leadBatches.id,
  name: leadBatches.name,
  source: leadBatches.source,
  addedBy: leadBatches.addedBy,
  addedByUsername: users.username,
  total: leadBatches.total,
  added: leadBatches.added,
  duplicates: leadBatches.duplicates,
  invalid: leadBatches.invalid,
  createdAt: leadBatches.createdAt,
};

export function leadsRouter(db: DB) {
  const r = Router();
  const canSeeBatches = requireAnyPerm('lead:read', 'lead:import');

  /**
   * Whose batches may the caller see? Managers: their own + their subtree (data scope).
   * HR and the admin group: every batch (S08 spec) — so only the 'subtree' scope kind is filtered.
   */
  async function batchScope(req: Parameters<typeof getScope>[0]): Promise<'all' | string[]> {
    return SCOPE[req.user!.role] === 'subtree' ? getScope(req) : 'all';
  }
  const byOwner = (scope: 'all' | string[]) =>
    scope === 'all' ? undefined : scope.length ? inArray(leadBatches.addedBy, scope) : sql`false`;

  // POST /api/leads/import — paste / CSV text -> parse -> dedupe -> store -> summary
  r.post('/import', requireAuth, requirePerm('lead:import'), asyncHandler(async (req, res) => {
    const body = importBody.parse(req.body);
    let parsed: ReturnType<typeof parseLeadText>;
    try {
      parsed = parseLeadText(body.text);
    } catch (e) {
      if (e instanceof LeadParseError) throw new DomainError('unprocessable', e.message);
      throw e;
    }
    if (parsed.rows.length === 0) {
      throw new DomainError('unprocessable', 'No phone numbers or usernames found in the text');
    }
    const result = await importLeads(db, {
      batchName: body.batchName,
      source: body.source,
      addedBy: req.user!.id,
      rows: parsed.rows,
    });
    await audit(req, 'lead.import', 'lead_batch', result.batchId, {
      name: body.batchName, source: body.source ?? null,
      total: result.total, added: result.added, duplicates: result.duplicates, invalid: result.invalid,
    });
    res.status(201).json(result);
  }));

  // GET /api/leads/batches — newest first, paged
  r.get('/batches', requireAuth, canSeeBatches, asyncHandler(async (req, res) => {
    const { page, pageSize } = pagingQuery.parse(req.query);
    const where = byOwner(await batchScope(req));
    const [items, [total]] = await Promise.all([
      db.select(batchCols).from(leadBatches)
        .innerJoin(users, eq(users.id, leadBatches.addedBy))
        .where(where)
        .orderBy(desc(leadBatches.createdAt), desc(leadBatches.id))
        .limit(pageSize).offset((page - 1) * pageSize),
      db.select({ n: count() }).from(leadBatches).where(where),
    ]);
    res.json({ items, total: total?.n ?? 0, page, pageSize });
  }));

  // GET /api/leads/batches/:id — batch + lead counts by status
  r.get('/batches/:id', requireAuth, canSeeBatches, asyncHandler(async (req, res) => {
    const id = z.uuid().safeParse(String(req.params.id));
    if (!id.success) throw notFound();
    const [batch] = await db.select(batchCols).from(leadBatches)
      .innerJoin(users, eq(users.id, leadBatches.addedBy))
      .where(eq(leadBatches.id, id.data));
    if (!batch || !inScope(await batchScope(req), batch.addedBy)) throw notFound(); // out of scope looks missing
    const rows = await db.select({ status: leads.status, n: count() }).from(leads)
      .where(eq(leads.batchId, id.data)).groupBy(leads.status);
    const statusCounts = Object.fromEntries(LEAD_STATUSES.map((s) => [s, 0])) as Record<LeadStatus, number>;
    for (const row of rows) statusCounts[row.status] = row.n;
    res.json({ ...batch, statusCounts });
  }));

  /**
   * Which LEADS may the caller see? Admin group + HR: all. Manager (subtree scope): leads they added
   * themselves OR leads held by someone in their subtree.
   */
  async function leadVisibility(req: Parameters<typeof getScope>[0]): Promise<LeadVisibility> {
    if (SCOPE[req.user!.role] !== 'subtree') return 'all';
    const scope = await getScope(req);
    return scope === 'all' ? 'all' : { actorId: req.user!.id, subtree: scope };
  }

  // GET /api/leads — the pool, filtered + paged
  r.get('/', requireAuth, requirePerm('lead:read'), asyncHandler(async (req, res) => {
    const f = listQuery.parse(req.query);
    res.json(await listLeads(db, f, await leadVisibility(req)));
  }));

  // GET /api/leads/stats — cards + per-intern workload
  r.get('/stats', requireAuth, requirePerm('lead:read'), asyncHandler(async (req, res) => {
    res.json(await poolStats(db, await leadVisibility(req), await getScope(req)));
  }));

  // GET /api/leads/:id/activities — read-only activity timeline (manager/HR view, scope-checked)
  r.get('/:id/activities', requireAuth, requirePerm('lead:read'), asyncHandler(async (req, res) => {
    const id = z.uuid().safeParse(String(req.params.id));
    if (!id.success) throw new DomainError('not_found', 'Lead not found');
    const visible = visibleLeads(await leadVisibility(req));
    const where = visible ? and(eq(leads.id, id.data), visible) : eq(leads.id, id.data);
    const [lead] = await db.select({ id: leads.id }).from(leads).where(where);
    if (!lead) throw new DomainError('not_found', 'Lead not found'); // out of scope looks missing
    const rows = await db.select({
      fromStatus: leadActivities.fromStatus, toStatus: leadActivities.toStatus, dotDelta: leadActivities.dotDelta,
      redReason: leadActivities.redReason, note: leadActivities.note, createdAt: leadActivities.createdAt,
    }).from(leadActivities).where(eq(leadActivities.leadId, id.data)).orderBy(asc(leadActivities.createdAt));
    res.json(rows);
  }));

  // POST /api/leads/assign — hand specific leads to one intern
  r.post('/assign', requireAuth, requirePerm('lead:assign'), asyncHandler(async (req, res) => {
    const body = assignBody.parse(req.body);
    await assertInScope(req, body.internId); // out of scope looks like a missing intern (404)
    await assertAssignableInterns(db, [body.internId]);
    const result = await assignLeads(db, { ...body, visibility: await leadVisibility(req) });
    await audit(req, 'lead.assign', 'user', body.internId, {
      requested: body.leadIds.length, assigned: result.assigned, skipped: result.skipped.length, leadIds: body.leadIds,
    });
    await onLeadsAssigned(db, body.internId, result.assigned);
    res.json(result);
  }));

  // POST /api/leads/unassign — take unworked leads back into the pool
  r.post('/unassign', requireAuth, requirePerm('lead:assign'), asyncHandler(async (req, res) => {
    const body = unassignBody.parse(req.body);
    const result = await unassignLeads(db, body.leadIds, await leadVisibility(req));
    await audit(req, 'lead.unassign', 'lead', undefined, {
      requested: body.leadIds.length, unassigned: result.unassigned, skipped: result.skipped.length, leadIds: body.leadIds,
    });
    res.json(result);
  }));

  // POST /api/leads/auto-assign — top every intern up to N unworked leads
  r.post('/auto-assign', requireAuth, requirePerm('lead:assign'), asyncHandler(async (req, res) => {
    const body = autoAssignBody.parse(req.body);
    let internIds = body.internIds;
    if (internIds) {
      for (const id of internIds) await assertInScope(req, id);
      await assertAssignableInterns(db, internIds);
    } else {
      internIds = (await listAssignableInterns(db, await getScope(req))).map((i) => i.id);
      if (internIds.length === 0) throw new DomainError('unprocessable', 'There are no active interns to give leads to');
    }
    const given = await autoAssign(db, {
      internIds, perIntern: body.perIntern, batchId: body.batchId, source: body.source,
      visibility: await leadVisibility(req),
    });
    await audit(req, 'lead.auto_assign', 'lead_pool', undefined, {
      perIntern: body.perIntern, batchId: body.batchId ?? null, source: body.source ?? null,
      given: given.map((g) => ({ internId: g.internId, given: g.given })),
    });
    for (const g of given) await onLeadsAssigned(db, g.internId, g.given);
    res.json(given);
  }));

  return r;
}
