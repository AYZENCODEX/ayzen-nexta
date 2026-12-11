import { test, before, beforeEach, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { auditLog, leadActivities, leads, notifications, payrollRuns, salaryEntries, salaryRequirements, sales, users } from '../db/schema';
import { seedDemo } from '../db/seed';
import { storedAmount, totalsByPool } from '../db/queries/payroll';
import { upsertRule } from '../db/queries/salary';
import { computeSalary, scaleToBudget } from '../shared/salary';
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
const PERIOD = dhakaMonth();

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
const A = (who: string, path: string, body?: unknown, method?: string) => call(`/api/payroll${path}`, { cookie: ck[who], body, method });
const createRun = (who = 'hr1', period = PERIOD) => A(who, '/runs', { period });
const step = (who: string, runId: string, name: string) => A(who, `/runs/${runId}/${name}`, {});
const detail = async (runId: string, who = 'hr1') => json(await A(who, `/runs/${runId}`));

async function verifiedSale(who: string, plan: '1m' | '6m', status: 'verified' | 'pending' | 'rejected' = 'verified') {
  seq++;
  const [lead] = await db.insert(leads).values({
    phone: `+88019000${String(seq).padStart(5, '0')}`, source: 's20', batchId, addedBy: id.manager1!,
    assignedTo: id[who]!, status: 'sold', dot: 5,
  }).returning();
  await db.insert(sales).values({
    internId: id[who]!, leadId: lead!.id, plan, points: plan === '6m' ? 3 : 1, status,
    verifiedBy: status === 'pending' ? null : id.manager1!, verifiedAt: status === 'pending' ? null : new Date(),
  });
}
const sales6m = async (who: string, n: number) => { for (let i = 0; i < n; i++) await verifiedSale(who, '6m'); };
const entriesOf = (d: any, who: string) => d.entries.filter((e: any) => e.userId === id[who]);
const sumOf = (list: any[]) => list.reduce((t, e) => t + Math.round(Number(e.amount) * 100), 0) / 100;

before(async () => {
  await migrate(db, { migrationsFolder: new URL('../db/migrations', import.meta.url).pathname });
  batchId = (await seedDemo(db)).batchId;
  for (const u of await db.select({ id: users.id, username: users.username }).from(users)) id[u.username] = u.id;
  server = createApp(db, { loginLimit: 1000 }).listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const n of ['hr1', 'president', 'cfo', 'ceo', 'copresident', 'manager1', 'cro', 'intern_a1', 'intern_a2', 'intern_b1']) ck[n] = await loginAs(n);
});
beforeEach(async () => {
  await db.delete(notifications);
  await db.delete(auditLog);
  await db.delete(salaryEntries);
  await db.delete(payrollRuns);
  await db.delete(sales);
  await db.delete(leadActivities);
  await db.delete(leads);
  await db.delete(salaryRequirements);
  await db.update(users).set({ pool: 'marketing', isActive: true }).where(eq(users.id, id.intern_a2!)); // some tests change these
  await db.update(users).set({ isActive: true }).where(eq(users.id, id.intern_a1!));
});
after(async () => { server.close(); });

describe('pure helpers', () => {
  test('storedAmount: deduction negative, others positive, rounds to 2 dp, rejects <= 0', () => {
    assert.equal(storedAmount('bonus', 50), '50.00');
    assert.equal(storedAmount('base', 1234.567), '1234.57');
    assert.equal(storedAmount('deduction', 20), '-20.00');
    for (const bad of [0, -1, 0.004, NaN, Infinity]) assert.throws(() => storedAmount('bonus', bad), (e: any) => e.status === 422);
  });
  test('totalsByPool sums cents exactly and groups no-pool users under "none"', () => {
    const t = totalsByPool([
      { userId: 'a', pool: 'marketing', amount: '0.10' }, { userId: 'a', pool: 'marketing', amount: '0.20' },
      { userId: 'b', pool: 'marketing', amount: '-0.05' }, { userId: 'c', pool: null, amount: '10.00' },
    ]);
    assert.equal(t.total, '10.25');
    assert.deepEqual(t.byPool, [
      { pool: 'marketing', users: 2, entries: 3, total: '0.25' },
      { pool: 'none', users: 1, entries: 1, total: '10.00' },
    ]);
  });
});

describe('lifecycle', () => {
  test('HR creates + bonus + prepares -> President approves -> CFO pays -> intern history shows paid', async () => {
    await upsertRule(db, null, { targetPoints: 36, pointValue: 100, baseAmount: 3000 });
    await sales6m('intern_a1', 4); // 12 pts: below target
    await sales6m('intern_b1', 13); // 39 pts: target met
    const created = await createRun();
    assert.equal(created.status, 201);
    const d = await json(created);
    assert.equal(d.run.status, 'draft');
    assert.equal(d.run.period, PERIOD);
    assert.equal(d.run.preparedBy, id.hr1);

    // amounts equal computeSalary (v1 formula: base only when the requirement is met)
    const rule = { targetPoints: 36, pointValue: 100, baseAmount: 3000 };
    const a1 = entriesOf(d, 'intern_a1');
    assert.deepEqual(a1.map((e: any) => [e.kind, e.amount, e.points]), [['points', '1200.00', 12]]);
    assert.equal(sumOf(a1), computeSalary(rule, 12).total);
    const b1 = entriesOf(d, 'intern_b1');
    assert.deepEqual(b1.map((e: any) => e.kind).sort(), ['base', 'points']);
    assert.equal(sumOf(b1), computeSalary(rule, 39).total); // 3000 + 3900
    assert.equal(entriesOf(d, 'intern_a2').length, 0); // nobody with 0 pay gets rows
    assert.ok(d.entries.every((e: any) => e.status === 'pending'));

    const bonus = await A('hr1', `/runs/${d.run.id}/entries`, { userId: id.intern_a1, kind: 'bonus', amount: 250, note: 'top closer' });
    assert.equal(bonus.status, 201);
    assert.equal((await json(bonus)).amount, '250.00');

    assert.equal((await step('hr1', d.run.id, 'prepare')).status, 200);
    assert.equal((await step('president', d.run.id, 'approve')).status, 200);
    const pay = await step('cfo', d.run.id, 'pay');
    assert.equal(pay.status, 200);
    const paid = await json(pay);
    assert.equal(paid.run.status, 'paid');
    assert.equal(paid.run.approvedBy, id.president);
    assert.equal(paid.run.paidBy, id.cfo);
    assert.ok(paid.run.paidAt);
    assert.ok(paid.entries.every((e: any) => e.status === 'paid' && e.paidAt));

    const my = await json(await call('/api/me/salary', { cookie: ck.intern_a1 }));
    const kinds = my.history.map((h: any) => [h.kind, h.amount, h.status]).sort();
    assert.deepEqual(kinds, [['bonus', '250.00', 'paid'], ['points', '1200.00', 'paid']]);
    assert.ok(my.history.every((h: any) => h.paidAt));
  });

  test('entries become `approved` on approve; notifications go out on pay, one per user with their total', async () => {
    await upsertRule(db, null, { targetPoints: 36, pointValue: 10, baseAmount: 0 });
    await sales6m('intern_a1', 2);
    await sales6m('intern_a2', 1);
    const d = await json(await createRun());
    await A('hr1', `/runs/${d.run.id}/entries`, { userId: id.intern_a1, kind: 'bonus', amount: 5 });
    await step('hr1', d.run.id, 'prepare');
    await step('president', d.run.id, 'approve');
    assert.ok((await detail(d.run.id)).entries.every((e: any) => e.status === 'approved'));
    assert.equal((await db.select().from(notifications)).length, 0);
    await step('cfo', d.run.id, 'pay');
    const n = (await db.select().from(notifications)).filter((x) => x.kind === 'salary.paid');
    assert.equal(n.length, 2);
    const a1 = n.find((x) => x.userId === id.intern_a1)!;
    assert.equal(a1.body, `${PERIOD}: Tk 65.00`); // 60 + 5
    assert.equal(a1.link, '/intern/salary');
  });

  test('wrong-state calls -> 409 (every transition)', async () => {
    const d = await json(await createRun());
    const rid = d.run.id;
    assert.equal((await step('president', rid, 'approve')).status, 409); // draft -> approved not allowed
    assert.equal((await step('cfo', rid, 'pay')).status, 409);
    assert.equal((await step('hr1', rid, 'prepare')).status, 200);
    assert.equal((await step('hr1', rid, 'prepare')).status, 409);
    assert.equal((await step('cfo', rid, 'pay')).status, 409); // prepared -> paid not allowed
    assert.equal((await step('president', rid, 'approve')).status, 200);
    assert.equal((await step('president', rid, 'approve')).status, 409);
    assert.equal((await step('hr1', rid, 'prepare')).status, 409);
    assert.equal((await step('cfo', rid, 'pay')).status, 200);
    for (const name of ['prepare', 'approve', 'pay']) assert.equal((await step(name === 'prepare' ? 'hr1' : name === 'approve' ? 'president' : 'cfo', rid, name)).status, 409);
  });

  test('duplicate period -> 409 (also when two calls race); other periods are fine', async () => {
    assert.equal((await createRun()).status, 201);
    assert.equal((await createRun()).status, 409);
    assert.equal((await createRun('hr1', '2020-01')).status, 201);
    const rs = await Promise.all([createRun('hr1', '2021-05'), createRun('hr1', '2021-05')]);
    assert.deepEqual(rs.map((r) => r.status).sort(), [201, 409]);
    assert.equal((await db.select().from(payrollRuns)).length, 3);
  });

  test('only verified points of the run month are paid (pending / rejected earn 0)', async () => {
    await upsertRule(db, null, { targetPoints: 36, pointValue: 10, baseAmount: 0 });
    await verifiedSale('intern_a1', '6m');
    await verifiedSale('intern_a1', '6m', 'pending');
    await verifiedSale('intern_a1', '6m', 'rejected');
    const d = await json(await createRun());
    assert.equal(sumOf(entriesOf(d, 'intern_a1')), 30);
    const past = await json(await createRun('hr1', '2020-01'));
    assert.equal(past.entries.length, 0);
  });
});

describe('permission matrix', () => {
  test('HR cannot approve or pay; CFO cannot approve (or prepare); President cannot prepare or pay', async () => {
    const d = await json(await createRun());
    const rid = d.run.id;
    await step('hr1', rid, 'prepare');
    assert.equal((await step('hr1', rid, 'approve')).status, 403);
    assert.equal((await step('hr1', rid, 'pay')).status, 403);
    assert.equal((await step('cfo', rid, 'approve')).status, 403);
    assert.equal((await step('cfo', rid, 'prepare')).status, 403);
    assert.equal((await step('president', rid, 'prepare')).status, 403);
    assert.equal((await step('president', rid, 'pay')).status, 403);
    assert.equal((await step('ceo', rid, 'approve')).status, 403);
    assert.equal((await step('copresident', rid, 'pay')).status, 403);
    assert.equal((await detail(rid)).run.status, 'prepared');
  });

  test('create / entries / scale need salary:prepare (HR only)', async () => {
    for (const who of ['president', 'cfo', 'ceo', 'manager1', 'intern_a1']) assert.equal((await createRun(who)).status, 403, who);
    assert.equal((await call('/api/payroll/runs', { body: { period: PERIOD } })).status, 401);
    const d = await json(await createRun());
    const body = { userId: id.intern_a1, kind: 'bonus', amount: 1 };
    for (const who of ['president', 'cfo', 'manager1']) {
      assert.equal((await A(who, `/runs/${d.run.id}/entries`, body)).status, 403, who);
      assert.equal((await A(who, `/runs/${d.run.id}/scale`, { pool: 'marketing', budget: 1 })).status, 403, who);
    }
  });

  test('reads need salary:read_all: hr/ceo/president/co-president/cfo yes; manager, cro, intern no', async () => {
    const d = await json(await createRun());
    for (const who of ['hr1', 'ceo', 'president', 'copresident', 'cfo']) {
      assert.equal((await A(who, '/runs')).status, 200, who);
      assert.equal((await A(who, `/runs/${d.run.id}`)).status, 200, who);
    }
    for (const who of ['manager1', 'cro', 'intern_a1']) {
      assert.equal((await A(who, '/runs')).status, 403, who);
      assert.equal((await A(who, `/runs/${d.run.id}`)).status, 403, who);
    }
  });

  test('detail tells the UI what the caller may do', async () => {
    const d = await json(await createRun());
    assert.deepEqual((await detail(d.run.id, 'hr1')).permissions, { prepare: true, approve: false, pay: false });
    assert.deepEqual((await detail(d.run.id, 'president')).permissions, { prepare: false, approve: true, pay: false });
    assert.deepEqual((await detail(d.run.id, 'cfo')).permissions, { prepare: false, approve: false, pay: true });
  });
});

describe('entries', () => {
  test('bonus +, deduction stored negative, base +; totals reflect them', async () => {
    await upsertRule(db, null, { targetPoints: 36, pointValue: 100, baseAmount: 0 });
    await sales6m('intern_a1', 1); // 300
    const d = await json(await createRun());
    const rid = d.run.id;
    const bonus = await json(await A('hr1', `/runs/${rid}/entries`, { userId: id.intern_a1, kind: 'bonus', amount: 100 }));
    const ded = await json(await A('hr1', `/runs/${rid}/entries`, { userId: id.intern_a1, kind: 'deduction', amount: 40.5, note: 'late' }));
    const mgr = await json(await A('hr1', `/runs/${rid}/entries`, { userId: id.manager1, kind: 'base', amount: 8000, note: 'manual v1' }));
    assert.equal(bonus.amount, '100.00');
    assert.equal(ded.amount, '-40.50');
    assert.equal(ded.note, 'late');
    assert.equal(mgr.amount, '8000.00');
    assert.equal(mgr.status, 'pending');
    assert.equal(mgr.period, PERIOD);
    const after = await detail(rid);
    assert.equal(sumOf(entriesOf(after, 'intern_a1')), 359.5);
    assert.equal(after.totals.total, '8359.50');
    assert.equal(after.totals.byPool.find((p: any) => p.pool === 'marketing').total, '8359.50'); // intern_a1 + manager1 are both marketing
  });

  test('validation: amount <= 0 / extra fields / bad kind 4xx; unknown or out-of-scope user 404', async () => {
    const d = await json(await createRun());
    const url = `/runs/${d.run.id}/entries`;
    for (const bad of [
      { userId: id.intern_a1, kind: 'bonus', amount: 0 }, { userId: id.intern_a1, kind: 'bonus', amount: -5 },
      { userId: id.intern_a1, kind: 'points', amount: 5 }, { userId: id.intern_a1, kind: 'bonus', amount: 5, extra: 1 },
      { userId: 'nope', kind: 'bonus', amount: 5 }, { kind: 'bonus', amount: 5 },
    ]) {
      const s = (await A('hr1', url, bad)).status;
      assert.ok(s >= 400 && s < 500, JSON.stringify(bad));
    }
    assert.equal((await A('hr1', url, { userId: id.cfo, kind: 'bonus', amount: 5 })).status, 404); // cfo is outside HR's scope
    assert.equal((await A('hr1', url, { userId: '00000000-0000-4000-8000-000000000000', kind: 'bonus', amount: 5 })).status, 404);
    assert.equal((await A('hr1', '/runs/00000000-0000-4000-8000-000000000000/entries', { userId: id.intern_a1, kind: 'bonus', amount: 5 })).status, 404);
    assert.equal((await A('hr1', '/runs/not-a-uuid/entries', { userId: id.intern_a1, kind: 'bonus', amount: 5 })).status, 404);
  });

  test('PATCH changes amount (sign follows kind) + note, audits old and new; DELETE removes + audits', async () => {
    await upsertRule(db, null, { targetPoints: 36, pointValue: 100, baseAmount: 0 });
    await sales6m('intern_a1', 1);
    const d = await json(await createRun());
    const pts = entriesOf(d, 'intern_a1')[0];
    const p = await A('hr1', `/entries/${pts.id}`, { amount: 275.5, note: 'adjusted' }, 'PATCH');
    assert.equal(p.status, 200);
    assert.equal((await json(p)).amount, '275.50');
    const ded = await json(await A('hr1', `/runs/${d.run.id}/entries`, { userId: id.intern_a1, kind: 'deduction', amount: 10 }));
    assert.equal((await json(await A('hr1', `/entries/${ded.id}`, { amount: 12 }, 'PATCH'))).amount, '-12.00');
    const upd = (await db.select().from(auditLog)).filter((x) => x.action === 'payroll.entry_update');
    assert.equal(upd.length, 2);
    const first = upd.find((x) => x.entityId === pts.id)!.meta as any;
    assert.equal(first.old.amount, '300.00');
    assert.equal(first.new.amount, '275.50');
    assert.equal(first.new.note, 'adjusted');
    assert.equal((await A('hr1', `/entries/${ded.id}`, undefined, 'DELETE')).status, 200);
    assert.equal((await A('hr1', `/entries/${ded.id}`, undefined, 'DELETE')).status, 404);
    const del = (await db.select().from(auditLog)).filter((x) => x.action === 'payroll.entry_delete');
    assert.equal(del.length, 1);
    assert.equal((del[0]!.meta as any).amount, '-12.00');
    assert.ok((await A('hr1', `/entries/${pts.id}`, {}, 'PATCH')).status >= 400); // nothing to change
  });

  test('entries are locked after prepared: add / patch / delete / scale -> 409', async () => {
    await upsertRule(db, null, { targetPoints: 36, pointValue: 100, baseAmount: 0 });
    await sales6m('intern_a1', 1);
    const d = await json(await createRun());
    const rid = d.run.id;
    const e = entriesOf(d, 'intern_a1')[0];
    await step('hr1', rid, 'prepare');
    for (const status of ['prepared', 'approved', 'paid']) {
      if (status === 'approved') await step('president', rid, 'approve');
      if (status === 'paid') await step('cfo', rid, 'pay');
      assert.equal((await A('hr1', `/runs/${rid}/entries`, { userId: id.intern_a1, kind: 'bonus', amount: 1 })).status, 409, status);
      assert.equal((await A('hr1', `/entries/${e.id}`, { amount: 1 }, 'PATCH')).status, 409, status);
      assert.equal((await A('hr1', `/entries/${e.id}`, undefined, 'DELETE')).status, 409, status);
      assert.equal((await A('hr1', `/runs/${rid}/scale`, { pool: 'marketing', budget: 1 })).status, 409, status);
    }
    const after = await detail(rid);
    assert.equal(after.entries.length, 1);
    assert.equal(after.entries[0].amount, '300.00'); // paid is immutable
    assert.equal(after.entries[0].status, 'paid');
  });

  test('loose entries (no run) cannot be edited through the payroll API', async () => {
    const [loose] = await db.insert(salaryEntries).values({ userId: id.intern_a1!, period: PERIOD, kind: 'bonus', amount: '5.00' }).returning();
    assert.equal((await A('hr1', `/entries/${loose!.id}`, { amount: 1 }, 'PATCH')).status, 404);
    assert.equal((await A('hr1', `/entries/${loose!.id}`, undefined, 'DELETE')).status, 404);
  });
});

describe('scale pool', () => {
  test('scales that pool\'s points entries by one ratio; bonus / other pools untouched; under budget = no change', async () => {
    await upsertRule(db, null, { targetPoints: 36, pointValue: 100, baseAmount: 0 });
    await sales6m('intern_a1', 4); // 1200
    await sales6m('intern_a2', 2); // 600
    await verifiedSale('intern_a1', '1m'); // +100 -> 1300
    const d = await json(await createRun());
    const rid = d.run.id;
    await A('hr1', `/runs/${rid}/entries`, { userId: id.intern_a1, kind: 'bonus', amount: 77 });
    const before = Object.fromEntries(['intern_a1', 'intern_a2'].map((u) => [u, Number(entriesOf(d, u).find((e: any) => e.kind === 'points').amount)]));
    assert.deepEqual(before, { intern_a1: 1300, intern_a2: 600 });

    const under = await json(await A('hr1', `/runs/${rid}/scale`, { pool: 'marketing', budget: 5000 }));
    assert.equal(under.changed, 0);
    assert.equal(under.totalAfter, '1900.00');

    const res = await A('hr1', `/runs/${rid}/scale`, { pool: 'marketing', budget: 950 });
    assert.equal(res.status, 200);
    const s = await json(res);
    assert.deepEqual([s.count, s.changed, s.totalBefore], [2, 2, '1900.00']);
    const after = await detail(rid);
    const pa1 = Number(entriesOf(after, 'intern_a1').find((e: any) => e.kind === 'points').amount);
    const pa2 = Number(entriesOf(after, 'intern_a2').find((e: any) => e.kind === 'points').amount);
    const expected = scaleToBudget([1300, 600], 950);
    assert.deepEqual([pa1, pa2], expected);
    assert.ok(Math.abs(pa1 / pa2 - 1300 / 600) < 0.02, 'ratio kept');
    assert.ok(Math.abs(pa1 + pa2 - 950) <= 0.02, 'fits the budget');
    assert.equal(Number(entriesOf(after, 'intern_a1').find((e: any) => e.kind === 'bonus').amount), 77); // bonus untouched
    assert.equal(s.totalAfter, (Math.round((pa1 + pa2) * 100) / 100).toFixed(2));
    assert.equal((await db.select().from(auditLog)).filter((x) => x.action === 'payroll.scale').length, 2);
  });

  test('other pool is untouched; validation', async () => {
    await upsertRule(db, null, { targetPoints: 36, pointValue: 100, baseAmount: 0 });
    await sales6m('intern_a1', 4);
    await db.update(users).set({ pool: 'support' }).where(eq(users.id, id.intern_a2!));
    await sales6m('intern_a2', 4);
    const d = await json(await createRun());
    const s = await json(await A('hr1', `/runs/${d.run.id}/scale`, { pool: 'marketing', budget: 600 }));
    assert.equal(s.count, 1);
    const after = await detail(d.run.id);
    assert.equal(entriesOf(after, 'intern_a1')[0].amount, '600.00');
    assert.equal(entriesOf(after, 'intern_a2')[0].amount, '1200.00');
    for (const bad of [{ pool: 'sales', budget: 1 }, { pool: 'it', budget: -1 }, { pool: 'it' }, { budget: 5 }]) {
      const st = (await A('hr1', `/runs/${d.run.id}/scale`, bad)).status;
      assert.ok(st >= 400 && st < 500, JSON.stringify(bad));
    }
    const zero = await json(await A('hr1', `/runs/${d.run.id}/scale`, { pool: 'marketing', budget: 0 }));
    assert.equal(zero.totalAfter, '0.00');
  });
});

describe('reads + visibility', () => {
  test('list: newest period first with entry count and total; detail totals by pool', async () => {
    await upsertRule(db, null, { targetPoints: 36, pointValue: 100, baseAmount: 0 });
    await sales6m('intern_a1', 1);
    await createRun('hr1', '2020-01');
    const cur = await json(await createRun());
    const list = await json(await A('cfo', '/runs'));
    assert.equal(list.total, 2);
    assert.deepEqual(list.items.map((r: any) => r.period), [PERIOD, '2020-01']);
    assert.equal(list.items[0].entries, 1);
    assert.equal(list.items[0].total, '300.00');
    assert.equal(list.items[1].total, '0.00');
    const d = await detail(cur.run.id, 'president');
    assert.deepEqual(d.totals.byPool, [{ pool: 'marketing', users: 1, entries: 1, total: '300.00' }]);
    assert.equal(d.entries[0].username, 'intern_a1');
    assert.equal((await A('hr1', '/runs/00000000-0000-4000-8000-000000000000')).status, 404);
  });

  test('a draft run is hidden from the intern; prepared shows `pending`, approved `approved`', async () => {
    await upsertRule(db, null, { targetPoints: 36, pointValue: 100, baseAmount: 0 });
    await sales6m('intern_a1', 1);
    const d = await json(await createRun());
    const hist = async () => (await json(await call('/api/me/salary', { cookie: ck.intern_a1 }))).history.map((h: any) => h.status);
    assert.deepEqual(await hist(), []);
    await step('hr1', d.run.id, 'prepare');
    assert.deepEqual(await hist(), ['pending']);
    await step('president', d.run.id, 'approve');
    assert.deepEqual(await hist(), ['approved']);
    await step('cfo', d.run.id, 'pay');
    assert.deepEqual(await hist(), ['paid']);
  });

  test('every transition and creation is audited', async () => {
    const d = await json(await createRun());
    await step('hr1', d.run.id, 'prepare');
    await step('president', d.run.id, 'approve');
    await step('cfo', d.run.id, 'pay');
    const acts = (await db.select().from(auditLog)).map((x) => x.action).filter((a) => a.startsWith('payroll.')).sort();
    assert.deepEqual(acts, ['payroll.approve', 'payroll.create', 'payroll.pay', 'payroll.prepare']);
    const pay = (await db.select().from(auditLog)).find((x) => x.action === 'payroll.pay')!;
    assert.equal(pay.actorId, id.cfo);
    assert.equal(pay.entityId, d.run.id);
  });

  test('inactive interns get no entries', async () => {
    await upsertRule(db, null, { targetPoints: 36, pointValue: 100, baseAmount: 0 });
    await sales6m('intern_a1', 1);
    await db.update(users).set({ isActive: false }).where(eq(users.id, id.intern_a1!));
    const d = await json(await createRun());
    assert.equal(d.entries.length, 0);
    await db.update(users).set({ isActive: true }).where(eq(users.id, id.intern_a1!));
  });
});
