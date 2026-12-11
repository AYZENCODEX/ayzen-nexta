import { Router, type Request } from 'express';
import { z } from 'zod';
import { funnel, leaderboard, revenue } from '../../db/queries/analytics';
import { resolveInternIds } from '../../db/queries/cases';
import { scopeUserIds } from '../../db/queries/hierarchy';
import type { DB } from '../../db/types';
import { dhakaMonth } from '../../shared/time';
import { asyncHandler } from '../lib/http';
import { day, month, optional, resolveRange } from '../lib/dateQuery';
import { getRegistered } from '../lib/settings';
import { requireAuth } from '../middleware/auth';
import { requirePerm } from '../middleware/rbac';

const rangeQuery = z.object({ from: optional(day), to: optional(day), teamId: optional(z.uuid()), internId: optional(z.uuid()) });
const monthQuery = z.object({ month: optional(month) });

/** Funnel, leaderboard, revenue-vs-target. Mounted at /api/analytics. Everything is limited to the caller's scope (HR sees its own people only). */
export function analyticsRouter(db: DB) {
  const r = Router();
  const perm = [requireAuth, requirePerm('analytics:read')] as const;
  /** undefined = no restriction (scope 'all', no intern filter); otherwise the interns the caller may look at. Out-of-scope internId -> 404. */
  const internsFor = async (user: Request['user'], internId?: string) => {
    const scope = await scopeUserIds(db, user!);
    return scope === 'all' && !internId ? undefined : resolveInternIds(db, scope, internId ? { internId } : {});
  };

  // GET /api/analytics/funnel?from&to&teamId&internId
  r.get('/funnel', ...perm, asyncHandler(async (req, res) => {
    const q = rangeQuery.parse(req.query);
    const internIds = await internsFor(req.user, q.internId);
    res.json(await funnel(db, { ...resolveRange(q), ...(q.teamId ? { teamId: q.teamId } : {}), ...(internIds ? { internIds } : {}) }));
  }));

  // GET /api/analytics/leaderboard?from&to&teamId
  r.get('/leaderboard', ...perm, asyncHandler(async (req, res) => {
    const q = rangeQuery.parse(req.query);
    const internIds = await internsFor(req.user, q.internId);
    const range = resolveRange(q);
    res.json({ ...range, rows: await leaderboard(db, { ...range, ...(q.teamId ? { teamId: q.teamId } : {}), ...(internIds ? { internIds } : {}) }) });
  }));

  // GET /api/analytics/revenue?month=YYYY-MM  (default: current Dhaka month)
  r.get('/revenue', ...perm, asyncHandler(async (req, res) => {
    const q = monthQuery.parse(req.query);
    const [prices, targets, internIds] = await Promise.all([getRegistered(db, 'plan_prices'), getRegistered(db, 'revenue_targets'), internsFor(req.user)]);
    res.json(await revenue(db, { month: q.month ?? dhakaMonth(), prices, targets, ...(internIds ? { internIds } : {}) }));
  }));

  return r;
}
