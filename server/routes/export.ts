import { Router, type Request } from 'express';
import { z } from 'zod';
import { DomainError } from '../../db/errors';
import { resolveInternIds } from '../../db/queries/cases';
import { LEAD_COLUMNS, REPORT_COLUMNS, SALARY_COLUMNS, leadRows, reportRows, salaryRows } from '../../db/queries/exports';
import { scopeUserIds } from '../../db/queries/hierarchy';
import type { DB } from '../../db/types';
import { LEAD_STATUSES } from '../../shared/dots';
import { POOLS } from '../../shared/roles';
import { dhakaDay, dhakaMonth } from '../../shared/time';
import { audit } from '../lib/audit';
import { streamCsv } from '../lib/csv';
import { day, month, optional, resolveRange } from '../lib/dateQuery';
import { asyncHandler } from '../lib/http';
import { requireAuth } from '../middleware/auth';
import { requirePerm } from '../middleware/rbac';

const leadsQuery = z.object({ status: optional(z.enum(LEAD_STATUSES)), internId: optional(z.uuid()), batchId: optional(z.uuid()), from: optional(day), to: optional(day) });
const reportsQuery = z.object({
  from: optional(day), to: optional(day), internId: optional(z.uuid()),
  status: optional(z.enum(['draft', 'submitted', 'returned', 'manager_approved', 'hr_reviewed'])),
});
const salaryQuery = z.object({ period: optional(month), pool: optional(z.enum(POOLS)) });

/** CSV downloads, always limited to the caller's scope. Mounted at /api/export. Every download is audited (`export.download`). */
export function exportRouter(db: DB) {
  const r = Router();
  const view = [requireAuth, requirePerm('analytics:read')] as const;
  /** 'all' (scope all, no intern filter) or the intern ids the caller may export. Out-of-scope internId -> 404. */
  const internsFor = async (user: Request['user'], internId?: string): Promise<'all' | string[]> => {
    const scope = await scopeUserIds(db, user!);
    return scope === 'all' && !internId ? 'all' : resolveInternIds(db, scope, internId ? { internId } : {});
  };

  // GET /api/export/leads.csv?status&internId&batchId&from&to
  r.get('/leads.csv', ...view, asyncHandler(async (req, res) => {
    const q = leadsQuery.parse(req.query);
    if (q.from && q.to && q.from > q.to) throw new DomainError('bad_request', 'from is after to');
    const internIds = await internsFor(req.user, q.internId);
    await audit(req, 'export.download', 'export', 'leads', { filters: q });
    await streamCsv(res, { filename: `leads-${dhakaDay()}.csv`, columns: LEAD_COLUMNS, batches: leadRows(db, { internIds, ...(q.status ? { status: q.status } : {}), ...(q.batchId ? { batchId: q.batchId } : {}), ...(q.from ? { from: q.from } : {}), ...(q.to ? { to: q.to } : {}) }) });
  }));

  // GET /api/export/reports.csv?from&to&internId&status   (default: last 30 days)
  r.get('/reports.csv', ...view, asyncHandler(async (req, res) => {
    const q = reportsQuery.parse(req.query);
    const range = resolveRange(q);
    const internIds = await internsFor(req.user, q.internId);
    await audit(req, 'export.download', 'export', 'reports', { filters: { ...q, ...range } });
    await streamCsv(res, { filename: `reports-${range.from}_${range.to}.csv`, columns: REPORT_COLUMNS, batches: reportRows(db, { internIds, ...range, ...(q.status ? { status: q.status } : {}) }) });
  }));

  // GET /api/export/salary.csv?period=YYYY-MM&pool   (salary:read_all)
  r.get('/salary.csv', requireAuth, requirePerm('salary:read_all'), asyncHandler(async (req, res) => {
    const q = salaryQuery.parse(req.query);
    const period = q.period ?? dhakaMonth();
    const internIds = await internsFor(req.user);
    await audit(req, 'export.download', 'export', 'salary', { filters: { period, pool: q.pool ?? null } });
    await streamCsv(res, { filename: `salary-${period}.csv`, columns: SALARY_COLUMNS, batches: salaryRows(db, { internIds, period, ...(q.pool ? { pool: q.pool } : {}) }) });
  }));

  return r;
}
