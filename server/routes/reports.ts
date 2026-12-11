import { Router } from 'express';
import { z } from 'zod';
import { DomainError } from '../../db/errors';
import {
  REVIEW_STATUSES, activitiesOfReport, getReportDetail, hrReview, listReportsForReview, managerReview, missingReports,
  type ReviewStatus,
} from '../../db/queries/reportReview';
import type { DB } from '../../db/types';
import { dhakaDay } from '../../shared/time';
import { audit } from '../lib/audit';
import { asyncHandler } from '../lib/http';
import { onReportHrReviewed, onReportManagerApproved, onReportReturned } from '../lib/notifyTriggers';
import { pagingQuery } from '../lib/paging';
import { requireAuth } from '../middleware/auth';
import { getScope, requirePerm } from '../middleware/rbac';

const emptyToNull = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? null : v);

/** 'YYYY-MM-DD' that is a real calendar day. */
const dayParam = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => {
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}, 'Invalid date');

const listQuery = pagingQuery.extend({
  status: z.string().optional(), // one status or a comma list, e.g. manager_approved,hr_reviewed
  day: dayParam.optional(),
  internId: z.uuid().optional(),
});
const missingQuery = z.object({ day: dayParam.optional() });

const reviewBody = z.strictObject({
  decision: z.enum(['approve', 'return']),
  note: z.preprocess(emptyToNull, z.string().trim().max(1000).nullable()).optional(),
}).refine((b) => b.decision === 'approve' || !!b.note, { message: 'A note is required when returning a report', path: ['note'] });

function parseStatuses(raw: string | undefined): ReviewStatus[] | undefined {
  if (raw === undefined) return undefined;
  const parts = raw.split(',').map((s) => s.trim()).filter(Boolean);
  const ok = parts.length > 0 && parts.every((s): s is ReviewStatus => (REVIEW_STATUSES as readonly string[]).includes(s));
  if (!ok) throw new DomainError('bad_request', `status must be one of: ${REVIEW_STATUSES.join(', ')}`);
  return parts as ReviewStatus[];
}

const reportId = (raw: unknown) => {
  const id = z.uuid().safeParse(String(raw));
  if (!id.success) throw new DomainError('not_found', 'Report not found');
  return id.data;
};

/** Manager -> HR review chain and the "who did not report" list. All reads are scoped; foreign ids look missing. */
export function reportsRouter(db: DB) {
  const r = Router();

  // GET /api/reports/missing — must stay above /:id
  r.get('/missing', requireAuth, requirePerm('report:missing'), asyncHandler(async (req, res) => {
    const { day } = missingQuery.parse(req.query);
    res.json(await missingReports(db, await getScope(req), day ?? dhakaDay()));
  }));

  // GET /api/reports — review queue
  r.get('/', requireAuth, requirePerm('report:review'), asyncHandler(async (req, res) => {
    const q = listQuery.parse(req.query);
    res.json(await listReportsForReview(db, {
      scope: await getScope(req), statuses: parseStatuses(q.status), day: q.day, internId: q.internId,
      page: q.page, pageSize: q.pageSize,
    }));
  }));

  // GET /api/reports/:id
  r.get('/:id', requireAuth, requirePerm('report:review'), asyncHandler(async (req, res) => {
    res.json(await getReportDetail(db, reportId(req.params.id), await getScope(req)));
  }));

  // GET /api/reports/:id/activities
  r.get('/:id/activities', requireAuth, requirePerm('report:review'), asyncHandler(async (req, res) => {
    res.json(await activitiesOfReport(db, reportId(req.params.id), await getScope(req)));
  }));

  // POST /api/reports/:id/manager-review — submitted -> manager_approved | returned
  r.post('/:id/manager-review', requireAuth, requirePerm('report:review'), asyncHandler(async (req, res) => {
    const id = reportId(req.params.id);
    const body = reviewBody.parse(req.body);
    const report = await managerReview(db, { reportId: id, actorId: req.user!.id, scope: await getScope(req), ...body });
    await audit(req, 'report.manager_review', 'daily_report', id, { decision: body.decision, day: report.day, internId: report.internId });
    if (body.decision === 'return') await onReportReturned(db, report.internId, report.day, returnNote(report));
    else await onReportManagerApproved(db, report.internId, report.day);
    res.json({ report });
  }));

  // POST /api/reports/:id/hr-review — manager_approved -> hr_reviewed | returned
  r.post('/:id/hr-review', requireAuth, requirePerm('report:review_hr'), asyncHandler(async (req, res) => {
    const id = reportId(req.params.id);
    const body = reviewBody.parse(req.body);
    const report = await hrReview(db, { reportId: id, actorId: req.user!.id, scope: await getScope(req), ...body });
    await audit(req, 'report.hr_review', 'daily_report', id, { decision: body.decision, day: report.day, internId: report.internId });
    if (body.decision === 'return') await onReportReturned(db, report.internId, report.day, returnNote(report));
    else await onReportHrReviewed(db, report.internId, report.day);
    res.json({ report });
  }));

  return r;
}

/** Whoever returned the report last wrote the note the intern should read. */
function returnNote(report: { managerNote: string | null; hrNote: string | null; hrAt: Date | null }) {
  return report.hrAt ? report.hrNote : report.managerNote;
}
