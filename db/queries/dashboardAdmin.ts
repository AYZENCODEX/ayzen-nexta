// db/queries/dashboardAdmin.ts — S28. One small builder per block. No new tables.
// Approvals and POW reuse the S26/S27 queries; revenue and funnel reuse S23 (injected, see AnalyticsDeps).
// Everything else is a count over existing tables with the definition written next to it.
import { sql } from 'drizzle-orm';
import { DomainError } from '../errors';
import { type DB, rowsOf } from '../types';
import { addDays, dhakaDay } from '../../shared/time';
import { BLOCK_META, blocksFor, type BlockId } from '../../shared/dashboardBlocks';
import type { Role } from '../../shared/roles';
import { summary, variance } from './pow';
import { listApprovals } from './approvals';

export type Actor = { id: string; role: Role };
/** S23 functions, passed in so this file does not depend on their exact return shape (data is passed through untouched). */
export interface AnalyticsDeps {
  revenue(db: DB, a: { month: string }): Promise<unknown>;
  funnel(db: DB, a: { from: string; to: string }): Promise<unknown>;
}
type Ctx = { actor: Actor; today: string; deps: AnalyticsDeps };
const one = async <T>(db: DB, q: ReturnType<typeof sql>): Promise<T> => rowsOf<T>(await db.execute(q))[0]!;
const many = async <T>(db: DB, q: ReturnType<typeof sql>): Promise<T[]> => rowsOf<T>(await db.execute(q));
const INTERNS = sql`u.role IN ('intern','it_intern') AND u.is_active`;

/** Last COMPLETE business day (yesterday, Dhaka): today's reports are not due until the cutoff. */
const lastFullDay = (today: string) => addDays(today, -1);

async function reportsFor(db: DB, day: string) {
  const expected = (await one<{ n: number }>(db, sql`SELECT count(*)::int AS n FROM users u WHERE ${INTERNS}`)).n;
  const missing = await many<{ id: string; username: string }>(db, sql`
    SELECT u.id, u.username FROM users u
    WHERE ${INTERNS} AND NOT EXISTS (SELECT 1 FROM daily_reports r WHERE r.intern_id = u.id AND r.day = ${day}::date AND r.status <> 'draft')
    ORDER BY u.username`);
  return { day, expected, submitted: expected - missing.length, missing };
}

const money = (db: DB, cond: ReturnType<typeof sql>) =>
  one<{ total: string }>(db, sql`SELECT round(coalesce(sum(e.amount), 0), 2)::text AS total FROM salary_entries e JOIN payroll_runs r ON r.id = e.run_id WHERE ${cond}`);

const runs = (db: DB, where: ReturnType<typeof sql>, limit = 6) => many<{ id: string; period: string; status: string; total: string; entries: number }>(db, sql`
  SELECT r.id, r.period, r.status::text AS status, round(coalesce(sum(e.amount), 0), 2)::text AS total, count(e.id)::int AS entries
  FROM payroll_runs r LEFT JOIN salary_entries e ON e.run_id = r.id WHERE ${where}
  GROUP BY r.id ORDER BY r.period DESC LIMIT ${limit}`);

const BUILDERS: Record<BlockId, (db: DB, c: Ctx) => Promise<unknown>> = {
  // ---- revenue / funnel: S23, passed through untouched
  revenue: async (db, c) => { const month = c.today.slice(0, 7); return { month, revenue: await c.deps.revenue(db, { month }) }; },
  sales_vs_target: async (db, c) => { const month = c.today.slice(0, 7); return { month, revenue: await c.deps.revenue(db, { month }) }; },
  funnel: async (db, c) => { const from = `${c.today.slice(0, 7)}-01`; return { from, to: c.today, funnel: await c.deps.funnel(db, { from, to: c.today }) }; },

  // ---- approvals: S26 listApprovals (same query as the Approvals page tabs)
  approvals_waiting: (db, c) => listApprovals(db, c.actor, { scope: 'all', status: 'pending', page: 1, pageSize: 5 }),
  approvals_inbox: (db, c) => listApprovals(db, c.actor, { scope: 'inbox', page: 1, pageSize: 5 }),
  my_requests: (db, c) => listApprovals(db, c.actor, { scope: 'mine', page: 1, pageSize: 5 }),

  // ---- POW: S27 variance for today, all users (admin group sees everyone)
  pow_variance_count: async (db, c) => ({ count: (await variance(db, { day: c.today, userIds: 'all' }, c.today)).items.length }),
  pow_variance_list: async (db, c) => {
    const v = await variance(db, { day: c.today, userIds: 'all' }, c.today);
    return { count: v.items.length, items: v.items.slice(0, 10).map((i) => ({ userId: i.userId, username: i.username, kind: i.kind, actual: i.actual, expected: i.expected })) };
  },
  social_pow: async (db, c) => {
    const from = addDays(c.today, -6);
    const cms = await many<{ id: string }>(db, sql`SELECT id FROM users WHERE role = 'cm' AND is_active`);
    const rows = await summary(db, { from, to: c.today, userIds: cms.map((u) => u.id) });
    const sum = (k: string) => rows.filter((r) => r.kind === k).reduce((s, r) => s + r.units, 0);
    return { from, to: c.today, posts: sum('post'), engagement: sum('engagement'), perUser: rows.filter((r) => r.kind === 'post' || r.kind === 'engagement').map((r) => ({ username: r.username, kind: r.kind, units: r.units })) };
  },

  // ---- reports (interns + it_interns, active). A report counts once its status is not 'draft'.
  report_compliance: async (db, c) => {
    const r = await reportsFor(db, lastFullDay(c.today));
    return { day: r.day, expected: r.expected, submitted: r.submitted, pct: r.expected ? Math.round((r.submitted / r.expected) * 1000) / 10 : null };
  },
  missing_reports: async (db, c) => {
    const r = await reportsFor(db, lastFullDay(c.today));
    return { day: r.day, count: r.missing.length, items: r.missing.slice(0, 10) };
  },
  reports_final_review: async (db) => {
    const r = await one<{ n: number; oldest: string | null }>(db, sql`SELECT count(*)::int AS n, min(day)::text AS oldest FROM daily_reports WHERE status = 'manager_approved'`);
    return { count: r.n, oldestDay: r.oldest };
  },
  review_queue: async (db) => {
    const r = await one<{ a: number; b: number; t: number }>(db, sql`SELECT
      (SELECT count(*)::int FROM daily_reports WHERE status = 'submitted') AS a,
      (SELECT count(*)::int FROM daily_reports WHERE status = 'manager_approved') AS b,
      (SELECT count(*)::int FROM tasks WHERE status = 'submitted') AS t`);
    return { reportsAwaitingManager: r.a, reportsAwaitingHr: r.b, tasksAwaitingReview: r.t };
  },

  // ---- sales
  pending_sales: async (db) => {
    const r = await one<{ n: number; p: number }>(db, sql`SELECT count(*)::int AS n, coalesce(sum(points), 0)::int AS p FROM sales WHERE status = 'pending'`);
    return { count: r.n, points: r.p };
  },

  // ---- cases (reason normalised like S22: lower-case, trimmed; day = Dhaka business day)
  red_dot_reasons: async (db, c) => {
    const from = addDays(c.today, -6);
    const items = await many<{ reason: string; count: number }>(db, sql`
      SELECT lower(btrim(red_reason)) AS reason, count(*)::int AS count FROM lead_activities
      WHERE red_reason IS NOT NULL AND btrim(red_reason) <> ''
        AND (created_at AT TIME ZONE 'Asia/Dhaka')::date BETWEEN ${from}::date AND ${c.today}::date
      GROUP BY 1 ORDER BY count DESC, reason LIMIT 5`);
    return { from, to: c.today, items };
  },
  green_cases: async (db, c) => {
    const from = addDays(c.today, -29);
    const r = await one<{ sold: number; todo: number }>(db, sql`
      WITH s AS (SELECT DISTINCT lead_id FROM lead_activities WHERE to_status = 'sold'
                 AND (created_at AT TIME ZONE 'Asia/Dhaka')::date BETWEEN ${from}::date AND ${c.today}::date)
      SELECT count(*)::int AS sold,
             count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM case_reviews cr WHERE cr.kind = 'green' AND cr.lead_id = s.lead_id))::int AS todo FROM s`);
    return { toReview: r.todo, soldTotal: r.sold, from, to: c.today };
  },

  // ---- payroll (run total = sum of its salary_entries; deductions are negative)
  payroll_status: async (db) => ({ run: (await runs(db, sql`true`, 1))[0] ?? null }),
  payroll_to_approve: async (db) => ({ runs: await runs(db, sql`r.status = 'prepared'`, 12) }),
  payroll_runs: async (db) => {
    const by = await many<{ status: string; n: number }>(db, sql`SELECT status::text AS status, count(*)::int AS n FROM payroll_runs GROUP BY status`);
    const byStatus = { draft: 0, prepared: 0, approved: 0, paid: 0 } as Record<string, number>;
    for (const r of by) byStatus[r.status] = r.n;
    return { byStatus, runs: await runs(db, sql`true`, 6) };
  },
  /** Approved by the President, not yet paid by the CFO: entries of runs in status 'approved'. */
  unpaid_total: async (db) => ({ total: (await money(db, sql`r.status = 'approved'`)).total, runs: await runs(db, sql`r.status = 'approved'`, 12) }),

  // ---- season
  season_hires: async (db) => {
    const s = (await many<{ id: string; name: string }>(db, sql`SELECT id, name FROM seasons WHERE is_active ORDER BY created_at DESC LIMIT 1`))[0] ?? null;
    if (!s) return { season: null, hires: 0 };
    const h = await one<{ n: number }>(db, sql`SELECT count(*)::int AS n FROM users u WHERE u.role IN ('intern','it_intern') AND u.season_id = ${s.id}::uuid`);
    return { season: s, hires: h.n };
  },
  season_board: async (db) => ({ season: (await many<{ id: string; name: string; startsOn: string | null; endsOn: string | null }>(db, sql`SELECT id, name, starts_on::text AS "startsOn", ends_on::text AS "endsOn" FROM seasons WHERE is_active ORDER BY created_at DESC LIMIT 1`))[0] ?? null }),

  // ---- cto / pa
  overview: async (db, c) => {
    const r = await one<{ total: number; interns: number; open: number; working: number; submitted: number; reports: number }>(db, sql`SELECT
      (SELECT count(*)::int FROM users WHERE is_active) AS total,
      (SELECT count(*)::int FROM users WHERE is_active AND role IN ('intern','it_intern')) AS interns,
      (SELECT count(*)::int FROM tasks WHERE status = 'open') AS open,
      (SELECT count(*)::int FROM tasks WHERE status IN ('claimed','in_progress')) AS working,
      (SELECT count(*)::int FROM tasks WHERE status = 'submitted') AS submitted,
      (SELECT count(*)::int FROM daily_reports WHERE day = ${c.today}::date AND status <> 'draft') AS reports`);
    return { users: { total: r.total, interns: r.interns, other: r.total - r.interns }, tasks: { open: r.open, inProgress: r.working, submitted: r.submitted }, reportsToday: r.reports };
  },
};

export interface Block { id: BlockId; title: string; link: string | null; data: unknown; error?: string }
/**
 * Blocks of the caller's role, in order. A role without blocks -> 403. A failing block does not break the others:
 * it comes back with data null and an error message.
 */
export async function buildAdminBlocks(db: DB, actor: Actor, deps: AnalyticsDeps, today = dhakaDay()): Promise<{ role: Role; blocks: Block[] }> {
  const ids = blocksFor(actor.role);
  if (!ids.length) throw new DomainError('forbidden', 'No dashboard for your role');
  const blocks = await Promise.all(ids.map(async (id): Promise<Block> => {
    const meta = BLOCK_META[id];
    try {
      return { id, title: meta.title, link: meta.link, data: await BUILDERS[id](db, { actor, today, deps }) };
    } catch (e) {
      console.error(`[dashboard] block ${id} failed:`, e instanceof Error ? e.message : e);
      return { id, title: meta.title, link: meta.link, data: null, error: 'Could not load this block' };
    }
  }));
  return { role: actor.role, blocks };
}
