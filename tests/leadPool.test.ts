import { test, before, beforeEach, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { and, count, eq, inArray } from 'drizzle-orm';
import * as schema from '../db/schema';
import { auditLog, leadActivities, leadBatches, leads, users } from '../db/schema';
import { DomainError } from '../db/errors';
import { seedDemo } from '../db/seed';
import { subtreeIds } from '../db/queries/hierarchy';
import {
  assertAssignableInterns, assignLeads, autoAssign, listLeads, poolStats, unassignLeads, type LeadVisibility,
} from '../db/queries/leadPool';
import { createApp } from '../server/app';
import type { LeadStatus } from '../shared/dots';

const db = drizzle(new PGlite(), { schema });
let server: Server;
let base = '';
const PW = 'Nexta@123';
const id: Record<string, string> = {};
let demoBatchId = '';
const ck: Record<string, string> = {};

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
const is = (code: string) => (e: unknown) => e instanceof DomainError && e.code === code;

/** Back to the demo seed state: 100 unassigned leads added by manager1, no activity. */
async function resetLeads() {
  await db.delete(leadActivities);
  await db.delete(leads);
  await db.delete(leadBatches).where(inArray(leadBatches.name, ['small', 'm2-batch']));
  await db.insert(leads).values(Array.from({ length: 100 }, (_, i) => ({
    phone: `+88017000${String(i).padStart(5, '0')}`, username: `demo_user_${String(i).padStart(3, '0')}`,
    source: 'demo-group', batchId: demoBatchId, addedBy: id.manager1!,
  })));
}
async function leadsOf(internId: string, status?: LeadStatus) {
  return db.select().from(leads).where(and(eq(leads.assignedTo, internId), status ? eq(leads.status, status) : undefined));
}
async function countBy(status: LeadStatus) {
  const [r] = await db.select({ n: count() }).from(leads).where(eq(leads.status, status));
  return r!.n;
}
async function someLeadIds(n: number, status: LeadStatus = 'new') {
  const rows = await db.select({ id: leads.id }).from(leads).where(eq(leads.status, status)).orderBy(leads.phone).limit(n);
  return rows.map((r) => r.id);
}
const A = () => [id.intern_a1!, id.intern_a2!, id.intern_a3!];

const m1Vis = (): LeadVisibility => ({ actorId: id.manager1!, subtree: [id.manager1!, ...A()] });
const m2Vis = (): LeadVisibility => ({ actorId: id.manager2!, subtree: [id.manager2!, id.intern_b1!, id.intern_b2!, id.intern_b3!] });

before(async () => {
  await migrate(db, { migrationsFolder: new URL('../db/migrations', import.meta.url).pathname });
  const seeded = await seedDemo(db);
  demoBatchId = seeded.batchId;
  for (const u of await db.select({ id: users.id, username: users.username }).from(users)) id[u.username] = u.id;
  server = createApp(db, { loginLimit: 1000 }).listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const name of ['manager1', 'manager2', 'hr1', 'ceo', 'cm1', 'intern_a1']) ck[name] = await loginAs(name);
});
after(() => { server.close(); });
beforeEach(resetLeads);

describe('autoAssign (query layer)', () => {
  test('demo seed: 20 each for the 3 interns of manager1, second run gives 0', async () => {
    const r = await autoAssign(db, { internIds: A(), perIntern: 20 });
    assert.deepEqual(r.map((x) => [x.username, x.given]), [['intern_a1', 20], ['intern_a2', 20], ['intern_a3', 20]]);
    for (const i of A()) {
      const mine = await leadsOf(i);
      assert.equal(mine.length, 20);
      assert.ok(mine.every((l) => l.status === 'assigned' && l.assignedAt !== null));
    }
    assert.equal(await countBy('new'), 40);
    const again = await autoAssign(db, { internIds: A(), perIntern: 20 });
    assert.deepEqual(again.map((x) => x.given), [0, 0, 0]);
    assert.equal(await countBy('assigned'), 60);
  });

  test('top-up: worked leads do not count, so only the gap is filled', async () => {
    await autoAssign(db, { internIds: A(), perIntern: 20 });
    const five = (await leadsOf(id.intern_a1!)).slice(0, 5).map((l) => l.id);
    await db.update(leads).set({ status: 'messaged', dot: 1 }).where(inArray(leads.id, five));
    const r = await autoAssign(db, { internIds: A(), perIntern: 20 });
    assert.deepEqual(r.map((x) => x.given), [5, 0, 0]);
    assert.equal((await leadsOf(id.intern_a1!)).length, 25);
    assert.equal((await leadsOf(id.intern_a1!, 'assigned')).length, 20);
  });

  test('round robin when the pool is short (5 leads, 3 interns x 3 -> 2,2,1) and batch/source filters', async () => {
    const [b] = await db.insert(leadBatches).values({ name: 'small', source: 'small-src', addedBy: id.manager1!, total: 5, added: 5 }).returning();
    await db.insert(leads).values(Array.from({ length: 5 }, (_, i) => ({
      phone: `+88018000${String(i).padStart(5, '0')}`, source: 'small-src', batchId: b!.id, addedBy: id.manager1!,
    })));
    const r = await autoAssign(db, { internIds: A(), perIntern: 3, batchId: b!.id });
    assert.deepEqual(r.map((x) => x.given), [2, 2, 1]);
    assert.equal(await countBy('assigned'), 5);
    assert.equal((await db.select().from(leads).where(and(eq(leads.status, 'assigned'), eq(leads.source, 'demo-group')))).length, 0);
    // by source: nothing left in 'small-src', plenty in 'demo-group'
    assert.deepEqual((await autoAssign(db, { internIds: [id.intern_a1!], perIntern: 3, source: 'small-src' })).map((x) => x.given), [0]); // that source is used up
    assert.deepEqual((await autoAssign(db, { internIds: [id.intern_a2!], perIntern: 3, source: 'demo-group' })).map((x) => x.given), [1]);
  });

  test('never touches worked, dnc or already-assigned leads; unknown intern -> 404', async () => {
    await db.update(leads).set({ status: 'dnc' }).where(inArray(leads.id, await someLeadIds(10)));
    await autoAssign(db, { internIds: [id.intern_a1!], perIntern: 60 });
    assert.equal(await countBy('dnc'), 10);
    assert.equal((await leadsOf(id.intern_a1!)).length, 60);
    await assert.rejects(autoAssign(db, { internIds: [crypto.randomUUID()], perIntern: 5 }), is('not_found'));
  });

  test('a manager only draws from leads they added', async () => {
    const r = await autoAssign(db, { internIds: [id.intern_b1!], perIntern: 5, visibility: m2Vis() });
    assert.deepEqual(r.map((x) => x.given), [0]);
    const r2 = await autoAssign(db, { internIds: [id.intern_a1!], perIntern: 5, visibility: m1Vis() });
    assert.deepEqual(r2.map((x) => x.given), [5]);
  });
});

describe('assignLeads / unassignLeads (query layer)', () => {
  test('assign reports skipped leads: worked, missing, already assigned', async () => {
    const [l1, l2, l4, l5] = await someLeadIds(4);
    await db.update(leads).set({ status: 'messaged', assignedTo: id.intern_a2!, dot: 1 }).where(eq(leads.id, l2!));
    await db.update(leads).set({ status: 'assigned', assignedTo: id.intern_a3! }).where(eq(leads.id, l4!));
    const ghost = crypto.randomUUID();
    const r = await assignLeads(db, { leadIds: [l1!, l2!, l4!, ghost, l1!], internId: id.intern_a1! }); // l1 twice: deduped
    assert.equal(r.assigned, 2); // l1 (new) + l4 (taken from a3)
    assert.deepEqual(
      r.skipped.map((s) => [s.id, s.reason, s.status]).sort(),
      [[l2, 'worked', 'messaged'], [ghost, 'not_found', undefined]].sort(),
    );
    assert.equal((await leadsOf(id.intern_a1!, 'assigned')).length, 2);
    const [still] = await db.select().from(leads).where(eq(leads.id, l2!));
    assert.equal(still!.assignedTo, id.intern_a2!); // untouched
    const again = await assignLeads(db, { leadIds: [l1!, l5!], internId: id.intern_a1! });
    assert.equal(again.assigned, 1);
    assert.deepEqual(again.skipped, [{ id: l1, reason: 'already_assigned' }]);
  });

  test('sold and dnc are skipped', async () => {
    const [s, d] = await someLeadIds(2);
    await db.update(leads).set({ status: 'sold', assignedTo: id.intern_a1!, dot: 5 }).where(eq(leads.id, s!));
    await db.update(leads).set({ status: 'dnc' }).where(eq(leads.id, d!));
    const r = await assignLeads(db, { leadIds: [s!, d!], internId: id.intern_a2! });
    assert.equal(r.assigned, 0);
    assert.deepEqual(r.skipped.map((x) => x.status).sort(), ['dnc', 'sold']);
  });

  test('unassign resets status/assignee/assignedAt; worked and unassigned leads are skipped', async () => {
    const [free, assigned, worked] = await someLeadIds(3);
    await assignLeads(db, { leadIds: [assigned!], internId: id.intern_a1! });
    await db.update(leads).set({ status: 'replied', assignedTo: id.intern_a1!, dot: 2 }).where(eq(leads.id, worked!));
    const r = await unassignLeads(db, [free!, assigned!, worked!]);
    assert.equal(r.unassigned, 1);
    assert.deepEqual(r.skipped.map((s) => [s.id, s.reason]).sort(), [[free, 'not_assigned'], [worked, 'worked']].sort());
    const [row] = await db.select().from(leads).where(eq(leads.id, assigned!));
    assert.deepEqual([row!.status, row!.assignedTo, row!.assignedAt], ['new', null, null]);
    const [w] = await db.select().from(leads).where(eq(leads.id, worked!));
    assert.equal(w!.assignedTo, id.intern_a1!);
  });

  test('visibility limits what a manager can assign / unassign (not_found)', async () => {
    const [l] = await someLeadIds(1);
    const r = await assignLeads(db, { leadIds: [l!], internId: id.intern_b1!, visibility: m2Vis() });
    assert.equal(r.assigned, 0);
    assert.deepEqual(r.skipped, [{ id: l, reason: 'not_found' }]);
    const r1 = await assignLeads(db, { leadIds: [l!], internId: id.intern_a1!, visibility: m1Vis() });
    assert.equal(r1.assigned, 1);
    const u = await unassignLeads(db, [l!], m2Vis());
    assert.equal(u.unassigned, 0);
    assert.equal((await unassignLeads(db, [l!], m1Vis())).unassigned, 1);
  });

  test('assertAssignableInterns: only active interns', async () => {
    await assert.doesNotReject(assertAssignableInterns(db, [id.intern_a1!, id.intern_b2!]));
    await assert.rejects(assertAssignableInterns(db, [id.manager1!]), is('unprocessable'));
    await assert.rejects(assertAssignableInterns(db, [crypto.randomUUID()]), is('not_found'));
    await db.update(users).set({ isActive: false }).where(eq(users.id, id.intern_b3!));
    await assert.rejects(assertAssignableInterns(db, [id.intern_b3!]), is('unprocessable'));
    await db.update(users).set({ isActive: true }).where(eq(users.id, id.intern_b3!));
  });
});

describe('listLeads (query layer)', () => {
  const page = { page: 1, pageSize: 20 };

  test('visibility: manager2 sees nothing of manager1 unless it is held by his subtree', async () => {
    assert.equal((await listLeads(db, page, 'all')).total, 100);
    assert.equal((await listLeads(db, page, m1Vis())).total, 100);
    assert.equal((await listLeads(db, page, m2Vis())).total, 0);
    const [l] = await someLeadIds(1);
    await assignLeads(db, { leadIds: [l!], internId: id.intern_b1! });
    const seen = await listLeads(db, page, m2Vis());
    assert.equal(seen.total, 1);
    assert.equal(seen.items[0]!.assignedToUsername, 'intern_b1');
    assert.equal(seen.items[0]!.status, 'assigned');
  });

  test('filters: status, unassigned, assignee, batch, source, paging', async () => {
    await autoAssign(db, { internIds: [id.intern_a1!], perIntern: 7 });
    assert.equal((await listLeads(db, { ...page, status: 'assigned' }, 'all')).total, 7);
    assert.equal((await listLeads(db, { ...page, unassigned: true }, 'all')).total, 93);
    assert.equal((await listLeads(db, { ...page, unassigned: false }, 'all')).total, 7);
    assert.equal((await listLeads(db, { ...page, assignedTo: id.intern_a1! }, 'all')).total, 7);
    assert.equal((await listLeads(db, { ...page, batchId: demoBatchId }, 'all')).total, 100);
    assert.equal((await listLeads(db, { ...page, source: 'nope' }, 'all')).total, 0);
    const p3 = await listLeads(db, { page: 3, pageSize: 40 }, 'all');
    assert.equal(p3.items.length, 20);
    assert.equal(p3.total, 100);
  });

  test('search: typed local phone, partial username, @ and t.me forms, LIKE wildcards are literal', async () => {
    assert.deepEqual((await listLeads(db, { ...page, q: '01700000005' }, 'all')).items.map((i) => i.phone), ['+8801700000005']);
    assert.equal((await listLeads(db, { ...page, q: '+880 1700-000005' }, 'all')).total, 1);
    assert.equal((await listLeads(db, { ...page, q: '@demo_user_007' }, 'all')).total, 1);
    assert.equal((await listLeads(db, { ...page, q: 'https://t.me/demo_user_007' }, 'all')).total, 1);
    assert.equal((await listLeads(db, { ...page, q: 'demo_user_01' }, 'all')).total, 10);
    assert.equal((await listLeads(db, { ...page, q: '%' }, 'all')).total, 0);
    assert.equal((await listLeads(db, { ...page, q: 'demo_user_0_0' }, 'all')).total, 0); // '_' is not a wildcard
  });
});

describe('poolStats (query layer)', () => {
  test('cards + per-intern workload, scoped to the interns given', async () => {
    await autoAssign(db, { internIds: [id.intern_a1!, id.intern_a2!], perIntern: 4 });
    const [one] = (await leadsOf(id.intern_a1!)).map((l) => l.id);
    await db.update(leads).set({ status: 'messaged', dot: 1 }).where(eq(leads.id, one!));
    await db.insert(leadActivities).values({ leadId: one!, internId: id.intern_a1!, fromStatus: 'assigned', toStatus: 'messaged', dotDelta: 1 });
    const s = await poolStats(db, m1Vis(), await subtreeIds(db, id.manager1!));
    assert.equal(s.unassigned, 92);
    assert.equal(s.assignedUnworked, 7);
    assert.equal(s.byStatus.messaged, 1);
    assert.equal(s.byStatus.sold, 0);
    assert.equal(s.messagedToday, 1);
    assert.deepEqual(
      s.perIntern.map((p) => [p.username, p.assigned, p.unworked, p.messagedToday]),
      [['intern_a1', 4, 3, 1], ['intern_a2', 4, 4, 0], ['intern_a3', 0, 0, 0]],
    );
    const other = await poolStats(db, m2Vis(), await subtreeIds(db, id.manager2!));
    assert.equal(other.unassigned, 0);
    assert.deepEqual(other.perIntern.map((p) => p.username), ['intern_b1', 'intern_b2', 'intern_b3']);
  });

  test('inactive interns only show while they still hold leads', async () => {
    await autoAssign(db, { internIds: [id.intern_a1!], perIntern: 2 });
    await db.update(users).set({ isActive: false }).where(inArray(users.id, [id.intern_a1!, id.intern_a2!]));
    const s = await poolStats(db, 'all', 'all');
    const names = s.perIntern.map((p) => p.username);
    assert.ok(names.includes('intern_a1') && !names.includes('intern_a2'));
    await db.update(users).set({ isActive: true }).where(inArray(users.id, [id.intern_a1!, id.intern_a2!]));
  });
});

describe('API', () => {
  test('manager1 auto-assign 20 -> 3 interns x 20, again -> 0; audited', async () => {
    const res = await call('/api/leads/auto-assign', { cookie: ck.manager1, body: { perIntern: 20 } });
    assert.equal(res.status, 200);
    const r = (await res.json()) as { internId: string; username: string; given: number }[];
    assert.deepEqual(r.map((x) => [x.username, x.given]), [['intern_a1', 20], ['intern_a2', 20], ['intern_a3', 20]]);
    const again = await (await call('/api/leads/auto-assign', { cookie: ck.manager1, body: { perIntern: 20 } })).json();
    assert.deepEqual((again as { given: number }[]).map((x) => x.given), [0, 0, 0]);
    const rows = await db.select().from(auditLog).where(and(eq(auditLog.action, 'lead.auto_assign'), eq(auditLog.actorId, id.manager1!)));
    assert.ok(rows.length >= 2);
  });

  test('auto-assign: explicit internIds, other manager intern -> 404, non-intern -> 422, bad numbers -> 400', async () => {
    const ok = await call('/api/leads/auto-assign', { cookie: ck.manager1, body: { perIntern: 2, internIds: [id.intern_a1] } });
    assert.deepEqual(((await ok.json()) as { given: number }[]).map((x) => x.given), [2]);
    assert.equal((await call('/api/leads/auto-assign', { cookie: ck.manager1, body: { perIntern: 2, internIds: [id.intern_b1] } })).status, 404);
    assert.equal((await call('/api/leads/auto-assign', { cookie: ck.hr1, body: { perIntern: 2, internIds: [id.manager1] } })).status, 422);
    for (const perIntern of [0, 61, 1.5]) {
      assert.equal((await call('/api/leads/auto-assign', { cookie: ck.manager1, body: { perIntern } })).status, 400, String(perIntern));
    }
    // manager2 has interns but no leads of his own: nothing to give
    const m2 = await call('/api/leads/auto-assign', { cookie: ck.manager2, body: { perIntern: 5 } });
    assert.deepEqual(((await m2.json()) as { given: number }[]).map((x) => x.given), [0, 0, 0]);
  });

  test('assigning a messaged lead is skipped and reported', async () => {
    const [l] = await someLeadIds(1);
    await db.update(leads).set({ status: 'messaged', assignedTo: id.intern_a2!, dot: 1 }).where(eq(leads.id, l!));
    const res = await call('/api/leads/assign', { cookie: ck.manager1, body: { leadIds: [l], internId: id.intern_a1 } });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { assigned: 0, skipped: [{ id: l, reason: 'worked', status: 'messaged' }] });
    const [row] = await db.select().from(leads).where(eq(leads.id, l!));
    assert.equal(row!.assignedTo, id.intern_a2!);
  });

  test('assign + unassign happy path, with audit rows', async () => {
    const ids = await someLeadIds(3);
    const a = await call('/api/leads/assign', { cookie: ck.manager1, body: { leadIds: ids, internId: id.intern_a1 } });
    assert.deepEqual(await a.json(), { assigned: 3, skipped: [] });
    assert.equal((await leadsOf(id.intern_a1!, 'assigned')).length, 3);
    const u = await call('/api/leads/unassign', { cookie: ck.manager1, body: { leadIds: ids.slice(0, 2) } });
    assert.deepEqual(await u.json(), { unassigned: 2, skipped: [] });
    assert.equal((await leadsOf(id.intern_a1!, 'assigned')).length, 1);
    const acts = await db.select().from(auditLog).where(inArray(auditLog.action, ['lead.assign', 'lead.unassign']));
    assert.ok(acts.some((x) => x.action === 'lead.assign' && (x.meta as { assigned: number }).assigned === 3));
    assert.ok(acts.some((x) => x.action === 'lead.unassign' && (x.meta as { unassigned: number }).unassigned === 2));
  });

  test('manager2 cannot see or touch manager1\'s unassigned leads; HR sees them and can hand one to manager2\'s intern', async () => {
    const list2 = await (await call('/api/leads', { cookie: ck.manager2 })).json();
    assert.equal(list2.total, 0);
    assert.equal((await (await call('/api/leads/stats', { cookie: ck.manager2 })).json()).unassigned, 0);
    const [l] = await someLeadIds(1);
    const steal = await call('/api/leads/assign', { cookie: ck.manager2, body: { leadIds: [l], internId: id.intern_b1 } });
    assert.deepEqual((await steal.json()).skipped, [{ id: l, reason: 'not_found' }]);
    assert.equal((await call('/api/leads/assign', { cookie: ck.manager1, body: { leadIds: [l], internId: id.intern_b1 } })).status, 404);
    assert.equal((await (await call('/api/leads', { cookie: ck.hr1 })).json()).total, 100);
    assert.equal((await (await call('/api/leads', { cookie: ck.ceo })).json()).total, 100);
    const hr = await call('/api/leads/assign', { cookie: ck.hr1, body: { leadIds: [l], internId: id.intern_b1 } });
    assert.equal((await hr.json()).assigned, 1);
    const seen = await (await call('/api/leads', { cookie: ck.manager2 })).json();
    assert.equal(seen.total, 1);
    assert.equal(seen.items[0].assignedToUsername, 'intern_b1');
  });

  test('GET /api/leads: shape, filters, paging, bad query', async () => {
    await call('/api/leads/auto-assign', { cookie: ck.manager1, body: { perIntern: 3, internIds: [id.intern_a1] } });
    const res = await call('/api/leads?status=assigned&assignedTo=' + id.intern_a1 + '&page=1&pageSize=2', { cookie: ck.manager1 });
    const body = await res.json();
    assert.equal(body.total, 3);
    assert.equal(body.items.length, 2);
    assert.equal(body.pageSize, 2);
    assert.deepEqual(Object.keys(body.items[0]).sort(), [
      'assignedTo', 'assignedToUsername', 'batchId', 'createdAt', 'dot', 'id', 'lastActivityAt', 'phone', 'source', 'status', 'username',
    ]);
    assert.equal((await (await call('/api/leads?unassigned=true', { cookie: ck.manager1 })).json()).total, 97);
    assert.equal((await (await call('/api/leads?q=01700000005', { cookie: ck.manager1 })).json()).total, 1);
    assert.equal((await call('/api/leads?status=bogus', { cookie: ck.manager1 })).status, 400);
    assert.equal((await call('/api/leads?assignedTo=nope', { cookie: ck.manager1 })).status, 400);
  });

  test('GET /api/leads/stats shape', async () => {
    await call('/api/leads/auto-assign', { cookie: ck.manager1, body: { perIntern: 2 } });
    const s = await (await call('/api/leads/stats', { cookie: ck.manager1 })).json();
    assert.equal(s.unassigned, 94);
    assert.equal(s.assignedUnworked, 6);
    assert.equal(s.byStatus.assigned, 6);
    assert.equal(s.messagedToday, 0);
    assert.equal(s.perIntern.length, 3);
    assert.deepEqual(Object.keys(s.perIntern[0]).sort(), ['assigned', 'internId', 'isActive', 'messagedToday', 'unworked', 'username']);
  });

  test('permissions: intern / cm -> 403, anonymous -> 401, limits and strict bodies -> 400', async () => {
    const [l] = await someLeadIds(1);
    for (const who of ['intern_a1', 'cm1']) {
      for (const [path, body] of [
        ['/api/leads/assign', { leadIds: [l], internId: id.intern_a1 }],
        ['/api/leads/unassign', { leadIds: [l] }],
        ['/api/leads/auto-assign', { perIntern: 5 }],
      ] as const) assert.equal((await call(path, { cookie: ck[who], body })).status, 403, `${who} ${path}`);
      for (const path of ['/api/leads', '/api/leads/stats']) assert.equal((await call(path, { cookie: ck[who] })).status, 403, `${who} ${path}`);
    }
    assert.equal((await call('/api/leads')).status, 401);
    assert.equal((await call('/api/leads/assign', { body: { leadIds: [l], internId: id.intern_a1 } })).status, 401);
    const many = Array.from({ length: 201 }, () => crypto.randomUUID());
    assert.equal((await call('/api/leads/assign', { cookie: ck.manager1, body: { leadIds: many, internId: id.intern_a1 } })).status, 400);
    assert.equal((await call('/api/leads/assign', { cookie: ck.manager1, body: { leadIds: [], internId: id.intern_a1 } })).status, 400);
    assert.equal((await call('/api/leads/assign', { cookie: ck.manager1, body: { leadIds: [l], internId: id.intern_a1, status: 'sold' } })).status, 400);
    assert.equal(await errCode(await call('/api/leads/assign', { cookie: ck.manager1, body: { leadIds: ['x'], internId: id.intern_a1 } })), 'bad_request');
  });
});
