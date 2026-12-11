import { Router } from 'express';
import { z } from 'zod';
import { createCaseReview, greenCases, listCaseReviews, overviewOf, peopleHealth, redDotSummary, resolveInternIds } from '../../db/queries/cases';
import { scopeUserIds } from '../../db/queries/hierarchy';
import type { DB } from '../../db/types';
import { addDays, dhakaDay } from '../../shared/time';
import { audit } from '../lib/audit';
import { asyncHandler } from '../lib/http';
import { pagingQuery } from '../lib/paging';
import { requireAuth } from '../middleware/auth';
import { requirePerm } from '../middleware/rbac';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => {
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(s);
}, 'Not a real date');
const emptyToUndef = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);
const range = z.object({
  from: z.preprocess(emptyToUndef, day.optional()), to: z.preprocess(emptyToUndef, day.optional()),
  internId: z.preprocess(emptyToUndef, z.uuid().optional()), managerId: z.preprocess(emptyToUndef, z.uuid().optional()),
}).transform((q, ctx) => {
  const to = q.to ?? dhakaDay(), from = q.from ?? addDays(to, -29);
  if (from > to) ctx.addIssue({ code: 'custom', message: 'from is after to' });
  if (Date.parse(to) - Date.parse(from) > 366 * 86_400_000) ctx.addIssue({ code: 'custom', message: 'Range is longer than a year' });
  return { ...q, from, to };
});

const text = (max: number) => z.string().trim().min(1).max(max);
const redDetails = z.strictObject({ cause: text(2000), action: text(2000) });
const greenDetails = z.strictObject({ approach: text(2000), messagesSent: z.union([z.number().int().min(0).max(100000), text(200)]), whatTheyBought: text(500) });
const reviewBody = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('red'), internId: z.uuid().optional(), leadId: z.uuid().optional(), periodFrom: day.optional(), periodTo: day.optional(), summary: text(1000), details: redDetails }),
  z.strictObject({ kind: z.literal('green'), internId: z.uuid().optional(), leadId: z.uuid(), periodFrom: day.optional(), periodTo: day.optional(), summary: text(1000), details: greenDetails }),
]).refine((b) => !b.periodFrom || !b.periodTo || b.periodFrom <= b.periodTo, 'periodFrom is after periodTo');
const listQuery = z.object({
  kind: z.preprocess(emptyToUndef, z.enum(['red', 'green']).optional()),
  from: z.preprocess(emptyToUndef, day.optional()), to: z.preprocess(emptyToUndef, day.optional()),
});

/** Case reviews and the HR views behind them. Mounted at /api (the paths below are complete). */
export function casesRouter(db: DB) {
  const r = Router();
  const perm = [requireAuth, requirePerm('case:review')] as const;

  // GET /api/hr/red-dots?from&to&internId&managerId
  r.get('/hr/red-dots', ...perm, asyncHandler(async (req, res) => {
    const q = range.parse(req.query);
    const internIds = await resolveInternIds(db, await scopeUserIds(db, req.user!), q);
    res.json(await redDotSummary(db, { from: q.from, to: q.to, internIds }));
  }));

  // GET /api/hr/people-health — active interns in scope
  r.get('/hr/people-health', ...perm, asyncHandler(async (req, res) => {
    const internIds = await resolveInternIds(db, await scopeUserIds(db, req.user!), { activeOnly: true });
    res.json(await peopleHealth(db, internIds));
  }));

  // GET /api/hr/overview — compliance % + one card per manager (built from the same rows as people-health)
  r.get('/hr/overview', ...perm, asyncHandler(async (req, res) => {
    const internIds = await resolveInternIds(db, await scopeUserIds(db, req.user!), { activeOnly: true });
    res.json(overviewOf(await peopleHealth(db, internIds)));
  }));

  // GET /api/green-cases?from&to&internId
  r.get('/green-cases', ...perm, asyncHandler(async (req, res) => {
    const q = range.parse(req.query);
    const internIds = await resolveInternIds(db, await scopeUserIds(db, req.user!), q);
    res.json(await greenCases(db, { from: q.from, to: q.to, internIds }));
  }));

  // POST /api/case-reviews
  r.post('/case-reviews', ...perm, asyncHandler(async (req, res) => {
    const b = reviewBody.parse(req.body);
    const row = await createCaseReview(db, { ...b, reviewerId: req.user!.id, scope: await scopeUserIds(db, req.user!) });
    await audit(req, 'case.review', 'case_review', row.id, { kind: b.kind, internId: row.internId, leadId: row.leadId });
    res.status(201).json(row);
  }));

  // GET /api/case-reviews?kind&from&to&page&pageSize
  r.get('/case-reviews', ...perm, asyncHandler(async (req, res) => {
    const q = listQuery.parse(req.query);
    const p = pagingQuery.parse(req.query);
    res.json(await listCaseReviews(db, { ...q, scope: await scopeUserIds(db, req.user!), page: p.page, pageSize: p.pageSize }));
  }));

  return r;
}
