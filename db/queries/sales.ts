// S18 — sales logging + verification. Points derive from the plan (SALE_POINTS) and count only when verified.
import { and, asc, count, desc, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import { leads, sales, users } from '../schema';
import { type DB } from '../types';
import { DomainError } from '../errors';
import { inScope } from './hierarchy';
import { SALE_POINTS, type SalePlan } from '../../shared/dots';
import { addDays, dhakaDay, dhakaMonth } from '../../shared/time';

type Scope = 'all' | string[];
const dayOf = (col: unknown) => sql`(${col} AT TIME ZONE 'Asia/Dhaka')::date`;
const monthOf = (col: unknown) => sql`to_char(${col} AT TIME ZONE 'Asia/Dhaka', 'YYYY-MM')`;

// ---------- write ----------
/** The intern logs the plan of a lead that is already `sold`. One sale per lead. */
export async function createSale(db: DB, input: { internId: string; leadId: string; plan: SalePlan; note?: string | null }) {
  return db.transaction(async (tx) => {
    const [lead] = await tx.select().from(leads).where(eq(leads.id, input.leadId)).for('update');
    if (!lead || lead.assignedTo !== input.internId) throw new DomainError('not_found', 'Lead not found'); // not yours looks missing
    if (lead.status !== 'sold') throw new DomainError('conflict', 'Only a sold lead can have a sale logged');
    const [row] = await tx.insert(sales).values({
      internId: input.internId, leadId: lead.id, plan: input.plan, points: SALE_POINTS[input.plan],
      note: input.note?.trim() || null,
    }).onConflictDoNothing({ target: sales.leadId }).returning();
    if (!row) throw new DomainError('conflict', 'A sale is already logged for this lead');
    return row;
  });
}

/** A manager/HR verifies or rejects a pending sale. `scope` = what the verifier may see (out of scope -> 404). */
export async function decideSale(db: DB, input: {
  saleId: string; verifierId: string; decision: 'verified' | 'rejected'; note?: string | null; scope: Scope;
}) {
  return db.transaction(async (tx) => {
    const [sale] = await tx.select().from(sales).where(eq(sales.id, input.saleId)).for('update');
    if (!sale || !inScope(input.scope, sale.internId)) throw new DomainError('not_found', 'Sale not found');
    if (sale.internId === input.verifierId) throw new DomainError('forbidden', 'You cannot verify your own sale');
    const note = input.note?.trim() ?? '';
    if (input.decision === 'rejected' && !note) throw new DomainError('unprocessable', 'A rejection needs a note');
    if (sale.status !== 'pending') throw new DomainError('conflict', `Sale is already ${sale.status}`);
    const [updated] = await tx.update(sales)
      .set({ status: input.decision, verifiedBy: input.verifierId, verifiedAt: sql`now()` })
      .where(and(eq(sales.id, sale.id), eq(sales.status, 'pending'))).returning();
    if (!updated) throw new DomainError('conflict', 'Sale was just decided by someone else');
    return updated;
  });
}

// ---------- points ----------
/** Verified points per user, by `verified_at` in Asia/Dhaka between two 'YYYY-MM-DD' days (inclusive). Every id gets a key (0 if none). */
export async function pointsForUsers(db: DB, userIds: string[], fromDay: string, toDay: string): Promise<Record<string, number>> {
  const out: Record<string, number> = Object.fromEntries(userIds.map((u) => [u, 0]));
  if (!userIds.length) return out;
  const rows = await db.select({ internId: sales.internId, points: sql<number>`coalesce(sum(${sales.points}), 0)::int` })
    .from(sales)
    .where(and(
      eq(sales.status, 'verified'), inArray(sales.internId, userIds),
      sql`${dayOf(sales.verifiedAt)} BETWEEN ${fromDay}::date AND ${toDay}::date`,
    ))
    .groupBy(sales.internId);
  for (const r of rows) out[r.internId] = Number(r.points);
  return out;
}

// ---------- reads ----------
export interface SaleFilter { status?: 'pending' | 'verified' | 'rejected'; internId?: string; month?: string; page: number; pageSize: number }

const saleCols = {
  id: sales.id, internId: sales.internId, internUsername: users.username, leadId: sales.leadId,
  leadUsername: leads.username, leadPhone: leads.phone, plan: sales.plan, points: sales.points, status: sales.status,
  note: sales.note, verifiedBy: sales.verifiedBy, verifiedAt: sales.verifiedAt, createdAt: sales.createdAt,
};

/** Paged sales, limited to `scope`. Pending queue is oldest first, everything else newest first. */
export async function listSales(db: DB, scope: Scope, f: SaleFilter) {
  const empty = { items: [], total: 0, page: f.page, pageSize: f.pageSize };
  const conds: SQL[] = [];
  if (scope !== 'all') {
    if (!scope.length) return empty;
    conds.push(inArray(sales.internId, scope));
  }
  if (f.status) conds.push(eq(sales.status, f.status));
  if (f.internId) conds.push(eq(sales.internId, f.internId));
  if (f.month) conds.push(sql`${monthOf(sales.createdAt)} = ${f.month}`);
  const where = conds.length ? and(...conds) : undefined;
  const [{ n } = { n: 0 }] = await db.select({ n: count() }).from(sales).where(where);
  const items = await db.select(saleCols).from(sales)
    .innerJoin(users, eq(users.id, sales.internId))
    .innerJoin(leads, eq(leads.id, sales.leadId))
    .where(where)
    .orderBy(f.status === 'pending' ? asc(sales.createdAt) : desc(sales.createdAt))
    .limit(f.pageSize).offset((f.page - 1) * f.pageSize);
  return { items, total: Number(n), page: f.page, pageSize: f.pageSize };
}

export const listMySales = (db: DB, internId: string, f: SaleFilter) => listSales(db, [internId], { ...f, internId: undefined });

/** Sold leads of this intern that still have no sale -> the "Log sale" badge. */
export async function unloggedSoldLeads(db: DB, internId: string) {
  return db.select({ leadId: leads.id, username: leads.username, phone: leads.phone }).from(leads)
    .leftJoin(sales, eq(sales.leadId, leads.id))
    .where(and(eq(leads.assignedTo, internId), eq(leads.status, 'sold'), isNull(sales.id)))
    .orderBy(desc(leads.lastActivityAt));
}

/** "My sales" strip: pending now (all time) + verified / rejected / points of `month` (by decision day). */
export async function mySalesSummary(db: DB, internId: string, month: string = dhakaMonth()) {
  const [pending] = await db.select({ n: count() }).from(sales).where(and(eq(sales.internId, internId), eq(sales.status, 'pending')));
  const decided = await db.select({ status: sales.status, n: count(), pts: sql<number>`coalesce(sum(${sales.points}), 0)::int` })
    .from(sales)
    .where(and(eq(sales.internId, internId), inArray(sales.status, ['verified', 'rejected']), sql`${monthOf(sales.verifiedAt)} = ${month}`))
    .groupBy(sales.status);
  const v = decided.find((d) => d.status === 'verified');
  const x = decided.find((d) => d.status === 'rejected');
  const unlogged = (await unloggedSoldLeads(db, internId)).length;
  return { month, pending: Number(pending?.n ?? 0), verified: Number(v?.n ?? 0), rejected: Number(x?.n ?? 0), points: Number(v?.pts ?? 0), unlogged };
}

// ---------- manager targets + overview ----------
export interface ManagerTargets { msgsPerDay: number; daysPerSale: number; salesPerMonth: number }
export const DEFAULT_MANAGER_TARGETS: ManagerTargets = { msgsPerDay: 30, daysPerSale: 3, salesPerMonth: 12 };

/** Reads the `manager_targets` setting; any missing / bad field falls back to the default. */
export function parseManagerTargets(raw: unknown): ManagerTargets {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const pick = (k: keyof ManagerTargets) => {
    const v = o[k];
    return typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : DEFAULT_MANAGER_TARGETS[k];
  };
  return { msgsPerDay: pick('msgsPerDay'), daysPerSale: pick('daysPerSale'), salesPerMonth: pick('salesPerMonth') };
}

/**
 * Red flags (pure). flagWindow: no sale in the last `daysPerSale` days (today included).
 * flagMonth: behind the pro-rated monthly target (target x day-of-month / days-in-month, rounded down).
 */
export function salesFlags(n: { windowSales: number; monthSales: number }, t: ManagerTargets, today: string) {
  const [y, m, d] = today.split('-').map(Number) as [number, number, number];
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const expectedMonth = Math.floor((t.salesPerMonth * d) / daysInMonth);
  return { expectedMonth, flagWindow: n.windowSales < 1, flagMonth: n.monthSales < expectedMonth };
}

/** Per-intern table for /manager/sales. Sales that are not rejected count as sales; points are verified only. */
export async function salesOverview(db: DB, scope: Scope, t: ManagerTargets, today: string = dhakaDay()) {
  const month = today.slice(0, 7);
  const windowStart = addDays(today, -(t.daysPerSale - 1));
  const internWhere = scope === 'all'
    ? and(eq(users.role, 'intern'), eq(users.isActive, true))
    : scope.length ? and(eq(users.role, 'intern'), eq(users.isActive, true), inArray(users.id, scope)) : undefined;
  if (!internWhere) return { month, targets: t, interns: [] };
  const people = await db.select({ id: users.id, username: users.username }).from(users).where(internWhere).orderBy(asc(users.username));
  if (!people.length) return { month, targets: t, interns: [] };

  const created = dayOf(sales.createdAt);
  const agg = await db.select({
    internId: sales.internId,
    windowSales: sql<number>`count(*) FILTER (WHERE ${sales.status} <> 'rejected' AND ${created} >= ${windowStart}::date)::int`,
    monthSales: sql<number>`count(*) FILTER (WHERE ${sales.status} <> 'rejected' AND ${monthOf(sales.createdAt)} = ${month})::int`,
    pending: sql<number>`count(*) FILTER (WHERE ${sales.status} = 'pending')::int`,
    verified: sql<number>`count(*) FILTER (WHERE ${sales.status} = 'verified' AND ${monthOf(sales.verifiedAt)} = ${month})::int`,
    points: sql<number>`coalesce(sum(${sales.points}) FILTER (WHERE ${sales.status} = 'verified' AND ${monthOf(sales.verifiedAt)} = ${month}), 0)::int`,
  }).from(sales).where(inArray(sales.internId, people.map((p) => p.id))).groupBy(sales.internId);
  const byId = new Map(agg.map((a) => [a.internId, a]));

  return {
    month, targets: t,
    interns: people.map((p) => {
      const a = byId.get(p.id);
      const n = { windowSales: Number(a?.windowSales ?? 0), monthSales: Number(a?.monthSales ?? 0) };
      return {
        internId: p.id, username: p.username, ...n,
        pending: Number(a?.pending ?? 0), verified: Number(a?.verified ?? 0), points: Number(a?.points ?? 0),
        ...salesFlags(n, t, today),
      };
    }),
  };
}
