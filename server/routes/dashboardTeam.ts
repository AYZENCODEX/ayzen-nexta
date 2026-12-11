import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { cmDashboard, createFromTemplate, fileHealthReport, itDashboard, listHealthReports } from '../../db/queries/team';
import { DomainError } from '../../db/errors';
import type { DB } from '../../db/types';
import { HEALTH_APPROVAL_KIND, IT_TEMPLATE_IDS } from '../../shared/community';
import { chainFor } from '../../shared/approvals';
import { ROLE_PORTAL } from '../../shared/roles';
import { audit } from '../lib/audit';
import { onApprovalCreated } from '../lib/approvalNotify';
import { onTaskAssigned } from '../lib/notifyTriggers';
import { asyncHandler } from '../lib/http';
import { requireAuth } from '../middleware/auth';
import { requirePerm } from '../middleware/rbac';

/** The role family of the page: `cm` portal = the CM, `it` portal = CIO / H.T (their data scope then limits what they see). */
const portalIs = (portal: 'cm' | 'it'): RequestHandler => (req, _res, next) =>
  ROLE_PORTAL[req.user!.role] === portal ? next() : next(new DomainError('forbidden', 'Not available for your role'));

const healthBody = z.object({
  sentiment: z.number().int().min(1).max(5),
  badReviews: z.number().int().min(0).max(10_000),
  notes: z.string().trim().max(2000).nullable().optional(),
}).strict();
const templateBody = z.object({ template: z.enum(IT_TEMPLATE_IDS as [string, ...string[]]) }).strict();

/** Mounted at /api/dashboard (next to S21 + S28). */
export function dashboardTeamRouter(db: DB) {
  const r = Router();
  const cm = [requireAuth, requirePerm('pow:log'), portalIs('cm')] as const;
  const it = [requireAuth, requirePerm('task:assign'), portalIs('it')] as const;

  // GET /api/dashboard/cm -> {day, postsToday:{done,expected}, teamTasks, csInterns, healthReports, badReviewReports, approvals}
  r.get('/cm', ...cm, asyncHandler(async (req, res) => { res.json(await cmDashboard(db, req.user!)); }));

  // GET /api/dashboard/cm/health — my community health reports (history for /cm/health)
  r.get('/cm/health', ...cm, asyncHandler(async (req, res) => { res.json({ items: await listHealthReports(db, req.user!, 50) }); }));

  // POST /api/dashboard/cm/health {sentiment 1-5, badReviews, notes?} — POW `report` entry + approval (chain co_president), one transaction
  r.post('/cm/health', requireAuth, requirePerm('pow:log'), requirePerm('approval:create'), portalIs('cm'), asyncHandler(async (req, res) => {
    const b = healthBody.parse(req.body);
    const out = await fileHealthReport(db, req.user!, b);
    await audit(req, 'approval.create', 'approval', out.approval.id, { kind: HEALTH_APPROVAL_KIND, powId: out.pow.id });
    await onApprovalCreated(db, out.approval, out.approval.requester, chainFor(HEALTH_APPROVAL_KIND)[0]!);
    res.status(201).json({ powId: out.pow.id, approvalId: out.approval.id, status: out.approval.status });
  }));

  // GET /api/dashboard/it -> {day, interns, reviewQueue:{tasks,reports}, pow}
  r.get('/it', ...it, asyncHandler(async (req, res) => { res.json(await itDashboard(db, req.user!)); }));

  // POST /api/dashboard/it/tasks {template} — one task per IT intern under me; clicking twice the same day creates nothing new
  r.post('/it/tasks', ...it, asyncHandler(async (req, res) => {
    const b = templateBody.parse(req.body);
    const out = await createFromTemplate(db, req.user!, b.template);
    await audit(req, 'task.create_from_template', 'task', undefined, { template: out.template, created: out.created, skipped: out.skipped });
    await onTasksCreated(db, req.user!, out);
    res.status(201).json({ template: out.template, created: out.created, skipped: out.skipped });
  }));

  return r;
}

async function onTasksCreated(db: DB, actor: { id: string }, out: { title: string; assigneeIds: string[] }) {
  for (const assigneeId of out.assigneeIds) await onTaskAssigned(db, { assigneeId, actorId: actor.id, assigneeRole: 'it_intern', title: out.title });
}
