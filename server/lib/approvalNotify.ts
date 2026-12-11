// server/lib/approvalNotify.ts — S26 notification side effects. Called AFTER the transaction committed; never throws.
import type { DB } from '../../db/types';
import type { Role } from '../../shared/roles';
import * as m from './approvalMessages';
import { notify, notifyRole } from './notify';

async function safely(what: string, fn: () => Promise<unknown>) {
  try { await fn(); } catch (e) { console.error(`[notify] ${what} failed:`, e instanceof Error ? e.message : e); }
}
export const onApprovalCreated = (db: DB, a: { id: string; title: string }, requester: { id: string; username: string }, firstRole: Role) =>
  safely('approval.waiting', () => notifyRole(db, firstRole, m.approvalWaiting(a, requester.username, firstRole), { exceptUserId: requester.id }));

/** After a decision. `nextRole` = role of the next step when the flow continues, else null. */
export const onApprovalDecided = (db: DB, e: {
  approval: { id: string; title: string }; requester: { id: string; username: string; role: Role }; stepRole: Role;
  decision: 'approved' | 'rejected'; note: string | null; nextRole: Role | null; finished: boolean;
}) => safely('approval.decided', async () => {
  if (e.decision === 'rejected') return notify(db, e.requester.id, m.approvalRejected(e.approval, e.requester.role, e.stepRole, e.note ?? ''));
  if (e.finished) return notify(db, e.requester.id, m.approvalFinished(e.approval, e.requester.role));
  await notify(db, e.requester.id, m.approvalStepApproved(e.approval, e.requester.role, e.stepRole, e.nextRole));
  if (e.nextRole) await notifyRole(db, e.nextRole, m.approvalWaiting(e.approval, e.requester.username, e.nextRole), { exceptUserId: e.requester.id });
});
