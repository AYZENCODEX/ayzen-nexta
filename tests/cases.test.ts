import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { eq, inArray } from 'drizzle-orm';
import * as schema from '../db/schema';
import { auditLog, caseReviews, dailyReports, leadActivities, leads, users } from '../db/schema';
import { seedDemo } from '../db/seed';
import {
  createCaseReview, dayDiff, greenCases, healthFlags, listCaseReviews, normalizeReason, overviewOf, peopleHealth, redDotSummary, resolveInternIds,
} from '../db/queries/cases';
import { addDays, dhakaDay } from '../shared/time';
import { createApp } from '../server/app';

const db = drizzle(new PGlite(), { schema });
const PW = 'Nexta@123';
const today = dhakaDay();
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000);
const id: Record<string, string> = {};
const ck: Record<string, string> = {};
let server: Server;
let base = '';
let seq = 0;
let soldLeadId = '';
let oldSoldLeadId = '';
let openLeadId = '';
const FROM = addDays(today, -29);
const a = () => [id.intern_a1!, id.intern_a2!, id.intern_a3!];

const call = (path: string, init: { cookie?: string; body?: unknown; method?: string } = {}) =>
  fetch(base + path, {
    method: init.method ?? (init.body !== undefined ? 'POST' : 'GET'),
    headers: { 'content-type': 'application/json', ...(init.cookie ? { cookie: init.cookie } : {}) },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
async function loginAs(username: string) {
  const res = await call('/api/auth/login', { body: { username, password: PW } });
  assert.equal(res.status, 200, `login ${username}`);
  return (res.headers.get('set-cookie') ?? '').split(';')[0]!;
}
async function mkLead(who: string, status: 'assigned' | 'sold' | 'no_seen' = 'assigned') {
  seq++;
  const [l] = await db.insert(leads).values({ phone: `+88016000${String(seq).padStart(5, '0')}`, source: 's22', addedBy: id.manager1!, assignedTo: id[who]!, status }).returning();
  return l!;
}
const act = (leadId: string, who: string, from: string | null, to: string, o: { h?: number; reason?: string; note?: string; delta?: number } = {}) =>
  db.insert(leadActivities).values({
    leadId, internId: id[who]!, fromStatus: from as any, toStatus: to as any, dotDelta: o.delta ?? 0,
    redReason: o.reason ?? null, note: o.note ?? null, createdAt: hoursAgo(o.h ?? 0),
  });

before(async () => {
  await migrate(db, { migrationsFolder: new URL('../db/migrations', import.meta.url).pathname });
  await seedDemo(db);
  for (const u of await db.select({ id: users.id, username: users.username }).from(users)) id[u.username] = u.id;

  // red activities: three spellings of one reason (a1 x2, a2 x1), one other reason (a2), one from manager2's intern
  const reds: [string, string][] = [['intern_a1', 'Seen but ignored'], ['intern_a1', 'seen but ignored '], ['intern_a2', 'SEEN  but   ignored'], ['intern_a2', 'Too expensive'], ['intern_b1', 'Seen but ignored']];
  for (const [who, reason] of reds) { const l = await mkLead(who, 'no_seen'); await act(l.id, who, 'messaged', 'no_seen', { reason, delta: -2, h: 2 }); }
  // a red activity outside the default 30 days and a red one without a reason: neither is counted
  const old = await mkLead('intern_a1', 'no_seen'); await act(old.id, 'intern_a1', 'messaged', 'no_seen', { reason: 'Seen but ignored', h: 24 * 40 });
  const blank = await mkLead('intern_a3', 'no_seen'); await act(blank.id, 'intern_a3', 'messaged', 'no_seen', { reason: '   ', h: 24 * 5 });

  // green case: first message 5 days ago, reply 3 days ago, sold now (all shifted by whole days -> same Dhaka day gaps)
  const sold = await mkLead('intern_a1', 'sold'); soldLeadId = sold.id;
  await act(sold.id, 'intern_a1', 'assigned', 'messaged', { h: 24 * 5, delta: 1, note: 'sent the intro' });
  await act(sold.id, 'intern_a1', 'messaged', 'replied', { h: 24 * 3, delta: 1, note: 'asked about price' });
  await act(sold.id, 'intern_a1', 'replied', 'sold', { h: 0, delta: 3, note: 'took the 6 month plan' });
  // sold 40 days ago: outside the default range
  const oldSold = await mkLead('intern_a2', 'sold'); oldSoldLeadId = oldSold.id;
  await act(oldSold.id, 'intern_a2', 'assigned', 'messaged', { h: 24 * 42 }); await act(oldSold.id, 'intern_a2', 'replied', 'sold', { h: 24 * 40 });
  openLeadId = (await mkLead('intern_a3', 'assigned')).id;

  server = createApp(db, { loginLimit: 1000 }).listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const n of ['hr1', 'president', 'copresident', 'manager1', 'cfo', 'intern_a1']) ck[n] = await loginAs(n);
});
after(() => { server?.close(); });

describe('pure helpers', () => {
  test('normalizeReason', () => {
    assert.equal(normalizeReason('Seen but ignored'), normalizeReason('  seen but ignored '));
    assert.equal(normalizeReason('SEEN  but\tignored'), 'seen but ignored');
  });
  test('dayDiff', () => { assert.equal(dayDiff('2026-11-30', '2026-12-05'), 5); assert.equal(dayDiff('2026-12-05', '2026-12-05'), 0); });
  test('healthFlags', () => {
    assert.deepEqual(healthFlags({ missingReports7d: 0, noActivityDays: 1, dotWeek: 0 }), []);
    assert.deepEqual(healthFlags({ missingReports7d: 1, noActivityDays: 2, dotWeek: -1 }), ['missing_reports', 'no_activity', 'negative_dot']);
  });
});

describe('redDotSummary', () => {
  test('"Seen but ignored" / "seen but ignored " / "SEEN  but   ignored" are one reason', async () => {
    const r = await redDotSummary(db, { from: FROM, to: today, internIds: a() });
    assert.deepEqual(r.byReason, [{ reason: 'seen but ignored', count: 3 }, { reason: 'too expensive', count: 1 }]);
    assert.equal(r.total, 4);
    assert.equal(r.items.length, 4);
  });
  test('byIntern, date range and blank reasons', async () => {
    const r = await redDotSummary(db, { from: FROM, to: today, internIds: a() });
    assert.deepEqual(r.byIntern.map((x) => [x.username, x.count]), [['intern_a1', 2], ['intern_a2', 2]]);
    const wide = await redDotSummary(db, { from: addDays(today, -60), to: today, internIds: a() });
    assert.equal(wide.byReason[0]!.count, 4); // now includes the 40-day-old one
    assert.equal((await redDotSummary(db, { from: FROM, to: today, internIds: [] })).total, 0);
  });
  test('only the given interns are counted', async () => {
    const all = await redDotSummary(db, { from: FROM, to: today, internIds: [...a(), id.intern_b1!] });
    assert.equal(all.byReason[0]!.count, 4);
  });
});

describe('greenCases', () => {
  test('daysToSell, first message, timeline', async () => {
    const g = await greenCases(db, { from: FROM, to: today, internIds: a() });
    assert.equal(g.length, 1);
    const c = g[0]!;
    assert.equal(c.lead.id, soldLeadId);
    assert.equal(c.intern.username, 'intern_a1');
    assert.equal(c.daysToSell, 5);
    assert.equal(c.messageCount, 3);
    assert.deepEqual(c.timeline.map((t) => t.to), ['messaged', 'replied', 'sold']);
    assert.equal(c.timeline[1]!.note, 'asked about price');
    assert.ok(new Date(c.firstMessageAt!) < new Date(c.soldAt));
  });
  test('range picks the older sale too', async () => {
    const g = await greenCases(db, { from: addDays(today, -60), to: today, internIds: a() });
    assert.deepEqual(g.map((x) => x.lead.id).sort(), [soldLeadId, oldSoldLeadId].sort());
  });
});

describe('peopleHealth', () => {
  test('missing reports, inactivity, negative dot, compliance', async () => {
    // make the a-interns 10 days old, then give them different histories
    await db.update(users).set({ createdAt: hoursAgo(24 * 10) }).where(inArray(users.id, a()));
    const rep = (who: string, off: number) => ({ internId: id[who]!, day: addDays(today, off), status: 'submitted' as const });
    await db.insert(dailyReports).values([
      ...[-1, -2, -3, -4, -5, -6, -7].map((o) => rep('intern_a1', o)),
      ...[-1, -2, -3, -4].map((o) => rep('intern_a2', o)),
      { ...rep('intern_a3', -1), status: 'draft' as const }, // a draft is not a report
    ]);

    const rows = await peopleHealth(db, a());
    const by = Object.fromEntries(rows.map((r) => [r.username, r]));
    assert.equal(by.intern_a1!.missingReports7d, 0);
    assert.equal(by.intern_a1!.noActivityDays, 0); // activity today
    assert.deepEqual(by.intern_a1!.flags, []);
    assert.equal(by.intern_a2!.missingReports7d, 3);
    assert.equal(by.intern_a2!.noActivityDays, 0); // two red activities 2 hours ago
    assert.ok(by.intern_a2!.dotWeek < 0);
    assert.deepEqual(by.intern_a2!.flags, ['missing_reports', 'negative_dot']);
    assert.equal(by.intern_a3!.missingReports7d, 7);
    assert.equal(by.intern_a3!.managerUsername, 'manager1');
    assert.equal(by.intern_a3!.noActivityDays, 5); // last activity 5 days ago
    assert.deepEqual(by.intern_a3!.flags, ['missing_reports', 'no_activity']);

    const o = overviewOf(rows);
    assert.deepEqual(o.compliance, { expected: 21, submitted: 11, pct: 52 });
    assert.equal(o.managers.length, 1);
    assert.deepEqual([o.managers[0]!.username, o.managers[0]!.interns, o.managers[0]!.flagged], ['manager1', 3, 2]);
  });
  test('a brand new intern is not blamed for days before the account existed', async () => {
    const [row] = await peopleHealth(db, [id.intern_b1!]);
    assert.equal(row!.expectedReports7d, 0);
    assert.equal(row!.missingReports7d, 0);
  });
  test('overviewOf with nobody is 100%', () => { assert.equal(overviewOf([]).compliance.pct, 100); });
});

describe('resolveInternIds + case reviews', () => {
  test('scope, manager filter, unknown ids', async () => {
    assert.equal((await resolveInternIds(db, 'all')).length, 6);
    assert.equal((await resolveInternIds(db, 'all', { managerId: id.manager1! })).length, 3);
    assert.deepEqual(await resolveInternIds(db, []), []);
    await assert.rejects(resolveInternIds(db, [id.intern_a1!], { internId: id.intern_a2! }), /not found/i);
    await assert.rejects(resolveInternIds(db, [id.intern_a1!], { managerId: id.manager1! }), /not found/i);
  });
  test('red review saved and listed; green needs a sold lead', async () => {
    const red = await createCaseReview(db, { kind: 'red', reviewerId: id.hr1!, periodFrom: FROM, periodTo: today, summary: 'Too many seen-but-ignored', details: { cause: 'weak opener', action: 'new script' }, scope: 'all' });
    assert.equal(red.kind, 'red');
    await assert.rejects(createCaseReview(db, { kind: 'green', reviewerId: id.hr1!, summary: 's', details: {}, scope: 'all' }), /needs the sold lead/);
    await assert.rejects(createCaseReview(db, { kind: 'green', reviewerId: id.hr1!, leadId: openLeadId, summary: 's', details: {}, scope: 'all' }), /sold/);
    await assert.rejects(createCaseReview(db, { kind: 'red', reviewerId: id.hr1!, internId: id.intern_a1!, summary: 's', details: {}, scope: [id.intern_a2!] }), /not found/i);
    const green = await createCaseReview(db, { kind: 'green', reviewerId: id.president!, leadId: soldLeadId, summary: 'Warm follow-up', details: { approach: 'x', messagesSent: 3, whatTheyBought: '6m' }, scope: 'all' });
    assert.equal(green.internId, id.intern_a1); // taken from the lead
    const list = await listCaseReviews(db, { scope: 'all', page: 1, pageSize: 20 });
    assert.equal(list.total, 2);
    assert.equal((await listCaseReviews(db, { kind: 'green', scope: 'all', page: 1, pageSize: 20 })).items[0]!.intern, 'intern_a1');
    // an intern outside the scope hides that review, a general one stays visible
    assert.equal((await listCaseReviews(db, { scope: [id.intern_a2!], page: 1, pageSize: 20 })).total, 1);
    await db.delete(caseReviews);
  });
});

describe('API', () => {
  const get = (who: string | null, path: string) => call(path, { cookie: who ? ck[who] : undefined });
  const redBody = { kind: 'red', periodFrom: FROM, periodTo: today, summary: 'Why we lose', details: { cause: 'opener', action: 'script' } };

  test('401 without a session, 403 without case:review', async () => {
    assert.equal((await get(null, '/api/hr/red-dots')).status, 401);
    for (const who of ['manager1', 'cfo', 'intern_a1']) {
      for (const p of ['/api/hr/red-dots', '/api/hr/people-health', '/api/hr/overview', '/api/green-cases', '/api/case-reviews']) assert.equal((await get(who, p)).status, 403, `${who} ${p}`);
      assert.equal((await call('/api/case-reviews', { cookie: ck[who], body: redBody })).status, 403);
    }
  });
  test('HR red dots: grouped reasons, manager and intern filters', async () => {
    const b: any = await (await get('hr1', '/api/hr/red-dots')).json();
    assert.deepEqual(b.byReason[0], { reason: 'seen but ignored', count: 4 }); // incl. manager2's intern
    const m1: any = await (await get('hr1', `/api/hr/red-dots?managerId=${id.manager1}`)).json();
    assert.equal(m1.byReason[0].count, 3);
    const one: any = await (await get('hr1', `/api/hr/red-dots?internId=${id.intern_a2}&from=${FROM}&to=${today}`)).json();
    assert.equal(one.total, 2);
    assert.equal((await get('hr1', `/api/hr/red-dots?internId=${id.manager1}`)).status, 404); // not an intern
    assert.equal((await get('hr1', '/api/hr/red-dots?from=2026-13-01')).status, 400);
    assert.equal((await get('hr1', `/api/hr/red-dots?from=${today}&to=${addDays(today, -3)}`)).status, 400);
  });
  test('people health + overview', async () => {
    const rows: any[] = await (await get('hr1', '/api/hr/people-health')).json();
    assert.equal(rows.length, 6);
    assert.ok('missingReports7d' in rows[0] && 'noActivityDays' in rows[0] && 'dotWeek' in rows[0] && Array.isArray(rows[0].flags));
    const o: any = await (await get('hr1', '/api/hr/overview')).json();
    assert.ok(o.compliance.pct >= 0 && o.compliance.pct <= 100);
    assert.equal(o.managers.length, 2);
  });
  test('green cases for Co-President / President', async () => {
    for (const who of ['copresident', 'president']) {
      const g: any[] = await (await get(who, '/api/green-cases')).json();
      assert.equal(g.length, 1);
      assert.equal(g[0].daysToSell, 5);
    }
  });
  test('create + list reviews, validation, audit', async () => {
    const res = await call('/api/case-reviews', { cookie: ck.hr1, body: redBody });
    assert.equal(res.status, 201);
    const created: any = await res.json();
    assert.equal(created.reviewerId, id.hr1);
    const green = await call('/api/case-reviews', { cookie: ck.president, body: { kind: 'green', leadId: soldLeadId, summary: 'How it happened', details: { approach: 'follow up', messagesSent: 4, whatTheyBought: '6 month plan' } } });
    assert.equal(green.status, 201);
    const list: any = await (await get('hr1', '/api/case-reviews?kind=red')).json();
    assert.equal(list.total, 1);
    assert.equal(list.items[0].reviewer, 'hr1');
    assert.equal(((await (await get('hr1', '/api/case-reviews')).json()) as any).total, 2);
    // bad bodies
    assert.equal((await call('/api/case-reviews', { cookie: ck.hr1, body: { ...redBody, details: { cause: 'x' } } })).status, 400);
    assert.equal((await call('/api/case-reviews', { cookie: ck.hr1, body: { ...redBody, summary: '  ' } })).status, 400);
    assert.equal((await call('/api/case-reviews', { cookie: ck.hr1, body: { ...redBody, extra: 1 } })).status, 400);
    assert.equal((await call('/api/case-reviews', { cookie: ck.hr1, body: { kind: 'green', summary: 's', details: { approach: 'a', messagesSent: 1, whatTheyBought: 'b' } } })).status, 400); // green without leadId
    assert.equal((await call('/api/case-reviews', { cookie: ck.hr1, body: { kind: 'green', leadId: openLeadId, summary: 's', details: { approach: 'a', messagesSent: 1, whatTheyBought: 'b' } } })).status, 409);
    assert.equal((await call('/api/case-reviews', { cookie: ck.hr1, body: { ...redBody, internId: '00000000-0000-4000-8000-000000000000' } })).status, 404);
    const audits = await db.select().from(auditLog).where(eq(auditLog.action, 'case.review'));
    assert.equal(audits.length, 2);
  });
});
