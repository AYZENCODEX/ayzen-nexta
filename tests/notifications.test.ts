import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { notifications, users } from '../db/schema';
import { seedDemo } from '../db/seed';
import { notify, notifyMany, notifyRole } from '../server/lib/notify';
import { onLeadsAssigned, onPayrollPaid, onReportReturned, onSaleVerified, onTaskAssigned, onTaskRejected } from '../server/lib/notifyTriggers';
import { createApp } from '../server/app';

const db = drizzle(new PGlite(), { schema });
const PW = 'Nexta@123';
const id: Record<string, string> = {};
const ck: Record<string, string> = {};
let server: Server;
let base = '';

const call = (path: string, init: { cookie?: string; method?: string } = {}) =>
  fetch(base + path, { method: init.method ?? 'GET', headers: { 'content-type': 'application/json', ...(init.cookie ? { cookie: init.cookie } : {}) } });
const as = (who: string | null, method: string, path: string) => call(path, { method, ...(who ? { cookie: ck[who]! } : {}) });
async function loginAs(username: string) {
  const res = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password: PW }) });
  assert.equal(res.status, 200, `login ${username}`);
  return (res.headers.get('set-cookie') ?? '').split(';')[0]!;
}
const rowsOf = (who: string) => db.select().from(notifications).where(eq(notifications.userId, id[who]!));
const unread = async (who: string) => ((await (await as(who, 'GET', '/api/notifications/count')).json()) as { unread: number }).unread;

before(async () => {
  await migrate(db, { migrationsFolder: new URL('../db/migrations', import.meta.url).pathname });
  await seedDemo(db);
  for (const u of await db.select({ id: users.id, username: users.username }).from(users)) id[u.username] = u.id;
  server = createApp(db, { loginLimit: 1000 }).listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const n of ['intern_a1', 'intern_a2', 'manager1', 'hr1']) ck[n] = await loginAs(n);
});
after(() => { server?.close(); });

describe('notify / notifyMany / notifyRole', () => {
  test('notify keeps the S14 signature and stores the payload', async () => {
    await notify(db, id.intern_a1!, { kind: 'test.one', title: 'Hello', body: 'World', link: '/intern/reports' });
    const [n] = (await rowsOf('intern_a1')).filter((r) => r.kind === 'test.one');
    assert.equal(n!.title, 'Hello'); assert.equal(n!.body, 'World'); assert.equal(n!.link, '/intern/reports'); assert.equal(n!.readAt, null);
  });
  test('external / odd links are dropped, long text is clipped', async () => {
    await notify(db, id.intern_a2!, { kind: 'test.link', title: 'x'.repeat(500), body: 'y'.repeat(5000), link: 'https://evil.example' });
    const [n] = (await rowsOf('intern_a2')).filter((r) => r.kind === 'test.link');
    assert.equal(n!.link, null); assert.ok(n!.title.length <= 160); assert.ok(n!.body!.length <= 1000);
  });
  test('notifyMany: one row per distinct user, empty list is a no-op', async () => {
    assert.equal(await notifyMany(db, [], { kind: 'test.many', title: 't' }), 0);
    assert.equal(await notifyMany(db, [id.intern_b1!, id.intern_b2!, id.intern_b1!], { kind: 'test.many', title: 't' }), 2);
    assert.equal((await rowsOf('intern_b1')).filter((r) => r.kind === 'test.many').length, 1);
  });
  test('notifyRole: active users with that role only, optional exception', async () => {
    await db.update(users).set({ isActive: false }).where(eq(users.id, id.manager2!));
    assert.equal(await notifyRole(db, 'manager', { kind: 'test.role', title: 't' }), 1);
    assert.equal((await rowsOf('manager2')).filter((r) => r.kind === 'test.role').length, 0);
    assert.equal((await rowsOf('manager1')).filter((r) => r.kind === 'test.role').length, 1);
    assert.equal(await notifyRole(db, 'hr', { kind: 'test.role2', title: 't' }, { exceptUserId: id.hr1! }), 0);
    await db.update(users).set({ isActive: true }).where(eq(users.id, id.manager2!));
  });
});

describe('API', () => {
  test('login required on every route', async () => {
    for (const [m, p] of [['GET', '/api/notifications'], ['GET', '/api/notifications/count'], ['POST', '/api/notifications/read-all'], ['POST', '/api/notifications/00000000-0000-4000-8000-000000000000/read']] as const) {
      assert.equal((await as(null, m, p)).status, 401, `${m} ${p}`);
    }
  });
  test('count and list show only the caller\'s own notifications, newest first, paged', async () => {
    for (let i = 1; i <= 25; i++) await notify(db, id.manager1!, { kind: 'test.page', title: `n${i}` });
    const c = await unread('manager1');
    assert.ok(c >= 26);
    const p1 = (await (await as('manager1', 'GET', '/api/notifications?pageSize=10&page=1')).json()) as { items: { id: string; title: string }[]; total: number; page: number; pageSize: number };
    assert.equal(p1.items.length, 10); assert.equal(p1.total, c); assert.equal(p1.page, 1); assert.equal(p1.pageSize, 10);
    assert.equal(p1.items[0]!.title, 'n25');
    const p3 = (await (await as('manager1', 'GET', '/api/notifications?pageSize=10&page=3')).json()) as { items: unknown[] };
    assert.ok(p3.items.length >= 6);
    const mine = new Set((await rowsOf('manager1')).map((r) => r.id));
    assert.ok(p1.items.every((i) => mine.has(i.id)));
    assert.equal((await as('manager1', 'GET', '/api/notifications?pageSize=500')).status, 400);
    assert.equal((await as('manager1', 'GET', '/api/notifications?page=0')).status, 400);
  });
  test('mark one read: 204, count drops, unread filter hides it, readAt is kept on a second call', async () => {
    await notify(db, id.intern_a1!, { kind: 'report.returned', title: 'Your report was returned', link: '/intern/reports' });
    const was = await unread('intern_a1');
    const list = (await (await as('intern_a1', 'GET', '/api/notifications?unread=true')).json()) as { items: { id: string; kind: string; readAt: string | null }[] };
    const target = list.items.find((i) => i.kind === 'report.returned')!;
    assert.equal(target.readAt, null);
    assert.equal((await as('intern_a1', 'POST', `/api/notifications/${target.id}/read`)).status, 204);
    assert.equal(await unread('intern_a1'), was - 1);
    const after1 = (await db.select().from(notifications).where(eq(notifications.id, target.id)))[0]!.readAt;
    assert.ok(after1);
    await new Promise((r) => setTimeout(r, 15));
    assert.equal((await as('intern_a1', 'POST', `/api/notifications/${target.id}/read`)).status, 204);
    assert.equal((await db.select().from(notifications).where(eq(notifications.id, target.id)))[0]!.readAt!.getTime(), after1!.getTime());
    const again = (await (await as('intern_a1', 'GET', '/api/notifications?unread=true')).json()) as { items: { id: string }[] };
    assert.ok(!again.items.some((i) => i.id === target.id));
  });
  test('somebody else\'s notification: 404 and it stays unread; unknown / malformed id: 404 / 400', async () => {
    await notify(db, id.intern_a2!, { kind: 'test.private', title: 'secret' });
    const [theirs] = (await rowsOf('intern_a2')).filter((r) => r.kind === 'test.private');
    assert.equal((await as('intern_a1', 'POST', `/api/notifications/${theirs!.id}/read`)).status, 404);
    assert.equal((await db.select().from(notifications).where(eq(notifications.id, theirs!.id)))[0]!.readAt, null);
    assert.equal((await as('intern_a1', 'POST', '/api/notifications/00000000-0000-4000-8000-000000000000/read')).status, 404);
    assert.equal((await as('intern_a1', 'POST', '/api/notifications/nope/read')).status, 400);
    const mine = (await (await as('intern_a1', 'GET', '/api/notifications?pageSize=50')).json()) as { items: { title: string }[] };
    assert.ok(!mine.items.some((i) => i.title === 'secret'));
  });
  test('read-all clears only the caller\'s unread', async () => {
    const hrBefore = await unread('hr1');
    await notify(db, id.hr1!, { kind: 'test.hr', title: 'for hr' });
    await notify(db, id.intern_a2!, { kind: 'test.a2', title: 'a2' });
    assert.equal((await as('intern_a2', 'POST', '/api/notifications/read-all')).status, 204);
    assert.equal(await unread('intern_a2'), 0);
    assert.equal(await unread('hr1'), hrBefore + 1);
  });
});

describe('trigger helpers (S25 step 3)', () => {
  const silent = async (fn: () => Promise<void>) => { const e = console.error; console.error = () => {}; try { await fn(); } finally { console.error = e; } };
  test('report returned / sale verified / leads assigned / payroll paid reach the right people with in-app links', async () => {
    await onReportReturned(db, id.intern_b3!, '2026-12-01', 'add screenshots');
    await onSaleVerified(db, id.intern_b3!, 6);
    await onLeadsAssigned(db, id.intern_b3!, 5);
    await onLeadsAssigned(db, id.intern_b3!, 0); // nothing assigned -> nothing sent
    await onPayrollPaid(db, [id.intern_b3!, id.intern_b2!], '2026-11');
    const rows = await rowsOf('intern_b3');
    assert.deepEqual(rows.map((r) => r.kind).sort(), ['leads.assigned', 'payroll.paid', 'report.returned', 'sale.verified']);
    assert.ok(rows.every((r) => r.link?.startsWith('/intern/')));
    assert.equal(rows.find((r) => r.kind === 'report.returned')!.body, 'add screenshots');
    assert.equal((await rowsOf('intern_b2')).filter((r) => r.kind === 'payroll.paid').length, 1);
  });
  test('task assigned: not to yourself, not to the open pool; rejected carries the note', async () => {
    await onTaskAssigned(db, { assigneeId: id.intern_a3!, actorId: id.manager1!, assigneeRole: 'intern', title: 'Post on X' });
    await onTaskAssigned(db, { assigneeId: id.manager1!, actorId: id.manager1!, assigneeRole: 'manager', title: 'Self task' });
    await onTaskAssigned(db, { assigneeId: null, actorId: id.manager1!, assigneeRole: 'intern', title: 'Open task' });
    await onTaskRejected(db, { assigneeId: id.intern_a3!, assigneeRole: 'intern', title: 'Post on X', note: 'no proof' });
    const a3 = await rowsOf('intern_a3');
    assert.equal(a3.find((r) => r.kind === 'task.assigned')!.link, '/intern/tasks');
    assert.equal(a3.find((r) => r.kind === 'task.rejected')!.body, 'no proof');
    assert.equal((await rowsOf('manager1')).filter((r) => r.title === 'New task: Self task').length, 0);
  });
  test('a failing notification never throws into the caller', async () => {
    await silent(async () => {
      await onSaleVerified(db, '00000000-0000-4000-8000-000000000000', 6); // FK violation inside
      await onPayrollPaid(db, ['00000000-0000-4000-8000-000000000000'], '2026-11');
    });
  });
});
