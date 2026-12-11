// db/queries/pow.ts — S27. POW log for non-intern roles. No schema change: uses pow_logs (+ users, uploads).
import { and, asc, desc, eq, gte, inArray, lte, ne, sql } from 'drizzle-orm';
import { powLogs, uploads, users } from '../schema';
import { DomainError } from '../errors';
import type { DB } from '../types';
import { dhakaDay, addDays } from '../../shared/time';
import type { Role } from '../../shared/roles';
import {
  POW_EXPECT, checkReviewer, dayError, daysInRange, expectRoles, isPowRole, kindAllowed, rangeError, reviewableRoles,
  type PowKind, type PowRole,
} from '../../shared/pow';
import { inScope, scopeUserIds } from './hierarchy';

export type Actor = { id: string; role: Role };
export type PowReviewDecision = 'reviewed' | 'rejected';

/** Users whose POW `actor` may see/review: role allowed by POW_REVIEWER AND inside the actor's data scope. Never includes the actor. */
export async function reviewableUserIds(db: DB, actor: Actor): Promise<string[]> {
  const roles = reviewableRoles(actor.role);
  if (!roles.length) return [];
  const rows = await db.select({ id: users.id }).from(users).where(and(inArray(users.role, roles), ne(users.id, actor.id)));
  const scope = await scopeUserIds(db, actor);
  return rows.map((r) => r.id).filter((id) => inScope(scope, id));
}

/** Own log. kind must be allowed for the role (422) · day defaults to today (Dhaka), never in the future (422) · proof upload must be yours (422). */
export async function logPow(
  db: DB, user: Actor,
  input: { day?: string; kind: PowKind; title: string; detail?: string | null; units?: number; proofUploadId?: string | null },
  today = dhakaDay(),
) {
  if (!isPowRole(user.role)) throw new DomainError('unprocessable', 'Your role does not keep a POW log');
  if (!kindAllowed(user.role, input.kind)) throw new DomainError('unprocessable', `Kind "${input.kind}" is not allowed for role ${user.role}`);
  const day = input.day ?? today;
  const bad = dayError(day, today);
  if (bad) throw new DomainError('unprocessable', bad);
  const units = input.units ?? 1;
  if (!Number.isInteger(units) || units < 1 || units > 1000) throw new DomainError('unprocessable', 'units must be a whole number between 1 and 1000');
  const title = input.title.trim();
  if (!title) throw new DomainError('unprocessable', 'title is required');
  if (input.proofUploadId) {
    const [up] = await db.select({ id: uploads.id }).from(uploads).where(and(eq(uploads.id, input.proofUploadId), eq(uploads.ownerId, user.id)));
    if (!up) throw new DomainError('unprocessable', 'Proof upload not found');
  }
  const [row] = await db.insert(powLogs).values({
    userId: user.id, day, kind: input.kind, title, detail: input.detail?.trim() || null, units, proofUploadId: input.proofUploadId ?? null,
  }).returning();
  return row!;
}

export interface PowListQuery { userId?: string; from?: string; to?: string; status?: 'logged' | 'reviewed' | 'rejected'; page: number; pageSize: number }
/**
 * Own log (userId = me, or no userId for roles that cannot review) or, for reviewers, the log of the users they may review.
 * A userId outside that set -> 404 (never reveals that the user exists).
 */
export async function listPow(db: DB, actor: Actor, q: PowListQuery, canReview: boolean) {
  let ids: string[];
  if (q.userId) {
    if (q.userId === actor.id) ids = [actor.id];
    else {
      ids = canReview && (await reviewableUserIds(db, actor)).includes(q.userId) ? [q.userId] : [];
      if (!ids.length) throw new DomainError('not_found', 'User not found');
    }
  } else ids = canReview ? await reviewableUserIds(db, actor) : [actor.id];
  const empty = { items: [] as Awaited<ReturnType<typeof page>>, total: 0, page: q.page, pageSize: q.pageSize };
  if (!ids.length) return empty;
  const where = and(
    inArray(powLogs.userId, ids),
    q.from ? gte(powLogs.day, q.from) : undefined,
    q.to ? lte(powLogs.day, q.to) : undefined,
    q.status ? eq(powLogs.status, q.status) : undefined,
  );
  const [c] = await db.select({ n: sql<number>`count(*)::int` }).from(powLogs).where(where);
  return { items: await page(db, where, q), total: c?.n ?? 0, page: q.page, pageSize: q.pageSize };
}
const page = (db: DB, where: ReturnType<typeof and>, q: { page: number; pageSize: number }) =>
  db.select({
    id: powLogs.id, userId: powLogs.userId, username: users.username, role: users.role, day: powLogs.day, kind: powLogs.kind,
    title: powLogs.title, detail: powLogs.detail, units: powLogs.units, proofUploadId: powLogs.proofUploadId,
    status: powLogs.status, reviewedBy: powLogs.reviewedBy, reviewNote: powLogs.reviewNote, createdAt: powLogs.createdAt,
  }).from(powLogs).innerJoin(users, eq(users.id, powLogs.userId)).where(where)
    .orderBy(desc(powLogs.day), desc(powLogs.createdAt), asc(powLogs.id)).limit(q.pageSize).offset((q.page - 1) * q.pageSize);

/**
 * Review one log. Order of checks: unknown id 404 · reviewer role not in POW_REVIEWER[subject role] 403 · own log 403 ·
 * subject outside the reviewer's data scope 404 · already reviewed/rejected 409 · reject without note 422.
 */
export async function reviewPow(db: DB, reviewer: Actor, id: string, input: { decision: PowReviewDecision; note?: string | null }) {
  const note = input.note?.trim() || null;
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT id FROM pow_logs WHERE id = ${id}::uuid FOR UPDATE`);
    const [cur] = await tx
      .select({ log: powLogs, username: users.username, role: users.role })
      .from(powLogs).innerJoin(users, eq(users.id, powLogs.userId)).where(eq(powLogs.id, id));
    if (!cur) throw new DomainError('not_found', 'POW entry not found');
    const subject = { id: cur.log.userId, role: cur.role, username: cur.username };
    const check = checkReviewer(subject, reviewer);
    if (check === 'wrong_role') throw new DomainError('forbidden', 'Your role may not review this person\'s POW');
    if (check === 'own') throw new DomainError('forbidden', 'You cannot review your own POW');
    if (!inScope(await scopeUserIds(tx, reviewer), subject.id)) throw new DomainError('not_found', 'POW entry not found');
    if (cur.log.status !== 'logged') throw new DomainError('conflict', `Already ${cur.log.status}`);
    if (input.decision === 'rejected' && !note) throw new DomainError('unprocessable', 'A note is required when rejecting');
    const [log] = await tx.update(powLogs).set({ status: input.decision, reviewedBy: reviewer.id, reviewNote: note }).where(eq(powLogs.id, id)).returning();
    return { log: log!, subject, note };
  });
}

export interface SummaryRow { userId: string; username: string; role: Role; kind: PowKind; units: number; entries: number }
/** Units and entries per user per kind for from..to (inclusive). Rejected logs are left out. `userIds` is always an explicit list. */
export async function summary(db: DB, a: { from: string; to: string; userIds: string[] }): Promise<SummaryRow[]> {
  if (!a.userIds.length) return [];
  return db.select({
    userId: powLogs.userId, username: users.username, role: users.role, kind: powLogs.kind,
    units: sql<number>`coalesce(sum(${powLogs.units}), 0)::int`, entries: sql<number>`count(*)::int`,
  }).from(powLogs).innerJoin(users, eq(users.id, powLogs.userId))
    .where(and(inArray(powLogs.userId, a.userIds), gte(powLogs.day, a.from), lte(powLogs.day, a.to), ne(powLogs.status, 'rejected')))
    .groupBy(powLogs.userId, users.username, users.role, powLogs.kind)
    .orderBy(asc(users.username), asc(powLogs.kind));
}

/** `day` XOR (`from`+`to`); neither -> the last `defaultDays` days ending today. 422 on a bad or too long range. */
export function resolveRange(q: { day?: string; from?: string; to?: string }, today: string, defaultDays: number) {
  if (q.day && (q.from || q.to)) throw new DomainError('unprocessable', 'Use either day or from+to');
  if (!q.day && !!q.from !== !!q.to) throw new DomainError('unprocessable', 'from and to must be given together');
  const from = q.day ?? q.from ?? addDays(today, -(defaultDays - 1));
  const to = q.day ?? q.to ?? today;
  const bad = rangeError(from, to);
  if (bad) throw new DomainError('unprocessable', bad);
  return { from, to };
}

export interface VarianceRow { userId: string; username: string; role: PowRole; kind: PowKind; expected: number; actual: number; met: boolean; from: string; to: string }
/**
 * Active users of roles that have a POW_EXPECT entry, compared with their (non-rejected) units for the period.
 * expected = perDay x days. Users with no log at all count as 0. Only rows below expectation unless includeMet.
 * `userIds` = 'all' or the subset the caller may see (use reviewableUserIds).
 */
export async function variance(db: DB, a: { day?: string; from?: string; to?: string; userIds: 'all' | string[]; includeMet?: boolean }, today = dhakaDay()): Promise<{ from: string; to: string; items: VarianceRow[] }> {
  const { from, to } = resolveRange(a, today, 1);
  const days = daysInRange(from, to);
  const roles = expectRoles();
  if (a.userIds !== 'all' && !a.userIds.length) return { from, to, items: [] };
  const subjects = await db.select({ id: users.id, username: users.username, role: users.role }).from(users)
    .where(and(inArray(users.role, roles), eq(users.isActive, true), a.userIds === 'all' ? undefined : inArray(users.id, a.userIds)))
    .orderBy(asc(users.username));
  if (!subjects.length) return { from, to, items: [] };
  const sums = await summary(db, { from, to, userIds: subjects.map((s) => s.id) });
  const items: VarianceRow[] = [];
  for (const s of subjects) {
    if (!isPowRole(s.role)) continue;
    for (const [kind, e] of Object.entries(POW_EXPECT[s.role] ?? {}) as [PowKind, { perDay: number }][]) {
      const expected = e.perDay * days;
      const actual = sums.find((r) => r.userId === s.id && r.kind === kind)?.units ?? 0;
      const met = actual >= expected;
      if (!met || a.includeMet) items.push({ userId: s.id, username: s.username, role: s.role, kind, expected, actual, met, from, to });
    }
  }
  return { from, to, items };
}
