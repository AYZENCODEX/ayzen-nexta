import { Router } from 'express';
import { z } from 'zod';
import type { DB } from '../../db/types';
import { createDailyTasks } from '../jobs/dailyTasks';
import { audit } from '../lib/audit';
import { asyncHandler } from '../lib/http';
import { requireAuth } from '../middleware/auth';
import { requirePerm } from '../middleware/rbac';

const realDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => {
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}, 'Not a real date');
const runBody = z.strictObject({ day: realDay.optional() });

/** Manual / catch-up runs of scheduled jobs. */
export function adminJobsRouter(db: DB) {
  const r = Router();

  // POST /api/admin/jobs/daily-tasks/run — {day?} (default: today in Dhaka). Idempotent.
  r.post('/daily-tasks/run', requireAuth, requirePerm('settings:edit'), asyncHandler(async (req, res) => {
    const { day } = runBody.parse(req.body ?? {});
    const result = await createDailyTasks(db, day);
    await audit(req, 'job.daily_tasks', 'job', undefined, { day: day ?? 'today', ...result });
    res.json(result);
  }));

  return r;
}
