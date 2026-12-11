import { Router } from 'express';
import { z } from 'zod';
import { DomainError } from '../../db/errors';
import { scopeUserIds } from '../../db/queries/hierarchy';
import {
  createSale, decideSale, listMySales, listSales, mySalesSummary, parseManagerTargets, salesOverview, unloggedSoldLeads,
} from '../../db/queries/sales';
import type { DB } from '../../db/types';
import { SALE_PLANS } from '../../shared/dots';
import { dhakaMonth } from '../../shared/time';
import { audit } from '../lib/audit';
import { asyncHandler } from '../lib/http';
import { onSaleRejected, onSaleVerified } from '../lib/notifyTriggers';
import { pagingQuery } from '../lib/paging';
import { getSetting } from '../lib/settings';
import { requireAuth } from '../middleware/auth';
import { requirePerm } from '../middleware/rbac';

const emptyToUndef = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const status = z.enum(['pending', 'verified', 'rejected']);

const createBody = z.strictObject({
  leadId: z.uuid(),
  plan: z.enum(SALE_PLANS),
  note: z.preprocess(emptyToUndef, z.string().trim().max(500).optional()),
});
const myListQuery = pagingQuery.extend({ status: status.optional(), month: month.optional() });
const summaryQuery = z.object({ month: month.optional() });
const listQuery = pagingQuery.extend({ status: status.optional(), internId: z.uuid().optional() });
const verifyBody = z.strictObject({
  decision: z.enum(['verified', 'rejected']),
  note: z.preprocess(emptyToUndef, z.string().trim().max(500).optional()),
});

/** The intern's own sales. Always pinned to `req.user.id`. Mounted at /api/me/sales. */
export function meSalesRouter(db: DB) {
  const r = Router();

  // POST /api/me/sales — log the plan of a sold lead
  r.post('/', requireAuth, requirePerm('sale:create'), asyncHandler(async (req, res) => {
    const body = createBody.parse(req.body);
    const sale = await createSale(db, { internId: req.user!.id, leadId: body.leadId, plan: body.plan, note: body.note });
    await audit(req, 'sale.create', 'sale', sale.id, { leadId: body.leadId, plan: body.plan, points: sale.points });
    res.status(201).json(sale);
  }));

  // GET /api/me/sales/summary — pending / verified / points strip
  r.get('/summary', requireAuth, requirePerm('sale:create'), asyncHandler(async (req, res) => {
    const q = summaryQuery.parse(req.query);
    res.json(await mySalesSummary(db, req.user!.id, q.month ?? dhakaMonth()));
  }));

  // GET /api/me/sales/unlogged — sold leads with no sale yet ("Log sale" badge)
  r.get('/unlogged', requireAuth, requirePerm('sale:create'), asyncHandler(async (req, res) => {
    res.json({ items: await unloggedSoldLeads(db, req.user!.id) });
  }));

  // GET /api/me/sales
  r.get('/', requireAuth, requirePerm('sale:create'), asyncHandler(async (req, res) => {
    const q = myListQuery.parse(req.query);
    res.json(await listMySales(db, req.user!.id, q));
  }));

  return r;
}

/** Manager / HR / CRO side. Everything is scoped with scopeUserIds(). Mounted at /api/sales. */
export function salesRouter(db: DB) {
  const r = Router();

  // GET /api/sales/overview — per-intern table with red flags (targets from app_settings `manager_targets`)
  r.get('/overview', requireAuth, requirePerm('sale:verify'), asyncHandler(async (req, res) => {
    const scope = await scopeUserIds(db, req.user!);
    const targets = parseManagerTargets(await getSetting<unknown>(db, 'manager_targets', null));
    res.json(await salesOverview(db, scope, targets));
  }));

  // GET /api/sales
  r.get('/', requireAuth, requirePerm('sale:verify'), asyncHandler(async (req, res) => {
    const q = listQuery.parse(req.query);
    const scope = await scopeUserIds(db, req.user!);
    res.json(await listSales(db, scope, q));
  }));

  // POST /api/sales/:id/verify — {decision, note}; reject needs a note
  r.post('/:id/verify', requireAuth, requirePerm('sale:verify'), asyncHandler(async (req, res) => {
    const id = z.uuid().safeParse(req.params.id);
    if (!id.success) throw new DomainError('not_found', 'Sale not found');
    const body = verifyBody.parse(req.body);
    const scope = await scopeUserIds(db, req.user!);
    const sale = await decideSale(db, { saleId: id.data, verifierId: req.user!.id, decision: body.decision, note: body.note, scope });
    await audit(req, 'sale.verify', 'sale', sale.id, {
      decision: body.decision, internId: sale.internId, plan: sale.plan, points: sale.points, note: body.note ?? null,
    });
    if (body.decision === 'verified') await onSaleVerified(db, sale.internId, sale.points);
    else await onSaleRejected(db, sale.internId, body.note);
    res.json(sale);
  }));

  return r;
}
