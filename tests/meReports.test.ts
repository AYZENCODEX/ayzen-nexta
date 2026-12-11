import { test, before, beforeEach, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { and, eq, inArray } from 'drizzle-orm';
import * as schema from '../db/schema';
import { auditLog, dailyReports, leadActivities, leadBatches, leads, uploads, users } from '../db/schema';
import { getOrCreateToday, isLate, redActivitiesOfDay, refreshNumbers, submitErrors } from '../db/queries/reports';
import { seedDemo } from '../db/seed';
import { addDays, dhakaDay, dhakaMonth } from '../shared/time';
import { createApp } from '../server/app';

const db = drizzle(new PGlite(), { schema });
let server: Server;
let base = '';
const PW = 'Nexta@123';
const id: Record<string, string> = {};
const ck: Record<string, string> = {};
let demoBatchId = '';

const call = (path: string, init: { method?: string; body?: unknown; cookie?: string } = {}) =>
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
type Report = {
  id: string; day: string; status: string; msgs: number; replies: number; interested: number; convinced: number;
  sold: number; redCount: number; chatProof: string[]; redDotReasons: string | null; engagementDone: boolean;
  postDone: boolean; note: string | null; submittedAt: string | null;
};
type Err = { error: { code: string; message: string; details?: Record<string, string> } };
const json = async <T>(res: Response) => (await res.json()) as T;

const today = (who: string) => call('/api/me/reports/today', { cookie: ck[who] });
const todayJson = async (who: string) =>
  json<{ report: Report; redActivities: { leadId: string; username: string; to: string; reason: string | null; at: string }[]; target: number }>(await today(who));
const put = (who: string, rid: string, body: unknown) => call(`/api/me/reports/${rid}`, { method: 'PUT', cookie: ck[who], body });
const submit = (who: string, rid: string) => call(`/api/me/reports/${rid}/submit`, { cookie: ck[who], body: {} });
const claim = async (who: string, count: number) =>
  (await json<{ claimed: { id: string }[] }>(await call('/api/me/leads/claim', { cookie: ck[who], body: { count } }))).claimed;
const setStatus = (who: string, leadId: string, body: unknown) => call(`/api/me/leads/${leadId}/status`, { cookie: ck[who], body });
async function message(who: string, n: number) {
  const got = await claim(who, n);
  for (const l of got) assert.equal((await setStatus(who, l.id, { to: 'messaged' })).status, 200);
  return got;
}
async function addProof(who: string, kind = 'chat_proof') {
  const [u] = await db.insert(uploads).values({ ownerId: id[who]!, kind, path: `${crypto.randomUUID()}.png`, mime: 'image/png', size: 10 }).returning();
  return u!.id;
}

async function resetAll() {
  await db.delete(leadActivities);
  await db.delete(dailyReports);
  await db.delete(uploads);
  await db.delete(leads);
  await db.delete(leadBatches).where(inArray(leadBatches.name, ['second']));
  await db.insert(leads).values(Array.from({ length: 100 }, (_, i) => ({
    phone: `+88017000${String(i).padStart(5, '0')}`, username: `demo_user_${String(i).padStart(3, '0')}`,
    source: 'demo-group', batchId: demoBatchId, addedBy: id.manager1!,
  })));
}

before(async () => {
  await migrate(db, { migrationsFolder: new URL('../db/migrations', import.meta.url).pathname });
  demoBatchId = (await seedDemo(db)).batchId;
  for (const u of await db.select({ id: users.id, username: users.username }).from(users)) id[u.username] = u.id;
  server = createApp(db, { loginLimit: 1000 }).listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const name of ['intern_a1', 'intern_a2', 'intern_a3', 'intern_b1', 'manager1', 'hr1']) ck[name] = await loginAs(name);
});
after(() => { server.close(); });
beforeEach(resetAll);

describe('db/queries/reports', () => {
  test('getOrCreateToday is idempotent, even when called in parallel', async () => {
    const rows = await Promise.all([1, 2, 3, 4].map(() => getOrCreateToday(db, id.intern_a1!)));
    assert.equal(new Set(rows.map((r) => r.id)).size, 1);
    assert.equal((await db.select().from(dailyReports)).length, 1);
    assert.equal(rows[0]!.day, dhakaDay());
    assert.equal(rows[0]!.status, 'draft');
  });

  test('refreshNumbers counts from real activity and leaves submitted reports alone', async () => {
    await message('intern_a1', 2);
    const r = await getOrCreateToday(db, id.intern_a1!);
    assert.equal((await refreshNumbers(db, r.id)).msgs, 2);
    await db.update(dailyReports).set({ status: 'submitted' }).where(eq(dailyReports.id, r.id));
    await message('intern_a1', 1);
    assert.equal((await refreshNumbers(db, r.id)).msgs, 2); // frozen
  });

  test('redActivitiesOfDay lists only red moves of that Dhaka day', async () => {
    const [a, b] = await message('intern_a1', 2);
    await setStatus('intern_a1', a!.id, { to: 'no_reply', redReason: 'never answered' });
    await setStatus('intern_a1', b!.id, { to: 'replied' });
    const reds = await redActivitiesOfDay(db, id.intern_a1!, dhakaDay());
    assert.equal(reds.length, 1);
    assert.equal(reds[0]!.leadId, a!.id);
    assert.equal(reds[0]!.to, 'no_reply');
    assert.equal(reds[0]!.reason, 'never answered');
    assert.deepEqual(await redActivitiesOfDay(db, id.intern_a1!, addDays(dhakaDay(), -1)), []);
    assert.deepEqual(await redActivitiesOfDay(db, id.intern_a2!, dhakaDay()), []);
  });

  test('submitErrors / isLate are pure rules', () => {
    assert.deepEqual(submitErrors({ msgs: 0, redCount: 0, chatProof: [], redDotReasons: null }), {});
    assert.ok(submitErrors({ msgs: 3, redCount: 0, chatProof: [], redDotReasons: null }).chatProof);
    assert.ok(submitErrors({ msgs: 3, redCount: 1, chatProof: ['x'], redDotReasons: '   short  ' }).redDotReasons);
    assert.deepEqual(submitErrors({ msgs: 3, redCount: 1, chatProof: ['x'], redDotReasons: 'they never replied' }), {});
    assert.equal(isLate({ day: '2026-12-05', submittedAt: new Date('2026-12-05T17:59:00Z') }), false); // 23:59 Dhaka
    assert.equal(isLate({ day: '2026-12-05', submittedAt: new Date('2026-12-05T18:01:00Z') }), true);  // 00:01 next day Dhaka
    assert.equal(isLate({ day: '2026-12-05', submittedAt: null }), false);
  });
});

describe('GET /api/me/reports/today', () => {
  test('creates one draft; twice = one row; marking 3 leads messaged shows msgs 3', async () => {
    const first = await todayJson('intern_a1');
    assert.equal(first.report.status, 'draft');
    assert.equal(first.report.day, dhakaDay());
    assert.equal(first.report.msgs, 0);
    assert.equal(first.target, 30);
    await message('intern_a1', 3);
    const second = await todayJson('intern_a1');
    assert.equal(second.report.id, first.report.id);
    assert.equal(second.report.msgs, 3);
    assert.equal((await db.select().from(dailyReports).where(eq(dailyReports.internId, id.intern_a1!))).length, 1);
  });

  test('replies / interested / convinced / sold / redCount + red activities are pre-filled', async () => {
    const got = await message('intern_a1', 4);
    for (const to of ['replied', 'interested', 'convinced', 'sold']) await setStatus('intern_a1', got[0]!.id, { to });
    await setStatus('intern_a1', got[1]!.id, { to: 'replied' });
    await setStatus('intern_a1', got[2]!.id, { to: 'no_reply', redReason: 'seen but silent' });
    await setStatus('intern_a1', got[3]!.id, { to: 'not_interested', redReason: 'said no thanks' });
    const t = await todayJson('intern_a1');
    assert.deepEqual(
      [t.report.msgs, t.report.replies, t.report.interested, t.report.convinced, t.report.sold, t.report.redCount],
      [4, 2, 1, 1, 1, 2],
    );
    assert.equal(t.redActivities.length, 2);
    assert.deepEqual(t.redActivities.map((x) => x.to).sort(), ['no_reply', 'not_interested']);
    assert.ok(t.redActivities.every((x) => x.username && x.leadId && x.reason && x.at));
  });

  test('numbers are per intern', async () => {
    await message('intern_a1', 2);
    assert.equal((await todayJson('intern_a2')).report.msgs, 0);
  });

  test('401 without a session, 403 for a manager', async () => {
    assert.equal((await call('/api/me/reports/today')).status, 401);
    assert.equal((await today('manager1')).status, 403);
  });
});

describe('PUT /api/me/reports/:id', () => {
  test('saves proof, reasons, flags and note; blank strings become null', async () => {
    const { report } = await todayJson('intern_a1');
    const proof = await addProof('intern_a1');
    const res = await put('intern_a1', report.id, {
      chatProof: [proof, proof], redDotReasons: '  they ignored me  ', engagementDone: true, postDone: true, note: '   ',
    });
    assert.equal(res.status, 200);
    const body = await json<{ report: Report }>(res);
    assert.deepEqual(body.report.chatProof, [proof]); // de-duplicated
    assert.equal(body.report.redDotReasons, 'they ignored me');
    assert.equal(body.report.engagementDone, true);
    assert.equal(body.report.postDone, true);
    assert.equal(body.report.note, null);
    const cleared = await json<{ report: Report }>(await put('intern_a1', report.id, { chatProof: [], redDotReasons: '' }));
    assert.deepEqual(cleared.report.chatProof, []);
    assert.equal(cleared.report.redDotReasons, null);
  });

  test("chat proof must be the intern's own chat_proof upload -> 422 field error", async () => {
    const { report } = await todayJson('intern_a1');
    const others = await addProof('intern_a2');
    const wrongKind = await addProof('intern_a1', 'avatar');
    for (const bad of [others, wrongKind, crypto.randomUUID()]) {
      const res = await put('intern_a1', report.id, { chatProof: [bad] });
      assert.equal(res.status, 422);
      const e = await json<Err>(res);
      assert.equal(e.error.code, 'unprocessable');
      assert.ok(e.error.details?.chatProof);
    }
    const [row] = await db.select().from(dailyReports).where(eq(dailyReports.id, report.id));
    assert.deepEqual(row!.chatProof, []);
  });

  test('body validation: unknown key, >20 proofs, non-uuid, long note -> 400', async () => {
    const { report } = await todayJson('intern_a1');
    assert.equal((await put('intern_a1', report.id, { status: 'approved' })).status, 400);
    assert.equal((await put('intern_a1', report.id, { chatProof: Array.from({ length: 21 }, () => crypto.randomUUID()) })).status, 400);
    assert.equal((await put('intern_a1', report.id, { chatProof: ['nope'] })).status, 400);
    assert.equal((await put('intern_a1', report.id, { note: 'x'.repeat(1001) })).status, 400);
  });

  test("someone else's report, a random id and a bad id -> 404", async () => {
    const { report } = await todayJson('intern_a1');
    await todayJson('intern_a2');
    assert.equal((await put('intern_a2', report.id, { note: 'hi' })).status, 404);
    assert.equal((await put('intern_a1', crypto.randomUUID(), { note: 'hi' })).status, 404);
    assert.equal((await put('intern_a1', 'not-a-uuid', { note: 'hi' })).status, 404);
    assert.equal((await submit('intern_a2', report.id)).status, 404);
    const [row] = await db.select().from(dailyReports).where(eq(dailyReports.id, report.id));
    assert.equal(row!.note, null);
  });

  test('403 for a manager', async () => {
    const { report } = await todayJson('intern_a1');
    assert.equal((await put('manager1', report.id, { note: 'x' })).status, 403);
  });
});

describe('POST /api/me/reports/:id/submit', () => {
  test('red leads but empty (or too short) reasons -> 422 with a field error', async () => {
    const [a] = await message('intern_a1', 1);
    await setStatus('intern_a1', a!.id, { to: 'no_reply', redReason: 'silent' });
    const { report } = await todayJson('intern_a1');
    await put('intern_a1', report.id, { chatProof: [await addProof('intern_a1')] });
    for (const reasons of [undefined, '', 'too short']) {
      if (reasons !== undefined) await put('intern_a1', report.id, { redDotReasons: reasons });
      const res = await submit('intern_a1', report.id);
      assert.equal(res.status, 422, String(reasons));
      assert.ok((await json<Err>(res)).error.details?.redDotReasons);
    }
    const [row] = await db.select().from(dailyReports).where(eq(dailyReports.id, report.id));
    assert.equal(row!.status, 'draft');
  });

  test('msgs > 0 without a chat proof -> 422 with a field error', async () => {
    await message('intern_a1', 2);
    const { report } = await todayJson('intern_a1');
    const res = await submit('intern_a1', report.id);
    assert.equal(res.status, 422);
    assert.ok((await json<Err>(res)).error.details?.chatProof);
  });

  test('complete report -> submitted, not late; then edit and re-submit -> 409; audited', async () => {
    const [a, b] = await message('intern_a1', 2);
    await setStatus('intern_a1', a!.id, { to: 'no_reply', redReason: 'silent' });
    await setStatus('intern_a1', b!.id, { to: 'replied' });
    const { report } = await todayJson('intern_a1');
    await put('intern_a1', report.id, { chatProof: [await addProof('intern_a1')], redDotReasons: 'one lead never answered' });
    const res = await submit('intern_a1', report.id);
    assert.equal(res.status, 200);
    const body = await json<{ report: Report; isLate: boolean }>(res);
    assert.equal(body.report.status, 'submitted');
    assert.ok(body.report.submittedAt);
    assert.equal(body.isLate, false);
    assert.deepEqual([body.report.msgs, body.report.redCount], [2, 1]);

    assert.equal((await put('intern_a1', report.id, { note: 'late edit' })).status, 409);
    assert.equal((await submit('intern_a1', report.id)).status, 409);
    const t = await todayJson('intern_a1'); // read-only now: numbers frozen even if activity continues
    assert.equal(t.report.status, 'submitted');

    const logs = await db.select().from(auditLog).where(and(eq(auditLog.action, 'report.submit'), eq(auditLog.entityId, report.id)));
    assert.equal(logs.length, 1);
    assert.equal(logs[0]!.actorId, id.intern_a1);
  });

  test('numbers are refreshed at submit time (activity after the last GET still counts)', async () => {
    const { report } = await todayJson('intern_a1');
    await message('intern_a1', 2); // happens after the draft was created
    await put('intern_a1', report.id, { chatProof: [await addProof('intern_a1')] });
    const body = await json<{ report: Report }>(await submit('intern_a1', report.id));
    assert.equal(body.report.msgs, 2);
  });

  test('msgs = 0 needs no proof and no reasons', async () => {
    const { report } = await todayJson('intern_a2');
    const res = await submit('intern_a2', report.id);
    assert.equal(res.status, 200);
    assert.equal((await json<{ report: Report }>(res)).report.status, 'submitted');
  });

  test('returned report can be edited and submitted again', async () => {
    const { report } = await todayJson('intern_a2');
    await db.update(dailyReports).set({ status: 'returned', managerNote: 'add a note please' }).where(eq(dailyReports.id, report.id));
    assert.equal((await put('intern_a2', report.id, { note: 'added' })).status, 200);
    const res = await submit('intern_a2', report.id);
    assert.equal(res.status, 200);
    assert.equal((await json<{ report: Report }>(res)).report.status, 'submitted');
  });

  test('approved reports are locked', async () => {
    const { report } = await todayJson('intern_a2');
    await db.update(dailyReports).set({ status: 'manager_approved' }).where(eq(dailyReports.id, report.id));
    assert.equal((await put('intern_a2', report.id, { note: 'x' })).status, 409);
    assert.equal((await submit('intern_a2', report.id)).status, 409);
  });

  test('submitting after midnight (Dhaka) of the report day is late', async () => {
    const yesterday = addDays(dhakaDay(), -1);
    const [row] = await db.insert(dailyReports).values({ internId: id.intern_a3!, day: yesterday }).returning();
    const res = await submit('intern_a3', row!.id);
    assert.equal(res.status, 200);
    assert.equal((await json<{ isLate: boolean }>(res)).isLate, true);
    const hist = await json<{ id: string; isLate: boolean }[]>(await call(`/api/me/reports?month=${yesterday.slice(0, 7)}`, { cookie: ck.intern_a3 }));
    assert.equal(hist.find((h) => h.id === row!.id)?.isLate, true);
  });
});

describe('GET /api/me/reports (history)', () => {
  test('month filter, newest first, only my own rows, compact shape', async () => {
    const d1 = '2026-10-03', d2 = '2026-10-20', d3 = '2026-09-30';
    await db.insert(dailyReports).values([
      { internId: id.intern_a1!, day: d1, msgs: 30, sold: 1 },
      { internId: id.intern_a1!, day: d2, msgs: 12, status: 'manager_approved' },
      { internId: id.intern_a1!, day: d3, msgs: 5 },
      { internId: id.intern_a2!, day: d1, msgs: 99 },
    ]);
    const res = await call('/api/me/reports?month=2026-10', { cookie: ck.intern_a1 });
    assert.equal(res.status, 200);
    const rows = await json<Record<string, unknown>[]>(res);
    assert.deepEqual(rows.map((r) => r.day), [d2, d1]);
    assert.deepEqual(Object.keys(rows[1]!).sort(), ['day', 'id', 'isLate', 'msgs', 'sold', 'status']);
    assert.equal(rows[1]!.msgs, 30);
    assert.equal(rows[0]!.status, 'manager_approved');
  });

  test('defaults to the current Dhaka month; bad month -> 400; other roles -> 403', async () => {
    const { report } = await todayJson('intern_a1');
    const rows = await json<{ id: string }[]>(await call('/api/me/reports', { cookie: ck.intern_a1 }));
    assert.ok(rows.some((r) => r.id === report.id));
    assert.ok(report.day.startsWith(dhakaMonth()));
    assert.equal((await call('/api/me/reports?month=2026-13', { cookie: ck.intern_a1 })).status, 400);
    assert.equal((await call('/api/me/reports?month=2026-1', { cookie: ck.intern_a1 })).status, 400);
    assert.equal((await call('/api/me/reports', { cookie: ck.manager1 })).status, 403);
    assert.equal((await call('/api/me/reports')).status, 401);
  });
});
