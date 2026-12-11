import { Router } from 'express';
import { z } from 'zod';
import { DomainError } from '../../db/errors';
import { scopeUserIds } from '../../db/queries/hierarchy';
import { addEntry, createRun, deleteEntry, getRunDetail, listRuns, scalePool, transitionRun, updateEntry } from '../../db/queries/payroll';
import type { DB } from '../../db/types';
import { can } from '../../shared/permissions';
import { POOLS } from '../../shared/roles';
import { audit } from '../lib/audit';
import { asyncHandler } from '../lib/http';
import { notify } from '../lib/notify';
import { pagingQuery } from '../lib/paging';
import { requireAuth } from '../middleware/auth';
import { requirePerm } from '../middleware/rbac';

const emptyToUndef = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);
const createBody = z.strictObject({ period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) });
const entryBody = z.strictObject({
  userId: z.uuid(),
  kind: z.enum(['bonus', 'deduction', 'base']),
  amount: z.number().positive().max(100_000_000), // always positive; a deduction is stored negative
  note: z.preprocess(emptyToUndef, z.string().trim().max(300).optional()),
});
const patchBody = z.strictObject({
  amount: z.number().positive().max(100_000_000).optional(),
  note: z.string().trim().max(300).nullable().optional(),
}).refine((b) => b.amount !== undefined || b.note !== undefined, 'Nothing to change');
const scaleBody = z.strictObject({ pool: z.enum(POOLS), budget: z.number().min(0).max(1_000_000_000) });

const idOf = (v: unknown, what: string) => {
  const p = z.uuid().safeParse(v);
  if (!p.success) throw new DomainError('not_found', `${what} not found`);
  return p.data;
};

/** Payroll runs: HR prepares, President approves, CFO pays. Mounted at /api/payroll. */
export function payrollRouter(db: DB) {
  const r = Router();

  // POST /api/payroll/runs — {period} -> run + entries (409 if it exists)
  r.post('/runs', requireAuth, requirePerm('salary:prepare'), asyncHandler(async (req, res) => {
    const { period } = createBody.parse(req.body);
    const scope = await scopeUserIds(db, req.user!);
    const detail = await createRun(db, { period, preparedBy: req.user!.id, scope });
    await audit(req, 'payroll.create', 'payroll_run', detail.run.id, { period, entries: detail.entries.length, total: detail.totals.total });
    res.status(201).json(detail);
  }));

  // GET /api/payroll/runs
  r.get('/runs', requireAuth, requirePerm('salary:read_all'), asyncHandler(async (req, res) => {
    const q = pagingQuery.parse(req.query);
    res.json(await listRuns(db, q.page, q.pageSize));
  }));

  // GET /api/payroll/runs/:id — + what the caller may do (the UI shows buttons from this)
  r.get('/runs/:id', requireAuth, requirePerm('salary:read_all'), asyncHandler(async (req, res) => {
    const detail = await getRunDetail(db, idOf(req.params.id, 'Run'));
    const role = req.user!.role;
    res.json({ ...detail, permissions: { prepare: can(role, 'salary:prepare'), approve: can(role, 'salary:approve'), pay: can(role, 'salary:pay') } });
  }));

  // POST /api/payroll/runs/:id/entries
  r.post('/runs/:id/entries', requireAuth, requirePerm('salary:prepare'), asyncHandler(async (req, res) => {
    const runId = idOf(req.params.id, 'Run');
    const b = entryBody.parse(req.body);
    const scope = await scopeUserIds(db, req.user!);
    const entry = await addEntry(db, { runId, userId: b.userId, kind: b.kind, amount: b.amount, note: b.note, createdBy: req.user!.id, scope });
    await audit(req, 'payroll.entry_add', 'salary_entry', entry.id, { runId, userId: b.userId, kind: b.kind, amount: entry.amount, note: entry.note });
    res.status(201).json(entry);
  }));

  // PATCH /api/payroll/entries/:id — draft only
  r.patch('/entries/:id', requireAuth, requirePerm('salary:prepare'), asyncHandler(async (req, res) => {
    const entryId = idOf(req.params.id, 'Entry');
    const b = patchBody.parse(req.body);
    const scope = await scopeUserIds(db, req.user!);
    const { before, after } = await updateEntry(db, { entryId, amount: b.amount, note: b.note, scope });
    await audit(req, 'payroll.entry_update', 'salary_entry', entryId, {
      runId: before.runId, userId: before.userId,
      old: { amount: before.amount, note: before.note }, new: { amount: after.amount, note: after.note },
    });
    res.json(after);
  }));

  // DELETE /api/payroll/entries/:id — draft only
  r.delete('/entries/:id', requireAuth, requirePerm('salary:prepare'), asyncHandler(async (req, res) => {
    const entryId = idOf(req.params.id, 'Entry');
    const scope = await scopeUserIds(db, req.user!);
    const old = await deleteEntry(db, { entryId, scope });
    await audit(req, 'payroll.entry_delete', 'salary_entry', entryId, {
      runId: old.runId, userId: old.userId, kind: old.kind, amount: old.amount, note: old.note,
    });
    res.json({ id: entryId, deleted: true });
  }));

  // POST /api/payroll/runs/:id/scale — {pool, budget}
  r.post('/runs/:id/scale', requireAuth, requirePerm('salary:prepare'), asyncHandler(async (req, res) => {
    const runId = idOf(req.params.id, 'Run');
    const b = scaleBody.parse(req.body);
    const scope = await scopeUserIds(db, req.user!);
    const result = await scalePool(db, { runId, pool: b.pool, budget: b.budget, scope });
    await audit(req, 'payroll.scale', 'payroll_run', runId, { ...result });
    res.json(result);
  }));

  // prepare / approve / pay — each from exactly one state, else 409
  const step = (name: 'prepare' | 'approve' | 'pay', to: 'prepared' | 'approved' | 'paid', perm: 'salary:prepare' | 'salary:approve' | 'salary:pay') =>
    r.post(`/runs/:id/${name}`, requireAuth, requirePerm(perm), asyncHandler(async (req, res) => {
      const runId = idOf(req.params.id, 'Run');
      const { run, payees } = await transitionRun(db, { runId, to, actorId: req.user!.id });
      await audit(req, `payroll.${name}`, 'payroll_run', runId, { period: run.period, status: run.status, payees: payees.length });
      for (const p of payees) {
        await notify(db, p.userId, { kind: 'salary.paid', title: 'Salary paid', body: `${run.period}: Tk ${p.total}`, link: '/intern/salary' });
      }
      res.json(await getRunDetail(db, runId));
    }));
  step('prepare', 'prepared', 'salary:prepare');
  step('approve', 'approved', 'salary:approve');
  step('pay', 'paid', 'salary:pay');

  return r;
}
