// server/lib/notifyMessages.ts — pure builders for the S25 trigger texts (no DB: unit-tested without Postgres).
import { ROLE_PORTAL, type Role } from '../../shared/roles';
import type { NotifyPayload } from './notify';

const portalOf = (role: Role) => ROLE_PORTAL[role];
const withNote = (note?: string | null) => (note && note.trim() ? note.trim() : null);

// ---- S14 reports (always to the intern who wrote the report) ----
export const reportApprovedByManager = (day: string): NotifyPayload => ({
  kind: 'report.manager_approved', title: `Your report for ${day} was approved by your manager`, body: 'It now waits for the HR review.', link: '/intern/reports',
});
export const reportReviewedByHr = (day: string): NotifyPayload => ({
  kind: 'report.hr_reviewed', title: `Your report for ${day} is fully reviewed`, link: '/intern/reports',
});
export const reportReturned = (day: string, note?: string | null): NotifyPayload => ({
  kind: 'report.returned', title: `Your report for ${day} was returned`, body: withNote(note) ?? 'Please fix it and submit again.', link: '/intern/reports',
});

// ---- S15 tasks (to the assignee; link = that role's own portal) ----
export const taskAssigned = (title: string, assigneeRole: Role): NotifyPayload => ({
  kind: 'task.assigned', title: `New task: ${title}`, link: `/${portalOf(assigneeRole)}/tasks`,
});
export const taskApproved = (title: string, assigneeRole: Role): NotifyPayload => ({
  kind: 'task.approved', title: `Task approved: ${title}`, link: `/${portalOf(assigneeRole)}/tasks`,
});
export const taskRejected = (title: string, assigneeRole: Role, note?: string | null): NotifyPayload => ({
  kind: 'task.rejected', title: `Task rejected: ${title}`, body: withNote(note), link: `/${portalOf(assigneeRole)}/tasks`,
});

// ---- S18 sales (to the intern) ----
export const saleVerified = (points: number): NotifyPayload => ({
  kind: 'sale.verified', title: 'Your sale was verified', body: `+${points} point${points === 1 ? '' : 's'}.`, link: '/intern/salary',
});
export const saleRejected = (note?: string | null): NotifyPayload => ({
  kind: 'sale.rejected', title: 'Your sale was rejected', body: withNote(note), link: '/intern/salary',
});

// ---- S20 payroll (to each paid person) ----
export const payrollPaid = (period: string): NotifyPayload => ({
  kind: 'payroll.paid', title: `Your salary for ${period} was paid`, link: '/intern/salary',
});

// ---- S09 lead assignment (to the intern) ----
export const leadsAssigned = (count: number): NotifyPayload => ({
  kind: 'leads.assigned', title: `${count} new lead${count === 1 ? '' : 's'} assigned to you`, link: '/intern/users',
});
