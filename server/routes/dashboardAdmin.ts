import { Router } from 'express';
import * as analytics from '../../db/queries/analytics';
import { buildAdminBlocks, type AnalyticsDeps } from '../../db/queries/dashboardAdmin';
import { DomainError } from '../../db/errors';
import type { DB } from '../../db/types';
import { ADMIN_GROUP } from '../../shared/roles';
import { asyncHandler } from '../lib/http';
import { requireAuth } from '../middleware/auth';
import { requirePerm } from '../middleware/rbac';

/** S23 revenue(db,{month}) and funnel(db,{from,to}); their results are passed through to the cards unchanged. */
const defaultDeps: AnalyticsDeps = { revenue: analytics.revenue, funnel: analytics.funnel };

/** Mounted at /api/dashboard/admin. */
export function dashboardAdminRouter(db: DB, deps: AnalyticsDeps = defaultDeps) {
  const r = Router();
  // GET /api/dashboard/admin -> {role, blocks:[{id,title,link,data,error?}]} — only the blocks of the caller's role.
  // analytics:read is the existing perm that covers the admin group (it also covers hr, who has no admin dashboard -> 403).
  r.get('/', requireAuth, requirePerm('analytics:read'), asyncHandler(async (req, res) => {
    if (!ADMIN_GROUP.includes(req.user!.role)) throw new DomainError('forbidden', 'No dashboard for your role');
    res.json(await buildAdminBlocks(db, req.user!, deps));
  }));
  return r;
}
