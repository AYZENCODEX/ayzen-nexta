import { test, before, beforeEach, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { eq, inArray } from 'drizzle-orm';
import * as schema from '../db/schema';
import { auditLog, dailyReports, leadActivities, leadBatches, leads, notifications, uploads, users } from '../db/schema';
import { seedDemo } from '../db/seed';
import { addDays, dhakaDay } from '../shared/time';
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
const json = async <T>(res: Response) => (await res.json()) as T;

type Report = {
  id: string; internId: string; day: string; status: string; msgs: number; chatProof: string[];
  managerId: string | null; managerNote: string | null; managerAt: string | null;
  hrId: string | null; hrNote: string | null; hrAt: string | null;
};
type ListItem = { id: string; day: string; status: string; internUsername: string; managerUsername: string | null; msgs: number };
type Page = { items: ListItem[]; total: number; page: number; pageSize: number };
type Err = { error: { code: string; message: string; details?: unknown } };

const today = (who: string) => call('/api/me/reports/today', { cookie: ck[who] });
const todayJson = async (who: string) => json<{ report: Report }>(await today(who));
const put = (who: string, rid: string, body: unknown) => call(`/api/me/reports/${rid}`, { method: 'PUT', cookie: ck[who], body });
const submit = (who: string, rid: string) => call(`/api/me/reports/${rid}/submit`, { cookie: ck[who], body: {} });
const mgrReview = (who: string, rid: string, body: unknown) => call(`/api/reports/${rid}/manager-review`, { cookie: ck[who], body });
const hrReview = (who: string, rid: string, body: unknown) => call(`/api/reports/${rid}/hr-review`, { cookie: ck[who], body });
const claim = async (who: string, count: number) =>
  (await json<{ claimed: { id: string }[] }>(await call('/api/me/leads/claim', { cookie: ck[who], body: { count } }))).claimed;
async function message(who: string, n: number) {
  const got = await claim(who, n);
  for (const l of got) {
    assert.equal((await call(`/api/me/leads/${l.id}/status`, { cookie: ck[who], body: { to: 'messaged' } })).status, 200);
  }
  return got;
}
async function addProof(who: string, kind = 'chat_proof') {
  const [u] = await db.insert(uploads).values({ ownerId: id[who]!, kind, path: `${crypto.randomUUID()}.png`, mime: 'image/png', size: 10 }).returning();
  return u!.id;
}
/** Insert a report straight into the DB (any status / day). */
async function seedReport(who: string, status: Report['status'], extra: Partial<typeof dailyReports.$inferInsert> = {}) {
  const [row] = await db.insert(dailyReports).values({
    internId: id[who]!, day: dhakaDay(), status: status as 'submitted', msgs: 5, submittedAt: new Date(), ...extra,
  }).returning();
  return row!;
}
/** The real thing: message some leads, attach proof, submit through the intern API. */
async function submitViaApi(who: string, msgs = 3) {
  await message(who, msgs);
  const { report } = await todayJson(who);
  assert.equal((await put(who, report.id, { chatProof: [await addProof(who)] })).status, 200);
  assert.equal((await submit(who, report.id)).status, 200);
  return report.id;
}
const statusOf = async (rid: string) => (await db.select().from(dailyReports).where(eq(dailyReports.id, rid)))[0]!;

async function resetAll() {
  await db.delete(notifications);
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
  for (const name of ['intern_a1', 'intern_a2', 'intern_b1', 'manager1', 'manager2', 'hr1', 'copresident', 'cm1']) ck[name] = await loginAs(name);
});
after(() => { server.close(); });
beforeEach(resetAll);

describe('review chain: intern -> manager -> HR', () => {
  test('intern_a1 submits, manager1 approves, hr1 approves -> hr_reviewed (fields + audit filled)', async () => {
    const rid = await submitViaApi('intern_a1');

    const m = await mgrReview('manager1', rid, { decision: 'approve', note: 'looks good' });
    assert.equal(m.status, 200);
    const afterManager = (await json<{ report: Report }>(m)).report;
    assert.equal(afterManager.status, 'manager_approved');
    assert.equal(afterManager.managerId, id.manager1);
    assert.equal(afterManager.managerNote, 'looks good');
    assert.ok(afterManager.managerAt);

    const h = await hrReview('hr1', rid, { decision: 'approve' });
    assert.equal(h.status, 200);
    const done = (await json<{ report: Report }>(h)).report;
    assert.equal(done.status, 'hr_reviewed');
    assert.equal(done.hrId, id.hr1);
    assert.equal(done.hrNote, null);
    assert.ok(done.hrAt);
    assert.equal(done.managerId, id.manager1); // manager's decision is kept

    const logs = await db.select().from(auditLog).where(eq(auditLog.entityId, rid));
    const mine = logs.filter((l) => l.action === 'report.manager_review' || l.action === 'report.hr_review');
    assert.deepEqual(mine.map((l) => l.action).sort(), ['report.hr_review', 'report.manager_review']);
    assert.equal(mine.find((l) => l.action === 'report.manager_review')!.actorId, id.manager1);
    assert.equal(mine.find((l) => l.action === 'report.hr_review')!.actorId, id.hr1);
    assert.equal(mine.find((l) => l.action === 'report.hr_review')!.entity, 'daily_report');
  });

  test('manager return needs a note, tells the intern, and the intern can fix + re-submit', async () => {
    const rid = await submitViaApi('intern_a1');

    // note is required on return (missing and whitespace-only both rejected)
    assert.equal((await mgrReview('manager1', rid, { decision: 'return' })).status, 400);
    assert.equal((await mgrReview('manager1', rid, { decision: 'return', note: '   ' })).status, 400);
    assert.equal((await statusOf(rid)).status, 'submitted');

    const r = await mgrReview('manager1', rid, { decision: 'return', note: 'screenshots are blurry' });
    assert.equal(r.status, 200);
    assert.equal((await json<{ report: Report }>(r)).report.status, 'returned');

    // intern gets a notification and sees the note on the report
    const notes = await db.select().from(notifications).where(eq(notifications.userId, id.intern_a1!));
    assert.equal(notes.length, 1);
    assert.equal(notes[0]!.kind, 'report.returned');
    assert.equal(notes[0]!.body, 'screenshots are blurry');
    assert.ok(notes[0]!.title.includes(dhakaDay()));
    const mine = (await json<{ report: Report }>(await today('intern_a1'))).report;
    assert.equal(mine.status, 'returned');
    assert.equal(mine.managerNote, 'screenshots are blurry');
    const one = await call(`/api/me/reports/${rid}`, { cookie: ck.intern_a1 });
    assert.equal(one.status, 200);
    assert.equal((await json<{ report: Report }>(one)).report.managerNote, 'screenshots are blurry');

    // fix + re-submit, then the chain can finish
    assert.equal((await put('intern_a1', rid, { note: 'fixed screenshots' })).status, 200);
    assert.equal((await submit('intern_a1', rid)).status, 200);
    assert.equal((await statusOf(rid)).status, 'submitted');
    assert.equal((await mgrReview('manager1', rid, { decision: 'approve' })).status, 200);
    assert.equal((await hrReview('hr1', rid, { decision: 'approve' })).status, 200);
    assert.equal((await statusOf(rid)).status, 'hr_reviewed');
  });

  test('HR return keeps the manager approval on record, notifies with the HR note, and a new manager decision clears it', async () => {
    const rid = await submitViaApi('intern_a1');
    assert.equal((await mgrReview('manager1', rid, { decision: 'approve', note: 'ok' })).status, 200);

    assert.equal((await hrReview('hr1', rid, { decision: 'return' })).status, 400); // note required
    const r = await hrReview('hr1', rid, { decision: 'return', note: 'explain the red dots better' });
    assert.equal(r.status, 200);
    const returned = (await json<{ report: Report }>(r)).report;
    assert.equal(returned.status, 'returned');
    assert.equal(returned.hrNote, 'explain the red dots better');
    assert.equal(returned.hrId, id.hr1);

    const notes = (await db.select().from(notifications).where(eq(notifications.userId, id.intern_a1!))).filter((n) => n.kind === 'report.returned');
    assert.equal(notes.length, 1); // (the manager approval before it sent a separate report.manager_approved note)
    assert.equal(notes[0]!.body, 'explain the red dots better');
    assert.ok(notes[0]!.title.includes(dhakaDay()));

    assert.equal((await submit('intern_a1', rid)).status, 200);
    assert.equal((await mgrReview('manager1', rid, { decision: 'approve' })).status, 200);
    const row = await statusOf(rid);
    assert.equal(row.status, 'manager_approved');
    assert.equal(row.hrNote, null); // old HR note is gone from the new cycle
    assert.equal(row.hrAt, null);
  });
});

describe('who may review what', () => {
  test('a manager outside the intern\'s subtree gets 404 everywhere and changes nothing', async () => {
    const rid = await submitViaApi('intern_a1');
    assert.equal((await call(`/api/reports/${rid}`, { cookie: ck.manager2 })).status, 404);
    assert.equal((await call(`/api/reports/${rid}/activities`, { cookie: ck.manager2 })).status, 404);
    assert.equal((await mgrReview('manager2', rid, { decision: 'approve' })).status, 404);
    assert.equal((await statusOf(rid)).status, 'submitted');
    // ...while the right manager sees it
    assert.equal((await call(`/api/reports/${rid}`, { cookie: ck.manager1 })).status, 200);
  });

  test('HR cannot review a submitted report (409); the manager step cannot be repeated or skipped back', async () => {
    const rid = await submitViaApi('intern_a1');
    const early = await hrReview('hr1', rid, { decision: 'approve' });
    assert.equal(early.status, 409);
    assert.equal((await json<Err>(early)).error.code, 'conflict');
    assert.equal((await statusOf(rid)).status, 'submitted');

    assert.equal((await mgrReview('manager1', rid, { decision: 'approve' })).status, 200);
    assert.equal((await mgrReview('manager1', rid, { decision: 'approve' })).status, 409); // already reviewed
    assert.equal((await hrReview('hr1', rid, { decision: 'approve' })).status, 200);
    assert.equal((await hrReview('hr1', rid, { decision: 'approve' })).status, 409); // already done
    assert.equal((await mgrReview('manager1', rid, { decision: 'return', note: 'late change' })).status, 409);
    assert.equal((await statusOf(rid)).status, 'hr_reviewed');
  });

  test('a manager cannot use the HR step (403); interns, cm and anonymous cannot review at all', async () => {
    const rid = (await seedReport('intern_a1', 'manager_approved')).id;
    assert.equal((await hrReview('manager1', rid, { decision: 'approve' })).status, 403);
    for (const who of ['intern_a1', 'cm1']) {
      assert.equal((await call(`/api/reports/${rid}`, { cookie: ck[who] })).status, 403, who);
      assert.equal((await call('/api/reports', { cookie: ck[who] })).status, 403, who);
      assert.equal((await mgrReview(who, rid, { decision: 'approve' })).status, 403, who);
    }
    assert.equal((await call('/api/reports')).status, 401);
    assert.equal((await call(`/api/reports/${rid}`)).status, 401);
    assert.equal((await statusOf(rid)).status, 'manager_approved');
  });

  test('drafts are invisible to reviewers; unknown or malformed ids are 404; bad bodies are 400', async () => {
    const draft = await seedReport('intern_a1', 'draft', { submittedAt: null });
    assert.equal((await call(`/api/reports/${draft.id}`, { cookie: ck.manager1 })).status, 404);
    assert.equal((await call(`/api/reports/${draft.id}/activities`, { cookie: ck.manager1 })).status, 404);
    assert.equal((await mgrReview('manager1', draft.id, { decision: 'approve' })).status, 404);
    assert.equal((await call(`/api/reports/${crypto.randomUUID()}`, { cookie: ck.manager1 })).status, 404);
    assert.equal((await call('/api/reports/not-a-uuid', { cookie: ck.manager1 })).status, 404);

    const sub = await seedReport('intern_a2', 'submitted');
    assert.equal((await mgrReview('manager1', sub.id, { decision: 'maybe' })).status, 400);
    assert.equal((await mgrReview('manager1', sub.id, { decision: 'approve', extra: 1 })).status, 400);
    assert.equal((await statusOf(sub.id)).status, 'submitted');
  });
});

describe('GET /api/reports (queue)', () => {
  test('scoped: manager1 sees only own interns, HR sees everyone; drafts never listed', async () => {
    await seedReport('intern_a1', 'submitted');
    await seedReport('intern_a2', 'submitted');
    await seedReport('intern_b1', 'submitted');
    await seedReport('intern_a2', 'draft', { day: addDays(dhakaDay(), -1), submittedAt: null });

    const mine = await json<Page>(await call('/api/reports', { cookie: ck.manager1 }));
    assert.equal(mine.total, 2);
    assert.deepEqual(mine.items.map((x) => x.internUsername).sort(), ['intern_a1', 'intern_a2']);
    assert.ok(mine.items.every((x) => x.managerUsername === 'manager1'));

    const all = await json<Page>(await call('/api/reports', { cookie: ck.hr1 }));
    assert.equal(all.total, 3);
    assert.deepEqual(all.items.map((x) => x.internUsername).sort(), ['intern_a1', 'intern_a2', 'intern_b1']);
    assert.equal((await json<Page>(await call('/api/reports', { cookie: ck.copresident }))).total, 3);
  });

  test('filters: status (single + comma list), day, internId; paging; bad values -> 400', async () => {
    const d1 = dhakaDay(), d0 = addDays(d1, -1);
    await seedReport('intern_a1', 'submitted');
    await seedReport('intern_a2', 'manager_approved');
    await seedReport('intern_a1', 'hr_reviewed', { day: d0 });
    await seedReport('intern_a2', 'returned', { day: d0 });
    const get = (q: string) => call(`/api/reports${q}`, { cookie: ck.hr1 });

    const statusItems = async (q: string) => (await json<Page>(await get(q))).items.map((x) => x.status).sort();
    assert.deepEqual(await statusItems('?status=submitted'), ['submitted']);
    assert.deepEqual(await statusItems('?status=manager_approved,hr_reviewed'), ['hr_reviewed', 'manager_approved']);
    assert.equal((await json<Page>(await get(`?day=${d0}`))).total, 2);
    assert.equal((await json<Page>(await get(`?internId=${id.intern_a1}`))).total, 2);
    assert.equal((await json<Page>(await get(`?internId=${id.intern_a1}&day=${d1}`))).items[0]!.status, 'submitted');

    const p1 = await json<Page>(await get('?pageSize=3&page=1'));
    const p2 = await json<Page>(await get('?pageSize=3&page=2'));
    assert.equal(p1.total, 4);
    assert.equal(p1.items.length, 3);
    assert.equal(p2.items.length, 1);
    assert.equal(p1.page, 1);
    assert.equal(p1.pageSize, 3);
    assert.equal(new Set([...p1.items, ...p2.items].map((x) => x.id)).size, 4);

    for (const bad of ['?status=draft', '?status=nope', '?status=', '?day=2026-13-40', '?day=yesterday', '?internId=abc', '?pageSize=1000']) {
      assert.equal((await get(bad)).status, 400, bad);
    }
  });

  test('rows carry the numbers the reviewer needs, including isLate', async () => {
    const late = await seedReport('intern_a1', 'submitted', { day: addDays(dhakaDay(), -2), msgs: 30, sold: 2, redCount: 1 });
    const item = (await json<Page>(await call('/api/reports', { cookie: ck.manager1 }))).items.find((x) => x.id === late.id) as
      (ListItem & { sold: number; redCount: number; isLate: boolean }) | undefined;
    assert.ok(item);
    assert.equal(item.msgs, 30);
    assert.equal(item.sold, 2);
    assert.equal(item.redCount, 1);
    assert.equal(item.isLate, true);
  });
});

describe('GET /api/reports/:id (+ activities)', () => {
  test('detail has the report, the intern, and proof urls (missing uploads are dropped)', async () => {
    const p1 = await addProof('intern_a1');
    const p2 = await addProof('intern_a1');
    const ghost = crypto.randomUUID();
    const rep = await seedReport('intern_a1', 'submitted', { chatProof: [p2, ghost, p1] });
    const res = await call(`/api/reports/${rep.id}`, { cookie: ck.manager1 });
    assert.equal(res.status, 200);
    const d = await json<{
      report: Report; intern: { id: string; username: string; managerUsername: string | null };
      proofs: { id: string; url: string; mime: string }[]; isLate: boolean;
    }>(res);
    assert.equal(d.report.id, rep.id);
    assert.equal(d.intern.username, 'intern_a1');
    assert.equal(d.intern.managerUsername, 'manager1');
    assert.deepEqual(d.proofs.map((p) => p.id), [p2, p1]);
    assert.equal(d.proofs[0]!.url, `/api/uploads/${p2}`);
    assert.equal(d.proofs[0]!.mime, 'image/png');
    assert.equal(d.isLate, false);
  });

  test('a proof id that belongs to someone else is never shown as this intern\'s proof', async () => {
    const foreign = await addProof('intern_b1');
    const rep = await seedReport('intern_a1', 'submitted', { chatProof: [foreign] });
    const d = await json<{ proofs: unknown[] }>(await call(`/api/reports/${rep.id}`, { cookie: ck.manager1 }));
    assert.deepEqual(d.proofs, []);
  });

  test('activities = that intern\'s lead moves on the report day only, oldest first', async () => {
    const [a, b] = await message('intern_a1', 2);
    assert.equal((await call(`/api/me/leads/${a!.id}/status`, { cookie: ck.intern_a1, body: { to: 'no_reply', redReason: 'never answered' } })).status, 200);
    // an older move that must not show up
    await db.insert(leadActivities).values({
      leadId: b!.id, internId: id.intern_a1!, toStatus: 'replied', createdAt: new Date(Date.now() - 3 * 86_400_000),
    });
    // another intern's move on the same day must not show up either
    const [c] = await message('intern_b1', 1);
    assert.ok(c);

    const rep = await seedReport('intern_a1', 'submitted');
    const res = await call(`/api/reports/${rep.id}/activities`, { cookie: ck.manager1 });
    assert.equal(res.status, 200);
    const rows = await json<{ leadId: string; username: string | null; toStatus: string; redReason: string | null; createdAt: string }[]>(res);
    assert.equal(rows.length, 3); // messaged a, messaged b, no_reply a
    assert.ok(rows.every((r) => [a!.id, b!.id].includes(r.leadId)));
    assert.deepEqual(rows.map((r) => r.toStatus), ['messaged', 'messaged', 'no_reply']);
    assert.equal(rows[2]!.redReason, 'never answered');
    assert.ok(rows[0]!.username);
    const times = rows.map((r) => Date.parse(r.createdAt));
    assert.deepEqual([...times].sort((x, y) => x - y), times);
  });
});

describe('GET /api/reports/missing', () => {
  test('lists active interns in scope with no report in the chain for the day; status shows draft/returned', async () => {
    await seedReport('intern_a1', 'draft', { submittedAt: null });
    await seedReport('intern_a2', 'submitted');
    const a3 = (await db.select({ id: users.id }).from(users).where(eq(users.username, 'intern_a3')))[0]!.id;
    await db.insert(dailyReports).values({ internId: a3, day: dhakaDay(), status: 'returned', msgs: 4, submittedAt: new Date() });
    await seedReport('intern_b1', 'hr_reviewed');

    type M = { internId: string; username: string; managerUsername: string | null; status: string | null };
    const mine = await json<M[]>(await call('/api/reports/missing', { cookie: ck.manager1 }));
    assert.deepEqual(mine.map((m) => [m.username, m.status]), [['intern_a1', 'draft'], ['intern_a3', 'returned']]);
    assert.ok(mine.every((m) => m.managerUsername === 'manager1'));
    assert.deepEqual(Object.keys(mine[0]!).sort(), ['internId', 'managerUsername', 'status', 'username']);

    const all = await json<M[]>(await call('/api/reports/missing', { cookie: ck.hr1 }));
    assert.deepEqual(all.map((m) => m.username), ['intern_a1', 'intern_a3', 'intern_b2', 'intern_b3']);
    assert.equal(all.find((m) => m.username === 'intern_b2')!.status, null); // no report row at all
    assert.equal(all.find((m) => m.username === 'intern_b2')!.managerUsername, 'manager2');
    assert.equal((await json<M[]>(await call('/api/reports/missing', { cookie: ck.copresident }))).length, 4);
  });

  test('day filter, inactive interns skipped, validation, and permissions', async () => {
    const yesterday = addDays(dhakaDay(), -1);
    await seedReport('intern_a1', 'submitted', { day: yesterday });
    type M = { username: string };
    const names = async (q: string) => (await json<M[]>(await call(`/api/reports/missing${q}`, { cookie: ck.hr1 }))).map((m) => m.username);
    assert.ok(!(await names(`?day=${yesterday}`)).includes('intern_a1'));
    assert.ok((await names('')).includes('intern_a1')); // today: still missing

    await db.update(users).set({ isActive: false }).where(eq(users.username, 'intern_b3'));
    try {
      assert.ok(!(await names('')).includes('intern_b3'));
    } finally {
      await db.update(users).set({ isActive: true }).where(eq(users.username, 'intern_b3'));
    }
    assert.ok((await names('')).includes('intern_b3'));

    assert.equal((await call('/api/reports/missing?day=2026-02-30', { cookie: ck.hr1 })).status, 400);
    assert.equal((await call('/api/reports/missing', { cookie: ck.intern_a1 })).status, 403);
    assert.equal((await call('/api/reports/missing', { cookie: ck.cm1 })).status, 403);
    assert.equal((await call('/api/reports/missing')).status, 401);
  });
});

describe('GET /api/me/reports/:id', () => {
  test('returns my own report (any day) in the /today shape; someone else\'s is a 404', async () => {
    const old = await seedReport('intern_a1', 'returned', { day: addDays(dhakaDay(), -3), managerNote: 'redo please', managerAt: new Date() });
    const res = await call(`/api/me/reports/${old.id}`, { cookie: ck.intern_a1 });
    assert.equal(res.status, 200);
    const body = await json<{ report: Report; redActivities: unknown[]; target: number }>(res);
    assert.equal(body.report.id, old.id);
    assert.equal(body.report.managerNote, 'redo please');
    assert.equal(body.target, 30);
    assert.deepEqual(body.redActivities, []);
    assert.equal((await call(`/api/me/reports/${old.id}`, { cookie: ck.intern_a2 })).status, 404);
    assert.equal((await call('/api/me/reports/not-a-uuid', { cookie: ck.intern_a1 })).status, 404);
    assert.equal((await call(`/api/me/reports/${old.id}`, { cookie: ck.manager1 })).status, 403);
  });
});
