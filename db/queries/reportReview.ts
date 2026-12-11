// S14 — review side of daily reports: queue, detail, the day's activities, the two review steps, missing list.
import { and, asc, desc, eq, inArray, isNull, notInArray, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { INTERN_ROLES } from '../../shared/roles';
import { DomainError } from '../errors';
import { dailyReports, leadActivities, leads, profiles, uploads, users } from '../schema';
import type { DB } from '../types';
import { inScope } from './hierarchy';
import { isLate, type DailyReport } from './reports';

type Scope = 'all' | string[];

/** Reviewers never see drafts: those belong to the intern until they submit. */
export const REVIEW_STATUSES = ['submitted', 'returned', 'manager_approved', 'hr_reviewed'] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];
/** A report counts as "in" once it has entered (or passed) the review chain. */
const IN_CHAIN = ['submitted', 'manager_approved', 'hr_reviewed'] as const;

const reportNotFound = () => new DomainError('not_found', 'Report not found');

const internUser = alias(users, 'report_intern');
const managerUser = alias(users, 'report_intern_manager');

export type ReportListItem = {
  id: string; day: string; status: DailyReport['status'];
  internId: string; internUsername: string; internFullName: string | null; managerUsername: string | null;
  msgs: number; replies: number; interested: number; convinced: number; sold: number; redCount: number;
  isLate: boolean; submittedAt: Date | null; managerAt: Date | null; hrAt: Date | null;
};

export type ReportListFilter = {
  scope: Scope; statuses?: readonly ReviewStatus[]; day?: string; internId?: string; page: number; pageSize: number;
};

/** Scoped, paged queue. Newest day first, then by intern name. */
export async function listReportsForReview(db: DB, f: ReportListFilter) {
  if (f.scope !== 'all' && f.scope.length === 0) return { items: [] as ReportListItem[], total: 0, page: f.page, pageSize: f.pageSize };
  const conds: SQL[] = [inArray(dailyReports.status, [...(f.statuses?.length ? f.statuses : REVIEW_STATUSES)])];
  if (f.scope !== 'all') conds.push(inArray(dailyReports.internId, f.scope));
  if (f.day) conds.push(eq(dailyReports.day, f.day));
  if (f.internId) conds.push(eq(dailyReports.internId, f.internId));
  const where = and(...conds);

  const [{ n } = { n: 0 }] = await db.select({ n: sql<number>`count(*)::int` }).from(dailyReports).where(where);
  const rows = await db
    .select({
      r: dailyReports, internUsername: internUser.username, internFullName: profiles.fullName, managerUsername: managerUser.username,
    })
    .from(dailyReports)
    .innerJoin(internUser, eq(internUser.id, dailyReports.internId))
    .leftJoin(managerUser, eq(managerUser.id, internUser.reportsToId))
    .leftJoin(profiles, eq(profiles.userId, internUser.id))
    .where(where)
    .orderBy(desc(dailyReports.day), asc(internUser.username))
    .limit(f.pageSize)
    .offset((f.page - 1) * f.pageSize);

  const items: ReportListItem[] = rows.map(({ r, internUsername, internFullName, managerUsername }) => ({
    id: r.id, day: r.day, status: r.status,
    internId: r.internId, internUsername, internFullName, managerUsername,
    msgs: r.msgs, replies: r.replies, interested: r.interested, convinced: r.convinced, sold: r.sold, redCount: r.redCount,
    isLate: isLate(r), submittedAt: r.submittedAt, managerAt: r.managerAt, hrAt: r.hrAt,
  }));
  return { items, total: Number(n), page: f.page, pageSize: f.pageSize };
}

/** A non-draft report whose intern is in the caller's scope, else 404 (out of scope looks missing). */
export async function getReviewableReport(db: DB, reportId: string, scope: Scope): Promise<DailyReport> {
  const [row] = await db.select().from(dailyReports).where(eq(dailyReports.id, reportId));
  if (!row || row.status === 'draft' || !inScope(scope, row.internId)) throw reportNotFound();
  return row;
}

export type ReportDetail = {
  report: DailyReport;
  intern: { id: string; username: string; fullName: string | null; role: string; pool: string | null; managerUsername: string | null };
  proofs: { id: string; url: string; mime: string; size: number }[];
  isLate: boolean;
};

/** Report + intern + proof urls (chat_proof uploads that still exist, in the order the intern saved them). */
export async function getReportDetail(db: DB, reportId: string, scope: Scope): Promise<ReportDetail> {
  const report = await getReviewableReport(db, reportId, scope);
  const [who] = await db
    .select({
      id: internUser.id, username: internUser.username, fullName: profiles.fullName, role: internUser.role,
      pool: internUser.pool, managerUsername: managerUser.username,
    })
    .from(internUser)
    .leftJoin(managerUser, eq(managerUser.id, internUser.reportsToId))
    .leftJoin(profiles, eq(profiles.userId, internUser.id))
    .where(eq(internUser.id, report.internId));
  if (!who) throw reportNotFound();

  const ids = report.chatProof ?? [];
  const found = ids.length
    ? await db.select({ id: uploads.id, mime: uploads.mime, size: uploads.size }).from(uploads)
        .where(and(inArray(uploads.id, ids), eq(uploads.ownerId, report.internId)))
    : [];
  const byId = new Map(found.map((u) => [u.id, u]));
  const proofs = ids.flatMap((id) => {
    const u = byId.get(id);
    return u ? [{ id: u.id, url: `/api/uploads/${u.id}`, mime: u.mime, size: u.size }] : [];
  });
  return { report, intern: who, proofs, isLate: isLate(report) };
}

export type DayActivity = {
  leadId: string; username: string | null; fromStatus: string | null; toStatus: string;
  dotDelta: number; redReason: string | null; note: string | null; createdAt: Date;
};

/** The intern's lead activities on the report's Dhaka day, oldest first. */
export async function activitiesOfReport(db: DB, reportId: string, scope: Scope): Promise<DayActivity[]> {
  const report = await getReviewableReport(db, reportId, scope);
  const rows = await db
    .select({
      leadId: leadActivities.leadId, username: leads.username, phone: leads.phone,
      fromStatus: leadActivities.fromStatus, toStatus: leadActivities.toStatus, dotDelta: leadActivities.dotDelta,
      redReason: leadActivities.redReason, note: leadActivities.note, createdAt: leadActivities.createdAt,
    })
    .from(leadActivities)
    .innerJoin(leads, eq(leads.id, leadActivities.leadId))
    .where(and(
      eq(leadActivities.internId, report.internId),
      sql`(${leadActivities.createdAt} AT TIME ZONE 'Asia/Dhaka')::date = ${report.day}::date`,
    ))
    .orderBy(asc(leadActivities.createdAt));
  return rows.map(({ phone, username, ...x }) => ({ ...x, username: username ?? phone }));
}

export type ReviewInput = {
  reportId: string; actorId: string; scope: Scope; decision: 'approve' | 'return'; note?: string | null;
};

/**
 * One review step. Manager: submitted -> manager_approved | returned. HR: manager_approved -> hr_reviewed | returned.
 * Out of scope / missing -> 404, wrong status -> 409. The status guard is repeated in the UPDATE so two
 * reviewers clicking at once cannot both win.
 */
async function review(db: DB, step: 'manager' | 'hr', i: ReviewInput): Promise<DailyReport> {
  const current = await getReviewableReport(db, i.reportId, i.scope);
  const expected = step === 'manager' ? 'submitted' : 'manager_approved';
  const wrongStatus = () =>
    new DomainError('conflict', step === 'manager'
      ? `Only a submitted report can get the manager review (this one is ${current.status.replace(/_/g, ' ')})`
      : `Only a manager-approved report can get the HR review (this one is ${current.status.replace(/_/g, ' ')})`);
  if (current.status !== expected) throw wrongStatus();

  const note = i.note?.trim() ? i.note.trim() : null;
  const approve = i.decision === 'approve';
  const set: Partial<typeof dailyReports.$inferInsert> = step === 'manager'
    ? {
        status: approve ? 'manager_approved' : 'returned',
        managerId: i.actorId, managerAt: new Date(), managerNote: note,
        hrId: null, hrAt: null, hrNote: null, // a fresh manager decision starts a fresh cycle
      }
    : { status: approve ? 'hr_reviewed' : 'returned', hrId: i.actorId, hrAt: new Date(), hrNote: note };

  const [updated] = await db.update(dailyReports).set(set)
    .where(and(eq(dailyReports.id, i.reportId), eq(dailyReports.status, expected))).returning();
  if (!updated) throw wrongStatus(); // someone else reviewed it in the meantime
  return updated;
}
export const managerReview = (db: DB, i: ReviewInput) => review(db, 'manager', i);
export const hrReview = (db: DB, i: ReviewInput) => review(db, 'hr', i);

export type MissingRow = { internId: string; username: string; managerUsername: string | null; status: DailyReport['status'] | null };

/**
 * Active interns in scope with no report that has entered the chain for `day`.
 * `status` is null when they have no report row at all, otherwise their draft/returned status.
 */
export async function missingReports(db: DB, scope: Scope, day: string): Promise<MissingRow[]> {
  if (scope !== 'all' && scope.length === 0) return [];
  const conds: (SQL | undefined)[] = [
    inArray(users.role, [...INTERN_ROLES]),
    eq(users.isActive, true),
    or(isNull(dailyReports.status), notInArray(dailyReports.status, [...IN_CHAIN])),
  ];
  if (scope !== 'all') conds.push(inArray(users.id, scope));
  return db
    .select({ internId: users.id, username: users.username, managerUsername: managerUser.username, status: dailyReports.status })
    .from(users)
    .leftJoin(managerUser, eq(managerUser.id, users.reportsToId))
    .leftJoin(dailyReports, and(eq(dailyReports.internId, users.id), eq(dailyReports.day, day)))
    .where(and(...conds))
    .orderBy(asc(managerUser.username), asc(users.username));
}
