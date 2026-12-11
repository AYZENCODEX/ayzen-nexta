import { and, asc, count, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { leadBatches, leads, users } from '../schema';
import type { DB } from '../types';
import { DomainError } from '../errors';
import { claimLeads, dayStats, pipelineCounts } from './leads';
import { leadSearch } from './leadPool';
import { DAILY_MSG_TARGET, LEAD_STATUSES, RED_STATUSES, type LeadStatus } from '../../shared/dots';
import { dhakaDay } from '../../shared/time';

/** An intern may hold at most this many leads he has not worked yet (status `assigned`). */
export const MAX_UNWORKED = 60;
export const MAX_CLAIM = 50;

// ---------- claim ----------
/**
 * "Pick users": claim up to `count` unassigned leads for this intern. Rejects with 409 `too_many_unworked`
 * when (not-yet-worked leads he holds) + `count` would go over MAX_UNWORKED. The intern row is locked so two
 * parallel clicks cannot both pass the check. May return fewer leads than asked (or none) when the pool runs dry.
 */
export async function claimForIntern(db: DB, internId: string, input: { count: number; batchId?: string; source?: string }) {
  const n = Math.max(1, Math.min(MAX_CLAIM, Math.floor(input.count)));
  return db.transaction(async (tx) => {
    await tx.select({ id: users.id }).from(users).where(eq(users.id, internId)).for('update');
    const [held] = await tx.select({ n: count() }).from(leads)
      .where(and(eq(leads.assignedTo, internId), eq(leads.status, 'assigned')));
    const holding = held?.n ?? 0;
    if (holding + n > MAX_UNWORKED) {
      const room = Math.max(0, MAX_UNWORKED - holding);
      throw new DomainError(
        'too_many_unworked',
        room === 0
          ? `You already hold ${holding} users you have not messaged yet. Message some of them first.`
          : `You can pick at most ${room} more right now (limit: ${MAX_UNWORKED} users you have not messaged yet).`,
      );
    }
    return claimLeads(tx, internId, n, { batchId: input.batchId, source: input.source });
  });
}

// ---------- list ----------
export type MyLeadGroupBy = 'batch' | 'source' | 'none';
export interface MyLeadFilters {
  status?: LeadStatus | 'red'; group: MyLeadGroupBy; source?: string; batchId?: string; q?: string;
  page: number; pageSize: number;
}
export const NO_GROUP_KEY = '_none';

/** The intern's own leads (ALWAYS `assignedTo = internId`), filtered, paged, plus the group list for the same filter. */
export async function listMyLeads(db: DB, internId: string, f: MyLeadFilters) {
  const conds: (SQL | undefined)[] = [eq(leads.assignedTo, internId)];
  if (f.status === 'red') conds.push(inArray(leads.status, [...RED_STATUSES]));
  else if (f.status) conds.push(eq(leads.status, f.status));
  if (f.source) conds.push(eq(leads.source, f.source));
  if (f.batchId) conds.push(eq(leads.batchId, f.batchId));
  if (f.q) conds.push(leadSearch(f.q));
  const where = and(...conds);

  // groups sort by name; the "no batch / no source" group always comes last (independent of DB collation)
  const order: SQL[] = [];
  if (f.group === 'batch') order.push(sql`(${leads.batchId} is null) asc`, sql`${leadBatches.name} asc`, sql`${leads.batchId} asc`);
  if (f.group === 'source') order.push(sql`(${leads.source} is null) asc`, sql`${leads.source} asc`);
  order.push(sql`${leads.assignedAt} desc nulls last`, sql`${leads.id} asc`);

  const [rows, [total], groups] = await Promise.all([
    db.select({
      id: leads.id, phone: leads.phone, username: leads.username, source: leads.source,
      batchId: leads.batchId, batchName: leadBatches.name, status: leads.status, dot: leads.dot,
      lastActivityAt: leads.lastActivityAt, assignedAt: leads.assignedAt,
    })
      .from(leads).leftJoin(leadBatches, eq(leadBatches.id, leads.batchId))
      .where(where).orderBy(...order).limit(f.pageSize).offset((f.page - 1) * f.pageSize),
    db.select({ n: count() }).from(leads).where(where),
    listGroups(db, f.group, where),
  ]);

  const items = rows.map((r) => ({
    ...r,
    groupKey: f.group === 'batch' ? (r.batchId ?? NO_GROUP_KEY) : f.group === 'source' ? (r.source ?? NO_GROUP_KEY) : NO_GROUP_KEY,
  }));
  return { items, total: total?.n ?? 0, page: f.page, pageSize: f.pageSize, groups };
}

async function listGroups(db: DB, group: MyLeadGroupBy, where: SQL | undefined) {
  if (group === 'batch') {
    const rows = await db.select({ batchId: leads.batchId, name: leadBatches.name, n: count() })
      .from(leads).leftJoin(leadBatches, eq(leadBatches.id, leads.batchId))
      .where(where).groupBy(leads.batchId, leadBatches.name)
      .orderBy(sql`(${leads.batchId} is null) asc`, sql`${leadBatches.name} asc`, sql`${leads.batchId} asc`);
    return rows.map((r) => ({ key: r.batchId ?? NO_GROUP_KEY, label: r.name ?? 'No batch', count: r.n }));
  }
  if (group === 'source') {
    const rows = await db.select({ source: leads.source, n: count() }).from(leads)
      .where(where).groupBy(leads.source).orderBy(sql`(${leads.source} is null) asc`, sql`${leads.source} asc`);
    return rows.map((r) => ({ key: r.source ?? NO_GROUP_KEY, label: r.source ?? 'No source', count: r.n }));
  }
  return [];
}

// ---------- summary ----------
/** Top-of-page numbers: today's counter, dot score, pipeline counts. */
export async function mySummary(db: DB, internId: string) {
  const [pipe, day, [dot]] = await Promise.all([
    pipelineCounts(db, internId),
    dayStats(db, internId, dhakaDay()),
    db.select({ s: sql<number>`coalesce(sum(${leads.dot}), 0)::int` }).from(leads).where(eq(leads.assignedTo, internId)),
  ]);
  const pipeline = Object.fromEntries(LEAD_STATUSES.map((s) => [s, pipe[s] ?? 0])) as Record<LeadStatus, number>;
  return {
    today: { msgs: day.msgs, target: DAILY_MSG_TARGET },
    dotScore: dot?.s ?? 0,
    pipeline,
    totalLeads: Object.values(pipeline).reduce((a, b) => a + b, 0),
  };
}
