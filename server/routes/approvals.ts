import { Router } from 'express';
import { z } from 'zod';
import { cancel, canView, createApproval, decide, getApproval, listApprovals } from '../../db/queries/approvals';
import { DomainError } from '../../db/errors';
import type { DB } from '../../db/types';
import { APPROVAL_KINDS, chainFor } from '../../shared/approvals';
import { can } from '../../shared/permissions';
import { audit } from '../lib/audit';
import { onApprovalCreated, onApprovalDecided } from '../lib/approvalNotify';
import { asyncHandler } from '../lib/http';
import { requireAuth } from '../middleware/auth';
import { requirePerm } from '../middleware/rbac';

const id = z.uuid();
const createBody = z.object({
  kind: z.enum(APPROVAL_KINDS as [string, ...string[]]),
  title: z.string().trim().min(1).max(200),
  body: z.string().max(10_000).nullable().optional(),
  payload: z.record(z.string(), z.unknown()).optional(),
}).strict();
const decideBody = z.object({ decision: z.enum(['approved', 'rejected']), note: z.string().max(2000).nullable().optional() }).strict();
const listQuery = z.object({
  scope: z.enum(['mine', 'inbox', 'all']).default('mine'),
  status: z.enum(['pending', 'approved', 'rejected', 'cancelled']).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});

/** Mounted at /api/approvals. */
export function approvalsRouter(db: DB) {
  const r = Router();

  // POST /api/approvals — approval:create. Steps come from APPROVAL_CHAINS[kind]; the first role is notified.
  r.post('/', requireAuth, requirePerm('approval:create'), asyncHandler(async (req, res) => {
    const b = createBody.parse(req.body);
    const a = await createApproval(db, req.user!, { ...b, kind: b.kind as never });
    await audit(req, 'approval.create', 'approval', a.id, { kind: a.kind, title: a.title });
    await onApprovalCreated(db, a, a.requester, chainFor(a.kind as never)[0]!);
    res.status(201).json(a);
  }));

  // GET /api/approvals?scope=mine|inbox|all&status&page&pageSize — `all` needs approval:read_all
  r.get('/', requireAuth, asyncHandler(async (req, res) => {
    const q = listQuery.parse(req.query);
    if (q.scope === 'all' && !can(req.user!.role, 'approval:read_all')) throw new DomainError('forbidden', 'Not allowed to see all approvals');
    res.json(await listApprovals(db, req.user!, q));
  }));

  // GET /api/approvals/:id — requester, a role in the chain, or approval:read_all; others 404
  r.get('/:id', requireAuth, asyncHandler(async (req, res) => {
    const a = await getApproval(db, id.parse(req.params.id));
    if (!canView(a, req.user!, can(req.user!.role, 'approval:read_all'))) throw new DomainError('not_found', 'Approval not found');
    res.json(a);
  }));

  // POST /api/approvals/:id/decide {decision, note} — only the role of the current step
  r.post('/:id/decide', requireAuth, asyncHandler(async (req, res) => {
    const aid = id.parse(req.params.id);
    const b = decideBody.parse(req.body);
    const out = await decide(db, req.user!, aid, b);
    await audit(req, 'approval.decide', 'approval', aid, { decision: b.decision, step: out.stepNo, status: out.approval.status });
    await onApprovalDecided(db, { approval: out.approval, requester: out.approval.requester, stepRole: out.stepRole, decision: b.decision, note: out.note, nextRole: out.nextRole, finished: out.finished });
    res.json(out.approval);
  }));

  // POST /api/approvals/:id/cancel — requester, pending only
  r.post('/:id/cancel', requireAuth, asyncHandler(async (req, res) => {
    const a = await cancel(db, req.user!, id.parse(req.params.id));
    await audit(req, 'approval.cancel', 'approval', a.id, {});
    res.json(a);
  }));

  return r;
}
