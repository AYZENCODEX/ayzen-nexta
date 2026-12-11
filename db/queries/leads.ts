import { and, eq, sql } from 'drizzle-orm';
import { parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js';
import { leads, leadBatches, leadActivities } from '../schema';
import { type DB, rowsOf } from '../types';
import { DomainError } from '../errors';
import { DOT, canTransition, isRed, type LeadStatus } from '../../shared/dots';

// ---------- normalisation ----------
export function normalizePhone(raw?: string | null, region: CountryCode = 'BD'): string | null {
  if (!raw) return null;
  const p = parsePhoneNumberFromString(raw.trim(), region);
  return p && p.isValid() ? p.number : null; // E.164, e.g. +8801712345678
}

/** '@Foo_Bar', 'https://t.me/foo_bar', 't.me/foo_bar' -> 'foo_bar'. Telegram rule: 5-32 chars, letters/digits/_ , starts with a letter. */
export function normalizeUsername(raw?: string | null): string | null {
  if (!raw) return null;
  let u = raw.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^(www\.)?t\.me\//, '').replace(/^@/, '').split(/[/?#]/)[0] ?? '';
  return /^[a-z][a-z0-9_]{4,31}$/.test(u) ? u : null;
}

// ---------- import ----------
export interface RawLeadRow { phone?: string | null; username?: string | null }
export interface InvalidRow { index: number; raw: RawLeadRow; reason: string }

export async function importLeads(db: DB, input: {
  batchName: string; source?: string; addedBy: string; rows: RawLeadRow[]; region?: CountryCode;
}) {
  const invalidRows: InvalidRow[] = [];
  const seenPhone = new Set<string>();
  const seenUser = new Set<string>();
  let inputDuplicates = 0;
  const valid: { phone: string | null; username: string | null }[] = [];

  input.rows.forEach((raw, index) => {
    const phone = normalizePhone(raw.phone, input.region);
    const username = normalizeUsername(raw.username);
    if (!phone && !username) {
      invalidRows.push({ index, raw, reason: raw.phone && !raw.username ? 'bad_phone' : raw.username && !raw.phone ? 'bad_username' : 'empty' });
      return;
    }
    if ((phone && seenPhone.has(phone)) || (username && seenUser.has(username))) { inputDuplicates++; return; }
    if (phone) seenPhone.add(phone);
    if (username) seenUser.add(username);
    valid.push({ phone, username });
  });

  return db.transaction(async (tx) => {
    const [batch] = await tx.insert(leadBatches).values({
      name: input.batchName, source: input.source ?? null, addedBy: input.addedBy, total: input.rows.length,
    }).returning();
    let added = 0;
    for (let i = 0; i < valid.length; i += 500) {
      const chunk = valid.slice(i, i + 500).map((v) => ({ ...v, source: input.source ?? null, batchId: batch!.id, addedBy: input.addedBy }));
      const ins = await tx.insert(leads).values(chunk).onConflictDoNothing().returning({ id: leads.id });
      added += ins.length;
    }
    const duplicates = inputDuplicates + (valid.length - added); // already in DB (any batch) or clashing on the other key
    await tx.update(leadBatches).set({ added, duplicates, invalid: invalidRows.length }).where(eq(leadBatches.id, batch!.id));
    return { batchId: batch!.id, total: input.rows.length, added, duplicates, invalid: invalidRows.length, invalidRows };
  });
}

// ---------- claim (no two interns ever get the same lead) ----------
export async function claimLeads(db: DB, internId: string, count: number, opts: { batchId?: string; source?: string } = {}) {
  const n = Math.max(1, Math.min(50, Math.floor(count)));
  const res = await db.execute(sql`
    UPDATE leads
    SET assigned_to = ${internId}::uuid, assigned_at = now(), status = 'assigned'
    WHERE id IN (
      SELECT id FROM leads
      WHERE assigned_to IS NULL AND status = 'new'
      ${opts.batchId ? sql`AND batch_id = ${opts.batchId}::uuid` : sql``}
      ${opts.source ? sql`AND source = ${opts.source}` : sql``}
      ORDER BY created_at, id
      LIMIT ${n}::int
      FOR UPDATE SKIP LOCKED
    )
    RETURNING id, phone, username, source, status`);
  return rowsOf<{ id: string; phone: string | null; username: string | null; source: string | null; status: LeadStatus }>(res);
}

// ---------- status change (+ activity + dot) ----------
export async function changeLeadStatus(db: DB, input: {
  leadId: string; internId: string; to: LeadStatus; note?: string; redReason?: string; proofUploadId?: string;
}) {
  return db.transaction(async (tx) => {
    const [lead] = await tx.select().from(leads).where(eq(leads.id, input.leadId)).for('update');
    if (!lead) throw new DomainError('not_found', 'Lead not found');
    if (lead.assignedTo !== input.internId) throw new DomainError('forbidden', 'This lead is not assigned to you');
    if (!canTransition(lead.status, input.to)) throw new DomainError('conflict', `Cannot move ${lead.status} -> ${input.to}`);
    if (isRed(input.to) && !input.redReason?.trim()) throw new DomainError('unprocessable', 'A red status needs a reason');

    const dot = DOT[input.to];
    const dotDelta = dot - lead.dot;
    const [updated] = await tx.update(leads)
      .set({ status: input.to, dot, lastActivityAt: sql`now()` })
      .where(eq(leads.id, lead.id)).returning();
    await tx.insert(leadActivities).values({
      leadId: lead.id, internId: input.internId, fromStatus: lead.status, toStatus: input.to, dotDelta,
      redReason: isRed(input.to) ? input.redReason!.trim() : null,
      note: input.note ?? null, proofUploadId: input.proofUploadId ?? null,
    });
    return { lead: updated!, dotDelta, fromStatus: lead.status };
  });
}

// ---------- today numbers (daily report + "18/30" counter) ----------
export async function dayStats(db: DB, internId: string, day: string) {
  const res = await db.execute(sql`
    SELECT
      count(*) FILTER (WHERE from_status = 'assigned')::int                                    AS msgs,
      count(*) FILTER (WHERE to_status = 'replied')::int                                       AS replies,
      count(*) FILTER (WHERE to_status = 'interested')::int                                    AS interested,
      count(*) FILTER (WHERE to_status = 'convinced')::int                                     AS convinced,
      count(*) FILTER (WHERE to_status = 'sold')::int                                          AS sold,
      count(*) FILTER (WHERE to_status IN ('no_seen','no_reply','not_interested','spam'))::int AS red,
      coalesce(sum(dot_delta), 0)::int                                                         AS dot_delta
    FROM lead_activities
    WHERE intern_id = ${internId}::uuid
      AND (created_at AT TIME ZONE 'Asia/Dhaka')::date = ${day}::date`);
  const r = rowsOf<Record<string, number>>(res)[0] ?? {};
  return {
    msgs: r.msgs ?? 0, replies: r.replies ?? 0, interested: r.interested ?? 0,
    convinced: r.convinced ?? 0, sold: r.sold ?? 0, red: r.red ?? 0, dotDelta: r.dot_delta ?? 0,
  };
}

/** Pipeline counts for one intern: { assigned: n, messaged: n, ... } */
export async function pipelineCounts(db: DB, internId: string) {
  const rows = await db.select({ status: leads.status, n: sql<number>`count(*)::int` })
    .from(leads).where(and(eq(leads.assignedTo, internId))).groupBy(leads.status);
  return Object.fromEntries(rows.map((r) => [r.status, r.n])) as Partial<Record<LeadStatus, number>>;
}
