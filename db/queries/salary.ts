// S19 — salary rules, month points, history. The formula itself lives ONLY in shared/salary.ts (computeSalary).
import { and, asc, desc, eq, gte, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { payrollRuns, salaryEntries, salaryRequirements, users } from '../schema';
import type { DB } from '../types';
import { pointsForUsers } from './sales';
import { INTERN_ROLES, type Pool } from '../../shared/roles';
import type { SalaryRule } from '../../shared/salary';
import { dhakaMonth } from '../../shared/time';

type Scope = 'all' | string[];

export interface RuleRow { pool: Pool | null; targetPoints: number; pointValue: string; baseAmount: string; poolBudget: string | null }
export interface RuleInput { targetPoints: number; pointValue: number; baseAmount: number; poolBudget?: number | null }

const money = (n: number) => (Math.round(n * 100) / 100).toFixed(2);
const toRow = (r: typeof salaryRequirements.$inferSelect): RuleRow => ({
  pool: r.pool, targetPoints: r.targetPoints, pointValue: r.pointValue, baseAmount: r.baseAmount, poolBudget: r.poolBudget,
});
/** Plain numbers for computeSalary. */
export const toSalaryRule = (r: RuleRow): SalaryRule => ({
  targetPoints: r.targetPoints, pointValue: Number(r.pointValue), baseAmount: Number(r.baseAmount),
});

// ---------- period helpers (pure) ----------
/** 'YYYY-MM' shifted by n months (n may be negative). */
export function shiftPeriod(period: string, n: number): string {
  const [y, m] = period.split('-').map(Number) as [number, number];
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
}
/** First and last Dhaka day ('YYYY-MM-DD') of a 'YYYY-MM' period. */
export function periodDays(period: string): { from: string; to: string } {
  const [y, m] = period.split('-').map(Number) as [number, number];
  return { from: `${period}-01`, to: `${period}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}` };
}

// ---------- rules ----------
/** The default row (pool IS NULL). Created with target 36 / value 0 / base 0 when missing. The unique index does not
 *  catch two NULL pools, so creation runs under an advisory lock. */
async function defaultRow(tx: DB): Promise<typeof salaryRequirements.$inferSelect> {
  const find = async () => (await tx.select().from(salaryRequirements).where(isNull(salaryRequirements.pool)).limit(1))[0];
  const hit = await find();
  if (hit) return hit;
  return tx.transaction(async (t) => {
    await t.execute(sql`select pg_advisory_xact_lock(hashtext('salary_rule:default'))`);
    const again = (await t.select().from(salaryRequirements).where(isNull(salaryRequirements.pool)).limit(1))[0];
    if (again) return again;
    const [row] = await t.insert(salaryRequirements).values({ pool: null, targetPoints: 36, pointValue: '0.00', baseAmount: '0.00' }).returning();
    return row!;
  });
}

/** Rule for a pool: the pool's own row, else the default row (created if missing). */
export async function getRule(db: DB, pool: Pool | null): Promise<RuleRow> {
  if (pool) {
    const [own] = await db.select().from(salaryRequirements).where(eq(salaryRequirements.pool, pool));
    if (own) return toRow(own);
  }
  return toRow(await defaultRow(db));
}

/** Pure: pick the rule for a pool out of a list (own row, else the default). */
export function pickRule(rules: RuleRow[], pool: Pool | null): RuleRow {
  return (pool && rules.find((r) => r.pool === pool)) || rules.find((r) => r.pool === null) || { pool: null, targetPoints: 36, pointValue: '0.00', baseAmount: '0.00', poolBudget: null };
}

/** Default row first, then one row per pool that has its own rule. */
export async function listRules(db: DB): Promise<RuleRow[]> {
  const def = await defaultRow(db);
  const rows = await db.select().from(salaryRequirements).where(sql`${salaryRequirements.pool} is not null`).orderBy(asc(salaryRequirements.pool));
  return [toRow(def), ...rows.map(toRow)];
}

/** Create or replace the rule of a pool (null = default). Returns the row before (null if new) and after. */
export async function upsertRule(db: DB, pool: Pool | null, rule: RuleInput): Promise<{ before: RuleRow | null; after: RuleRow }> {
  const values = {
    targetPoints: Math.max(1, Math.floor(rule.targetPoints)), pointValue: money(Math.max(0, rule.pointValue)),
    baseAmount: money(Math.max(0, rule.baseAmount)), poolBudget: rule.poolBudget == null ? null : money(Math.max(0, rule.poolBudget)),
  };
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`salary_rule:${pool ?? 'default'}`}))`);
    const where = pool ? eq(salaryRequirements.pool, pool) : isNull(salaryRequirements.pool);
    const [old] = await tx.select().from(salaryRequirements).where(where);
    if (old) {
      const [row] = await tx.update(salaryRequirements).set({ ...values, updatedAt: sql`now()` }).where(eq(salaryRequirements.id, old.id)).returning();
      return { before: toRow(old), after: toRow(row!) };
    }
    const [row] = await tx.insert(salaryRequirements).values({ pool, ...values }).returning();
    return { before: null, after: toRow(row!) };
  });
}

// ---------- points + history ----------
/** Verified points of one user for a 'YYYY-MM' Dhaka month. */
export async function monthPoints(db: DB, userId: string, period: string): Promise<number> {
  const { from, to } = periodDays(period);
  return (await pointsForUsers(db, [userId], from, to))[userId] ?? 0;
}

/** Salary entries of the last `months` months (current Dhaka month included), newest period first. Draft-run entries are hidden. */
export async function salaryHistory(db: DB, userId: string, months = 12) {
  const since = shiftPeriod(dhakaMonth(), -(Math.max(1, months) - 1));
  return db.select({
    id: salaryEntries.id, period: salaryEntries.period, kind: salaryEntries.kind, points: salaryEntries.points,
    amount: salaryEntries.amount, status: salaryEntries.status, note: salaryEntries.note, paidAt: salaryEntries.paidAt,
  }).from(salaryEntries)
    .leftJoin(payrollRuns, eq(payrollRuns.id, salaryEntries.runId))
    // entries of a run that is still a draft are HR's working copy: not shown to the person yet (S20)
    .where(and(eq(salaryEntries.userId, userId), gte(salaryEntries.period, since), or(isNull(salaryEntries.runId), ne(payrollRuns.status, 'draft'))))
    .orderBy(desc(salaryEntries.period), desc(salaryEntries.createdAt));
}

/** Interns (intern + it_intern, active) inside `scope`, one page, by username. */
export async function internsInScope(db: DB, scope: Scope, page: number, pageSize: number) {
  if (scope !== 'all' && !scope.length) return { rows: [], total: 0 };
  const where = and(
    inArray(users.role, [...INTERN_ROLES] as ('intern' | 'it_intern')[]), eq(users.isActive, true),
    scope === 'all' ? undefined : inArray(users.id, scope),
  );
  const rows = await db.select({ userId: users.id, username: users.username, pool: users.pool }).from(users).where(where)
    .orderBy(asc(users.username)).limit(pageSize).offset((page - 1) * pageSize);
  const [{ n } = { n: 0 }] = await db.select({ n: sql<number>`count(*)::int` }).from(users).where(where);
  return { rows, total: Number(n) };
}

/** The pool of a user (null = none -> default rule). Read from the DB so it never depends on what the session carries. */
export async function userPool(db: DB, userId: string): Promise<Pool | null> {
  const [u] = await db.select({ pool: users.pool }).from(users).where(eq(users.id, userId));
  return u?.pool ?? null;
}
