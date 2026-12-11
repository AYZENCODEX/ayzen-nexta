// S21 — intern + manager dashboards. Set-based SQL: one grouped query per metric, never one query per intern.
// Every number comes from the same tables the My Users page / reports / sales page read, so the screens agree.
import { and, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { dailyReports, leads, tasks, users } from '../schema';
import { type DB, rowsOf } from '../types';
import { chainUp, subtreeIds } from './hierarchy';
import { dayStats, pipelineCounts } from './leads';
import { getRule, monthPoints, toSalaryRule, userPool } from './salary';
import { getSetting } from '../../server/lib/settings';
import { DAILY_MSG_TARGET } from '../../shared/dots';
import { INTERN_ROLES } from '../../shared/roles';
import { computeSalary } from '../../shared/salary';
import { addDays, dhakaDay } from '../../shared/time';

// ---------- targets (pure parsing, bad / missing values fall back to the PDF defaults) ----------
export interface ManagerTargets { msgsPerDay: number; daysPerSale: number; salesPerMonth: number }
export const DEFAULT_MANAGER_TARGETS: ManagerTargets = { msgsPerDay: 30, daysPerSale: 3, salesPerMonth: 12 };

const posInt = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : fallback);
/** `daily_msg_target` setting -> positive integer, else 30. */
export const parseMsgTarget = (v: unknown): number => posInt(v, DAILY_MSG_TARGET);
/** `manager_targets` setting -> each field checked on its own. */
export function parseTargets(v: unknown): ManagerTargets {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  return {
    msgsPerDay: posInt(o.msgsPerDay, DEFAULT_MANAGER_TARGETS.msgsPerDay),
    daysPerSale: posInt(o.daysPerSale, DEFAULT_MANAGER_TARGETS.daysPerSale),
    salesPerMonth: posInt(o.salesPerMonth, DEFAULT_MANAGER_TARGETS.salesPerMonth),
  };
}

// ---------- flags (pure, unit-tested) ----------
export type Flag = 'below_msgs' | 'no_sale_3d' | 'no_report';
export type ReportStatus = 'none' | 'draft' | 'submitted' | 'returned' | 'manager_approved' | 'hr_reviewed';
/** A report only counts once it has been submitted (same rule as S14 "missing reports"). */
export const REPORT_IN: readonly ReportStatus[] = ['submitted', 'manager_approved', 'hr_reviewed'];

export function internFlags(i: { msgsToday: number; reportStatus: ReportStatus; salesWindow: number }, t: ManagerTargets): Flag[] {
  const f: Flag[] = [];
  if (i.msgsToday < t.msgsPerDay) f.push('below_msgs');
  if (i.salesWindow === 0) f.push('no_sale_3d');
  if (!REPORT_IN.includes(i.reportStatus)) f.push('no_report');
  return f;
}

const readTargets = async (db: DB) => ({
  msg: parseMsgTarget((await getSetting(db, 'daily_msg_target', DAILY_MSG_TARGET)) as unknown),
  mgr: parseTargets((await getSetting(db, 'manager_targets', DEFAULT_MANAGER_TARGETS)) as unknown),
});
const uuidList = (ids: string[]) => sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `);

// ---------- intern ----------
/** Last 7 Dhaka days (oldest first, zero-filled) of dot change for one intern. */
async function dotWeek(db: DB, internId: string, today: string) {
  const from = addDays(today, -6);
  const res = await db.execute(sql`
    SELECT to_char((created_at AT TIME ZONE 'Asia/Dhaka')::date, 'YYYY-MM-DD') AS day, coalesce(sum(dot_delta), 0)::int AS delta
    FROM lead_activities
    WHERE intern_id = ${internId}::uuid AND (created_at AT TIME ZONE 'Asia/Dhaka')::date BETWEEN ${from}::date AND ${today}::date
    GROUP BY 1`);
  const by = new Map(rowsOf<{ day: string; delta: number }>(res).map((r) => [r.day, Number(r.delta)]));
  return Array.from({ length: 7 }, (_, k) => { const day = addDays(from, k); return { day, delta: by.get(day) ?? 0 }; });
}

export async function internDashboard(db: DB, internId: string, opts: { today?: string } = {}) {
  const today = opts.today ?? dhakaDay();
  const period = today.slice(0, 7);
  const { msg } = await readTargets(db);
  const [me] = await db.select({ teamId: users.teamId }).from(users).where(eq(users.id, internId));
  const pool = await userPool(db, internId);

  const [stats, week, pipeline, chain, rule, points] = await Promise.all([
    dayStats(db, internId, today),
    dotWeek(db, internId, today),
    pipelineCounts(db, internId),
    chainUp(db, internId),
    getRule(db, pool),
    monthPoints(db, internId, period),
  ]);

  // total dot score = sum of the current dots of my leads (the number My Users shows)
  const [{ total } = { total: 0 }] = await db.select({ total: sql<number>`coalesce(sum(${leads.dot}), 0)::int` }).from(leads).where(eq(leads.assignedTo, internId));

  // tasks: open = pool tasks I may still collect · inProgress = mine and not yet handed in · dueToday = those due today (Dhaka)
  const mine = sql`(${tasks.assigneeId} = ${internId}::uuid and ${tasks.status} in ('claimed', 'in_progress', 'rejected'))`;
  const [t] = await db.select({
    inProgress: sql<number>`count(*) filter (where ${mine})::int`,
    dueToday: sql<number>`count(*) filter (where ${mine} and (${tasks.dueAt} at time zone 'Asia/Dhaka')::date = ${today}::date)::int`,
    open: sql<number>`count(*) filter (where ${tasks.status} = 'open' and ${tasks.assigneeId} is null and (${tasks.teamId} is null ${me?.teamId ? sql`or ${tasks.teamId} = ${me.teamId}::uuid` : sql``}))::int`,
  }).from(tasks).where(or(eq(tasks.assigneeId, internId), and(eq(tasks.status, 'open'), isNull(tasks.assigneeId))));

  const [rep] = await db.select({ status: dailyReports.status }).from(dailyReports).where(and(eq(dailyReports.internId, internId), eq(dailyReports.day, today)));
  const salary = computeSalary(toSalaryRule(rule), points);

  return {
    day: today,
    today: { msgs: stats.msgs, target: msg },
    dot: { today: stats.dotDelta, total: Number(total), week },
    pipeline,
    tasks: { open: t?.open ?? 0, inProgress: t?.inProgress ?? 0, dueToday: t?.dueToday ?? 0 },
    reportToday: { status: (rep?.status ?? 'none') as ReportStatus },
    salary: { points, target: salary.targetPoints, progressPct: salary.progressPct },
    chain,
  };
}

// ---------- manager ----------
export async function managerDashboard(db: DB, managerId: string, opts: { today?: string } = {}) {
  const today = opts.today ?? dhakaDay();
  const winFrom = (days: number) => addDays(today, -(days - 1));
  const { mgr } = await readTargets(db);
  const monthFrom = `${today.slice(0, 7)}-01`;

  // my interns = active intern roles in my subtree (a manager sees his own 5, HR / admin see theirs)
  const tree = await subtreeIds(db, managerId);
  const interns = await db.select({ id: users.id, username: users.username }).from(users)
    .where(and(inArray(users.id, tree), ne(users.id, managerId), inArray(users.role, [...INTERN_ROLES] as ('intern' | 'it_intern')[]), eq(users.isActive, true)))
    .orderBy(users.username);
  const ids = interns.map((i) => i.id);
  const empty = { day: today, targets: mgr, interns: [], pool: { unassigned: 0, assignedUnworked: 0 }, pending: { reports: 0, sales: 0, tasks: 0 } };
  if (!ids.length) return empty;
  const list = uuidList(ids);

  const [act, reps, sale, pend, poolRow] = await Promise.all([
    // messages today + dot change over the last 7 days, one pass
    db.execute(sql`
      SELECT intern_id AS id,
        count(*) FILTER (WHERE from_status = 'assigned' AND (created_at AT TIME ZONE 'Asia/Dhaka')::date = ${today}::date)::int AS msgs,
        coalesce(sum(dot_delta) FILTER (WHERE (created_at AT TIME ZONE 'Asia/Dhaka')::date >= ${addDays(today, -6)}::date), 0)::int AS dot_week
      FROM lead_activities
      WHERE intern_id IN (${list}) AND (created_at AT TIME ZONE 'Asia/Dhaka')::date BETWEEN ${addDays(today, -6)}::date AND ${today}::date
      GROUP BY intern_id`),
    db.select({ id: dailyReports.internId, status: dailyReports.status }).from(dailyReports)
      .where(and(inArray(dailyReports.internId, ids), eq(dailyReports.day, today))),
    // sales that are not rejected: inside the "1 per N days" window and inside this Dhaka month
    db.execute(sql`
      SELECT intern_id AS id,
        count(*) FILTER (WHERE (created_at AT TIME ZONE 'Asia/Dhaka')::date >= ${winFrom(mgr.daysPerSale)}::date)::int AS win,
        count(*) FILTER (WHERE (created_at AT TIME ZONE 'Asia/Dhaka')::date >= ${monthFrom}::date)::int AS month
      FROM sales
      WHERE intern_id IN (${list}) AND status <> 'rejected'
        AND (created_at AT TIME ZONE 'Asia/Dhaka')::date BETWEEN LEAST(${winFrom(mgr.daysPerSale)}::date, ${monthFrom}::date) AND ${today}::date
      GROUP BY intern_id`),
    // review queues: reports waiting for the manager, sales waiting for verification, tasks waiting for review
    db.execute(sql`
      SELECT
        (SELECT count(*) FROM daily_reports WHERE status = 'submitted' AND intern_id IN (${list}))::int AS reports,
        (SELECT count(*) FROM sales WHERE status = 'pending' AND intern_id IN (${list}))::int AS sales,
        (SELECT count(*) FROM tasks WHERE status = 'submitted' AND assignee_id IN (${list}))::int AS tasks`),
    // pool card: leads I added that nobody holds / leads my interns hold but never messaged
    db.execute(sql`
      SELECT
        (SELECT count(*) FROM leads WHERE assigned_to IS NULL AND status = 'new' AND added_by IN (${uuidList(tree)}))::int AS unassigned,
        (SELECT count(*) FROM leads WHERE status = 'assigned' AND assigned_to IN (${list}))::int AS unworked`),
  ]);

  const actBy = new Map(rowsOf<{ id: string; msgs: number; dot_week: number }>(act).map((r) => [r.id, r]));
  const repBy = new Map(reps.map((r) => [r.id, r.status as ReportStatus]));
  const saleBy = new Map(rowsOf<{ id: string; win: number; month: number }>(sale).map((r) => [r.id, r]));
  const p = rowsOf<{ reports: number; sales: number; tasks: number }>(pend)[0];
  const pl = rowsOf<{ unassigned: number; unworked: number }>(poolRow)[0];

  return {
    day: today,
    targets: mgr,
    interns: interns.map((i) => {
      const msgsToday = Number(actBy.get(i.id)?.msgs ?? 0);
      const reportStatus = repBy.get(i.id) ?? 'none';
      const sales3d = Number(saleBy.get(i.id)?.win ?? 0);
      return {
        id: i.id, username: i.username, msgsToday, target: mgr.msgsPerDay, reportStatus,
        dotWeek: Number(actBy.get(i.id)?.dot_week ?? 0), sales3d, salesMonth: Number(saleBy.get(i.id)?.month ?? 0),
        flags: internFlags({ msgsToday, reportStatus, salesWindow: sales3d }, mgr),
      };
    }),
    pool: { unassigned: Number(pl?.unassigned ?? 0), assignedUnworked: Number(pl?.unworked ?? 0) },
    pending: { reports: Number(p?.reports ?? 0), sales: Number(p?.sales ?? 0), tasks: Number(p?.tasks ?? 0) },
  };
}
