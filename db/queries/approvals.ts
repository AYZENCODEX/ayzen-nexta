// db/queries/approvals.ts — S26. Generic step-by-step approvals. Every write runs in one transaction that locks the approval row.
import { asc, eq, sql } from 'drizzle-orm';
import { approvals, approvalSteps, users } from '../schema';
import { DomainError } from '../errors';
import { type DB, rowsOf } from '../types';
import { applyDecision, checkDecide, chainFor, payloadError, type ApprovalKind, type Decision } from '../../shared/approvals';
import type { Role } from '../../shared/roles';

export type Actor = { id: string; role: Role };

const lock = (tx: DB, id: string) => tx.execute(sql`SELECT id FROM approvals WHERE id = ${id}::uuid FOR UPDATE`);

/** Approval + its steps (ordered) + requester name/role. 404 when unknown. */
export async function getApproval(db: DB, id: string) {
  const [a] = await db
    .select({ a: approvals, requesterUsername: users.username, requesterRole: users.role })
    .from(approvals).innerJoin(users, eq(users.id, approvals.requesterId)).where(eq(approvals.id, id));
  if (!a) throw new DomainError('not_found', 'Approval not found');
  const steps = await db.select().from(approvalSteps).where(eq(approvalSteps.approvalId, id)).orderBy(asc(approvalSteps.stepNo));
  return { ...a.a, requester: { id: a.a.requesterId, username: a.requesterUsername, role: a.requesterRole }, steps };
}
export type ApprovalFull = Awaited<ReturnType<typeof getApproval>>;

/** requester, a role that has a step in this chain, or someone with approval:read_all (decided by the caller). Else the route answers 404. */
export const canView = (a: ApprovalFull, user: Actor, canReadAll: boolean) =>
  canReadAll || a.requesterId === user.id || a.steps.some((s) => s.role === user.role);

export async function createApproval(db: DB, requester: Actor, input: { kind: ApprovalKind; title: string; body?: string | null; payload?: Record<string, unknown> }) {
  const payload = input.payload ?? {};
  const bad = payloadError(payload);
  if (bad) throw new DomainError('unprocessable', bad);
  const chain = chainFor(input.kind);
  const id = await db.transaction(async (tx) => {
    const [a] = await tx.insert(approvals).values({ kind: input.kind, title: input.title, body: input.body ?? null, payload, requesterId: requester.id }).returning({ id: approvals.id });
    await tx.insert(approvalSteps).values(chain.map((role, i) => ({ approvalId: a!.id, stepNo: i + 1, role })));
    return a!.id;
  });
  return getApproval(db, id);
}

/**
 * Decide the CURRENT step. unknown id 404 · not pending 409 · not the role of the current step 403 · own request 403 · reject without note 422.
 * Returns the fresh approval plus what the notification layer needs.
 */
export async function decide(db: DB, user: Actor, id: string, input: { decision: Decision; note?: string | null }) {
  const note = input.note?.trim() || null;
  if (input.decision === 'rejected' && !note) throw new DomainError('unprocessable', 'A note is required when rejecting');
  const decided = await db.transaction(async (tx) => {
    await lock(tx, id);
    const cur = await getApproval(tx, id);
    const step = cur.steps.find((s) => s.stepNo === cur.currentStep);
    const check = checkDecide(cur, step?.role, user);
    if (check === 'not_pending') throw new DomainError('conflict', `Already ${cur.status}`);
    if (check === 'wrong_role') throw new DomainError('forbidden', 'This step is not for your role');
    if (check === 'own_request') throw new DomainError('forbidden', 'You cannot decide your own request');
    await tx.update(approvalSteps).set({ decision: input.decision, decidedBy: user.id, note, decidedAt: sql`now()` }).where(eq(approvalSteps.id, step!.id));
    const next = applyDecision(cur.steps.length, cur.currentStep, input.decision);
    await tx.update(approvals).set(next).where(eq(approvals.id, id));
    return { stepRole: step!.role, stepNo: step!.stepNo };
  });
  const approval = await getApproval(db, id);
  return {
    approval, stepRole: decided.stepRole, stepNo: decided.stepNo, note,
    nextRole: approval.status === 'pending' ? (approval.steps.find((s) => s.stepNo === approval.currentStep)?.role ?? null) : null,
    finished: approval.status === 'approved',
  };
}

/** Only the requester, only while pending. */
export async function cancel(db: DB, user: Actor, id: string) {
  await db.transaction(async (tx) => {
    await lock(tx, id);
    const cur = await getApproval(tx, id);
    if (cur.requesterId !== user.id) throw new DomainError('forbidden', 'Only the requester can cancel');
    if (cur.status !== 'pending') throw new DomainError('conflict', `Already ${cur.status}`);
    await tx.update(approvals).set({ status: 'cancelled' }).where(eq(approvals.id, id));
  });
  return getApproval(db, id);
}

export type ListScope = 'mine' | 'inbox' | 'all';
/** mine = I asked · inbox = pending and the CURRENT step is my role (not my own request) · all = everything (route checks approval:read_all). */
export async function listApprovals(db: DB, user: Actor, o: { scope: ListScope; status?: string | undefined; page: number; pageSize: number }) {
  const where = sql.join([
    o.scope === 'mine' ? sql`a.requester_id = ${user.id}::uuid` : o.scope === 'inbox'
      ? sql`a.status = 'pending' AND a.requester_id <> ${user.id}::uuid AND EXISTS (SELECT 1 FROM approval_steps s WHERE s.approval_id = a.id AND s.step_no = a.current_step AND s.role = ${user.role}::role)`
      : sql`true`,
    o.status ? sql`a.status = ${o.status}::approval_status` : sql`true`,
  ], sql` AND `);
  const [items, total] = await Promise.all([
    db.execute(sql`
      SELECT a.id, a.kind, a.title, a.status, a.current_step AS "currentStep", a.created_at AS "createdAt",
        (SELECT count(*)::int FROM approval_steps s WHERE s.approval_id = a.id) AS "totalSteps",
        (SELECT s.role FROM approval_steps s WHERE s.approval_id = a.id AND s.step_no = a.current_step) AS "currentRole",
        a.requester_id AS "requesterId", u.username AS "requesterUsername"
      FROM approvals a JOIN users u ON u.id = a.requester_id
      WHERE ${where} ORDER BY a.created_at DESC, a.id DESC LIMIT ${o.pageSize} OFFSET ${(o.page - 1) * o.pageSize}`),
    db.execute(sql`SELECT count(*)::int AS n FROM approvals a WHERE ${where}`),
  ]);
  return { items: rowsOf(items), total: Number(rowsOf<{ n: number }>(total)[0]?.n ?? 0), page: o.page, pageSize: o.pageSize };
}
