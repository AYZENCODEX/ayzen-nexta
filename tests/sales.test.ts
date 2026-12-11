import { test, before, beforeEach, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { appSettings, auditLog, leadActivities, leadBatches, leads, notifications, sales, users } from '../db/schema';
import { seedDemo } from '../db/seed';
import { createSale, decideSale, parseManagerTargets, pointsForUsers, salesFlags } from '../db/queries/sales';
import { dhakaDay } from '../shared/time';
import { createApp } from '../server/app';
import { clearSettingsCache, setSetting } from '../server/lib/settings';

const db = drizzle(new PGlite(), { schema });
let server: Server;
let base = '';
let demoBatchId = '';
const PW = 'Nexta@123';
const id: Record<string, string> = {};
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
const json = async <T = any>(res: Response) => (await res.json()) as T;

const claim = async (who: string, count: number) =>
  (await json<{ claimed: { id: string }[] }>(await call('/api/me/leads/claim', { cookie: ck[who], body: { count } }))).claimed;
const setStatus = (who: string, leadId: string, to: string) =>
  call(`/api/me/leads/${leadId}/status`, { cookie: ck[who], body: { to } });
/** claim one lead and walk it assigned -> ... -> sold */
async function soldLead(who: string) {
  const [l] = await claim(who, 1);
  for (const to of ['messaged', 'replied', 'interested', 'convinced', 'sold']) assert.equal((await setStatus(who, l!.id, to)).status, 200);
  return l!.id;
}
const logSale = (who: string, leadId: string, plan: string, note?: string) =>
  call('/api/me/sales', { cookie: ck[who], body: { leadId, plan, ...(note ? { note } : {}) } });
const verify = (who: string, saleId: string, body: unknown) => call(`/api/sales/${saleId}/verify`, { cookie: ck[who], body });
async function pendingSale(who: string, plan = '6m') {
  const leadId = await soldLead(who);
  const res = await logSale(who, leadId, plan);
  assert.equal(res.status, 201);
  return { leadId, sale: await json<{ id: string; status: string; points: number }>(res) };
}

async function resetAll() {
  await db.delete(notifications);
  await db.delete(auditLog);
  await db.delete(appSettings);
  await db.delete(sales);
  await db.delete(leadActivities);
  await db.delete(leads);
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
  for (const name of ['intern_a1', 'intern_a2', 'intern_b1', 'manager1', 'manager2', 'hr1', 'cro', 'ceo']) ck[name] = await loginAs(name);
});
beforeEach(resetAll);
after(async () => { server.close(); });

describe('POST /api/me/sales', () => {
  test('sold + owned lead -> pending sale, points from the plan', async () => {
    const l6 = await soldLead('intern_a1');
    const r6 = await logSale('intern_a1', l6, '6m', ' big plan ');
    assert.equal(r6.status, 201);
    const s6 = await json(r6);
    assert.equal(s6.status, 'pending');
    assert.equal(s6.points, 3);
    assert.equal(s6.note, 'big plan');
    assert.equal(s6.internId, id.intern_a1);
    const r1 = await logSale('intern_a1', await soldLead('intern_a1'), '1m');
    assert.equal((await json(r1)).points, 1);
  });

  test('lead not sold -> 409', async () => {
    const [l] = await claim('intern_a1', 1);
    assert.equal((await logSale('intern_a1', l!.id, '1m')).status, 409);
    await setStatus('intern_a1', l!.id, 'messaged');
    assert.equal((await logSale('intern_a1', l!.id, '1m')).status, 409);
  });

  test("someone else's lead or unknown lead -> 404", async () => {
    const leadId = await soldLead('intern_a2');
    assert.equal((await logSale('intern_a1', leadId, '1m')).status, 404);
    assert.equal((await logSale('intern_a1', '00000000-0000-4000-8000-000000000000', '1m')).status, 404);
  });

  test('one sale per lead -> 409 (also under a race)', async () => {
    const leadId = await soldLead('intern_a1');
    assert.equal((await logSale('intern_a1', leadId, '1m')).status, 201);
    assert.equal((await logSale('intern_a1', leadId, '6m')).status, 409);
    const l2 = await soldLead('intern_a1');
    const res = await Promise.all([logSale('intern_a1', l2, '1m'), logSale('intern_a1', l2, '6m')]);
    assert.deepEqual(res.map((r) => r.status).sort(), [201, 409]);
    assert.equal((await db.select().from(sales).where(eq(sales.leadId, l2))).length, 1);
  });

  test('validation: bad plan 4xx, unknown field 4xx, points cannot be sent', async () => {
    const leadId = await soldLead('intern_a1');
    assert.ok((await logSale('intern_a1', leadId, '12m')).status >= 400);
    const withPoints = await call('/api/me/sales', { cookie: ck.intern_a1, body: { leadId, plan: '1m', points: 99 } });
    assert.ok(withPoints.status >= 400 && withPoints.status < 500);
    assert.equal((await db.select().from(sales)).length, 0);
  });

  test('needs login + sale:create (manager 403, anonymous 401)', async () => {
    const leadId = await soldLead('intern_a1');
    assert.equal((await call('/api/me/sales', { body: { leadId, plan: '1m' } })).status, 401);
    assert.equal((await logSale('manager1', leadId, '1m')).status, 403);
  });
});

describe('verify / reject', () => {
  test('manager1 verifies a1 -> verified, intern gets points + notification + audit', async () => {
    const { sale } = await pendingSale('intern_a1', '6m');
    const res = await verify('manager1', sale.id, { decision: 'verified' });
    assert.equal(res.status, 200);
    const done = await json(res);
    assert.equal(done.status, 'verified');
    assert.equal(done.verifiedBy, id.manager1);
    assert.ok(done.verifiedAt);
    const today = dhakaDay();
    assert.equal((await pointsForUsers(db, [id.intern_a1!], today, today))[id.intern_a1!], 3);
    const summary = await json(await call('/api/me/sales/summary', { cookie: ck.intern_a1 }));
    assert.equal(summary.points, 3);
    assert.equal(summary.verified, 1);
    assert.equal(summary.pending, 0);
    const n = await db.select().from(notifications).where(eq(notifications.userId, id.intern_a1!));
    assert.equal(n.filter((x) => x.kind === 'sale.verified').length, 1);
    const a = (await db.select().from(auditLog)).filter((x) => x.action === 'sale.verify');
    assert.equal(a.length, 1);
    assert.equal(a[0]!.entityId, sale.id);
  });

  test('pending and rejected sales earn 0 points', async () => {
    const { sale: pending } = await pendingSale('intern_a1', '6m');
    const { sale: rejected } = await pendingSale('intern_a1', '6m');
    assert.equal((await verify('manager1', rejected.id, { decision: 'rejected', note: 'no proof' })).status, 200);
    const today = dhakaDay();
    assert.equal((await pointsForUsers(db, [id.intern_a1!], today, today))[id.intern_a1!], 0);
    const [row] = await db.select().from(sales).where(eq(sales.id, rejected.id));
    assert.equal(row!.status, 'rejected');
    const n = await db.select().from(notifications).where(eq(notifications.userId, id.intern_a1!));
    const rej = n.find((x) => x.kind === 'sale.rejected');
    assert.ok(rej);
    assert.equal(rej!.body, 'no proof');
    void pending;
  });

  test('reject needs a note -> 422 and the sale stays pending', async () => {
    const { sale } = await pendingSale('intern_a1');
    assert.equal((await verify('manager1', sale.id, { decision: 'rejected' })).status, 422);
    assert.equal((await verify('manager1', sale.id, { decision: 'rejected', note: '   ' })).status, 422);
    const [row] = await db.select().from(sales).where(eq(sales.id, sale.id));
    assert.equal(row!.status, 'pending');
  });

  test("manager2 cannot verify manager1's intern -> 404", async () => {
    const { sale } = await pendingSale('intern_a1');
    assert.equal((await verify('manager2', sale.id, { decision: 'verified' })).status, 404);
    const [row] = await db.select().from(sales).where(eq(sales.id, sale.id));
    assert.equal(row!.status, 'pending');
  });

  test('hr1 and cro (wider scope) can verify; intern cannot (403)', async () => {
    const a = await pendingSale('intern_a1');
    const b = await pendingSale('intern_b1');
    assert.equal((await verify('hr1', a.sale.id, { decision: 'verified' })).status, 200);
    assert.equal((await verify('cro', b.sale.id, { decision: 'verified' })).status, 200);
    const c = await pendingSale('intern_a2');
    assert.equal((await verify('intern_a2', c.sale.id, { decision: 'verified' })).status, 403);
    assert.equal((await verify('ceo', c.sale.id, { decision: 'verified' })).status, 403); // ceo has no sale:verify
  });

  test('already decided -> 409; unknown / malformed id -> 404', async () => {
    const { sale } = await pendingSale('intern_a1');
    assert.equal((await verify('manager1', sale.id, { decision: 'verified' })).status, 200);
    assert.equal((await verify('manager1', sale.id, { decision: 'rejected', note: 'oops' })).status, 409);
    assert.equal((await verify('manager1', sale.id, { decision: 'verified' })).status, 409);
    assert.equal((await verify('manager1', '00000000-0000-4000-8000-000000000000', { decision: 'verified' })).status, 404);
    assert.equal((await verify('manager1', 'not-a-uuid', { decision: 'verified' })).status, 404);
  });

  test('verifier must differ from the seller (query level)', async () => {
    const { sale } = await pendingSale('intern_a1');
    await assert.rejects(
      decideSale(db, { saleId: sale.id, verifierId: id.intern_a1!, decision: 'verified', scope: 'all' }),
      (e: any) => e.status === 403,
    );
  });
});

describe('queries', () => {
  test('createSale (query) enforces sold + owner', async () => {
    const leadId = await soldLead('intern_a1');
    await assert.rejects(createSale(db, { internId: id.intern_a2!, leadId, plan: '1m' }), (e: any) => e.status === 404);
    const s = await createSale(db, { internId: id.intern_a1!, leadId, plan: '6m' });
    assert.equal(s.points, 3);
    await assert.rejects(createSale(db, { internId: id.intern_a1!, leadId, plan: '1m' }), (e: any) => e.status === 409);
  });

  test('pointsForUsers: verified only, Asia/Dhaka day bounds on verified_at, zero for everyone else', async () => {
    const l1 = await soldLead('intern_a1');
    const l2 = await soldLead('intern_a1');
    const l3 = await soldLead('intern_a2');
    const s1 = await createSale(db, { internId: id.intern_a1!, leadId: l1, plan: '6m' });
    const s2 = await createSale(db, { internId: id.intern_a1!, leadId: l2, plan: '1m' });
    await createSale(db, { internId: id.intern_a2!, leadId: l3, plan: '6m' }); // stays pending
    for (const s of [s1, s2]) await decideSale(db, { saleId: s.id, verifierId: id.manager1!, decision: 'verified', scope: 'all' });
    // 2026-03-01T18:30Z = 2026-03-02 00:30 in Dhaka (UTC+6) ; 2026-03-02T17:59Z = 2026-03-02 23:59 Dhaka
    await db.update(sales).set({ verifiedAt: new Date('2026-03-01T18:30:00Z') }).where(eq(sales.id, s1.id));
    await db.update(sales).set({ verifiedAt: new Date('2026-03-02T18:00:00Z') }).where(eq(sales.id, s2.id)); // = 03-03 00:00 Dhaka
    const ids = [id.intern_a1!, id.intern_a2!, id.intern_b1!];
    assert.deepEqual(await pointsForUsers(db, ids, '2026-03-01', '2026-03-01'), { [ids[0]!]: 0, [ids[1]!]: 0, [ids[2]!]: 0 });
    assert.equal((await pointsForUsers(db, ids, '2026-03-02', '2026-03-02'))[ids[0]!], 3);
    assert.equal((await pointsForUsers(db, ids, '2026-03-03', '2026-03-03'))[ids[0]!], 1);
    const all = await pointsForUsers(db, ids, '2026-03-01', '2026-03-31');
    assert.deepEqual(all, { [ids[0]!]: 4, [ids[1]!]: 0, [ids[2]!]: 0 });
    assert.deepEqual(await pointsForUsers(db, [], '2026-03-01', '2026-03-31'), {});
  });

  test('parseManagerTargets falls back per field', () => {
    assert.deepEqual(parseManagerTargets(null), { msgsPerDay: 30, daysPerSale: 3, salesPerMonth: 12 });
    assert.deepEqual(parseManagerTargets({ salesPerMonth: 20, daysPerSale: 'x', msgsPerDay: -1 }), { msgsPerDay: 30, daysPerSale: 3, salesPerMonth: 20 });
  });

  test('salesFlags: window needs 1 sale, month is pro-rated', () => {
    const t = { msgsPerDay: 30, daysPerSale: 3, salesPerMonth: 12 };
    assert.deepEqual(salesFlags({ windowSales: 0, monthSales: 0 }, t, '2026-03-31'), { expectedMonth: 12, flagWindow: true, flagMonth: true });
    assert.deepEqual(salesFlags({ windowSales: 1, monthSales: 12 }, t, '2026-03-31'), { expectedMonth: 12, flagWindow: false, flagMonth: false });
    assert.equal(salesFlags({ windowSales: 1, monthSales: 6 }, t, '2026-04-15').flagMonth, false); // 12*15/30 = 6
    assert.equal(salesFlags({ windowSales: 1, monthSales: 5 }, t, '2026-04-15').flagMonth, true);
    assert.equal(salesFlags({ windowSales: 0, monthSales: 0 }, t, '2026-04-01').flagMonth, false); // expected floor(0.4) = 0
  });
});

describe('reads', () => {
  test('GET /api/me/sales: own only, status + month filters', async () => {
    const a = await pendingSale('intern_a1');
    await pendingSale('intern_a2');
    await verify('manager1', a.sale.id, { decision: 'verified' });
    await pendingSale('intern_a1', '1m');
    const all = await json(await call('/api/me/sales', { cookie: ck.intern_a1 }));
    assert.equal(all.total, 2);
    assert.ok(all.items.every((s: any) => s.internId === id.intern_a1));
    const pend = await json(await call('/api/me/sales?status=pending', { cookie: ck.intern_a1 }));
    assert.equal(pend.total, 1);
    const thisMonth = await json(await call(`/api/me/sales?month=${dhakaDay().slice(0, 7)}`, { cookie: ck.intern_a1 }));
    assert.equal(thisMonth.total, 2);
    const other = await json(await call('/api/me/sales?month=2001-01', { cookie: ck.intern_a1 }));
    assert.equal(other.total, 0);
    assert.ok((await call('/api/me/sales?month=2026-13', { cookie: ck.intern_a1 })).status >= 400);
  });

  test('GET /api/me/sales/unlogged: sold leads without a sale; badge clears after logging', async () => {
    const leadId = await soldLead('intern_a1');
    let u = await json(await call('/api/me/sales/unlogged', { cookie: ck.intern_a1 }));
    assert.deepEqual(u.items.map((x: any) => x.leadId), [leadId]);
    assert.equal((await json(await call('/api/me/sales/summary', { cookie: ck.intern_a1 }))).unlogged, 1);
    await logSale('intern_a1', leadId, '1m');
    u = await json(await call('/api/me/sales/unlogged', { cookie: ck.intern_a1 }));
    assert.equal(u.items.length, 0);
  });

  test('GET /api/sales is scoped: manager1 sees a1, manager2 does not, hr1 sees both', async () => {
    const a = await pendingSale('intern_a1');
    const b = await pendingSale('intern_b1');
    const m1 = await json(await call('/api/sales?status=pending', { cookie: ck.manager1 }));
    assert.deepEqual(m1.items.map((s: any) => s.id), [a.sale.id]);
    assert.equal(m1.items[0].internUsername, 'intern_a1');
    const m2 = await json(await call('/api/sales?status=pending', { cookie: ck.manager2 }));
    assert.deepEqual(m2.items.map((s: any) => s.id), [b.sale.id]);
    const hr = await json(await call('/api/sales', { cookie: ck.hr1 }));
    assert.equal(hr.total, 2);
    // asking for an out-of-scope intern gives an empty page, not their data
    const peek = await json(await call(`/api/sales?internId=${id.intern_b1}`, { cookie: ck.manager1 }));
    assert.equal(peek.total, 0);
    assert.equal((await call('/api/sales', { cookie: ck.intern_a1 })).status, 403);
  });

  test('pending queue is oldest first', async () => {
    const first = await pendingSale('intern_a1');
    const second = await pendingSale('intern_a2');
    await db.update(sales).set({ createdAt: new Date(Date.now() - 3600_000) }).where(eq(sales.id, second.sale.id));
    const q = await json(await call('/api/sales?status=pending', { cookie: ck.manager1 }));
    assert.deepEqual(q.items.map((s: any) => s.id), [second.sale.id, first.sale.id]);
  });

  test('GET /api/sales/overview: per-intern counts, points, red flags, setting overrides default', async () => {
    const a = await pendingSale('intern_a1', '6m');
    await verify('manager1', a.sale.id, { decision: 'verified' });
    await pendingSale('intern_a2', '1m'); // pending: counts as a sale, 0 points
    const rej = await pendingSale('intern_a2', '1m');
    await verify('manager1', rej.sale.id, { decision: 'rejected', note: 'fake' }); // does not count
    let o = await json(await call('/api/sales/overview', { cookie: ck.manager1 }));
    assert.deepEqual(o.targets, { msgsPerDay: 30, daysPerSale: 3, salesPerMonth: 12 });
    assert.deepEqual(o.interns.map((i: any) => i.username), ['intern_a1', 'intern_a2', 'intern_a3']); // only manager1's team
    const [a1, a2, a3] = o.interns;
    assert.equal(a1.points, 3); assert.equal(a1.verified, 1); assert.equal(a1.windowSales, 1); assert.equal(a1.flagWindow, false);
    assert.equal(a2.points, 0); assert.equal(a2.pending, 1); assert.equal(a2.monthSales, 1); assert.equal(a2.windowSales, 1);
    assert.equal(a3.monthSales, 0); assert.equal(a3.flagWindow, true);
    await setSetting(db, 'manager_targets', { salesPerMonth: 30, daysPerSale: 5 }, null);
    o = await json(await call('/api/sales/overview', { cookie: ck.manager1 }));
    assert.deepEqual(o.targets, { msgsPerDay: 30, daysPerSale: 5, salesPerMonth: 30 });
    assert.equal((await call('/api/sales/overview', { cookie: ck.intern_a1 })).status, 403);
    const hr = await json(await call('/api/sales/overview', { cookie: ck.hr1 }));
    assert.equal(hr.interns.length, 6);
  });
});
