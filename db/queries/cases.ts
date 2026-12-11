// S22 — "why are we losing leads" (red dots), "how did we win" (green cases), people health, case reviews.
// Everything works on an explicit list of intern ids, resolved from the caller's scope by `resolveInternIds`.
import { and, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { caseReviews, leads, users } from '../schema';
import { DomainError } from '../errors';
import { type DB, rowsOf } from '../types';
import { inScope } from './hierarchy';
import { INTERN_ROLES } from '../../shared/roles';
import { addDays, dhakaDay } from '../../shared/time';

type Scope = 'all' | string[];
const uuidList = (ids: string[]) => sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `);
const RED_IN = sql`('no_seen', 'no_reply', 'not_interested', 'spam')`;

// ---------- pure helpers ----------
/** Same normalisation the SQL uses: trim, lower-case, collapse inner whitespace. */
export const normalizeReason = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
/** Whole days between two 'YYYY-MM-DD' strings (b - a). */
export function dayDiff(a: string, b: string): number {
  const t = (d: string) => { const [y, m, x] = d.split('-').map(Number) as [number, number, number]; return Date.UTC(y, m - 1, x); };
  return Math.round((t(b) - t(a)) / 86_400_000);
}
export type HealthFlag = 'missing_reports' | 'no_activity' | 'negative_dot';
export function healthFlags(h: { missingReports7d: number; noActivityDays: number; dotWeek: number }): HealthFlag[] {
  const f: HealthFlag[] = [];
  if (h.missingReports7d >= 1) f.push('missing_reports');
  if (h.noActivityDays >= 2) f.push('no_activity');
  if (h.dotWeek < 0) f.push('negative_dot');
  return f;
}

// ---------- who is covered ----------
/** Intern ids inside `scope`, optionally narrowed to one intern or one manager's interns. Out-of-scope ids -> 404. */
export async function resolveInternIds(db: DB, scope: Scope, f: { internId?: string; managerId?: string; activeOnly?: boolean } = {}): Promise<string[]> {
  if (scope !== 'all' && !scope.length) return [];
  if (f.managerId && !inScope(scope, f.managerId)) throw new DomainError('not_found', 'Manager not found');
  const rows = await db.select({ id: users.id }).from(users).where(and(
    inArray(users.role, [...INTERN_ROLES] as ('intern' | 'it_intern')[]),
    f.activeOnly ? eq(users.isActive, true) : undefined,
    scope === 'all' ? undefined : inArray(users.id, scope),
    f.managerId ? eq(users.reportsToId, f.managerId) : undefined,
    f.internId ? eq(users.id, f.internId) : undefined,
  ));
  if (f.internId && !rows.length) throw new DomainError('not_found', 'Intern not found');
  return rows.map((r) => r.id);
}

// ---------- red dots ----------
export async function redDotSummary(db: DB, input: { from: string; to: string; internIds: string[]; limit?: number }) {
  const empty = { byReason: [] as { reason: string; count: number }[], byIntern: [] as { internId: string; username: string; count: number }[], items: [] as unknown[], total: 0 };
  if (!input.internIds.length) return empty;
  const list = uuidList(input.internIds);
  const where = sql`a.intern_id IN (${list}) AND a.to_status IN ${RED_IN} AND btrim(coalesce(a.red_reason, '')) <> ''
    AND (a.created_at AT TIME ZONE 'Asia/Dhaka')::date BETWEEN ${input.from}::date AND ${input.to}::date`;
  const [byReason, byIntern, items] = await Promise.all([
    db.execute(sql`SELECT lower(regexp_replace(btrim(a.red_reason), '\s+', ' ', 'g')) AS reason, count(*)::int AS count
      FROM lead_activities a WHERE ${where} GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 50`),
    db.execute(sql`SELECT a.intern_id AS "internId", u.username, count(*)::int AS count
      FROM lead_activities a JOIN users u ON u.id = a.intern_id WHERE ${where} GROUP BY a.intern_id, u.username ORDER BY 3 DESC, 2`),
    db.execute(sql`SELECT a.id, a.lead_id AS "leadId", a.intern_id AS "internId", u.username, m.username AS "managerUsername",
        a.to_status AS "toStatus", a.red_reason AS reason, a.created_at AS "createdAt", l.phone AS "leadPhone", l.username AS "leadUsername"
      FROM lead_activities a JOIN users u ON u.id = a.intern_id LEFT JOIN users m ON m.id = u.reports_to_id JOIN leads l ON l.id = a.lead_id
      WHERE ${where} ORDER BY a.created_at DESC LIMIT ${input.limit ?? 200}`),
  ]);
  const reasons = rowsOf<{ reason: string; count: number }>(byReason);
  const people = rowsOf<{ internId: string; username: string; count: number }>(byIntern);
  return {
    byReason: reasons.map((r) => ({ reason: r.reason, count: Number(r.count) })),
    byIntern: people.map((r) => ({ ...r, count: Number(r.count) })),
    items: rowsOf(items),
    total: people.reduce((t, p) => t + Number(p.count), 0),
  };
}

// ---------- green cases ----------
export interface TimelineEntry { at: string; from: string | null; to: string; note: string | null; dotDelta: number }
export async function greenCases(db: DB, input: { from: string; to: string; internIds: string[]; limit?: number }) {
  if (!input.internIds.length) return [];
  const sold = rowsOf<{ lead_id: string; intern_id: string; username: string; sold_at: Date | string; phone: string | null; lead_username: string | null }>(await db.execute(sql`
    SELECT a.lead_id, a.intern_id, u.username, a.created_at AS sold_at, l.phone, l.username AS lead_username
    FROM lead_activities a JOIN users u ON u.id = a.intern_id JOIN leads l ON l.id = a.lead_id
    WHERE a.to_status = 'sold' AND a.intern_id IN (${uuidList(input.internIds)})
      AND (a.created_at AT TIME ZONE 'Asia/Dhaka')::date BETWEEN ${input.from}::date AND ${input.to}::date
    ORDER BY a.created_at DESC LIMIT ${input.limit ?? 100}`));
  if (!sold.length) return [];
  const acts = rowsOf<{ lead_id: string; created_at: Date | string; from_status: string | null; to_status: string; note: string | null; dot_delta: number }>(await db.execute(sql`
    SELECT lead_id, created_at, from_status, to_status, note, dot_delta FROM lead_activities
    WHERE lead_id IN (${uuidList(sold.map((s) => s.lead_id))}) ORDER BY lead_id, created_at, id`));
  const byLead = new Map<string, TimelineEntry[]>();
  for (const a of acts) {
    const list = byLead.get(a.lead_id) ?? [];
    list.push({ at: new Date(a.created_at).toISOString(), from: a.from_status, to: a.to_status, note: a.note, dotDelta: Number(a.dot_delta) });
    byLead.set(a.lead_id, list);
  }
  return sold.map((s) => {
    const timeline = byLead.get(s.lead_id) ?? [];
    const soldAt = new Date(s.sold_at);
    const first = timeline.find((t) => t.from === 'assigned') ?? timeline[0];
    const firstMessageAt = first ? first.at : null;
    return {
      lead: { id: s.lead_id, phone: s.phone, username: s.lead_username },
      intern: { id: s.intern_id, username: s.username },
      firstMessageAt, soldAt: soldAt.toISOString(),
      daysToSell: firstMessageAt ? dayDiff(dhakaDay(new Date(firstMessageAt)), dhakaDay(soldAt)) : 0,
      messageCount: timeline.length, // logged steps on this lead (Nexta never sees the chat itself)
      timeline,
    };
  });
}

// ---------- people health + HR overview ----------
export interface HealthRow {
  internId: string; username: string; managerId: string | null; managerUsername: string | null;
  missingReports7d: number; expectedReports7d: number; submittedReports7d: number;
  noActivityDays: number; dotWeek: number; msgs7d: number; sold7d: number; flags: HealthFlag[];
}
/** Report window = the 7 full Dhaka days before today (today is still in progress). A day only counts once the intern's account existed. */
export async function peopleHealth(db: DB, internIds: string[], opts: { today?: string } = {}): Promise<HealthRow[]> {
  if (!internIds.length) return [];
  const today = opts.today ?? dhakaDay();
  const winFrom = addDays(today, -7), winTo = addDays(today, -1), weekFrom = addDays(today, -6);
  const list = uuidList(internIds);
  const [people, reps, act] = await Promise.all([
    db.execute(sql`SELECT u.id, u.username, u.reports_to_id AS manager_id, m.username AS manager_username,
        to_char((u.created_at AT TIME ZONE 'Asia/Dhaka')::date, 'YYYY-MM-DD') AS created_day
      FROM users u LEFT JOIN users m ON m.id = u.reports_to_id WHERE u.id IN (${list}) ORDER BY u.username`),
    db.execute(sql`SELECT intern_id AS id, count(*)::int AS n FROM daily_reports
      WHERE intern_id IN (${list}) AND status IN ('submitted', 'manager_approved', 'hr_reviewed') AND day BETWEEN ${winFrom}::date AND ${winTo}::date GROUP BY intern_id`),
    db.execute(sql`SELECT intern_id AS id,
        to_char(max((created_at AT TIME ZONE 'Asia/Dhaka')::date), 'YYYY-MM-DD') AS last_day,
        coalesce(sum(dot_delta) FILTER (WHERE (created_at AT TIME ZONE 'Asia/Dhaka')::date >= ${weekFrom}::date), 0)::int AS dot_week,
        count(*) FILTER (WHERE from_status = 'assigned' AND (created_at AT TIME ZONE 'Asia/Dhaka')::date >= ${weekFrom}::date)::int AS msgs,
        count(*) FILTER (WHERE to_status = 'sold' AND (created_at AT TIME ZONE 'Asia/Dhaka')::date >= ${weekFrom}::date)::int AS sold
      FROM lead_activities WHERE intern_id IN (${list}) GROUP BY intern_id`),
  ]);
  const subBy = new Map(rowsOf<{ id: string; n: number }>(reps).map((r) => [r.id, Number(r.n)]));
  const actBy = new Map(rowsOf<{ id: string; last_day: string; dot_week: number; msgs: number; sold: number }>(act).map((r) => [r.id, r]));
  return rowsOf<{ id: string; username: string; manager_id: string | null; manager_username: string | null; created_day: string }>(people).map((p) => {
    let expected = 0;
    for (let k = 0; k < 7; k++) if (addDays(winFrom, k) >= p.created_day) expected++;
    const submitted = Math.min(subBy.get(p.id) ?? 0, expected);
    const a = actBy.get(p.id);
    const row = {
      internId: p.id, username: p.username, managerId: p.manager_id, managerUsername: p.manager_username,
      missingReports7d: expected - submitted, expectedReports7d: expected, submittedReports7d: submitted,
      noActivityDays: Math.max(0, dayDiff(a?.last_day ?? p.created_day, today)),
      dotWeek: Number(a?.dot_week ?? 0), msgs7d: Number(a?.msgs ?? 0), sold7d: Number(a?.sold ?? 0),
    };
    return { ...row, flags: healthFlags(row) };
  });
}

const pct = (n: number, d: number) => (d === 0 ? 100 : Math.round((n / d) * 100));
/** Pure: compliance % (reports submitted / expected, last 7 days) overall and one card per manager. */
export function overviewOf(rows: HealthRow[]) {
  const sum = (r: HealthRow[], k: 'expectedReports7d' | 'submittedReports7d') => r.reduce((t, x) => t + x[k], 0);
  const groups = new Map<string, HealthRow[]>();
  for (const r of rows) { const k = r.managerId ?? 'none'; groups.set(k, [...(groups.get(k) ?? []), r]); }
  return {
    compliance: { expected: sum(rows, 'expectedReports7d'), submitted: sum(rows, 'submittedReports7d'), pct: pct(sum(rows, 'submittedReports7d'), sum(rows, 'expectedReports7d')) },
    managers: [...groups.entries()].map(([managerId, g]) => ({
      managerId: managerId === 'none' ? null : managerId, username: g[0]!.managerUsername ?? '(no manager)', interns: g.length,
      msgs7d: g.reduce((t, x) => t + x.msgs7d, 0), sold7d: g.reduce((t, x) => t + x.sold7d, 0), dotWeek: g.reduce((t, x) => t + x.dotWeek, 0),
      compliancePct: pct(sum(g, 'submittedReports7d'), sum(g, 'expectedReports7d')), flagged: g.filter((x) => x.flags.length > 0).length,
    })).sort((a, b) => a.username.localeCompare(b.username)),
  };
}

// ---------- case reviews ----------
export interface NewReview {
  kind: 'red' | 'green'; reviewerId: string; internId?: string | null; leadId?: string | null;
  periodFrom?: string | null; periodTo?: string | null; summary: string; details: Record<string, unknown>; scope: Scope;
}
export async function createCaseReview(db: DB, r: NewReview) {
  let internId = r.internId ?? null;
  if (internId) await resolveInternIds(db, r.scope, { internId }); // throws 404 when not in scope
  if (r.leadId) {
    const [lead] = await db.select({ id: leads.id, assignedTo: leads.assignedTo, status: leads.status }).from(leads).where(eq(leads.id, r.leadId));
    if (!lead || !lead.assignedTo || !inScope(r.scope, lead.assignedTo)) throw new DomainError('not_found', 'Lead not found');
    if (r.kind === 'green' && lead.status !== 'sold') throw new DomainError('conflict', 'Only a sold lead can have a green review');
    if (internId && internId !== lead.assignedTo) throw new DomainError('unprocessable', 'That lead belongs to another intern');
    internId = lead.assignedTo;
  } else if (r.kind === 'green') {
    throw new DomainError('unprocessable', 'A green review needs the sold lead');
  }
  const [row] = await db.insert(caseReviews).values({
    kind: r.kind, reviewerId: r.reviewerId, internId, leadId: r.leadId ?? null,
    periodFrom: r.periodFrom ?? null, periodTo: r.periodTo ?? null, summary: r.summary, details: r.details,
  }).returning();
  return row!;
}

/** Reviews the caller may see: about an intern in scope, or general ones (no intern). Newest first. */
export async function listCaseReviews(db: DB, f: { kind?: 'red' | 'green'; from?: string; to?: string; scope: Scope; page: number; pageSize: number }) {
  const reviewer = alias(users, 'reviewer'), intern = alias(users, 'intern_user');
  if (f.scope !== 'all' && !f.scope.length) return { items: [], total: 0, page: f.page, pageSize: f.pageSize };
  const where = and(
    f.kind ? eq(caseReviews.kind, f.kind) : undefined,
    f.from ? sql`(${caseReviews.createdAt} AT TIME ZONE 'Asia/Dhaka')::date >= ${f.from}::date` : undefined,
    f.to ? sql`(${caseReviews.createdAt} AT TIME ZONE 'Asia/Dhaka')::date <= ${f.to}::date` : undefined,
    f.scope === 'all' ? undefined : or(isNull(caseReviews.internId), inArray(caseReviews.internId, f.scope)),
  );
  const items = await db.select({
    id: caseReviews.id, kind: caseReviews.kind, reviewerId: caseReviews.reviewerId, reviewer: reviewer.username,
    internId: caseReviews.internId, intern: intern.username, leadId: caseReviews.leadId,
    periodFrom: caseReviews.periodFrom, periodTo: caseReviews.periodTo, summary: caseReviews.summary, details: caseReviews.details, createdAt: caseReviews.createdAt,
  }).from(caseReviews).innerJoin(reviewer, eq(reviewer.id, caseReviews.reviewerId)).leftJoin(intern, eq(intern.id, caseReviews.internId))
    .where(where).orderBy(desc(caseReviews.createdAt)).limit(f.pageSize).offset((f.page - 1) * f.pageSize);
  const [{ n } = { n: 0 }] = await db.select({ n: sql<number>`count(*)::int` }).from(caseReviews).where(where);
  return { items, total: Number(n), page: f.page, pageSize: f.pageSize };
}
