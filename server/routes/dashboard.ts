import { Router } from 'express';
import { internDashboard, managerDashboard } from '../../db/queries/dashboard';
import type { DB } from '../../db/types';
import { asyncHandler } from '../lib/http';
import { requireAuth } from '../middleware/auth';
import { requireAnyPerm, requirePerm } from '../middleware/rbac';

/** Dashboards. Mounted at /api/dashboard. Each one is computed for the signed-in user only (no id from the client). */
export function dashboardRouter(db: DB) {
  const r = Router();

  // GET /api/dashboard/intern — "how am I doing today"
  r.get('/intern', requireAuth, requireAnyPerm('lead:work', 'report:submit'), asyncHandler(async (req, res) => {
    res.json(await internDashboard(db, req.user!.id));
  }));

  // GET /api/dashboard/manager — "which of my interns needs attention" (the caller's own subtree)
  r.get('/manager', requireAuth, requirePerm('report:review'), asyncHandler(async (req, res) => {
    res.json(await managerDashboard(db, req.user!.id));
  }));

  return r;
}
