// shared/approvals.ts — approval chains + the pure state machine (used by server, tests and the UI).
import type { Role } from './roles';

export const APPROVAL_CHAINS = {
  campaign: ['co_president', 'president', 'cfo'],
  finance: ['president'],
  custom: ['president'],
  community_health: ['co_president'], // S29: CM's community health report, only the Co-President approves
} as const satisfies Record<string, readonly Role[]>; // role per step, in order
export type ApprovalKind = keyof typeof APPROVAL_CHAINS;
export const APPROVAL_KINDS = Object.keys(APPROVAL_CHAINS) as ApprovalKind[];
export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';
export type Decision = 'approved' | 'rejected';

export const isApprovalKind = (k: string): k is ApprovalKind => Object.prototype.hasOwnProperty.call(APPROVAL_CHAINS, k);
export const chainFor = (kind: ApprovalKind): readonly Role[] => APPROVAL_CHAINS[kind];

/** After a decision on step `step` of a chain with `total` steps. Approve moves on (or finishes), reject ends the flow. */
export function applyDecision(total: number, step: number, decision: Decision): { status: ApprovalStatus; currentStep: number } {
  if (decision === 'rejected') return { status: 'rejected', currentStep: step };
  return step >= total ? { status: 'approved', currentStep: step } : { status: 'pending', currentStep: step + 1 };
}

export type DecideCheck = 'ok' | 'not_pending' | 'wrong_role' | 'own_request';
/** Who may decide: only while pending, only the role of the current step, never the requester (no self-approval). */
export function checkDecide(a: { status: ApprovalStatus; requesterId: string }, stepRole: Role | undefined, user: { id: string; role: Role }): DecideCheck {
  if (a.status !== 'pending') return 'not_pending';
  if (!stepRole || stepRole !== user.role) return 'wrong_role';
  if (a.requesterId === user.id) return 'own_request';
  return 'ok';
}

/** payload.budget, when present, must be a non-negative number (the CFO step signs it). Returns an error text or null. */
export function payloadError(payload: Record<string, unknown>): string | null {
  if ('budget' in payload) {
    const b = payload.budget;
    if (typeof b !== 'number' || !Number.isFinite(b) || b < 0 || b > 1e9) return 'payload.budget must be a number between 0 and 1,000,000,000';
  }
  if (JSON.stringify(payload).length > 10_000) return 'payload is too large';
  return null;
}
