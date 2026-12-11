// server/lib/approvalMessages.ts — pure notification texts for S26. Only admin-group users have the /admin/approvals page, so others get no link.
import { ROLE_PORTAL, type Role } from '../../shared/roles';
import type { NotifyPayload } from './notify';

const linkFor = (role: Role, id: string) => (ROLE_PORTAL[role] === 'admin' ? `/admin/approvals?open=${id}` : null);
const label = (role: Role) => role.replace('_', '-');

export const approvalWaiting = (a: { id: string; title: string }, requesterUsername: string, stepRole: Role): NotifyPayload => ({
  kind: 'approval.waiting', title: `Approval needed: ${a.title}`, body: `Requested by ${requesterUsername}.`, link: linkFor(stepRole, a.id),
});
export const approvalStepApproved = (a: { id: string; title: string }, requesterRole: Role, stepRole: Role, nextRole: Role | null): NotifyPayload => ({
  kind: 'approval.step_approved', title: `${a.title}: approved by ${label(stepRole)}`, body: nextRole ? `Now waiting for ${label(nextRole)}.` : null, link: linkFor(requesterRole, a.id),
});
export const approvalFinished = (a: { id: string; title: string }, requesterRole: Role): NotifyPayload => ({
  kind: 'approval.approved', title: `Fully approved: ${a.title}`, link: linkFor(requesterRole, a.id),
});
export const approvalRejected = (a: { id: string; title: string }, requesterRole: Role, stepRole: Role, note: string): NotifyPayload => ({
  kind: 'approval.rejected', title: `Rejected by ${label(stepRole)}: ${a.title}`, body: note, link: linkFor(requesterRole, a.id),
});
