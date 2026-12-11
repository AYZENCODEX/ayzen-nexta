// db/queries/analytics.ts — funnel, leaderboard, revenue-vs-target. Business day = Asia/Dhaka.
// Every function takes an optional `internIds` (already resolved from the caller's scope): undefined = everyone, [] = nobody.
import { sql } from 'drizzle-orm';
import { DomainError } from '../errors';
import { type DB, rowsOf } from '../types';
import type { SalePlan } from '../../shared/dots';

const uuidList = (ids: string[]) => sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `);
const r1 = (n: number) => Math.round(n * 10) / 10;
const r2 = (n: number) => Math.round(n * 100) / 100;
const dhakaDate = (col: ReturnType<typeof sql.raw>) => sql`(${col} AT TIME ZONE 'Asia/Dhaka')::date`;

// ---------- funnel ----------
export const FUNNEL_STAGES = ['messaged', 'replied', 'interested', 'convinced', 'sold'] as const;
export type FunnelStage = (typeof FUNNEL_STAGES)[number];
export interface FunnelStep { stage: FunnelStage; reached: number; pctOfPrev: number | null; pctOfFirst: number | null }

/** Pure: counts per stage (same order as FUNNEL_STAGES) -> steps with % of the previous stage and of the first. */
export function funnelSteps(reached: number[]): FunnelStep[] {
  const first = reached[0] ?? 0;
  return FUNNEL_STAGES.map((stage, i) => {
    const n = reached[i] ?? 0, prev = i === 0 ? null : (reached[i - 1] ?? 0);
    return { stage, reached: n, pctOfPrev: prev === null || prev === 0 ? null : r1((n / prev) * 100), pctOfFirst: i === 0 || first === 0 ? null : r1((n / first) * 100) };
  });
}

/**
 * Distinct leads that REACHED each stage, counted from lead_activities.to_status of activities inside [from, to] (Dhaka days).
 * A lead that jumped straight to `convinced` (the flow allows skipping) also reached replied/interested, so the funnel never grows downwards.
 * Red statuses are not funnel stages (they do not move a lead forward).
 */
export async function funnel(db: DB, input: { from: string; to: string; teamId?: string; internId?: string; internIds?: string[] }) {
  const empty = { from: input.from, to: input.to, stages: funnelSteps([0, 0, 0, 0, 0]) };
  if (input.internIds && !input.internIds.length) return empty;
  const res = await db.execute(sql`
    WITH reach AS (
      SELECT a.lead_id,
        max(CASE a.to_status WHEN 'messaged' THEN 1 WHEN 'replied' THEN 2 WHEN 'interested' THEN 3 WHEN 'convinced' THEN 4 WHEN 'sold' THEN 5 ELSE 0 END) AS lvl
      FROM lead_activities a JOIN users u ON u.id = a.intern_id
      WHERE ${dhakaDate(sql.raw('a.created_at'))} BETWEEN ${input.from}::date AND ${input.to}::date
        ${input.internIds ? sql`AND a.intern_id IN (${uuidList(input.internIds)})` : sql``}
        ${input.internId ? sql`AND a.intern_id = ${input.internId}::uuid` : sql``}
        ${input.teamId ? sql`AND u.team_id = ${input.teamId}::uuid` : sql``}
      GROUP BY a.lead_id
    )
    SELECT count(*) FILTER (WHERE lvl >= 1)::int AS s1, count(*) FILTER (WHERE lvl >= 2)::int AS s2, count(*) FILTER (WHERE lvl >= 3)::int AS s3,
           count(*) FILTER (WHERE lvl >= 4)::int AS s4, count(*) FILTER (WHERE lvl >= 5)::int AS s5
    FROM reach`);
  const row = rowsOf<Record<string, number | string>>(res)[0] ?? {};
  return { from: input.from, to: input.to, stages: funnelSteps([row.s1, row.s2, row.s3, row.s4, row.s5].map((v) => Number(v ?? 0))) };
}

// ---------- leaderboard ----------
export interface LeaderRow {
  rank: number; internId: string; username: string; managerUsername: string | null; teamName: string | null; isActive: boolean;
  dotSum: number; messages: number; sales: number; points: number;
}
/**
 * One row per intern (role `intern`) for [from, to]:
 *  - dotSum   = sum of dot_delta of the intern's lead activities in the window
 *  - messages = first touches (assigned -> messaged), the same event the 30-message outreach task counts
 *  - sales/points = VERIFIED sales whose verified_at falls in the window
 * Sorted by points, then dotSum, then messages, then username. Inactive interns appear only if they have something in the window.
 */
export async function leaderboard(db: DB, input: { from: string; to: string; teamId?: string; internIds?: string[] }): Promise<LeaderRow[]> {
  if (input.internIds && !input.internIds.length) return [];
  const res = await db.execute(sql`
    SELECT u.id AS "internId", u.username, m.username AS "managerUsername", t.name AS "teamName", u.is_active AS "isActive",
      coalesce(act.dot_sum, 0)::int AS "dotSum", coalesce(act.messages, 0)::int AS messages,
      coalesce(s.sales, 0)::int AS sales, coalesce(s.points, 0)::int AS points
    FROM users u
    LEFT JOIN users m ON m.id = u.reports_to_id
    LEFT JOIN teams t ON t.id = u.team_id
    LEFT JOIN (
      SELECT a.intern_id, sum(a.dot_delta) AS dot_sum, count(*) FILTER (WHERE a.from_status = 'assigned' AND a.to_status = 'messaged') AS messages
      FROM lead_activities a
      WHERE ${dhakaDate(sql.raw('a.created_at'))} BETWEEN ${input.from}::date AND ${input.to}::date
      GROUP BY a.intern_id
    ) act ON act.intern_id = u.id
    LEFT JOIN (
      SELECT x.intern_id, count(*) AS sales, sum(x.points) AS points
      FROM sales x
      WHERE x.status = 'verified' AND ${dhakaDate(sql.raw('x.verified_at'))} BETWEEN ${input.from}::date AND ${input.to}::date
      GROUP BY x.intern_id
    ) s ON s.intern_id = u.id
    WHERE u.role = 'intern'
      ${input.internIds ? sql`AND u.id IN (${uuidList(input.internIds)})` : sql``}
      ${input.teamId ? sql`AND u.team_id = ${input.teamId}::uuid` : sql``}
      AND (u.is_active OR act.intern_id IS NOT NULL OR s.intern_id IS NOT NULL)
    ORDER BY coalesce(s.points, 0) DESC, coalesce(act.dot_sum, 0) DESC, coalesce(act.messages, 0) DESC, u.username`);
  return rowsOf<Omit<LeaderRow, 'rank'>>(res).map((r, i) => ({
    rank: i + 1, ...r, dotSum: Number(r.dotSum), messages: Number(r.messages), sales: Number(r.sales), points: Number(r.points),
  }));
}

// ---------- revenue vs target ----------
export interface PlanPrices { '1m': number; '6m': number; '6m_discount': number }
export interface RevenueTargets { mrrUsd: number; arpuUsd: number; monthlyUsersTarget: number }
const pct = (v: number, target: number) => (target > 0 ? r1((v / target) * 100) : null);

/**
 * Pure. Each verified sale = one paying user. `revenueUsd` uses the list price of each plan; `revenueAtDiscountUsd` is the same
 * month if every 6-month sale had been sold at the discounted price (the sales table does not record a discount, so the truth is in between).
 * Percentages are NOT capped at 100 (the UI caps the bar).
 */
export function revenueOf(counts: Record<SalePlan, number>, prices: PlanPrices, targets: RevenueTargets) {
  const users = counts['1m'] + counts['6m'];
  const revenueUsd = r2(counts['1m'] * prices['1m'] + counts['6m'] * prices['6m']);
  const revenueAtDiscountUsd = r2(counts['1m'] * prices['1m'] + counts['6m'] * prices['6m_discount']);
  const arpuUsd = users ? r2(revenueUsd / users) : 0;
  return {
    sales: { '1m': counts['1m'], '6m': counts['6m'] }, users, revenueUsd, revenueAtDiscountUsd, arpuUsd,
    target: targets,
    progress: { revenuePct: pct(revenueUsd, targets.mrrUsd), usersPct: pct(users, targets.monthlyUsersTarget), arpuPct: pct(arpuUsd, targets.arpuUsd) },
  };
}

/** Verified sales whose verified_at is inside the Dhaka month `YYYY-MM`, priced from settings. */
export async function revenue(db: DB, input: { month: string; prices: PlanPrices; targets: RevenueTargets; internIds?: string[] }) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(input.month)) throw new DomainError('bad_request', 'month must be YYYY-MM');
  const counts: Record<SalePlan, number> = { '1m': 0, '6m': 0 };
  if (!input.internIds || input.internIds.length) {
    const res = await db.execute(sql`
      SELECT s.plan, count(*)::int AS n FROM sales s
      WHERE s.status = 'verified' AND to_char(s.verified_at AT TIME ZONE 'Asia/Dhaka', 'YYYY-MM') = ${input.month}
        ${input.internIds ? sql`AND s.intern_id IN (${uuidList(input.internIds)})` : sql``}
      GROUP BY s.plan`);
    for (const r of rowsOf<{ plan: SalePlan; n: number }>(res)) counts[r.plan] = Number(r.n);
  }
  return { month: input.month, ...revenueOf(counts, input.prices, input.targets) };
}
