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
import { DomainError } from '../db/errors';
import { seedDemo } from '../db/seed';
import { claimForIntern, MAX_UNWORKED } from '../db/queries/myLeads';
import { createApp } from '../server/app';
import type { LeadStatus } from '../shared/dots';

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
type Claimed = { id: string; phone: string | null; username: string | null; source: string | null; status: string };
const claim = (who: string, body: unknown) => call('/api/me/leads/claim', { cookie: ck[who], body });
const summary = async (who: string) => (await call('/api/me/leads/summary', { cookie: ck[who] })).json();
const mine = async (who: string, qs = '') => (await call(`/api/me/leads${qs}`, { cookie: ck[who] })).json();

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
async function ownedIds(internId: string, status?: LeadStatus) {
  const rows = await db.select({ id: leads.id }).from(leads)
    .where(and(eq(leads.assignedTo, internId), status ? eq(leads.status, status) : undefined)).orderBy(leads.phone);
  return rows.map((r) => r.id);
}

before(async () => {
  await migrate(db, { migrationsFolder: new URL('../db/migrations', import.meta.url).pathname });
  const seeded = await seedDemo(db);
  demoBatchId = seeded.batchId;
  for (const u of await db.select({ id: users.id, username: users.username }).from(users)) id[u.username] = u.id;
  server = createApp(db, { loginLimit: 1000 }).listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const name of ['intern_a1', 'intern_a2', 'intern_a3', 'manager1', 'hr1', 'cm1']) ck[name] = await loginAs(name);
});
after(() => { server.close(); });
beforeEach(resetLeads);

describe('POST /api/me/leads/claim', () => {
  test('intern_a1 picks 30 -> pipeline Assigned 30; picking 40 more -> 409 too_many_unworked', async () => {
    const res = await claim('intern_a1', { count: 30 });
    assert.equal(res.status, 200);
    const { claimed } = (await res.json()) as { claimed: Claimed[] };
    assert.equal(claimed.length, 30);
    assert.ok(claimed.every((c) => c.status === 'assigned' && (c.phone || c.username)));
    const s = await summary('intern_a1');
    assert.equal(s.pipeline.assigned, 30);
    assert.equal(s.totalLeads, 30);

    const more = await claim('intern_a1', { count: 40 });
    assert.equal(more.status, 409);
    assert.equal(await errCode(more), 'too_many_unworked');
    assert.equal((await summary('intern_a1')).pipeline.assigned, 30); // nothing was taken
  });

  test(`the cap is ${MAX_UNWORKED} not-yet-messaged leads: exactly up to the cap works, one more does not`, async () => {
    assert.equal((await claim('intern_a1', { count: 30 })).status, 200);
    assert.equal((await claim('intern_a1', { count: 30 })).status, 200); // 60 held
    const over = await claim('intern_a1', { count: 1 });
    assert.equal(over.status, 409);
    assert.equal(await errCode(over), 'too_many_unworked');
  });

  test('only unworked leads count: messaging frees room', async () => {
    await claim('intern_a1', { count: 50 });
    await claim('intern_a1', { count: 10 });
    const some = (await ownedIds(id.intern_a1!)).slice(0, 25);
    await db.update(leads).set({ status: 'messaged', dot: 1 }).where(inArray(leads.id, some));
    assert.equal((await claim('intern_a1', { count: 25 })).status, 200); // held 35 + 25 = 60
    assert.equal((await claim('intern_a1', { count: 1 })).status, 409);
  });

  test('a dry pool gives fewer (or none), not an error; two interns never get the same lead', async () => {
    await db.delete(leads).where(inArray(leads.id, (await db.select({ id: leads.id }).from(leads).limit(70)).map((r) => r.id)));
    const a = (await (await claim('intern_a2', { count: 20 })).json()) as { claimed: Claimed[] };
    const b = (await (await claim('intern_a3', { count: 20 })).json()) as { claimed: Claimed[] };
    assert.equal(a.claimed.length, 20);
    assert.equal(b.claimed.length, 10); // only 30 existed
    const ids = new Set([...a.claimed, ...b.claimed].map((c) => c.id));
    assert.equal(ids.size, 30);
    const none = await claim('intern_a1', { count: 5 });
    assert.equal(none.status, 200);
    assert.deepEqual(await none.json(), { claimed: [] });
  });

  test('batchId / source filters', async () => {
    const [b] = await db.insert(leadBatches).values({ name: 'second', source: 'src2', addedBy: id.manager1!, total: 4, added: 4 }).returning();
    await db.insert(leads).values(Array.from({ length: 4 }, (_, i) => ({
      phone: `+88018000${String(i).padStart(5, '0')}`, source: 'src2', batchId: b!.id, addedBy: id.manager1!,
    })));
    const bySrc = (await (await claim('intern_a1', { count: 10, source: 'src2' })).json()) as { claimed: Claimed[] };
    assert.equal(bySrc.claimed.length, 4);
    assert.ok(bySrc.claimed.every((c) => c.source === 'src2'));
    const byBatch = (await (await claim('intern_a2', { count: 3, batchId: demoBatchId })).json()) as { claimed: Claimed[] };
    assert.equal(byBatch.claimed.length, 3);
    assert.ok(byBatch.claimed.every((c) => c.source === 'demo-group'));
    const blank = await claim('intern_a3', { count: 2, source: '  ' }); // blank = no filter
    assert.equal(((await blank.json()) as { claimed: Claimed[] }).claimed.length, 2);
  });

  test('validation: count 1-50 integer, strict body, uuid batchId', async () => {
    for (const count of [0, 51, 1.5, '5', null]) assert.equal((await claim('intern_a1', { count })).status, 400, String(count));
    assert.equal((await claim('intern_a1', {})).status, 400);
    assert.equal((await claim('intern_a1', { count: 5, assignedTo: id.intern_a2 })).status, 400);
    assert.equal((await claim('intern_a1', { count: 5, batchId: 'nope' })).status, 400);
    assert.equal((await claim('intern_a1', { count: 50 })).status, 200); // max allowed in one go
  });

  test('permissions: manager / hr / cm -> 403, anonymous -> 401', async () => {
    for (const who of ['manager1', 'hr1', 'cm1']) assert.equal((await claim(who, { count: 5 })).status, 403, who);
    assert.equal((await call('/api/me/leads/claim', { body: { count: 5 } })).status, 401);
  });

  test('claimForIntern is exported with the same rule (direct call)', async () => {
    await claimForIntern(db, id.intern_a1!, { count: 50 });
    await assert.rejects(
      claimForIntern(db, id.intern_a1!, { count: 11 }),
      (e: unknown) => e instanceof DomainError && e.code === 'too_many_unworked' && e.status === 409,
    );
    assert.equal((await claimForIntern(db, id.intern_a1!, { count: 10 })).length, 10);
  });
});

describe('GET /api/me/leads', () => {
  test('only own leads are listed', async () => {
    await claim('intern_a1', { count: 30 });
    await claim('intern_a2', { count: 10 });
    const a1 = await mine('intern_a1', '?pageSize=100');
    const a2 = await mine('intern_a2', '?pageSize=100');
    const a3 = await mine('intern_a3');
    assert.equal(a1.total, 30);
    assert.equal(a2.total, 10);
    assert.equal(a3.total, 0);
    const a1ids = new Set((a1.items as { id: string }[]).map((i) => i.id));
    assert.ok((a2.items as { id: string }[]).every((i) => !a1ids.has(i.id)));
    assert.equal((await summary('intern_a2')).totalLeads, 10);
    assert.equal((await summary('intern_a3')).totalLeads, 0);
  });

  test('item shape shows phone and username in full', async () => {
    await claim('intern_a1', { count: 1 });
    const { items } = await mine('intern_a1');
    assert.deepEqual(Object.keys(items[0]).sort(), [
      'assignedAt', 'batchId', 'batchName', 'dot', 'groupKey', 'id', 'lastActivityAt', 'phone', 'source', 'status', 'username',
    ]);
    assert.match(items[0].phone, /^\+88017000\d{5}$/);
    assert.match(items[0].username, /^demo_user_\d{3}$/);
    assert.equal(items[0].batchName, 'demo-batch');
  });

  test('status filter incl. "red", search, paging, bad query', async () => {
    await claim('intern_a1', { count: 12 });
    const ids = await ownedIds(intern('a1'));
    const set = (st: LeadStatus, dot: number, from: number, to: number) =>
      db.update(leads).set({ status: st, dot }).where(inArray(leads.id, ids.slice(from, to)));
    await set('messaged', 1, 0, 3);
    await set('replied', 2, 3, 4);
    await set('no_seen', -1, 4, 5);
    await set('spam', -4, 5, 7);
    await set('dnc', 0, 7, 8);
    assert.equal((await mine('intern_a1', '?status=assigned')).total, 4);
    assert.equal((await mine('intern_a1', '?status=messaged')).total, 3);
    const red = await mine('intern_a1', '?status=red');
    assert.equal(red.total, 3);
    assert.deepEqual((red.items as { status: string }[]).map((i) => i.status).sort(), ['no_seen', 'spam', 'spam']);
    assert.equal((await mine('intern_a1', '?status=dnc')).total, 1);
    assert.equal((await call('/api/me/leads?status=bogus', { cookie: ck.intern_a1 })).status, 400);
    assert.equal((await call('/api/me/leads?group=weird', { cookie: ck.intern_a1 })).status, 400);
    assert.equal((await call('/api/me/leads?batchId=nope', { cookie: ck.intern_a1 })).status, 400);

    const one = (await mine('intern_a1')).items[0] as { phone: string; username: string };
    assert.equal((await mine('intern_a1', `?q=${encodeURIComponent(one.username)}`)).total, 1);
    assert.equal((await mine('intern_a1', `?q=0${one.phone.slice(4)}`)).total, 1); // typed local number
    assert.equal((await mine('intern_a1', '?q=%25')).total, 0); // '%' is literal

    const p = await mine('intern_a1', '?page=2&pageSize=5');
    assert.equal(p.items.length, 5);
    assert.equal(p.total, 12);
    assert.equal(p.page, 2);
    assert.equal(p.pageSize, 5);
  });

  test('grouping by source / batch / none (counts cover all pages and respect filters)', async () => {
    await claim('intern_a1', { count: 30 });
    // 5 leads with no source and no batch, assigned straight to a1
    await db.insert(leads).values(Array.from({ length: 5 }, (_, i) => ({
      phone: `+88019000${String(i).padStart(5, '0')}`, status: 'assigned' as const, assignedTo: id.intern_a1!, assignedAt: new Date(),
    })));
    const bySource = await mine('intern_a1', '?group=source&pageSize=10');
    assert.deepEqual(bySource.groups, [
      { key: 'demo-group', label: 'demo-group', count: 30 },
      { key: '_none', label: 'No source', count: 5 },
    ]);
    assert.equal(bySource.total, 35);
    assert.equal(bySource.items.length, 10);
    assert.ok((bySource.items as { groupKey: string }[]).every((i) => i.groupKey === 'demo-group')); // groups come out contiguous, in order

    const byBatch = await mine('intern_a1', '?group=batch&pageSize=100');
    assert.deepEqual(byBatch.groups, [
      { key: demoBatchId, label: 'demo-batch', count: 30 },
      { key: '_none', label: 'No batch', count: 5 },
    ]);
    const keys = (byBatch.items as { groupKey: string }[]).map((i) => i.groupKey);
    assert.deepEqual([...new Set(keys)], [demoBatchId, '_none']);

    const none = await mine('intern_a1', '?group=none');
    assert.deepEqual(none.groups, []);
    assert.ok((none.items as { groupKey: string }[]).every((i) => i.groupKey === '_none'));

    const filtered = await mine('intern_a1', `?group=source&source=demo-group`);
    assert.deepEqual(filtered.groups, [{ key: 'demo-group', label: 'demo-group', count: 30 }]);
    // default group is batch
    assert.deepEqual((await mine('intern_a1')).groups.map((g: { label: string }) => g.label), ['demo-batch', 'No batch']);
  });

  test('permissions: manager / hr / cm -> 403, anonymous -> 401', async () => {
    for (const who of ['manager1', 'hr1', 'cm1']) {
      assert.equal((await call('/api/me/leads', { cookie: ck[who] })).status, 403, who);
      assert.equal((await call('/api/me/leads/summary', { cookie: ck[who] })).status, 403, who);
    }
    assert.equal((await call('/api/me/leads')).status, 401);
    assert.equal((await call('/api/me/leads/summary')).status, 401);
  });
});

describe('GET /api/me/leads/summary', () => {
  test('today counter, dot score, pipeline and total', async () => {
    await claim('intern_a1', { count: 10 });
    const ids = await ownedIds(id.intern_a1!);
    await db.update(leads).set({ status: 'messaged', dot: 1 }).where(inArray(leads.id, ids.slice(0, 3)));
    await db.update(leads).set({ status: 'replied', dot: 2 }).where(inArray(leads.id, ids.slice(3, 4)));
    await db.update(leads).set({ status: 'spam', dot: -4 }).where(inArray(leads.id, ids.slice(4, 5)));
    // today: 4 first messages; plus one 2 days ago (must not count) and one by somebody else (must not count)
    await db.insert(leadActivities).values([
      ...ids.slice(0, 4).map((leadId) => ({ leadId, internId: id.intern_a1!, fromStatus: 'assigned' as const, toStatus: 'messaged' as const, dotDelta: 1 })),
      { leadId: ids[5]!, internId: id.intern_a1!, fromStatus: 'assigned' as const, toStatus: 'messaged' as const, dotDelta: 1, createdAt: new Date(Date.now() - 48 * 3600_000) },
      { leadId: ids[6]!, internId: id.intern_a2!, fromStatus: 'assigned' as const, toStatus: 'messaged' as const, dotDelta: 1 },
    ]);
    const s = await summary('intern_a1');
    assert.deepEqual(s.today, { msgs: 4, target: 30 });
    assert.equal(s.dotScore, 3 * 1 + 2 - 4);
    assert.equal(s.totalLeads, 10);
    assert.equal(s.pipeline.assigned, 5);
    assert.equal(s.pipeline.messaged, 3);
    assert.equal(s.pipeline.replied, 1);
    assert.equal(s.pipeline.spam, 1);
    assert.equal(s.pipeline.sold, 0);
    assert.equal(s.pipeline.new, 0);
  });

  test('a brand-new intern gets zeros', async () => {
    const s = await summary('intern_a3');
    assert.deepEqual(s.today, { msgs: 0, target: 30 });
    assert.equal(s.dotScore, 0);
    assert.equal(s.totalLeads, 0);
    assert.equal(s.pipeline.assigned, 0);
  });
});

function intern(k: string) { return id[`intern_${k}`]!; }
