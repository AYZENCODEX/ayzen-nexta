// shared/pow.ts — S27. Proof-of-work (POW) rules for non-intern roles. Pure: used by server AND client.
import { ROLE_PORTAL, type Role } from './roles';
import { addDays } from './time';

export const POW_KINDS = [
  'operation', 'report', 'counseling', 'guide', 'task', 'draft', 'feedback', 'management', 'review', 'post', 'engagement',
] as const;
export type PowKind = (typeof POW_KINDS)[number]; // must stay equal to pow_kind enum in db/schema.ts

export const POW_STATUSES = ['logged', 'reviewed', 'rejected'] as const;
export type PowStatus = (typeof POW_STATUSES)[number];

/** Roles that keep a POW log. Interns (intern, it_intern) and pa do not. */
export const POW_ROLES = ['cm', 'manager', 'hr', 'cmo', 'cfo', 'cro', 'cto', 'president', 'ceo', 'co_president', 'cio', 'ht'] as const;
export type PowRole = (typeof POW_ROLES)[number];
export const isPowRole = (r: string): r is PowRole => (POW_ROLES as readonly string[]).includes(r);

const C_LEVEL_KINDS = ['operation', 'report', 'counseling', 'guide', 'task', 'draft', 'feedback', 'management', 'review'] as const satisfies readonly PowKind[];

export const POW_KINDS_BY_ROLE: Record<PowRole, readonly PowKind[]> = {
  cm: ['post', 'engagement', 'report', 'task'],
  manager: ['management', 'report', 'review'],
  hr: ['management', 'report', 'review', 'counseling'],
  cmo: C_LEVEL_KINDS, cfo: C_LEVEL_KINDS, cro: C_LEVEL_KINDS, cto: C_LEVEL_KINDS, president: C_LEVEL_KINDS,
  ceo: C_LEVEL_KINDS, co_president: C_LEVEL_KINDS, cio: C_LEVEL_KINDS, ht: C_LEVEL_KINDS,
};

/** Hard expectations. CM posts three times a day on all social accounts (PDF). Everyone else: none yet. */
export const POW_EXPECT: Partial<Record<PowRole, Partial<Record<PowKind, { perDay: number }>>>> = {
  cm: { post: { perDay: 3 } },
};

/** subject role -> roles that may review that subject's POW. (Holding `pow:review` is checked separately.) */
export const POW_REVIEWER: Record<PowRole, readonly Role[]> = {
  cm: ['hr', 'co_president'],
  hr: ['co_president'],
  manager: ['hr'],
  cio: ['cto'],
  ht: ['cto', 'cio'],
  cmo: ['president', 'ceo'], cfo: ['president', 'ceo'], cro: ['president', 'ceo'], cto: ['president', 'ceo'],
  co_president: ['president', 'ceo'],
  president: ['ceo'],
  ceo: ['president'],
};

export const allowedKinds = (role: string): readonly PowKind[] => (isPowRole(role) ? POW_KINDS_BY_ROLE[role] : []);
export const kindAllowed = (role: string, kind: string) => (allowedKinds(role) as readonly string[]).includes(kind);
export const canReviewRole = (reviewer: Role, subject: string) => isPowRole(subject) && POW_REVIEWER[subject].includes(reviewer);
/** Subject roles whose POW `reviewer` may review (before data scope is applied). */
export const reviewableRoles = (reviewer: Role): PowRole[] => POW_ROLES.filter((r) => POW_REVIEWER[r].includes(reviewer));
/** Roles that have at least one hard expectation (the only ones variance looks at). */
export const expectRoles = (): PowRole[] => POW_ROLES.filter((r) => POW_EXPECT[r] && Object.keys(POW_EXPECT[r]!).length > 0);

/** Rejected logs do not count towards an expectation or the summary. */
export const countsTowardExpectation = (status: string) => status !== 'rejected';

export const MAX_RANGE_DAYS = 92;
/** Null when `day` is a real calendar day ('YYYY-MM-DD') that is not after `today`. */
export function dayError(day: string, today: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(`${day}T00:00:00Z`)) || addDays(day, 0) !== day) return 'Invalid day';
  if (day > today) return 'Day cannot be in the future';
  return null;
}
/** Inclusive number of days between two 'YYYY-MM-DD' strings. */
export function daysInRange(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}
/** Null when from..to is a valid, ordered range of at most MAX_RANGE_DAYS. */
export function rangeError(from: string, to: string): string | null {
  if (dayError(from, '9999-12-31') || dayError(to, '9999-12-31')) return 'Invalid date range';
  if (from > to) return 'from must not be after to';
  if (daysInRange(from, to) > MAX_RANGE_DAYS) return `Range is limited to ${MAX_RANGE_DAYS} days`;
  return null;
}

export interface ExpectationProgress { kind: PowKind; expected: number; actual: number; ok: boolean }
/** Progress of `role` against POW_EXPECT over `days` days. `logs` must already be limited to that period. */
export function expectationProgress(role: string, logs: readonly { kind: string; units: number; status: string }[], days = 1): ExpectationProgress[] {
  if (!isPowRole(role)) return [];
  const exp = POW_EXPECT[role] ?? {};
  return (Object.entries(exp) as [PowKind, { perDay: number }][]).map(([kind, e]) => {
    const expected = e.perDay * days;
    const actual = logs.filter((l) => l.kind === kind && countsTowardExpectation(l.status)).reduce((s, l) => s + l.units, 0);
    return { kind, expected, actual, ok: actual >= expected };
  });
}

/** Reviewer check that does not need the database. null = allowed so far. */
export function checkReviewer(subject: { id: string; role: string }, reviewer: { id: string; role: Role }): 'wrong_role' | 'own' | null {
  if (!canReviewRole(reviewer.role, subject.role)) return 'wrong_role';
  if (subject.id === reviewer.id) return 'own';
  return null;
}

/** Where a role finds its POW page (null = no page yet; hr/manager can log through the API only). */
export function powPath(role: Role): string | null {
  if (role === 'cm') return '/cm/pow';
  if (ROLE_PORTAL[role] === 'it') return '/it/pow';
  if (ROLE_PORTAL[role] === 'admin') return '/admin/pow';
  return null;
}

/** Human label for a POW kind ("management" -> "Management"). Used by the IT dashboard table. */
export const kindLabel = (k: string): string => k.charAt(0).toUpperCase() + k.slice(1);
