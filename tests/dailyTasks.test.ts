import { test, before, beforeEach, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { and, eq, inArray } from 'drizzle-orm';
import * as schema from '../db/schema';
import {
  appSettings, auditLog, dailyReports, leadActivities, leadBatches, leads, notifications, taskEvents, tasks, uploads, users,
} from '../db/schema';
import { seedDemo } from '../db/seed';
import { dhakaDay } from '../shared/time';
import { createApp } from '../server/app';
import {
  bumpDailyOutreach, createDailyTasks, dailyMsgTarget, dueOfDay, engagementKey, outreachKey, postKey,
} from '../server/jobs/dailyTasks';
import { clearSettingsCache, getSetting, setSetting } from '../server/lib/settings';

const db = drizzle(new PGlite(), { schema });
let server: Server;
let base = '';
let demoBatchId = '';
const PW = 'Nexta@123';
const id: Record<string, string> = {};
const ck: Record<string, string> = {};
const DAY = dhakaDay();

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

const claim = async (who: string, count: number) =>
  (await json<{ claimed: { id: string }[] }>(await call('/api/me/leads/claim', { cookie: ck[who], body: { count } }))).claimed;
const setStatus = (who: string, leadId: string, body: unknown) => call(`/api/me/leads/${leadId}/status`, { cookie: ck[who], body });
async function message(who: string, n: number) {
  const got = await claim(who, n);
  assert.equal(got.length, n);
  for (const l of got) assert.equal((await setStatus(who, l.id, { to: 'messaged' })).status, 200);
  return got;
}
const taskOf = async (who: string, key: string) =>
  (await db.select().from(tasks).where(and(eq(tasks.assigneeId, id[who]!), eq(tasks.autoKey, key))))[0]!;
const autoTasks = () => db.select().from(tasks);

async function resetAll() {
  await db.delete(notifications);
  await db.delete(tasks); // task_events cascade
  await db.delete(appSettings);
  await db.delete(auditLog);
  await db.delete(leadActivities);
  await db.delete(dailyReports);
  await db.delete(uploads);
  await db.delete(leads);
  await db.delete(leadBatches).where(inArray(leadBatches.name, ['second']));
  await db.insert(leads).values(Array.from({ length: 100 }, (_, i) => ({
    phone: `+88017000${String(i).padStart(5, '0')}`, username: `demo_user_${String(i).padStart(3, '0')}`,
    source: 'demo-group', batchId: demoBatchId, addedBy: id.manager1!,
  })));
  clearSettingsCache(db);
}

before(async () => {
  await migrate(db, { migrationsFolder: new URL('../db/migrations', import.meta.url).pathname });
  demoBatchId = (await seedDemo(db)).batchId;
  for (const u of await db.select({ id: users.id, username: users.username }).from(users)) id[u.username] = u.id;
  server = createApp(db, { loginLimit: 1000 }).listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const name of ['intern_a1', 'intern_a2', 'manager1', 'ceo', 'hr1']) ck[name] = await loginAs(name);
});
after(() => { server.close(); });
beforeEach(resetAll);

describe('createDailyTasks', () => {
  test('every marketing intern gets the same three auto tasks, due 23:59 Dhaka', async () => {
    const r = await createDailyTasks(db, DAY);
    assert.deepEqual(r, { interns: 6, created: 18 });
    const mine = (await autoTasks()).filter((t) => t.assigneeId === id.intern_a1);
    assert.equal(mine.length, 3);
    assert.ok(mine.every((t) => t.status === 'claimed' && t.createdBy === null && t.done === 0));
    assert.ok(mine.every((t) => t.dueAt!.getTime() === dueOfDay(DAY).getTime()));
    assert.equal(dueOfDay('2026-12-07').toISOString(), '2026-12-07T17:59:00.000Z');
    const by = Object.fromEntries(mine.map((t) => [t.autoKey!, t]));
    assert.equal(by[outreachKey(DAY)]!.title, 'Outreach: message 30 users');
    assert.deepEqual([by[outreachKey(DAY)]!.kind, by[outreachKey(DAY)]!.target], ['outreach', 30]);
    assert.deepEqual([by[engagementKey(DAY)]!.kind, by[engagementKey(DAY)]!.target], ['engagement', 1]);
    assert.deepEqual([by[postKey(DAY)]!.kind, by[postKey(DAY)]!.target], ['post', 1]);
    assert.equal((await db.select().from(taskEvents)).length, 18); // one "created" event each
  });

  test('idempotent: running it twice (or in parallel) never duplicates', async () => {
    await createDailyTasks(db, DAY);
    const again = await createDailyTasks(db, DAY);
    assert.equal(again.created, 0);
    await Promise.all([createDailyTasks(db, DAY), createDailyTasks(db, DAY)]);
    assert.equal((await autoTasks()).length, 18);
    assert.equal((await autoTasks()).filter((t) => t.assigneeId === id.intern_a1).length, 3);
    // another day is a fresh set
    assert.equal((await createDailyTasks(db, '2030-01-02')).created, 18);
  });

  test('non-marketing and inactive interns get nothing', async () => {
    await db.update(users).set({ pool: 'community' }).where(eq(users.id, id.intern_b3!));
    await db.update(users).set({ isActive: false }).where(eq(users.id, id.intern_b2!));
    try {
      const r = await createDailyTasks(db, DAY);
      assert.deepEqual(r, { interns: 4, created: 12 });
      const owners = new Set((await autoTasks()).map((t) => t.assigneeId));
      assert.ok(!owners.has(id.intern_b3!) && !owners.has(id.intern_b2!));
      assert.ok(!owners.has(id.manager1!)); // managers are not interns
    } finally {
      await db.update(users).set({ pool: 'marketing', isActive: true }).where(inArray(users.id, [id.intern_b3!, id.intern_b2!]));
    }
  });

  test('target comes from the daily_msg_target setting; bad values fall back to 30', async () => {
    await setSetting(db, 'daily_msg_target', 12, id.ceo!);
    await createDailyTasks(db, DAY);
    const t = await taskOf('intern_a1', outreachKey(DAY));
    assert.deepEqual([t.title, t.target], ['Outreach: message 12 users', 12]);
    for (const bad of ['x', 0, -3, 2.5, true]) {
      await setSetting(db, 'daily_msg_target', bad, id.ceo!);
      assert.equal(await dailyMsgTarget(db), 30, `value ${String(bad)}`);
    }
  });
});

describe('settings', () => {
  test('getSetting: fallback, set, upsert; setSetting shows up at once despite the cache', async () => {
    assert.equal(await getSetting(db, 'nope', 'fb'), 'fb');
    await setSetting(db, 'k', { a: 1 }, id.ceo!);
    assert.deepEqual(await getSetting(db, 'k', null), { a: 1 });
    await setSetting(db, 'k', { a: 2 }, id.hr1!);
    assert.deepEqual(await getSetting(db, 'k', null), { a: 2 });
    const [row] = await db.select().from(appSettings).where(eq(appSettings.key, 'k'));
    assert.equal(row!.updatedBy, id.hr1);
  });

  test('reads are cached for a while (a direct DB change is not seen until the cache clears)', async () => {
    await setSetting(db, 'c', 1, null);
    assert.equal(await getSetting(db, 'c', 0), 1);
    await db.update(appSettings).set({ value: 2 }).where(eq(appSettings.key, 'c'));
    assert.equal(await getSetting(db, 'c', 0), 1);
    clearSettingsCache(db);
    assert.equal(await getSetting(db, 'c', 0), 2);
  });
});

describe('outreach task follows real activity', () => {
  test('+1 per first touch only; later moves of the same lead do not count', async () => {
    await createDailyTasks(db, DAY);
    const got = await message('intern_a1', 2);
    assert.equal((await taskOf('intern_a1', outreachKey(DAY))).done, 2);
    assert.equal((await setStatus('intern_a1', got[0]!.id, { to: 'replied' })).status, 200); // messaged -> replied
    assert.equal((await taskOf('intern_a1', outreachKey(DAY))).done, 2);
    assert.equal((await taskOf('intern_a2', outreachKey(DAY))).done, 0); // other interns untouched
    assert.equal((await taskOf('intern_a1', engagementKey(DAY))).done, 0);
  });

  test('a rejected move (409) does not count', async () => {
    await createDailyTasks(db, DAY);
    const [l] = await claim('intern_a1', 1);
    assert.equal((await setStatus('intern_a1', l!.id, { to: 'sold' })).status, 409); // assigned -> sold is illegal
    assert.equal((await taskOf('intern_a1', outreachKey(DAY))).done, 0);
  });

  test('status response keeps its old shape (no fromStatus leaks)', async () => {
    const [l] = await claim('intern_a1', 1);
    const body = await json<Record<string, unknown>>(await setStatus('intern_a1', l!.id, { to: 'messaged' }));
    assert.deepEqual(Object.keys(body).sort(), ['dotDelta', 'lead']);
  });

  test('without an auto task today the status change still works', async () => {
    await message('intern_a1', 1);
    assert.equal((await autoTasks()).length, 0);
  });

  test('reaching the target approves the task by the system, with an event and a notification', async () => {
    await setSetting(db, 'daily_msg_target', 3, id.ceo!);
    await createDailyTasks(db, DAY);
    await message('intern_a1', 3);
    const t = await taskOf('intern_a1', outreachKey(DAY));
    assert.deepEqual([t.status, t.done, t.reviewNote], ['approved', 3, 'auto: target reached']);
    const evs = await db.select().from(taskEvents).where(eq(taskEvents.taskId, t.id));
    const last = evs.find((e) => e.toStatus === 'approved')!;
    assert.deepEqual([last.fromStatus, last.actorId, last.note], ['claimed', null, 'auto: target reached']);
    const notes = await db.select().from(notifications).where(eq(notifications.userId, id.intern_a1!));
    assert.deepEqual(notes.map((n) => n.kind), ['task.approved']);
    // more messages after approval change nothing
    await message('intern_a1', 1);
    assert.deepEqual([(await taskOf('intern_a1', outreachKey(DAY))).status, (await taskOf('intern_a1', outreachKey(DAY))).done], ['approved', 3]);
  });

  test('a task the intern already started (in_progress) is auto-approved too', async () => {
    await setSetting(db, 'daily_msg_target', 2, id.ceo!);
    await createDailyTasks(db, DAY);
    const t0 = await taskOf('intern_a1', outreachKey(DAY));
    assert.equal((await call(`/api/tasks/${t0.id}/start`, { cookie: ck.intern_a1, body: {} })).status, 200);
    await message('intern_a1', 2);
    const t = await taskOf('intern_a1', outreachKey(DAY));
    assert.equal(t.status, 'approved');
    const evs = await db.select().from(taskEvents).where(and(eq(taskEvents.taskId, t.id), eq(taskEvents.toStatus, 'approved')));
    assert.equal(evs[0]!.fromStatus, 'in_progress');
  });

  test('bumpDailyOutreach ignores a submitted task and other days', async () => {
    await createDailyTasks(db, DAY);
    const t = await taskOf('intern_a1', outreachKey(DAY));
    await db.update(tasks).set({ status: 'submitted' }).where(eq(tasks.id, t.id));
    assert.equal(await bumpDailyOutreach(db, id.intern_a1!, DAY), null);
    assert.equal(await bumpDailyOutreach(db, id.intern_a1!, '2020-01-01'), null);
    assert.equal((await taskOf('intern_a1', outreachKey(DAY))).done, 0);
  });

  test('parallel first touches never lose a count', async () => {
    await createDailyTasks(db, DAY);
    await Promise.all(Array.from({ length: 5 }, () => bumpDailyOutreach(db, id.intern_a1!, DAY)));
    assert.equal((await taskOf('intern_a1', outreachKey(DAY))).done, 5);
  });
});

describe('daily report -> engagement / post tasks', () => {
  async function reportReady(who: string, patch: Record<string, unknown>) {
    await message(who, 1);
    const today = await json<{ report: { id: string } }>(await call('/api/me/reports/today', { cookie: ck[who] }));
    const [u] = await db.insert(uploads).values({ ownerId: id[who]!, kind: 'chat_proof', path: `${crypto.randomUUID()}.png`, mime: 'image/png', size: 10 }).returning();
    const put = await call(`/api/me/reports/${today.report.id}`, { method: 'PUT', cookie: ck[who], body: { chatProof: [u!.id], ...patch } });
    assert.equal(put.status, 200);
    return today.report.id;
  }
  const submit = (who: string, rid: string) => call(`/api/me/reports/${rid}/submit`, { cookie: ck[who], body: {} });

  test('engagementDone moves only that day\'s engagement task to submitted, and the manager can review it', async () => {
    await createDailyTasks(db, DAY);
    const rid = await reportReady('intern_a1', { engagementDone: true });
    assert.equal((await submit('intern_a1', rid)).status, 200);

    const eng = await taskOf('intern_a1', engagementKey(DAY));
    assert.deepEqual([eng.status, eng.done], ['submitted', 1]);
    assert.ok(eng.submittedAt);
    assert.equal((await taskOf('intern_a1', postKey(DAY))).status, 'claimed');
    assert.equal((await taskOf('intern_a2', engagementKey(DAY))).status, 'claimed');

    const queue = await json<{ items: { id: string }[] }>(await call('/api/tasks?reviewing=1', { cookie: ck.manager1 }));
    assert.ok(queue.items.some((t) => t.id === eng.id));
    const rev = await call(`/api/tasks/${eng.id}/review`, { cookie: ck.manager1, body: { decision: 'approve' } });
    assert.equal(rev.status, 200);
    assert.equal((await taskOf('intern_a1', engagementKey(DAY))).status, 'approved');
  });

  test('postDone moves the post task; both flags move both; false flags move nothing', async () => {
    await createDailyTasks(db, DAY);
    const rid = await reportReady('intern_a1', { engagementDone: true, postDone: true });
    await submit('intern_a1', rid);
    assert.equal((await taskOf('intern_a1', engagementKey(DAY))).status, 'submitted');
    assert.equal((await taskOf('intern_a1', postKey(DAY))).status, 'submitted');

    const rid2 = await reportReady('intern_a2', { postDone: true });
    await submit('intern_a2', rid2);
    assert.equal((await taskOf('intern_a2', postKey(DAY))).status, 'submitted');
    assert.equal((await taskOf('intern_a2', engagementKey(DAY))).status, 'claimed');
  });

  test('no auto tasks that day: submitting the report still works', async () => {
    const rid = await reportReady('intern_a1', { engagementDone: true });
    assert.equal((await submit('intern_a1', rid)).status, 200);
    assert.equal((await autoTasks()).length, 0);
  });
});

describe('POST /api/admin/jobs/daily-tasks/run', () => {
  const run = (who: string, body: unknown) => call('/api/admin/jobs/daily-tasks/run', { cookie: ck[who], body });

  test('CEO runs it (default today), twice, no duplicates; audited', async () => {
    const a = await run('ceo', {});
    assert.equal(a.status, 200);
    assert.deepEqual(await a.json(), { interns: 6, created: 18 });
    assert.deepEqual(await (await run('ceo', {})).json(), { interns: 6, created: 0 });
    assert.equal((await autoTasks()).length, 18);
    assert.equal((await db.select().from(auditLog).where(eq(auditLog.action, 'job.daily_tasks'))).length, 2);
  });

  test('catch-up for another day', async () => {
    const r = await run('ceo', { day: '2030-03-04' });
    assert.deepEqual(await r.json(), { interns: 6, created: 18 });
    const t = (await autoTasks())[0]!;
    assert.ok(t.autoKey!.endsWith(':2030-03-04'));
    assert.equal(t.dueAt!.toISOString(), '2030-03-04T17:59:00.000Z');
  });

  test('needs settings:edit (403), a login (401) and a real date (400)', async () => {
    assert.equal((await run('hr1', {})).status, 403);
    assert.equal((await run('manager1', {})).status, 403);
    assert.equal((await call('/api/admin/jobs/daily-tasks/run', { body: {} })).status, 401);
    assert.equal((await run('ceo', { day: '2026-02-31' })).status, 400);
    assert.equal((await run('ceo', { day: 'yesterday' })).status, 400);
    assert.equal((await run('ceo', { day: DAY, extra: 1 })).status, 400);
    assert.equal((await autoTasks()).length, 0);
  });
});
