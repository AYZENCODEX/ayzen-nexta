import { and, desc, eq, gte, inArray, lt, sql } from 'drizzle-orm';
import { RED_STATUSES } from '../../shared/dots';
import { dhakaDay } from '../../shared/time';
import { DomainError } from '../errors';
import { dailyReports, leadActivities, leads, uploads } from '../schema';
import type { DB } from '../types';
import { dayStats } from './leads';

export type DailyReport = typeof dailyReports.$inferSelect;

/** Only these can still be edited / (re)submitted by the intern. */
export const EDITABLE_STATUSES = ['draft', 'returned'] as const;
export const isEditable = (status: DailyReport['status']) => (EDITABLE_STATUSES as readonly string[]).includes(status);

export const MAX_CHAT_PROOFS = 20;
export const MIN_RED_REASON_CHARS = 10;

/** 422 with per-field messages (the route turns `fields` into `error.details`). */
export class FieldErrors extends DomainError {
  constructor(public fields: Record<string, string>, message = 'Please fix the highlighted fields') {
    super('unprocessable', message);
  }
}

const reportNotFound = () => new DomainError('not_found', 'Report not found');
const conflictLocked = () => new DomainError('conflict', 'This report was already submitted and can no longer be edited');

/** One row per (intern, Dhaka day). Safe to call concurrently: ON CONFLICT DO NOTHING, then read. */
export async function getOrCreateToday(db: DB, internId: string, now: Date = new Date()): Promise<DailyReport> {
  const day = dhakaDay(now);
  await db.insert(dailyReports).values({ internId, day })
    .onConflictDoNothing({ target: [dailyReports.internId, dailyReports.day] });
  const [row] = await db.select().from(dailyReports)
    .where(and(eq(dailyReports.internId, internId), eq(dailyReports.day, day)));
  return row!;
}

/** Owned report or 404 (someone else's report looks like a missing one). */
export async function getOwnReport(db: DB, internId: string, reportId: string): Promise<DailyReport> {
  const [row] = await db.select().from(dailyReports)
    .where(and(eq(dailyReports.id, reportId), eq(dailyReports.internId, internId)));
  if (!row) throw reportNotFound();
  return row;
}

/** Re-count msgs/replies/... from real activity. Only draft/returned reports change; others come back untouched. */
export async function refreshNumbers(db: DB, reportId: string): Promise<DailyReport> {
  const [r] = await db.select().from(dailyReports).where(eq(dailyReports.id, reportId));
  if (!r) throw reportNotFound();
  if (!isEditable(r.status)) return r;
  const s = await dayStats(db, r.internId, r.day);
  const [updated] = await db.update(dailyReports)
    .set({ msgs: s.msgs, replies: s.replies, interested: s.interested, convinced: s.convinced, sold: s.sold, redCount: s.red })
    .where(and(eq(dailyReports.id, reportId), inArray(dailyReports.status, [...EDITABLE_STATUSES])))
    .returning();
  if (updated) return updated;
  const [again] = await db.select().from(dailyReports).where(eq(dailyReports.id, reportId)); // locked meanwhile
  return again ?? r;
}

export type RedActivity = { leadId: string; username: string | null; to: string; reason: string | null; at: Date };

/** Every red-dot move the intern made on that Dhaka day (what the report must explain). */
export async function redActivitiesOfDay(db: DB, internId: string, day: string): Promise<RedActivity[]> {
  const rows = await db
    .select({
      leadId: leadActivities.leadId, username: leads.username, phone: leads.phone,
      to: leadActivities.toStatus, reason: leadActivities.redReason, at: leadActivities.createdAt,
    })
    .from(leadActivities)
    .innerJoin(leads, eq(leads.id, leadActivities.leadId))
    .where(and(
      eq(leadActivities.internId, internId),
      inArray(leadActivities.toStatus, [...RED_STATUSES]),
      sql`(${leadActivities.createdAt} AT TIME ZONE 'Asia/Dhaka')::date = ${day}::date`,
    ))
    .orderBy(leadActivities.createdAt);
  return rows.map((x) => ({ leadId: x.leadId, username: x.username ?? x.phone, to: x.to, reason: x.reason, at: x.at }));
}

export type ReportPatch = {
  chatProof?: string[]; redDotReasons?: string | null; engagementDone?: boolean; postDone?: boolean; note?: string | null;
};

/** Edit a draft/returned report. Chat proofs must be the intern's own `chat_proof` uploads. */
export async function updateReport(db: DB, internId: string, reportId: string, patch: ReportPatch): Promise<DailyReport> {
  const current = await getOwnReport(db, internId, reportId);
  if (!isEditable(current.status)) throw conflictLocked();

  const set: Partial<typeof dailyReports.$inferInsert> = {};
  if (patch.chatProof !== undefined) {
    const ids = [...new Set(patch.chatProof)];
    if (ids.length > 0) {
      const ok = await db.select({ id: uploads.id }).from(uploads)
        .where(and(inArray(uploads.id, ids), eq(uploads.ownerId, internId), eq(uploads.kind, 'chat_proof')));
      if (ok.length !== ids.length) {
        throw new FieldErrors({ chatProof: 'Use only your own chat screenshots (upload them as chat_proof)' });
      }
    }
    set.chatProof = ids;
  }
  if (patch.redDotReasons !== undefined) set.redDotReasons = patch.redDotReasons;
  if (patch.engagementDone !== undefined) set.engagementDone = patch.engagementDone;
  if (patch.postDone !== undefined) set.postDone = patch.postDone;
  if (patch.note !== undefined) set.note = patch.note;

  if (Object.keys(set).length > 0) {
    const [updated] = await db.update(dailyReports).set(set)
      .where(and(eq(dailyReports.id, reportId), inArray(dailyReports.status, [...EDITABLE_STATUSES])))
      .returning({ id: dailyReports.id });
    if (!updated) throw conflictLocked(); // submitted while we were editing
  }
  return refreshNumbers(db, reportId);
}

/** Pure: what is still missing before this report may be submitted? {} = fine. */
export function submitErrors(r: Pick<DailyReport, 'msgs' | 'redCount' | 'chatProof' | 'redDotReasons'>): Record<string, string> {
  const errors: Record<string, string> = {};
  if (r.redCount > 0 && (r.redDotReasons ?? '').trim().length < MIN_RED_REASON_CHARS) {
    errors.redDotReasons = `Explain your red dots (at least ${MIN_RED_REASON_CHARS} characters)`;
  }
  if (r.msgs > 0 && r.chatProof.length < 1) errors.chatProof = 'Attach at least one chat screenshot';
  return errors;
}

/** Late = submitted on a later Dhaka day than the report's day. */
export const isLate = (r: Pick<DailyReport, 'day' | 'submittedAt'>) =>
  r.submittedAt != null && dhakaDay(r.submittedAt) > r.day;

/** Final numbers -> validate -> status=submitted. A returned report can be submitted again. */
export async function submitReport(db: DB, internId: string, reportId: string): Promise<{ report: DailyReport; isLate: boolean }> {
  const current = await getOwnReport(db, internId, reportId);
  if (!isEditable(current.status)) throw conflictLocked();
  const fresh = await refreshNumbers(db, reportId);
  const errors = submitErrors(fresh);
  if (Object.keys(errors).length > 0) throw new FieldErrors(errors, 'Report is not complete yet');
  const [report] = await db.update(dailyReports)
    .set({ status: 'submitted', submittedAt: sql`now()` })
    .where(and(eq(dailyReports.id, reportId), inArray(dailyReports.status, [...EDITABLE_STATUSES])))
    .returning();
  if (!report) throw conflictLocked();
  return { report, isLate: isLate(report) };
}

/** History for one month ('YYYY-MM'), newest day first. */
export async function listMonth(db: DB, internId: string, month: string) {
  const start = `${month}-01`;
  const [y, m] = month.split('-').map(Number) as [number, number];
  const end = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10); // first day of next month
  const rows = await db.select().from(dailyReports)
    .where(and(eq(dailyReports.internId, internId), gte(dailyReports.day, start), lt(dailyReports.day, end)))
    .orderBy(desc(dailyReports.day));
  return rows.map((r) => ({ id: r.id, day: r.day, status: r.status, msgs: r.msgs, sold: r.sold, isLate: isLate(r) }));
}
