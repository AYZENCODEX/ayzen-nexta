// server/lib/notifyTriggers.ts — the S25 trigger points. Each one is a single `await` you add AFTER the main write succeeded.
// They never throw: a failed notification is logged and the business action stays done.
import type { DB } from '../../db/types';
import type { Role } from '../../shared/roles';
import { notify, notifyMany, type NotifyPayload } from './notify';
import * as msg from './notifyMessages';

async function safely(what: string, fn: () => Promise<unknown>): Promise<void> {
  try {
    await fn();
  } catch (e) {
    console.error(`[notify] ${what} failed:`, e instanceof Error ? e.message : e);
  }
}
const to = (db: DB, what: string, userId: string, p: NotifyPayload) => safely(what, () => notify(db, userId, p));

// S14 — report review chain. `day` = the report's business day 'YYYY-MM-DD'.
export const onReportManagerApproved = (db: DB, internId: string, day: string) => to(db, 'report.manager_approved', internId, msg.reportApprovedByManager(day));
export const onReportHrReviewed = (db: DB, internId: string, day: string) => to(db, 'report.hr_reviewed', internId, msg.reportReviewedByHr(day));
export const onReportReturned = (db: DB, internId: string, day: string, note?: string | null) => to(db, 'report.returned', internId, msg.reportReturned(day, note));

// S15 — tasks. Skip when the assignee is the actor (self-assigned / claimed from the open pool) or when the task has no assignee.
export const onTaskAssigned = (db: DB, a: { assigneeId: string | null; actorId: string; assigneeRole: Role; title: string }) =>
  a.assigneeId && a.assigneeId !== a.actorId ? to(db, 'task.assigned', a.assigneeId, msg.taskAssigned(a.title, a.assigneeRole)) : Promise.resolve();
export const onTaskApproved = (db: DB, a: { assigneeId: string | null; assigneeRole: Role; title: string }) =>
  a.assigneeId ? to(db, 'task.approved', a.assigneeId, msg.taskApproved(a.title, a.assigneeRole)) : Promise.resolve();
export const onTaskRejected = (db: DB, a: { assigneeId: string | null; assigneeRole: Role; title: string; note?: string | null }) =>
  a.assigneeId ? to(db, 'task.rejected', a.assigneeId, msg.taskRejected(a.title, a.assigneeRole, a.note)) : Promise.resolve();

// S18 — sales
export const onSaleVerified = (db: DB, internId: string, points: number) => to(db, 'sale.verified', internId, msg.saleVerified(points));
export const onSaleRejected = (db: DB, internId: string, note?: string | null) => to(db, 'sale.rejected', internId, msg.saleRejected(note));

// S20 — payroll marked paid: one call with every user that got a salary entry in the run
export const onPayrollPaid = (db: DB, userIds: string[], period: string) => safely('payroll.paid', () => notifyMany(db, userIds, msg.payrollPaid(period)));

// S09 — leads assigned to an intern (manual or auto-assign). Call once per intern with the number of leads just given.
export const onLeadsAssigned = (db: DB, internId: string, count: number) => (count > 0 ? to(db, 'leads.assigned', internId, msg.leadsAssigned(count)) : Promise.resolve());
