import { Router, type Response } from 'express';
import { z } from 'zod';
import { DomainError } from '../../db/errors';
import {
  FieldErrors, MAX_CHAT_PROOFS, getOrCreateToday, getOwnReport, listMonth, redActivitiesOfDay, refreshNumbers, submitReport, updateReport,
} from '../../db/queries/reports';
import type { DB } from '../../db/types';
import { DAILY_MSG_TARGET } from '../../shared/dots';
import { dhakaMonth } from '../../shared/time';
import { markReportTasksSubmitted } from '../jobs/dailyTasks';
import { audit } from '../lib/audit';
import { asyncHandler } from '../lib/http';
import { requireAuth } from '../middleware/auth';
import { requirePerm } from '../middleware/rbac';

const emptyToNull = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? null : v);

const putBody = z.strictObject({
  chatProof: z.array(z.uuid()).max(MAX_CHAT_PROOFS).optional(),
  redDotReasons: z.preprocess(emptyToNull, z.string().trim().max(2000).nullable()).optional(),
  engagementDone: z.boolean().optional(),
  postDone: z.boolean().optional(),
  note: z.preprocess(emptyToNull, z.string().trim().max(1000).nullable()).optional(),
});
const monthQuery = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional() });

const reportNotFound = () => new DomainError('not_found', 'Report not found');

/** 422 with `details: { field: message }`, the shape the UI maps onto inputs. */
const sendFieldErrors = (res: Response, e: FieldErrors) =>
  void res.status(422).json({ error: { code: 'unprocessable', message: e.message, details: e.fields } });

/** The intern's own daily report. Every query is pinned to `req.user.id`; foreign ids look missing. */
export function meReportsRouter(db: DB) {
  const r = Router();

  // GET /api/me/reports/today — create today's draft if missing; keep the numbers live while editable
  r.get('/today', requireAuth, requirePerm('report:submit'), asyncHandler(async (req, res) => {
    const created = await getOrCreateToday(db, req.user!.id);
    const report = await refreshNumbers(db, created.id);
    const redActivities = await redActivitiesOfDay(db, req.user!.id, report.day);
    res.json({ report, redActivities, target: DAILY_MSG_TARGET });
  }));

  // GET /api/me/reports?month=YYYY-MM — my history
  r.get('/', requireAuth, requirePerm('report:submit'), asyncHandler(async (req, res) => {
    const { month } = monthQuery.parse(req.query);
    res.json(await listMonth(db, req.user!.id, month ?? dhakaMonth()));
  }));

  // GET /api/me/reports/:id — one of my own reports (same shape as /today; the UI opens older returned reports with it)
  r.get('/:id', requireAuth, requirePerm('report:submit'), asyncHandler(async (req, res) => {
    const id = z.uuid().safeParse(req.params.id);
    if (!id.success) throw reportNotFound();
    const own = await getOwnReport(db, req.user!.id, id.data);
    const report = await refreshNumbers(db, own.id);
    const redActivities = await redActivitiesOfDay(db, req.user!.id, report.day);
    res.json({ report, redActivities, target: DAILY_MSG_TARGET });
  }));

  // PUT /api/me/reports/:id — edit a draft / returned report
  r.put('/:id', requireAuth, requirePerm('report:submit'), asyncHandler(async (req, res) => {
    const id = z.uuid().safeParse(req.params.id);
    if (!id.success) throw reportNotFound();
    const patch = putBody.parse(req.body);
    try {
      res.json({ report: await updateReport(db, req.user!.id, id.data, patch) });
    } catch (e) {
      if (e instanceof FieldErrors) return void sendFieldErrors(res, e);
      throw e;
    }
  }));

  // POST /api/me/reports/:id/submit
  r.post('/:id/submit', requireAuth, requirePerm('report:submit'), asyncHandler(async (req, res) => {
    const id = z.uuid().safeParse(req.params.id);
    if (!id.success) throw reportNotFound();
    try {
      const result = await submitReport(db, req.user!.id, id.data);
      await audit(req, 'report.submit', 'daily_report', id.data, {
        day: result.report.day, msgs: result.report.msgs, redCount: result.report.redCount, isLate: result.isLate,
      });
      // engagement / post marked done -> that day's auto task goes to the manager's review queue
      try { await markReportTasksSubmitted(db, result.report); } catch (e) { console.error('markReportTasksSubmitted failed', e); }
      res.json(result);
    } catch (e) {
      if (e instanceof FieldErrors) return void sendFieldErrors(res, e);
      throw e;
    }
  }));

  return r;
}
