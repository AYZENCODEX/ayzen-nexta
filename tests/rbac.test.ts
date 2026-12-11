import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { Router } from 'express';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { users, auditLog } from '../db/schema';
import { seedDemo } from '../db/seed';
import { createApp } from '../server/app';
import { requireAuth } from '../server/middleware/auth';
import { requirePerm, assertInScope } from '../server/middleware/rbac';
import { asyncHandler } from '../server/lib/http';
import { audit } from '../server/lib/audit';

const db = drizzle(new PGlite(), { schema });
let server: Server;
let base = '';
const PW = 'Nexta@123';
const id: Record<string, string> = {};

function testRoutes() {
  const r = Router();
  r.get('/auth-only', requireAuth, (_req, res) => void res.json({ ok: true }));
  r.post('/import', requireAuth, requirePerm('lead:import'), asyncHandler(async (req, res) => {
    await audit(req, 'test.import', 'lead_batch', 'b-1', { rows: 3 });
    res.json({ ok: true });
  }));
  r.get('/user/:id', requireAuth, asyncHandler(async (req, res) => {
    await assertInScope(req, String(req.params.id));
    res.json({ ok: true });
  }));
  r.post('/bad-audit', requireAuth, asyncHandler(async (req, res) => {
    await audit(req, 'test.bad', 'x', '1', { n: 1n as unknown as number }); // BigInt can't be serialised -> must not throw
    res.json({ ok: true });
  }));
  return r;
}

const call = (path: string, init: { method?: string; body?: unknown; cookie?: string } = {}) =>
  fetch(base + path, {
    method: init.method ?? (init.body !== undefined ? 'POST' : 'GET'),
    headers: { 'content-type': 'application/json', ...(init.cookie ? { cookie: init.cookie } : {}) },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
async function loginAs(username: string) {
  const res = await call('/api/auth/login', { body: { username, password: PW } });
  assert.equal(res.status, 200, username);
  return (res.headers.get('set-cookie') ?? '').split(';')[0]!;
}

before(async () => {
  await migrate(db, { migrationsFolder: new URL('../db/migrations', import.meta.url).pathname });
  await seedDemo(db);
  for (const u of await db.select({ id: users.id, username: users.username }).from(users)) id[u.username] = u.id;
  server = createApp(db, { loginLimit: 1000, mount: (app) => app.use('/api/t', testRoutes()) }).listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => { server.close(); });

describe('requirePerm', () => {
  test('no cookie -> 401; intern -> 403 on lead:import; manager -> 200', async () => {
    assert.equal((await call('/api/t/import', { method: 'POST' })).status, 401);
    const intern = await call('/api/t/import', { method: 'POST', cookie: await loginAs('intern_a1') });
    assert.equal(intern.status, 403);
    assert.equal((await intern.json()).error.code, 'forbidden');
    assert.equal((await call('/api/t/import', { method: 'POST', cookie: await loginAs('manager1') })).status, 200);
    assert.equal((await call('/api/t/auth-only', { cookie: await loginAs('intern_a1') })).status, 200);
  });
});

describe('assertInScope', () => {
  test('manager: own intern 200, other team intern 404, unknown id 404', async () => {
    const cookie = await loginAs('manager1');
    const [mine] = await db.select({ u: users.username }).from(users).where(eq(users.reportsToId, id.manager1!));
    const [other] = await db.select({ u: users.username }).from(users).where(eq(users.reportsToId, id.manager2!));
    assert.equal((await call(`/api/t/user/${id[mine!.u]}`, { cookie })).status, 200);
    const out = await call(`/api/t/user/${id[other!.u]}`, { cookie });
    assert.equal(out.status, 404);
    assert.equal((await out.json()).error.code, 'not_found');
    assert.equal((await call('/api/t/user/00000000-0000-4000-8000-000000000000', { cookie })).status, 404);
  });
  test('ceo sees all; intern sees only self; hr sees managers/interns but not the cfo', async () => {
    assert.equal((await call(`/api/t/user/${id.cfo}`, { cookie: await loginAs('ceo') })).status, 200);
    const ic = await loginAs('intern_a1');
    assert.equal((await call(`/api/t/user/${id.intern_a1}`, { cookie: ic })).status, 200);
    assert.equal((await call(`/api/t/user/${id.intern_a2}`, { cookie: ic })).status, 404);
    const hc = await loginAs('hr1');
    assert.equal((await call(`/api/t/user/${id.manager2}`, { cookie: hc })).status, 200);
    assert.equal((await call(`/api/t/user/${id.cfo}`, { cookie: hc })).status, 404);
  });
});

describe('passwordChangeGuard', () => {
  test('mustChangePassword user can only reach /api/auth/*', async () => {
    await db.update(users).set({ mustChangePassword: true }).where(eq(users.username, 'cm1'));
    const cookie = await loginAs('cm1');
    const blocked = await call('/api/t/auth-only', { cookie });
    assert.equal(blocked.status, 403);
    assert.equal((await blocked.json()).error.code, 'password_change_required');
    assert.equal((await call('/api/audit', { cookie })).status, 403);
    assert.equal((await call('/api/auth/me', { cookie })).status, 200);
    assert.equal((await call('/api/health', { cookie })).status, 200);
    const chg = await call('/api/auth/change-password', { body: { currentPassword: PW, newPassword: 'Fresh#Password77' }, cookie });
    assert.equal(chg.status, 204);
    assert.equal((await call('/api/t/auth-only', { cookie })).status, 200);
  });
});

describe('audit', () => {
  test('row written with actor + ip; failure never breaks the request', async () => {
    const rows = await db.select().from(auditLog).where(eq(auditLog.action, 'test.import'));
    assert.equal(rows.length, 1);
    assert.equal(rows[0]!.actorId, id.manager1);
    assert.equal(rows[0]!.entity, 'lead_batch');
    assert.equal(rows[0]!.entityId, 'b-1');
    assert.deepEqual(rows[0]!.meta, { rows: 3 });
    assert.ok(rows[0]!.ip);
    const res = await call('/api/t/bad-audit', { method: 'POST', cookie: await loginAs('manager1') });
    assert.equal(res.status, 200);
    assert.equal((await db.select().from(auditLog).where(eq(auditLog.action, 'test.bad'))).length, 0);
  });

  test('GET /api/audit: perm, filters, paging, newest first', async () => {
    assert.equal((await call('/api/audit', { cookie: await loginAs('manager1') })).status, 403);
    assert.equal((await call('/api/audit')).status, 401);
    const mc = await loginAs('manager1');
    for (let i = 0; i < 3; i++) await call('/api/t/import', { method: 'POST', cookie: mc });
    const cookie = await loginAs('ceo');

    const all = await (await call('/api/audit', { cookie })).json();
    assert.equal(all.total, 4);
    assert.equal(all.page, 1);
    assert.equal(all.pageSize, 20);
    assert.equal(all.items[0].actor.username, 'manager1');
    assert.equal(all.items[0].action, 'test.import');
    const times = all.items.map((i: { createdAt: string }) => Date.parse(i.createdAt));
    assert.deepEqual(times, [...times].sort((a, b) => b - a));

    const byActor = await (await call(`/api/audit?actorId=${id.manager1}&action=test.import&pageSize=2&page=2`, { cookie })).json();
    assert.equal(byActor.total, 4);
    assert.equal(byActor.items.length, 2);
    assert.equal((await (await call(`/api/audit?actorId=${id.ceo}`, { cookie })).json()).total, 0);
    assert.equal((await (await call('/api/audit?from=2999-01-01', { cookie })).json()).total, 0);
    assert.equal((await (await call('/api/audit?to=2999-01-01', { cookie })).json()).total, 4);
    assert.equal((await call('/api/audit?actorId=not-a-uuid', { cookie })).status, 400);
    assert.equal((await call('/api/audit?pageSize=1000', { cookie })).status, 400);
  });
});
