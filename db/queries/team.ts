// db/queries/team.ts — S29. CM + IT dashboards, community health reports, task templates for IT interns.
import { and, eq, inArray, sql } from 'drizzle-orm';
import { dailyReports, taskEvents, tasks, users } from '../schema';
import { DomainError } from '../errors';
import { type DB, rowsOf } from '../types';
import { createApproval } from './approvals';
import { scopeUserIds } from './hierarchy';
import { listPow, logPow, summary } from './pow';
import { listReportsForReview } from './reportReview';
import { HEALTH_APPROVAL_KIND, parseHealthDetail, templateById, type HealthDetail } from '../../shared/community';
import { POW_EXPECT } from '../../shared/pow';
import type { Role } from '../../shared/roles';
import { addDays, dhakaDay } from '../../shared/time';

export type Actor = { id: string; role: Role };
type ReportStatus = 'none' | 'draft' | 'submitted' | 'returned' | 'manager_approved' | 'hr_reviewed';
const uuidList = (ids: string[]) => sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `);

type Person = { id: string; username: string; pool: string | null };
/** Active interns inside `scope`, of the given role (and pools, if any). */
async function people(db: DB, scope: 'all' | string[], role: 'intern' | 'it_intern', pools?: ('community' | 'support')[]): Promise<Person[]> {
  if (scope !== 'all' && !scope.length) return [];
  return db.select({ id: users.id, username: users.username, pool: users.pool }).from(users)
    .where(and(eq(users.role, role), eq(users.isActive, true), pools ? inArray(users.pool, pools) : undefined, scope === 'all' ? undefined : inArray(users.id, scope)))
    .orderBy(users.username);
}
/** per intern: tasks they are working on (claimed / in_progress / rejected) and tasks waiting for review (submitted). */
async function taskLoad(db: DB, ids: string[]) {
  const out = new Map<string, { open: number; submitted: number }>();
  if (!ids.length) return out;
  const rows = await db.select({ id: tasks.assigneeId, status: tasks.status, n: sql<number>`count(*)::int` }).from(tasks).where(inArray(tasks.assigneeId, ids)).groupBy(tasks.assigneeId, tasks.status);
  for (const r of rows) {
    const cur = out.get(r.id!) ?? { open: 0, submitted: 0 };
    if (r.status === 'submitted') cur.submitted += Number(r.n);
    else if (['claimed', 'in_progress', 'rejected'].includes(r.status)) cur.open += Number(r.n);
    out.set(r.id!, cur);
  }
  return out;
}
async function reportStatuses(db: DB, ids: string[], day: string) {
  const out = new Map<string, ReportStatus>();
  if (!ids.length) return out;
  for (const r of await db.select({ id: dailyReports.internId, status: dailyReports.status }).from(dailyReports).where(and(inArray(dailyReports.internId, ids), eq(dailyReports.day, day)))) out.set(r.id, r.status);
  return out;
}
const tally = (rows: { status: string; n: number }[], keys: string[]) => {
  const o: Record<string, number> = Object.fromEntries(keys.map((k) => [k, 0]));
  for (const r of rows) o[r.status] = Number(r.n);
  return o;
};

// ---------- community health ----------
export type HealthReportRow = {
  approvalId: string; status: string; createdAt: string; powId: string | null; day: string | null; decisionNote: string | null;
} & Partial<HealthDetail>;

/** The CM's own community health reports, newest first: the approval + the POW entry it is linked to (payload.powId). */
export async function listHealthReports(db: DB, cm: Actor, limit = 20): Promise<HealthReportRow[]> {
  const rows = rowsOf<{ approvalId: string; status: string; createdAt: Date | string; powId: string | null; day: string | null; detail: string | null; decisionNote: string | null }>(await db.execute(sql`
    SELECT a.id AS "approvalId", a.status::text AS status, a.created_at AS "createdAt", p.id AS "powId", p.day::text AS day, p.detail,
      (SELECT s.note FROM approval_steps s WHERE s.approval_id = a.id AND s.decision IS NOT NULL ORDER BY s.step_no DESC LIMIT 1) AS "decisionNote"
    FROM approvals a LEFT JOIN pow_logs p ON p.id = NULLIF(a.payload->>'powId', '')::uuid
    WHERE a.kind = ${HEALTH_APPROVAL_KIND} AND a.requester_id = ${cm.id}::uuid
    ORDER BY a.created_at DESC, a.id DESC LIMIT ${limit}`));
  return rows.map((r) => ({
    approvalId: r.approvalId, status: r.status, createdAt: new Date(r.createdAt).toISOString(), powId: r.powId, day: r.day, decisionNote: r.decisionNote,
    ...(parseHealthDetail(r.detail) ?? {}),
  }));
}

/** One transaction: the POW entry (kind `report`, detail = JSON) and the approval (kind community_health, chain co_president) linked by payload.powId. */
export async function fileHealthReport(db: DB, cm: Actor, input: { sentiment: number; badReviews: number; notes?: string | null }) {
  const day = dhakaDay();
  const notes = input.notes?.trim() ?? '';
  return db.transaction(async (tx) => {
    const pow = await logPow(tx, cm, { kind: 'report', title: `Community health ${day}`, detail: JSON.stringify({ sentiment: input.sentiment, badReviews: input.badReviews, notes }) });
    const approval = await createApproval(tx, cm, { kind: HEALTH_APPROVAL_KIND, title: `Community health report ${day}`, body: notes || null, payload: { powId: pow.id } });
    return { pow, approval };
  });
}

// ---------- CM dashboard ----------
export async function cmDashboard(db: DB, cm: Actor, opts: { today?: string } = {}) {
  const today = opts.today ?? dhakaDay();
  const scope = await scopeUserIds(db, cm);
  const [pow, cs, healthReports, appr] = await Promise.all([
    listPow(db, { userIds: [cm.id], from: today, to: today }, { page: 1, pageSize: 1 }),
    people(db, scope, 'intern', ['community', 'support']),
    listHealthReports(db, cm, 10),
    db.execute(sql`SELECT status::text AS status, count(*)::int AS n FROM approvals WHERE kind = ${HEALTH_APPROVAL_KIND} AND requester_id = ${cm.id}::uuid GROUP BY status`),
  ]);
  const ids = cs.map((p) => p.id);
  const [load, reps] = await Promise.all([taskLoad(db, ids), reportStatuses(db, ids, today)]);
  const [byStatus, engagement] = ids.length ? await Promise.all([
    db.select({ status: tasks.status, n: sql<number>`count(*)::int` }).from(tasks).where(inArray(tasks.assigneeId, ids)).groupBy(tasks.status),
    db.select({ status: tasks.status, n: sql<number>`count(*)::int` }).from(tasks)
      .where(and(inArray(tasks.assigneeId, ids), eq(tasks.kind, 'engagement'), sql`(${tasks.createdAt} AT TIME ZONE 'Asia/Dhaka')::date = ${today}::date`)).groupBy(tasks.status),
  ]) : [[], []];
  const eng = tally(engagement, ['open', 'claimed', 'in_progress', 'submitted', 'approved', 'rejected']);
  return {
    day: today,
    postsToday: { done: pow.unitsByKind.post ?? 0, expected: POW_EXPECT.cm?.post?.perDay ?? 3 },
    teamTasks: {
      byStatus: tally(byStatus, ['open', 'claimed', 'in_progress', 'submitted', 'approved', 'rejected']),
      engagementToday: { total: Object.values(eng).reduce((t, n) => t + n, 0), submitted: eng.submitted!, approved: eng.approved! },
    },
    csInterns: cs.map((p) => ({ id: p.id, username: p.username, pool: p.pool, tasksOpen: load.get(p.id)?.open ?? 0, tasksSubmitted: load.get(p.id)?.submitted ?? 0, reportStatus: reps.get(p.id) ?? ('none' as ReportStatus) })),
    healthReports,
    badReviewReports: healthReports.filter((h) => (h.badReviews ?? 0) > 0),
    approvals: tally(rowsOf<{ status: string; n: number }>(appr), ['pending', 'approved', 'rejected', 'cancelled']),
  };
}

// ---------- IT dashboard ----------
export async function itDashboard(db: DB, user: Actor, opts: { today?: string } = {}) {
  const today = opts.today ?? dhakaDay();
  const scope = await scopeUserIds(db, user);
  const its = await people(db, scope, 'it_intern');
  const ids = its.map((p) => p.id);
  const [load, reps, queued, reports, pow] = await Promise.all([
    taskLoad(db, ids), reportStatuses(db, ids, today),
    ids.length ? db.select({ id: tasks.id, title: tasks.title, kind: tasks.kind, assignee: users.username, submittedAt: tasks.submittedAt }).from(tasks).innerJoin(users, eq(users.id, tasks.assigneeId))
      .where(and(inArray(tasks.assigneeId, ids), eq(tasks.status, 'submitted'))).orderBy(tasks.submittedAt).limit(20) : [],
    listReportsForReview(db, { scope, statuses: ['submitted'], page: 1, pageSize: 20 }),
    summary(db, { from: addDays(today, -6), to: today, userIds: scope }),
  ]);
  return {
    day: today,
    interns: its.map((p) => ({ id: p.id, username: p.username, tasksOpen: load.get(p.id)?.open ?? 0, tasksSubmitted: load.get(p.id)?.submitted ?? 0, reportStatus: reps.get(p.id) ?? ('none' as ReportStatus) })),
    reviewQueue: {
      tasks: queued.map((t) => ({ id: t.id, title: t.title, kind: t.kind, assignee: t.assignee, submittedAt: t.submittedAt ? new Date(t.submittedAt).toISOString() : null })),
      reports: reports.items.map((r) => ({ id: r.id, day: r.day, internUsername: r.internUsername })),
    },
    pow: { from: addDays(today, -6), to: today, items: pow.items },
  };
}

/**
 * One task per active IT intern under the caller (status claimed, kind custom, creator = caller so the creator reviews it).
 * `auto_key = tpl-<template>:<day>` + the unique (assignee, auto_key) index make a double click harmless: second click creates 0.
 */
export async function createFromTemplate(db: DB, user: Actor, templateId: string, opts: { today?: string } = {}) {
  const tpl = templateById(templateId);
  if (!tpl) throw new DomainError('bad_request', 'Unknown template');
  const today = opts.today ?? dhakaDay();
  const its = await people(db, await scopeUserIds(db, user), 'it_intern');
  if (!its.length) throw new DomainError('unprocessable', 'You have no active IT interns');
  const dueAt = new Date(`${addDays(today, tpl.dueDays)}T23:59:00+06:00`);
  const made = await db.transaction(async (tx) => {
    const out: { id: string; assigneeId: string }[] = [];
    for (const p of its) {
      const [t] = await tx.insert(tasks).values({
        title: tpl.title, description: tpl.description, kind: 'custom', status: 'claimed', createdBy: user.id, assigneeId: p.id,
        target: 1, done: 0, dueAt, claimedAt: new Date(), autoKey: `tpl-${tpl.id}:${today}`,
      }).onConflictDoNothing().returning({ id: tasks.id });
      if (t) {
        await tx.insert(taskEvents).values({ taskId: t.id, actorId: user.id, fromStatus: null, toStatus: 'claimed', note: `created from template: ${tpl.id}` });
        out.push({ id: t.id, assigneeId: p.id });
      }
    }
    return out;
  });
  return { template: tpl.id, title: tpl.title, created: made.length, skipped: its.length - made.length, taskIds: made.map((m) => m.id), assigneeIds: made.map((m) => m.assigneeId) };
}
