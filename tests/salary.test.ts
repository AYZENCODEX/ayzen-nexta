import { test, before, beforeEach, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import * as schema from '../db/schema';
import { auditLog, leadActivities, leads, salaryEntries, salaryRequirements, sales, users } from '../db/schema';
import { seedDemo } from '../db/seed';
import { getRule, listRules, periodDays, pickRule, salaryHistory, shiftPeriod, toSalaryRule, upsertRule } from '../db/queries/salary';
import { computeSalary } from '../shared/salary';
import { dhakaMonth } from '../shared/time';
import { createApp } from '../server/app';

const db = drizzle(new PGlite(), { schema });
let server: Server;
let base = '';
let batchId = '';
const PW = 'Nexta@123';
const id: Record<string, string> = {};
const ck: Record<string, string> = {};
let seq = 0;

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
const me = (who: string, q = '') => call(`/api/me/salary${q}`, { cookie: ck[who] });
const putRule = (who: string, pool: string, body: unknown) => call(`/api/salary/rules/${pool}`, { method: 'PUT', cookie: ck[who], body });

/** A verified sale inserted directly (no API flow needed here). */
async function verifiedSale(who: string, plan: '1m' | '6m', verifiedAt: Date, status: 'verified' | 'pending' | 'rejected' = 'verified') {
  seq++;
  const [lead] = await db.insert(leads).values({
    phone: `+88018000${String(seq).padStart(5, '0')}`, source: 's19', batchId, addedBy: id.manager1!,
    assignedTo: id[who]!, status: 'sold', dot: 5,
  }).returning();
  await db.insert(sales).values({
    internId: id[who]!, leadId: lead!.id, plan, points: plan === '6m' ? 3 : 1, status,
    verifiedBy: status === 'pending' ? null : id.manager1!, verifiedAt: status === 'pending' ? null : verifiedAt,
  });
}

before(async () => {
  await migrate(db, { migrationsFolder: new URL('../db/migrations', import.meta.url).pathname });
  batchId = (await seedDemo(db)).batchId;
  for (const u of await db.select({ id: users.id, username: users.username }).from(users)) id[u.username] = u.id;
  server = createApp(db, { loginLimit: 1000 }).listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const n of ['intern_a1', 'intern_b1', 'manager1', 'hr1', 'cfo', 'ceo', 'president', 'cro']) ck[n] = await loginAs(n);
});
beforeEach(async () => {
  await db.delete(salaryEntries);
  await db.delete(sales);
  await db.delete(leadActivities);
  await db.delete(leads);
  await db.delete(salaryRequirements);
  await db.delete(auditLog);
});
after(async () => { server.close(); });

describe('pure helpers', () => {
  test('shiftPeriod / periodDays', () => {
    assert.equal(shiftPeriod('2026-12', 1), '2027-01');
    assert.equal(shiftPeriod('2026-01', -1), '2025-12');
    assert.equal(shiftPeriod('2026-03', -11), '2025-04');
    assert.deepEqual(periodDays('2026-02'), { from: '2026-02-01', to: '2026-02-28' });
    assert.deepEqual(periodDays('2028-02'), { from: '2028-02-01', to: '2028-02-29' });
    assert.deepEqual(periodDays('2026-12'), { from: '2026-12-01', to: '2026-12-31' });
  });
  test('pickRule: own row, else default, else built-in', () => {
    const def = { pool: null, targetPoints: 36, pointValue: '100.00', baseAmount: '3000.00', poolBudget: null } as const;
    const it = { pool: 'it', targetPoints: 10, pointValue: '5.00', baseAmount: '0.00', poolBudget: null } as const;
    assert.equal(pickRule([def, it], 'it').targetPoints, 10);
    assert.equal(pickRule([def, it], 'marketing').targetPoints, 36);
    assert.equal(pickRule([def, it], null).targetPoints, 36);
    assert.equal(pickRule([], 'it').targetPoints, 36);
  });
});

describe('rules (queries)', () => {
  test('getRule creates the default row once: 36 / 0 / 0', async () => {
    const r = await getRule(db, null);
    assert.deepEqual(r, { pool: null, targetPoints: 36, pointValue: '0.00', baseAmount: '0.00', poolBudget: null });
    await Promise.all([getRule(db, null), getRule(db, 'marketing'), getRule(db, 'it'), listRules(db), getRule(db, null)]);
    assert.equal((await db.select().from(salaryRequirements)).length, 1);
  });

  test('pool rule wins over default; pool without a row falls back', async () => {
    await upsertRule(db, null, { targetPoints: 36, pointValue: 100, baseAmount: 3000 });
    await upsertRule(db, 'marketing', { targetPoints: 10, pointValue: 50, baseAmount: 500, poolBudget: 20000 });
    assert.equal((await getRule(db, 'marketing')).targetPoints, 10);
    assert.equal((await getRule(db, 'marketing')).poolBudget, '20000.00');
    assert.equal((await getRule(db, 'support')).targetPoints, 36);
    assert.equal((await getRule(db, null)).baseAmount, '3000.00');
    const all = await listRules(db);
    assert.deepEqual(all.map((x) => x.pool), [null, 'marketing']);
  });

  test('upsertRule replaces in place and returns before/after; no duplicate default rows', async () => {
    const a = await upsertRule(db, null, { targetPoints: 20, pointValue: 1, baseAmount: 2 });
    assert.equal(a.before, null);
    const b = await upsertRule(db, null, { targetPoints: 30, pointValue: 1.234, baseAmount: 2 });
    assert.equal(b.before!.targetPoints, 20);
    assert.equal(b.after.pointValue, '1.23');
    await Promise.all([1, 2, 3].map((i) => upsertRule(db, 'it', { targetPoints: i, pointValue: 1, baseAmount: 1 })));
    await Promise.all([1, 2, 3].map((i) => upsertRule(db, null, { targetPoints: 10 + i, pointValue: 1, baseAmount: 1 })));
    const rows = await db.select().from(salaryRequirements);
    assert.equal(rows.filter((x) => x.pool === null).length, 1);
    assert.equal(rows.filter((x) => x.pool === 'it').length, 1);
  });

  test('salaryHistory: last N months, newest first, own entries only', async () => {
    const cur = dhakaMonth();
    const mk = (u: string, period: string, amount: string, status: 'pending' | 'approved' | 'paid' = 'paid') =>
      db.insert(salaryEntries).values({ userId: id[u]!, period, kind: 'points', points: 1, amount, status, paidAt: status === 'paid' ? new Date() : null });
    await mk('intern_a1', cur, '10.00', 'pending');
    await mk('intern_a1', shiftPeriod(cur, -1), '20.00');
    await mk('intern_a1', shiftPeriod(cur, -11), '30.00');
    await mk('intern_a1', shiftPeriod(cur, -12), '40.00'); // outside 12 months
    await mk('intern_b1', cur, '99.00');
    const h = await salaryHistory(db, id.intern_a1!, 12);
    assert.deepEqual(h.map((x) => x.amount), ['10.00', '20.00', '30.00']);
    assert.equal(h[0]!.status, 'pending');
    assert.equal((await salaryHistory(db, id.intern_a1!, 1)).length, 1);
  });
});

describe('GET /api/me/salary', () => {
  test('rule 36 / 100 / 3000 and 12 verified points -> estimate 1200, 33 %, not yet', async () => {
    await upsertRule(db, null, { targetPoints: 36, pointValue: 100, baseAmount: 3000 });
    // intern_a1 is in pool marketing; give marketing no own rule so the default applies
    for (let i = 0; i < 4; i++) await verifiedSale('intern_a1', '6m', new Date());
    const res = await me('intern_a1');
    assert.equal(res.status, 200);
    const b = await json(res);
    assert.equal(b.period, dhakaMonth());
    assert.equal(b.points, 12);
    assert.equal(b.result.total, 1200);
    assert.equal(b.result.pointsPay, 1200);
    assert.equal(b.result.base, 0);
    assert.equal(b.result.progressPct, 33);
    assert.equal(b.result.requirementMet, false);
    assert.deepEqual(b.result, computeSalary(toSalaryRule(b.rule), 12)); // estimate is computeSalary, never re-implemented
    assert.deepEqual(b.history, []);
  });

  test('requirement met -> base is added', async () => {
    await upsertRule(db, null, { targetPoints: 6, pointValue: 100, baseAmount: 3000 });
    for (let i = 0; i < 2; i++) await verifiedSale('intern_a1', '6m', new Date());
    const b = await json(await me('intern_a1'));
    assert.equal(b.result.requirementMet, true);
    assert.equal(b.result.total, 3600);
  });

  test('only verified sales count (pending + rejected earn 0)', async () => {
    await upsertRule(db, null, { targetPoints: 36, pointValue: 10, baseAmount: 0 });
    await verifiedSale('intern_a1', '6m', new Date());
    await verifiedSale('intern_a1', '6m', new Date(), 'pending');
    await verifiedSale('intern_a1', '6m', new Date(), 'rejected');
    assert.equal((await json(await me('intern_a1'))).points, 3);
  });

  test('Dhaka month boundary: verified 2026-11-30 18:30 UTC counts for December, not November', async () => {
    await verifiedSale('intern_a1', '6m', new Date('2026-11-30T18:30:00Z')); // 2026-12-01 00:30 Dhaka
    await verifiedSale('intern_a1', '1m', new Date('2026-11-30T17:59:00Z')); // 2026-11-30 23:59 Dhaka
    await verifiedSale('intern_a1', '1m', new Date('2026-12-31T17:59:00Z')); // 2026-12-31 23:59 Dhaka
    await verifiedSale('intern_a1', '1m', new Date('2026-12-31T18:00:00Z')); // 2027-01-01 00:00 Dhaka
    assert.equal((await json(await me('intern_a1', '?period=2026-12'))).points, 4); // 3 + 1
    assert.equal((await json(await me('intern_a1', '?period=2026-11'))).points, 1);
    assert.equal((await json(await me('intern_a1', '?period=2027-01'))).points, 1);
  });

  test('pool rule vs default: marketing intern uses the marketing rule, pool-less user the default', async () => {
    await upsertRule(db, null, { targetPoints: 36, pointValue: 100, baseAmount: 3000 });
    await upsertRule(db, 'marketing', { targetPoints: 10, pointValue: 50, baseAmount: 500 });
    await verifiedSale('intern_a1', '6m', new Date());
    const a = await json(await me('intern_a1'));
    assert.equal(a.rule.targetPoints, 10);
    assert.equal(a.result.total, 150);
    const h = await json(await me('hr1')); // hr has no pool
    assert.equal(h.rule.targetPoints, 36);
    assert.equal(h.points, 0);
  });

  test('history comes from salary_entries; another user\'s entries never leak', async () => {
    await db.insert(salaryEntries).values([
      { userId: id.intern_a1!, period: dhakaMonth(), kind: 'points', points: 5, amount: '500.00', status: 'approved' },
      { userId: id.intern_b1!, period: dhakaMonth(), kind: 'points', points: 9, amount: '900.00', status: 'paid', paidAt: new Date() },
    ]);
    const b = await json(await me('intern_a1'));
    assert.equal(b.history.length, 1);
    assert.equal(b.history[0].amount, '500.00');
    assert.equal(b.history[0].status, 'approved');
  });

  test('bad period 4xx, anonymous 401, default row auto-created', async () => {
    assert.ok((await me('intern_a1', '?period=2026-13')).status >= 400);
    assert.ok((await me('intern_a1', '?period=nope')).status >= 400);
    assert.equal((await call('/api/me/salary')).status, 401);
    assert.equal((await me('intern_a1')).status, 200);
    assert.equal((await db.select().from(salaryRequirements)).length, 1);
  });
});

describe('rules API', () => {
  test('ceo/president can PUT default + pool rules; GET lists default + all pools', async () => {
    const r1 = await putRule('ceo', 'default', { targetPoints: 36, pointValue: 100, baseAmount: 3000 });
    assert.equal(r1.status, 200);
    assert.equal((await json(r1)).rule.baseAmount, '3000.00');
    const r2 = await putRule('president', 'marketing', { targetPoints: 12, pointValue: 25.5, baseAmount: 0, poolBudget: 50000 });
    assert.equal(r2.status, 200);
    const list = await json(await call('/api/salary/rules', { cookie: ck.cfo }));
    assert.deepEqual(list.items.map((x: any) => x.pool), ['default', 'marketing', 'community', 'support', 'it']);
    const m = list.items.find((x: any) => x.pool === 'marketing');
    assert.equal(m.isOverride, true);
    assert.equal(m.rule.pointValue, '25.50');
    const c = list.items.find((x: any) => x.pool === 'community');
    assert.equal(c.isOverride, false);
    assert.equal(c.rule.targetPoints, 36); // inherited from default
  });

  test('non-admin cannot PUT (403): hr, cfo, manager, intern', async () => {
    const body = { targetPoints: 1, pointValue: 1, baseAmount: 1 };
    for (const who of ['hr1', 'cfo', 'manager1', 'intern_a1']) assert.equal((await putRule(who, 'default', body)).status, 403, who);
    assert.equal((await call('/api/salary/rules/default', { method: 'PUT', body })).status, 401);
    assert.equal((await db.select().from(salaryRequirements)).length, 0);
  });

  test('GET rules: manager / intern 403', async () => {
    assert.equal((await call('/api/salary/rules', { cookie: ck.manager1 })).status, 403);
    assert.equal((await call('/api/salary/rules', { cookie: ck.intern_a1 })).status, 403);
    assert.equal((await call('/api/salary/rules', { cookie: ck.hr1 })).status, 200);
  });

  test('PUT validation: unknown pool 404, bad numbers 4xx, extra fields 4xx', async () => {
    const ok = { targetPoints: 10, pointValue: 1, baseAmount: 1 };
    assert.equal((await putRule('ceo', 'sales', ok)).status, 404);
    for (const bad of [{ ...ok, targetPoints: 0 }, { ...ok, targetPoints: 1.5 }, { ...ok, pointValue: -1 }, { ...ok, baseAmount: -5 }, { ...ok, poolBudget: -1 }, { ...ok, extra: 1 }, { pointValue: 1, baseAmount: 1 }]) {
      const s = (await putRule('ceo', 'it', bad)).status;
      assert.ok(s >= 400 && s < 500, JSON.stringify(bad));
    }
    assert.equal((await putRule('ceo', 'it', { ...ok, poolBudget: null })).status, 200);
  });

  test('PUT is audited as salary.rule_update with before/after', async () => {
    await putRule('ceo', 'it', { targetPoints: 10, pointValue: 1, baseAmount: 1 });
    await putRule('ceo', 'it', { targetPoints: 20, pointValue: 1, baseAmount: 1 });
    const a = (await db.select().from(auditLog)).filter((x) => x.action === 'salary.rule_update');
    assert.equal(a.length, 2);
    const last = a.find((x) => (x.meta as any).after.targetPoints === 20)!;
    assert.equal((last.meta as any).before.targetPoints, 10);
    assert.equal((last.meta as any).pool, 'it');
  });
});

describe('GET /api/salary/summary', () => {
  test('per intern in scope with computeSalary result; rule per pool', async () => {
    await upsertRule(db, null, { targetPoints: 36, pointValue: 100, baseAmount: 3000 });
    await verifiedSale('intern_a1', '6m', new Date());
    await verifiedSale('intern_b1', '1m', new Date());
    const b = await json(await call('/api/salary/summary', { cookie: ck.hr1 }));
    assert.equal(b.period, dhakaMonth());
    assert.equal(b.total, 6);
    const a1 = b.items.find((x: any) => x.username === 'intern_a1');
    assert.equal(a1.points, 3);
    assert.equal(a1.result.total, 300);
    assert.equal(a1.pool, 'marketing');
    assert.equal(b.items.find((x: any) => x.username === 'intern_b1').result.total, 100);
    assert.equal(b.items.find((x: any) => x.username === 'intern_a2').points, 0);
  });

  test('paging and period', async () => {
    await verifiedSale('intern_a1', '6m', new Date('2026-11-30T18:30:00Z'));
    const p = await json(await call('/api/salary/summary?period=2026-12&page=1&pageSize=2', { cookie: ck.ceo }));
    assert.equal(p.items.length, 2);
    assert.equal(p.total, 6);
    assert.equal(p.items[0].username, 'intern_a1');
    assert.equal(p.items[0].points, 3);
    const nov = await json(await call('/api/salary/summary?period=2026-11&page=1&pageSize=2', { cookie: ck.ceo }));
    assert.equal(nov.items[0].points, 0);
  });

  test('perm: salary:read_all only (manager / intern / cro 403; cfo, president ok)', async () => {
    for (const who of ['manager1', 'intern_a1', 'cro']) assert.equal((await call('/api/salary/summary', { cookie: ck[who] })).status, 403, who);
    for (const who of ['cfo', 'president', 'hr1']) assert.equal((await call('/api/salary/summary', { cookie: ck[who] })).status, 200, who);
  });
});
