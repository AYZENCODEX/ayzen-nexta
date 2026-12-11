// db/queries/exports.ts — row sources for the CSV exports. Each export is an async generator of batches (keyset paging by id),
// so a big export never sits in memory. `internIds` = 'all' or the interns the caller may see (resolved from scope by the route).
import { sql } from 'drizzle-orm';
import { type DB, rowsOf } from '../types';
import { computeSalary } from '../../shared/salary';
import { INTERN_ROLES } from '../../shared/roles';

type Ids = 'all' | string[];
const NIL = '00000000-0000-0000-0000-000000000000';
const uuidList = (ids: string[]) => sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `);

async function* paged<T extends { id: string }>(load: (after: string, limit: number) => Promise<T[]>, size = 500): AsyncGenerator<T[]> {
  let after = NIL;
  for (;;) {
    const rows = await load(after, size);
    if (!rows.length) return;
    yield rows;
    if (rows.length < size) return;
    after = rows[rows.length - 1]!.id;
  }
}

// ---------- leads.csv ----------
export const LEAD_COLUMNS: { key: string; header: string }[] = [
  { key: 'phone', header: 'phone' }, { key: 'username', header: 'telegram_username' }, { key: 'source', header: 'source' }, { key: 'batch', header: 'batch' },
  { key: 'status', header: 'status' }, { key: 'dot', header: 'dot' }, { key: 'assignedTo', header: 'intern' }, { key: 'manager', header: 'manager' },
  { key: 'assignedAt', header: 'assigned_at' }, { key: 'lastActivityAt', header: 'last_activity_at' }, { key: 'createdAt', header: 'created_at' },
];

/** Leads assigned to `internIds` (everyone's when 'all', which also includes unassigned leads). Date filters use the Dhaka day of created_at. */
export function leadRows(db: DB, f: { internIds: Ids; status?: string; batchId?: string; from?: string; to?: string }, size = 500) {
  return paged(async (after, limit) => rowsOf<Record<string, unknown> & { id: string }>(await db.execute(sql`
    SELECT l.id, l.phone, l.username, l.source, b.name AS batch, l.status, l.dot, u.username AS "assignedTo", m.username AS manager,
      l.assigned_at AS "assignedAt", l.last_activity_at AS "lastActivityAt", l.created_at AS "createdAt"
    FROM leads l
    LEFT JOIN lead_batches b ON b.id = l.batch_id
    LEFT JOIN users u ON u.id = l.assigned_to
    LEFT JOIN users m ON m.id = u.reports_to_id
    WHERE l.id > ${after}::uuid
      ${f.internIds === 'all' ? sql`` : f.internIds.length ? sql`AND l.assigned_to IN (${uuidList(f.internIds)})` : sql`AND false`}
      ${f.status ? sql`AND l.status = ${f.status}::lead_status` : sql``}
      ${f.batchId ? sql`AND l.batch_id = ${f.batchId}::uuid` : sql``}
      ${f.from ? sql`AND (l.created_at AT TIME ZONE 'Asia/Dhaka')::date >= ${f.from}::date` : sql``}
      ${f.to ? sql`AND (l.created_at AT TIME ZONE 'Asia/Dhaka')::date <= ${f.to}::date` : sql``}
    ORDER BY l.id LIMIT ${limit}`)), size);
}

// ---------- reports.csv ----------
export const REPORT_COLUMNS: { key: string; header: string }[] = [
  { key: 'day', header: 'day' }, { key: 'intern', header: 'intern' }, { key: 'manager', header: 'manager' }, { key: 'msgs', header: 'msgs' },
  { key: 'replies', header: 'replies' }, { key: 'interested', header: 'interested' }, { key: 'convinced', header: 'convinced' }, { key: 'sold', header: 'sold' },
  { key: 'redCount', header: 'red_count' }, { key: 'status', header: 'status' }, { key: 'engagementDone', header: 'engagement_done' }, { key: 'postDone', header: 'post_done' },
  { key: 'redDotReasons', header: 'red_dot_reasons' }, { key: 'note', header: 'note' }, { key: 'submittedAt', header: 'submitted_at' },
  { key: 'managerNote', header: 'manager_note' }, { key: 'hrNote', header: 'hr_note' },
];

/** Daily reports of `internIds` for the Dhaka days [from, to]. */
export function reportRows(db: DB, f: { internIds: Ids; from: string; to: string; status?: string }, size = 500) {
  return paged(async (after, limit) => rowsOf<Record<string, unknown> & { id: string }>(await db.execute(sql`
    SELECT d.id, d.day::text AS day, u.username AS intern, m.username AS manager, d.msgs, d.replies, d.interested, d.convinced, d.sold,
      d.red_count AS "redCount", d.status, d.engagement_done AS "engagementDone", d.post_done AS "postDone",
      d.red_dot_reasons AS "redDotReasons", d.note, d.submitted_at AS "submittedAt", d.manager_note AS "managerNote", d.hr_note AS "hrNote"
    FROM daily_reports d
    JOIN users u ON u.id = d.intern_id
    LEFT JOIN users m ON m.id = u.reports_to_id
    WHERE d.id > ${after}::uuid AND d.day BETWEEN ${f.from}::date AND ${f.to}::date
      ${f.internIds === 'all' ? sql`` : f.internIds.length ? sql`AND d.intern_id IN (${uuidList(f.internIds)})` : sql`AND false`}
      ${f.status ? sql`AND d.status = ${f.status}::report_status` : sql``}
    ORDER BY d.id LIMIT ${limit}`)), size);
}

// ---------- salary.csv ----------
export const SALARY_COLUMNS: { key: string; header: string }[] = [
  { key: 'period', header: 'period' }, { key: 'username', header: 'intern' }, { key: 'pool', header: 'pool' }, { key: 'manager', header: 'manager' },
  { key: 'points', header: 'verified_points' }, { key: 'targetPoints', header: 'target_points' }, { key: 'requirementMet', header: 'requirement_met' },
  { key: 'progressPct', header: 'progress_pct' }, { key: 'base', header: 'base' }, { key: 'pointsPay', header: 'points_pay' }, { key: 'estimatedTotal', header: 'estimated_total' },
  { key: 'entriesTotal', header: 'salary_entries_total' }, { key: 'entryStatus', header: 'salary_entry_status' },
];

/**
 * Salary estimate per intern for the Dhaka month `period` (YYYY-MM): verified points x the pool's rule (default rule when the pool has none),
 * computed with shared/salary `computeSalary` (before pool-budget scaling), next to what payroll has already booked in salary_entries.
 * Interns appear if they are active or have points/entries in the period. Money columns are numbers.
 */
export async function* salaryRows(db: DB, f: { internIds: Ids; period: string; pool?: string }): AsyncGenerator<Record<string, unknown>[]> {
  if (f.internIds !== 'all' && !f.internIds.length) return;
  const roles = sql.join(INTERN_ROLES.map((r) => sql`${r}`), sql`, `);
  const [people, rules, pts, ents] = await Promise.all([
    db.execute(sql`SELECT u.id, u.username, u.pool, u.is_active AS "isActive", m.username AS manager FROM users u LEFT JOIN users m ON m.id = u.reports_to_id
      WHERE u.role::text IN (${roles}) ${f.internIds === 'all' ? sql`` : sql`AND u.id IN (${uuidList(f.internIds)})`} ${f.pool ? sql`AND u.pool = ${f.pool}::pool` : sql``}`),
    db.execute(sql`SELECT pool, target_points AS "targetPoints", point_value::float8 AS "pointValue", base_amount::float8 AS "baseAmount" FROM salary_requirements`),
    db.execute(sql`SELECT s.intern_id AS id, sum(s.points)::int AS points FROM sales s
      WHERE s.status = 'verified' AND to_char(s.verified_at AT TIME ZONE 'Asia/Dhaka', 'YYYY-MM') = ${f.period} GROUP BY s.intern_id`),
    db.execute(sql`SELECT e.user_id AS id, sum(e.amount)::float8 AS total, string_agg(DISTINCT e.status::text, '+' ORDER BY e.status::text) AS statuses
      FROM salary_entries e WHERE e.period = ${f.period} GROUP BY e.user_id`),
  ]);
  const ruleOf = new Map(rowsOf<{ pool: string | null; targetPoints: number; pointValue: number; baseAmount: number }>(rules).map((r) => [r.pool, r]));
  const fallback = { targetPoints: 36, pointValue: 0, baseAmount: 0 };
  const points = new Map(rowsOf<{ id: string; points: number }>(pts).map((r) => [r.id, Number(r.points)]));
  const entries = new Map(rowsOf<{ id: string; total: number; statuses: string }>(ents).map((r) => [r.id, r]));

  const rows = rowsOf<{ id: string; username: string; pool: string | null; isActive: boolean; manager: string | null }>(people)
    .filter((p) => p.isActive || points.has(p.id) || entries.has(p.id))
    .sort((a, b) => a.username.localeCompare(b.username))
    .map((p) => {
      const rule = ruleOf.get(p.pool) ?? ruleOf.get(null) ?? fallback;
      const res = computeSalary({ targetPoints: Number(rule.targetPoints), pointValue: Number(rule.pointValue), baseAmount: Number(rule.baseAmount) }, points.get(p.id) ?? 0);
      const e = entries.get(p.id);
      return {
        id: p.id, period: f.period, username: p.username, pool: p.pool, manager: p.manager,
        points: res.points, targetPoints: res.targetPoints, requirementMet: res.requirementMet, progressPct: res.progressPct,
        base: res.base, pointsPay: res.pointsPay, estimatedTotal: res.total, entriesTotal: e ? Number(e.total) : 0, entryStatus: e?.statuses ?? '',
      };
    });
  if (rows.length) yield rows;
}
