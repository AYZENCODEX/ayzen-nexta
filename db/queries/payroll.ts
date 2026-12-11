// S20 — payroll run: draft -> prepared -> approved -> paid. Amounts come from computeSalary (never re-implemented here).
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { payrollRuns, salaryEntries, users } from '../schema';
import type { DB } from '../types';
import { DomainError } from '../errors';
import { inScope } from './hierarchy';
import { listRules, periodDays, pickRule, toSalaryRule } from './salary';
import { pointsForUsers } from './sales';
import { INTERN_ROLES, type Pool } from '../../shared/roles';
import { computeSalary, scaleToBudget } from '../../shared/salary';

type Scope = 'all' | string[];
type Run = typeof payrollRuns.$inferSelect;
type Entry = typeof salaryEntries.$inferSelect;
export type ManualKind = 'bonus' | 'deduction' | 'base';
export type RunStatus = Run['status'];

const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const cents = (v: string | number) => Math.round(Number(v) * 100);
const fromCents = (c: number) => (c / 100).toFixed(2);
const notFound = (what: string) => new DomainError('not_found', `${what} not found`);

/** Positive input -> stored string. A deduction is stored negative. Throws 422 on <= 0 (after rounding to 2 dp). */
export function storedAmount(kind: ManualKind | 'points', amount: number): string {
  const c = Math.round(amount * 100);
  if (!Number.isFinite(c) || c <= 0) throw new DomainError('unprocessable', 'Amount must be greater than 0');
  return fromCents(kind === 'deduction' ? -c : c);
}

async function lockRun(tx: DB, runId: string): Promise<Run> {
  const [run] = await tx.select().from(payrollRuns).where(eq(payrollRuns.id, runId)).for('update');
  if (!run) throw notFound('Run');
  return run;
}
const needDraft = (run: Run) => {
  if (run.status !== 'draft') throw new DomainError('conflict', `Run is ${run.status}: entries can only change while it is a draft`);
};

// ---------- create ----------
/** New draft run for `period`: per active intern in `scope`, a `base` entry (requirement met) and a `points` entry. 409 if the period exists. */
export async function createRun(db: DB, input: { period: string; preparedBy: string; scope: Scope }) {
  if (!PERIOD_RE.test(input.period)) throw new DomainError('unprocessable', 'period must be YYYY-MM');
  const rules = await listRules(db);
  const { from, to } = periodDays(input.period);
  const people = input.scope !== 'all' && !input.scope.length ? [] : await db.select({ id: users.id, pool: users.pool }).from(users)
    .where(and(
      inArray(users.role, [...INTERN_ROLES] as ('intern' | 'it_intern')[]), eq(users.isActive, true),
      input.scope === 'all' ? undefined : inArray(users.id, input.scope),
    ));
  const points = await pointsForUsers(db, people.map((p) => p.id), from, to);

  const rows: (typeof salaryEntries.$inferInsert)[] = [];
  for (const p of people) {
    const r = computeSalary(toSalaryRule(pickRule(rules, p.pool)), points[p.id] ?? 0);
    const base = { runId: '', userId: p.id, period: input.period, status: 'pending' as const, createdBy: input.preparedBy };
    if (r.requirementMet && r.base > 0) rows.push({ ...base, kind: 'base', points: 0, amount: r.base.toFixed(2) });
    if (r.pointsPay > 0) rows.push({ ...base, kind: 'points', points: r.points, amount: r.pointsPay.toFixed(2) });
  }

  const runId = await db.transaction(async (tx) => {
    const [run] = await tx.insert(payrollRuns).values({ period: input.period, preparedBy: input.preparedBy })
      .onConflictDoNothing({ target: payrollRuns.period }).returning();
    if (!run) throw new DomainError('conflict', `A payroll run for ${input.period} already exists`);
    for (let i = 0; i < rows.length; i += 500) await tx.insert(salaryEntries).values(rows.slice(i, i + 500).map((r) => ({ ...r, runId: run.id })));
    return run.id;
  });
  return getRunDetail(db, runId);
}

// ---------- entries (draft only) ----------
export async function addEntry(db: DB, input: {
  runId: string; userId: string; kind: ManualKind; amount: number; note?: string | null; createdBy: string; scope: Scope;
}): Promise<Entry> {
  const amount = storedAmount(input.kind, input.amount);
  return db.transaction(async (tx) => {
    const run = await lockRun(tx, input.runId);
    if (!inScope(input.scope, input.userId)) throw notFound('User');
    const [u] = await tx.select({ id: users.id }).from(users).where(eq(users.id, input.userId));
    if (!u) throw notFound('User');
    needDraft(run);
    const [row] = await tx.insert(salaryEntries).values({
      runId: run.id, userId: input.userId, period: run.period, kind: input.kind, points: 0, amount,
      status: 'pending', note: input.note?.trim() || null, createdBy: input.createdBy,
    }).returning();
    return row!;
  });
}

/** Lock the run of an entry (run first, then entry: same order as transitionRun) and check scope + draft. */
async function lockEntry(tx: DB, entryId: string, scope: Scope): Promise<Entry> {
  const [probe] = await tx.select().from(salaryEntries).where(eq(salaryEntries.id, entryId));
  if (!probe || !probe.runId || !inScope(scope, probe.userId)) throw notFound('Entry');
  const run = await lockRun(tx, probe.runId);
  needDraft(run);
  const [entry] = await tx.select().from(salaryEntries).where(eq(salaryEntries.id, entryId)).for('update');
  if (!entry) throw notFound('Entry');
  return entry;
}

/** Change amount (positive number; sign follows the kind) and/or note. Returns before + after for the audit log. */
export async function updateEntry(db: DB, input: { entryId: string; amount?: number; note?: string | null; scope: Scope }) {
  return db.transaction(async (tx) => {
    const before = await lockEntry(tx, input.entryId, input.scope);
    const set: Partial<typeof salaryEntries.$inferInsert> = {};
    if (input.amount !== undefined) set.amount = storedAmount(before.kind, input.amount);
    if (input.note !== undefined) set.note = input.note?.trim() || null;
    if (!Object.keys(set).length) return { before, after: before };
    const [after] = await tx.update(salaryEntries).set(set).where(eq(salaryEntries.id, before.id)).returning();
    return { before, after: after! };
  });
}

export async function deleteEntry(db: DB, input: { entryId: string; scope: Scope }): Promise<Entry> {
  return db.transaction(async (tx) => {
    const entry = await lockEntry(tx, input.entryId, input.scope);
    await tx.delete(salaryEntries).where(eq(salaryEntries.id, entry.id));
    return entry;
  });
}

/** Scale the `points` entries of one pool down so their total fits `budget` (same ratio for everyone). Nothing changes if already under. */
export async function scalePool(db: DB, input: { runId: string; pool: Pool; budget: number; scope: Scope }) {
  return db.transaction(async (tx) => {
    const run = await lockRun(tx, input.runId);
    needDraft(run);
    const all = await tx.select({ id: salaryEntries.id, userId: salaryEntries.userId, amount: salaryEntries.amount })
      .from(salaryEntries).innerJoin(users, eq(users.id, salaryEntries.userId))
      .where(and(eq(salaryEntries.runId, run.id), eq(salaryEntries.kind, 'points'), eq(users.pool, input.pool)))
      .orderBy(asc(salaryEntries.id)).for('update', { of: salaryEntries });
    const entries = all.filter((e) => inScope(input.scope, e.userId));
    const before = entries.map((e) => Number(e.amount));
    const after = scaleToBudget(before, input.budget);
    let changed = 0;
    for (let i = 0; i < entries.length; i++) {
      if (cents(after[i]!) === cents(before[i]!)) continue;
      await tx.update(salaryEntries).set({ amount: fromCents(cents(after[i]!)) }).where(eq(salaryEntries.id, entries[i]!.id));
      changed++;
    }
    const sum = (a: number[]) => fromCents(a.reduce((t, v) => t + cents(v), 0));
    return { pool: input.pool, budget: fromCents(cents(input.budget)), count: entries.length, changed, totalBefore: sum(before), totalAfter: sum(after) };
  });
}

// ---------- lifecycle ----------
const FROM: Record<'prepared' | 'approved' | 'paid', RunStatus> = { prepared: 'draft', approved: 'prepared', paid: 'approved' };

/** draft -> prepared -> approved -> paid, each from exactly one state (else 409). approve marks entries `approved`, pay marks them `paid`. */
export async function transitionRun(db: DB, input: { runId: string; to: 'prepared' | 'approved' | 'paid'; actorId: string }) {
  return db.transaction(async (tx) => {
    const run = await lockRun(tx, input.runId);
    const from = FROM[input.to];
    if (run.status !== from) throw new DomainError('conflict', `Run is ${run.status}; it must be ${from} to become ${input.to}`);
    const stamp = input.to === 'prepared' ? { preparedBy: input.actorId, preparedAt: sql`now()` }
      : input.to === 'approved' ? { approvedBy: input.actorId, approvedAt: sql`now()` }
        : { paidBy: input.actorId, paidAt: sql`now()` };
    const [updated] = await tx.update(payrollRuns).set({ status: input.to, ...stamp })
      .where(and(eq(payrollRuns.id, run.id), eq(payrollRuns.status, from))).returning();
    if (!updated) throw new DomainError('conflict', 'Run was just changed by someone else');
    let payees: { userId: string; total: string }[] = [];
    if (input.to === 'approved') await tx.update(salaryEntries).set({ status: 'approved' }).where(eq(salaryEntries.runId, run.id));
    if (input.to === 'paid') {
      const paid = await tx.update(salaryEntries).set({ status: 'paid', paidAt: sql`now()` }).where(eq(salaryEntries.runId, run.id))
        .returning({ userId: salaryEntries.userId, amount: salaryEntries.amount });
      const byUser = new Map<string, number>();
      for (const e of paid) byUser.set(e.userId, (byUser.get(e.userId) ?? 0) + cents(e.amount));
      payees = [...byUser].map(([userId, c]) => ({ userId, total: fromCents(c) }));
    }
    return { run: updated, payees };
  });
}

// ---------- reads ----------
export interface PoolTotal { pool: Pool | 'none'; users: number; entries: number; total: string }

/** Pure: totals by pool + overall (integer cents, so no float drift). */
export function totalsByPool(entries: { userId: string; pool: Pool | null; amount: string }[]) {
  const m = new Map<string, { users: Set<string>; entries: number; c: number }>();
  let all = 0;
  for (const e of entries) {
    const k = e.pool ?? 'none';
    const t = m.get(k) ?? { users: new Set<string>(), entries: 0, c: 0 };
    t.users.add(e.userId); t.entries++; t.c += cents(e.amount); all += cents(e.amount);
    m.set(k, t);
  }
  const byPool: PoolTotal[] = [...m].sort(([a], [b]) => a.localeCompare(b))
    .map(([pool, t]) => ({ pool: pool as Pool | 'none', users: t.users.size, entries: t.entries, total: fromCents(t.c) }));
  return { total: fromCents(all), byPool };
}

export async function getRunDetail(db: DB, runId: string) {
  const [run] = await db.select().from(payrollRuns).where(eq(payrollRuns.id, runId));
  if (!run) throw notFound('Run');
  const entries = await db.select({
    id: salaryEntries.id, userId: salaryEntries.userId, username: users.username, pool: users.pool, role: users.role,
    kind: salaryEntries.kind, points: salaryEntries.points, amount: salaryEntries.amount, status: salaryEntries.status,
    note: salaryEntries.note, paidAt: salaryEntries.paidAt,
  }).from(salaryEntries).innerJoin(users, eq(users.id, salaryEntries.userId))
    .where(eq(salaryEntries.runId, runId)).orderBy(asc(users.pool), asc(users.username), asc(salaryEntries.kind), asc(salaryEntries.createdAt));
  return { run, entries, totals: totalsByPool(entries) };
}

export async function listRuns(db: DB, page: number, pageSize: number) {
  const items = await db.select({
    id: payrollRuns.id, period: payrollRuns.period, status: payrollRuns.status, preparedBy: payrollRuns.preparedBy,
    approvedBy: payrollRuns.approvedBy, paidBy: payrollRuns.paidBy, preparedAt: payrollRuns.preparedAt,
    approvedAt: payrollRuns.approvedAt, paidAt: payrollRuns.paidAt, createdAt: payrollRuns.createdAt,
    entries: sql<number>`count(${salaryEntries.id})::int`,
    total: sql<string>`coalesce(sum(${salaryEntries.amount}), 0)::numeric(14,2)::text`,
  }).from(payrollRuns).leftJoin(salaryEntries, eq(salaryEntries.runId, payrollRuns.id))
    .groupBy(payrollRuns.id).orderBy(desc(payrollRuns.period)).limit(pageSize).offset((page - 1) * pageSize);
  const [{ n } = { n: 0 }] = await db.select({ n: sql<number>`count(*)::int` }).from(payrollRuns);
  return { items, total: Number(n), page, pageSize };
}
