import { test, before, beforeEach, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { and, eq, inArray } from 'drizzle-orm';
import * as schema from '../db/schema';
import { leadActivities, leadBatches, leads, users } from '../db/schema';
import { seedDemo } from '../db/seed';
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
const errCode = async (res: Response) => ((await res.json()) as { error: { code: string } }).error.code;
type Claimed = { id: string };
const claim = async (who: string, count: number) =>
  ((await (await call('/api/me/leads/claim', { cookie: ck[who], body: { count } })).json()) as { claimed: Claimed[] }).claimed;
const setStatus = (who: string, leadId: string, body: unknown) =>
  call(`/api/me/leads/${leadId}/status`, { cookie: ck[who], body });
const myActivities = (who: string, leadId: string) =>
  call(`/api/me/leads/${leadId}/activities`, { cookie: ck[who] });
const readActivities = (who: string, leadId: string) =>
  call(`/api/leads/${leadId}/activities`, { cookie: ck[who] });

/** Back to the demo seed state: 100 unassigned leads (source demo-group, batch demo-batch) added by manager1. */
async function resetLeads() {
  await db.delete(leadActivities);
  await db.delete(leads);
  await db.delete(leadBatches).where(inArray(leadBatches.name, ['second']));
  await db.insert(leads).values(Array.from({ length: 100 }, (_, i) => ({
    phone: `+88017000${String(i).padStart(5, '0')}`, username: `demo_user_${String(i).padStart(3, '0')}`,
    source: 'demo-group', batchId: demoBatchId, addedBy: id.manager1!,
  })));
}

before(async () => {
  await migrate(db, { migrationsFolder: new URL('../db/migrations', import.meta.url).pathname });
  const seeded = await seedDemo(db);
  demoBatchId = seeded.batchId;
  for (const u of await db.select({ id: users.id, username: users.username }).from(users)) id[u.username] = u.id;
  server = createApp(db, { loginLimit: 1000 }).listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const name of ['intern_a1', 'intern_a2', 'intern_b1', 'manager1', 'manager2', 'hr1', 'cm1']) {
    ck[name] = await loginAs(name);
  }
});
after(() => { server.close(); });
beforeEach(resetLeads);

describe('POST /api/me/leads/:id/status', () => {
  test('full green journey assigned -> messaged -> replied -> interested -> convinced -> sold', async () => {
    const [lead] = await claim('intern_a1', 1);
    const path = ['messaged', 'replied', 'interested', 'convinced', 'sold'] as const;
    for (const to of path) {
      const res = await setStatus('intern_a1', lead!.id, { to });
      assert.equal(res.status, 200, to);
      const body = (await res.json()) as { lead: { status: string }; dotDelta: number };
      assert.equal(body.lead.status, to);
    }
    const [row] = await db.select().from(leads).where(eq(leads.id, lead!.id));
    assert.equal(row!.status, 'sold');
    assert.equal(row!.dot, 5);
    const acts = await db.select().from(leadActivities).where(eq(leadActivities.leadId, lead!.id));
    assert.equal(acts.length, 5);
  });

  test('invalid jump -> 409 conflict', async () => {
    const [lead] = await claim('intern_a1', 1);
    const res = await setStatus('intern_a1', lead!.id, { to: 'sold' }); // assigned -> sold is not first-touch
    assert.equal(res.status, 409);
    assert.equal(await errCode(res), 'conflict');
  });

  test('red status without a reason -> 422; with a reason -> 200 and reason stored', async () => {
    const [lead] = await claim('intern_a1', 1);
    await setStatus('intern_a1', lead!.id, { to: 'messaged' });
    const bad = await setStatus('intern_a1', lead!.id, { to: 'spam' });
    assert.equal(bad.status, 422);
    assert.equal(await errCode(bad), 'unprocessable');
    const ok = await setStatus('intern_a1', lead!.id, { to: 'spam', redReason: 'Looks like spam to them' });
    assert.equal(ok.status, 200);
    const [act] = await db.select().from(leadActivities)
      .where(and(eq(leadActivities.leadId, lead!.id), eq(leadActivities.toStatus, 'spam')));
    assert.equal(act!.redReason, 'Looks like spam to them');
  });

  test('another intern cannot touch this lead -> 403/404', async () => {
    const [lead] = await claim('intern_a1', 1);
    const wrongOwner = await setStatus('intern_a2', lead!.id, { to: 'messaged' });
    assert.equal(wrongOwner.status, 403);
    assert.equal(await errCode(wrongOwner), 'forbidden');
    const missing = await setStatus('intern_a2', '00000000-0000-0000-0000-000000000000', { to: 'messaged' });
    assert.equal(missing.status, 404);
  });

  test('terminal states reject any further move', async () => {
    const [lead] = await claim('intern_a1', 1);
    await setStatus('intern_a1', lead!.id, { to: 'messaged' });
    await setStatus('intern_a1', lead!.id, { to: 'not_interested', redReason: 'Asked to stop' });
    const after1 = await setStatus('intern_a1', lead!.id, { to: 'replied' });
    assert.equal(after1.status, 409);
    assert.equal(await errCode(after1), 'conflict');
  });

  test('dnc needs no reason but is terminal and dot-neutral', async () => {
    const [lead] = await claim('intern_a1', 1);
    await setStatus('intern_a1', lead!.id, { to: 'messaged' });
    const res = await setStatus('intern_a1', lead!.id, { to: 'dnc' });
    assert.equal(res.status, 200);
    const [row] = await db.select().from(leads).where(eq(leads.id, lead!.id));
    assert.equal(row!.status, 'dnc');
    assert.equal(row!.dot, 0);
    assert.equal((await setStatus('intern_a1', lead!.id, { to: 'messaged' })).status, 409);
  });

  test('validation: unknown status 400, extra fields 400, permissions 403/401', async () => {
    const [lead] = await claim('intern_a1', 1);
    assert.equal((await setStatus('intern_a1', lead!.id, { to: 'bogus' })).status, 400);
    assert.equal((await setStatus('intern_a1', lead!.id, { to: 'messaged', extra: 1 })).status, 400);
    assert.equal((await setStatus('manager1', lead!.id, { to: 'messaged' })).status, 403);
    assert.equal((await call(`/api/me/leads/${lead!.id}/status`, { body: { to: 'messaged' } })).status, 401);
  });
});

describe('GET /api/me/leads/:id/activities', () => {
  test('own timeline, oldest first', async () => {
    const [lead] = await claim('intern_a1', 1);
    await setStatus('intern_a1', lead!.id, { to: 'messaged' });
    await setStatus('intern_a1', lead!.id, { to: 'replied' });
    const res = await myActivities('intern_a1', lead!.id);
    assert.equal(res.status, 200);
    const rows = (await res.json()) as { toStatus: string }[];
    assert.deepEqual(rows.map((r) => r.toStatus), ['messaged', 'replied']);
  });

  test('another intern -> 404 (not 403)', async () => {
    const [lead] = await claim('intern_a1', 1);
    assert.equal((await myActivities('intern_a2', lead!.id)).status, 404);
  });
});

describe('GET /api/leads/:id/activities (manager/HR read-only view)', () => {
  test('the owning manager can see it; the other manager cannot (404)', async () => {
    const [lead] = await claim('intern_a1', 1); // intern_a1 reports to manager1
    await setStatus('intern_a1', lead!.id, { to: 'messaged' });
    const mine1 = await readActivities('manager1', lead!.id);
    assert.equal(mine1.status, 200);
    assert.equal(((await mine1.json()) as unknown[]).length, 1);
    const other = await readActivities('manager2', lead!.id);
    assert.equal(other.status, 404);
  });

  test('hr sees everything; an intern cannot use this read-only route at all', async () => {
    const [lead] = await claim('intern_b1', 1);
    await setStatus('intern_b1', lead!.id, { to: 'messaged' });
    assert.equal((await readActivities('hr1', lead!.id)).status, 200);
    assert.equal((await readActivities('intern_b1', lead!.id)).status, 403);
  });
});
