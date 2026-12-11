import { and, asc, count, desc, eq, ilike, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import { leadActivities, leads, users } from '../schema';
import type { DB } from '../types';
import { DomainError } from '../errors';
import { LEAD_STATUSES, type LeadStatus } from '../../shared/dots';
import { dhakaDay } from '../../shared/time';

/**
 * Which leads may the caller see?
 *  - 'all'  : admin group + HR
 *  - object : a manager — leads they added themselves OR leads held by someone in their subtree.
 */
export type LeadVisibility = 'all' | { actorId: string; subtree: string[] };

export function visibleLeads(v: LeadVisibility): SQL | undefined {
  if (v === 'all') return undefined;
  const parts: SQL[] = [eq(leads.addedBy, v.actorId)];
  if (v.subtree.length) parts.push(inArray(leads.assignedTo, v.subtree));
  return or(...parts);
}

/** Only leads nobody has worked yet may be handed out or taken back. */
export const UNWORKED: readonly LeadStatus[] = ['new', 'assigned'];
const isUnworked = (s: LeadStatus) => UNWORKED.includes(s);

export type SkipReason = 'not_found' | 'worked' | 'already_assigned' | 'not_assigned';
export type Skipped = { id: string; reason: SkipReason; status?: LeadStatus };

const escapeLike = (s: string) => s.replace(/[\\%_]/g, '\\$&');

// ---------- list ----------
/**
 * Free-text search over phone + username. Phones are stored as E.164 (+8801712345678): also match what people
 * type (01712345678, 1712345678, "+880 1712-345678"). LIKE wildcards typed by the user are literal.
 */
export function leadSearch(q: string): SQL {
  const typed = q.replace(/[\s-]/g, '');
  const alts = new Set<string>([typed]);
  if (/^0\d+$/.test(typed)) alts.add(typed.slice(1));
  const phoneLikes = [...alts].map((a) => ilike(leads.phone, `%${escapeLike(a)}%`));
  const name = escapeLike(q.replace(/^@/, '').replace(/^https?:\/\/(www\.)?t\.me\//i, ''));
  return or(ilike(leads.username, `%${name}%`), ...phoneLikes)!;
}

export interface LeadFilters {
  status?: LeadStatus; source?: string; batchId?: string; assignedTo?: string;
  unassigned?: boolean; q?: string; page: number; pageSize: number;
}

export async function listLeads(db: DB, f: LeadFilters, vis: LeadVisibility) {
  const conds: (SQL | undefined)[] = [visibleLeads(vis)];
  if (f.status) conds.push(eq(leads.status, f.status));
  if (f.source) conds.push(eq(leads.source, f.source));
  if (f.batchId) conds.push(eq(leads.batchId, f.batchId));
  if (f.assignedTo) conds.push(eq(leads.assignedTo, f.assignedTo));
  if (f.unassigned === true) conds.push(isNull(leads.assignedTo));
  if (f.unassigned === false) conds.push(sql`${leads.assignedTo} is not null`);
  if (f.q) conds.push(leadSearch(f.q));
  const where = and(...conds);

  const [items, [total]] = await Promise.all([
    db.select({
      id: leads.id, phone: leads.phone, username: leads.username, source: leads.source, batchId: leads.batchId,
      status: leads.status, dot: leads.dot, assignedTo: leads.assignedTo, assignedToUsername: users.username,
      lastActivityAt: leads.lastActivityAt, createdAt: leads.createdAt,
    })
      .from(leads)
      .leftJoin(users, eq(users.id, leads.assignedTo))
      .where(where)
      .orderBy(desc(leads.createdAt), desc(leads.id))
      .limit(f.pageSize).offset((f.page - 1) * f.pageSize),
    db.select({ n: count() }).from(leads).where(where),
  ]);
  return { items, total: total?.n ?? 0, page: f.page, pageSize: f.pageSize };
}

// ---------- interns ----------
/** Throws unless every id is an existing, active user with role `intern`. */
export async function assertAssignableInterns(db: DB, ids: string[]): Promise<void> {
  const uniq = [...new Set(ids)];
  const rows = await db.select({ id: users.id, role: users.role, isActive: users.isActive })
    .from(users).where(inArray(users.id, uniq));
  if (rows.length !== uniq.length) throw new DomainError('not_found', 'Intern not found');
  for (const r of rows) {
    if (r.role !== 'intern') throw new DomainError('unprocessable', 'Leads can only be given to interns');
    if (!r.isActive) throw new DomainError('unprocessable', 'That intern is inactive');
  }
}

/** Active interns inside a data scope (`'all'` or a list of user ids). */
export async function listAssignableInterns(db: DB, scope: 'all' | string[]) {
  if (scope !== 'all' && scope.length === 0) return [];
  return db.select({ id: users.id, username: users.username }).from(users)
    .where(and(eq(users.role, 'intern'), eq(users.isActive, true), scope === 'all' ? undefined : inArray(users.id, scope)))
    .orderBy(asc(users.username));
}

// ---------- assign / unassign ----------
export async function assignLeads(db: DB, input: { leadIds: string[]; internId: string; visibility?: LeadVisibility }) {
  const ids = [...new Set(input.leadIds)];
  const vis = input.visibility ?? 'all';
  return db.transaction(async (tx) => {
    // lock the rows first: an intern moving a lead to `messaged` at the same moment cannot slip through
    const rows = await tx.select({ id: leads.id, status: leads.status, assignedTo: leads.assignedTo })
      .from(leads).where(and(inArray(leads.id, ids), visibleLeads(vis))).orderBy(asc(leads.id)).for('update');
    const byId = new Map(rows.map((r) => [r.id, r]));
    const skipped: Skipped[] = [];
    const toAssign: string[] = [];
    for (const id of ids) {
      const r = byId.get(id);
      if (!r) skipped.push({ id, reason: 'not_found' });
      else if (!isUnworked(r.status)) skipped.push({ id, reason: 'worked', status: r.status });
      else if (r.status === 'assigned' && r.assignedTo === input.internId) skipped.push({ id, reason: 'already_assigned' });
      else toAssign.push(id);
    }
    if (toAssign.length) {
      await tx.update(leads)
        .set({ assignedTo: input.internId, assignedAt: sql`now()`, status: 'assigned' })
        .where(inArray(leads.id, toAssign));
    }
    return { assigned: toAssign.length, skipped };
  });
}

export async function unassignLeads(db: DB, leadIds: string[], visibility: LeadVisibility = 'all') {
  const ids = [...new Set(leadIds)];
  return db.transaction(async (tx) => {
    const rows = await tx.select({ id: leads.id, status: leads.status, assignedTo: leads.assignedTo })
      .from(leads).where(and(inArray(leads.id, ids), visibleLeads(visibility))).orderBy(asc(leads.id)).for('update');
    const byId = new Map(rows.map((r) => [r.id, r]));
    const skipped: Skipped[] = [];
    const toFree: string[] = [];
    for (const id of ids) {
      const r = byId.get(id);
      if (!r) skipped.push({ id, reason: 'not_found' });
      else if (!isUnworked(r.status)) skipped.push({ id, reason: 'worked', status: r.status });
      else if (!r.assignedTo) skipped.push({ id, reason: 'not_assigned' });
      else toFree.push(id);
    }
    if (toFree.length) {
      await tx.update(leads).set({ status: 'new', assignedTo: null, assignedAt: null }).where(inArray(leads.id, toFree));
    }
    return { unassigned: toFree.length, skipped };
  });
}

// ---------- auto-assign ("top up to N") ----------
/**
 * Brings every intern up to `perIntern` unworked (status `assigned`) leads, round robin, taking unassigned `new`
 * leads oldest first with FOR UPDATE SKIP LOCKED (same pattern as claimLeads). Interns already at N get 0.
 * Returns one row per requested intern, in the order given.
 */
export async function autoAssign(db: DB, input: {
  internIds: string[]; perIntern: number; batchId?: string; source?: string; visibility?: LeadVisibility;
}) {
  const internIds = [...new Set(input.internIds)];
  const perIntern = Math.max(1, Math.min(60, Math.floor(input.perIntern)));
  const vis = input.visibility ?? 'all';

  return db.transaction(async (tx) => {
    // lock the interns (stable order) so two simultaneous top-ups cannot both pass the count check
    const internRows = await tx.select({ id: users.id, username: users.username })
      .from(users).where(inArray(users.id, internIds)).orderBy(asc(users.id)).for('update');
    if (internRows.length !== internIds.length) throw new DomainError('not_found', 'Intern not found');
    const username = new Map(internRows.map((r) => [r.id, r.username]));

    const heldRows = await tx.select({ internId: leads.assignedTo, n: count() }).from(leads)
      .where(and(inArray(leads.assignedTo, internIds), eq(leads.status, 'assigned')))
      .groupBy(leads.assignedTo);
    const held = new Map(heldRows.map((r) => [r.internId, r.n]));
    const need = new Map(internIds.map((id) => [id, Math.max(0, perIntern - (held.get(id) ?? 0))]));
    const totalNeed = [...need.values()].reduce((a, b) => a + b, 0);

    const plan = new Map<string, string[]>(internIds.map((id) => [id, []]));
    if (totalNeed > 0) {
      const pool = await tx.select({ id: leads.id }).from(leads)
        .where(and(
          isNull(leads.assignedTo), eq(leads.status, 'new'),
          input.batchId ? eq(leads.batchId, input.batchId) : undefined,
          input.source ? eq(leads.source, input.source) : undefined,
          visibleLeads(vis),
        ))
        .orderBy(asc(leads.createdAt), asc(leads.id))
        .limit(totalNeed)
        .for('update', { skipLocked: true });

      const queue = internIds.filter((id) => (need.get(id) ?? 0) > 0);
      for (const lead of pool) {
        const who = queue.shift();
        if (!who) break; // cannot happen: pool.length <= totalNeed
        const mine = plan.get(who)!;
        mine.push(lead.id);
        if (mine.length < (need.get(who) ?? 0)) queue.push(who);
      }
      for (const [internId, ids] of plan) {
        if (!ids.length) continue;
        await tx.update(leads)
          .set({ assignedTo: internId, assignedAt: sql`now()`, status: 'assigned' })
          .where(inArray(leads.id, ids));
      }
    }
    return internIds.map((internId) => ({
      internId, username: username.get(internId) ?? '', given: plan.get(internId)?.length ?? 0,
    }));
  });
}

// ---------- stats ----------
/**
 * Numbers for the pool screen. `vis` limits the lead counts, `internScope` limits which interns are listed
 * (a manager: their subtree; HR / admin: 'all'). Inactive interns only show while they still hold leads.
 */
export async function poolStats(db: DB, vis: LeadVisibility, internScope: 'all' | string[] = 'all') {
  const day = dhakaDay();
  const statusRows = await db.select({ status: leads.status, n: count() }).from(leads)
    .where(visibleLeads(vis)).groupBy(leads.status);
  const byStatus = Object.fromEntries(LEAD_STATUSES.map((s) => [s, 0])) as Record<LeadStatus, number>;
  for (const r of statusRows) byStatus[r.status] = r.n;

  const interns = internScope !== 'all' && internScope.length === 0 ? [] : await db
    .select({ id: users.id, username: users.username, isActive: users.isActive }).from(users)
    .where(and(eq(users.role, 'intern'), internScope === 'all' ? undefined : inArray(users.id, internScope)))
    .orderBy(asc(users.username));
  const ids = interns.map((i) => i.id);

  const held = new Map<string, { assigned: number; unworked: number }>();
  const today = new Map<string, number>();
  if (ids.length) {
    const heldRows = await db.select({
      internId: leads.assignedTo,
      assigned: count(),
      unworked: sql<number>`count(*) filter (where ${leads.status} = 'assigned')::int`,
    }).from(leads).where(inArray(leads.assignedTo, ids)).groupBy(leads.assignedTo);
    for (const r of heldRows) if (r.internId) held.set(r.internId, { assigned: r.assigned, unworked: r.unworked });

    const todayRows = await db.select({ internId: leadActivities.internId, n: count() }).from(leadActivities)
      .where(and(
        inArray(leadActivities.internId, ids),
        eq(leadActivities.fromStatus, 'assigned'), // "first message sent" — same definition as dayStats()
        sql`(${leadActivities.createdAt} at time zone 'Asia/Dhaka')::date = ${day}::date`,
      )).groupBy(leadActivities.internId);
    for (const r of todayRows) today.set(r.internId, r.n);
  }

  const perIntern = interns
    .map((i) => ({
      internId: i.id, username: i.username, isActive: i.isActive,
      assigned: held.get(i.id)?.assigned ?? 0,
      unworked: held.get(i.id)?.unworked ?? 0,
      messagedToday: today.get(i.id) ?? 0,
    }))
    .filter((i) => i.isActive || i.assigned > 0);

  return {
    unassigned: byStatus.new,
    assignedUnworked: byStatus.assigned,
    byStatus,
    messagedToday: perIntern.reduce((a, i) => a + i.messagedToday, 0),
    perIntern,
  };
}
