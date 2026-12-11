import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { auditLog, notifications, powLogs, uploads, users } from '../db/schema';
import { seedDemo } from '../db/seed';
import { logPow, reviewableUserIds, summary, variance } from '../db/queries/pow';
import { DomainError } from '../db/errors';
import { dhakaDay, addDays } from '../shared/time';
import { createApp } from '../server/app';

const db = drizzle(new PGlite(), { schema });
const PW = 'Nexta@123';
const id: Record<string, string> = {};
const ck: Record<string, string> = {};
let server: Server;
let base = '';
const today = dhakaDay();

const as = (who: string | null, method: string, path: string, body?: unknown) =>
  fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(who ? { cookie: ck[who]! } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
async function loginAs(username: string) {
  const res = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password: PW }) });
  assert.equal(res.status, 200, `login ${username}`);
  return (res.headers.get('set-cookie') ?? '').split(';')[0]!;
}
type Row = { id: string; status: string; units: number; kind: string; userId: string };
const log = async (who: string, body: Record<string, unknown>) => as(who, 'POST', '/api/pow', body);
const logOk = async (who: string, body: Record<string, unknown>) => { const r = await log(who, body); assert.equal(r.status, 201, `${who} log ${JSON.stringify(body)}`); return (await r.json()) as Row; };
const review = (who: string, pid: string, decision: 'reviewed' | 'rejected', note?: string) => as(who, 'POST', `/api/pow/${pid}/review`, { decision, ...(note !== undefined ? { note } : {}) });
type Var = { items: { username: string; kind: string; expected: number; actual: number; met: boolean }[] };
const varianceAs = async (who: string, qs = '') => (await (await as(who, 'GET', `/api/pow/variance${qs}`)).json()) as Var;
const notes = (who: string, kind: string) => db.select().from(notifications).where(eq(notifications.userId, id[who]!)).then((r) => r.filter((n) => n.kind === kind));

before(async () => {
  await migrate(db, { migrationsFolder: new URL('../db/migrations', import.meta.url).pathname });
  await seedDemo(db);
  for (const u of await db.select({ id: users.id, username: users.username }).from(users)) id[u.username] = u.id;
  server = createApp(db, { loginLimit: 1000 }).listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const n of ['cm1', 'cfo', 'ceo', 'president', 'copresident', 'hr1', 'manager1', 'cto', 'intern_a1']) ck[n] = await loginAs(n);
});
after(() => { server?.close(); });

describe('CM expectation: 3 posts a day', () => {
  let p1 = '', p3 = '';
  test('no posts yet -> variance shows cm1 0/3 for the reviewer', async () => {
    const v = await varianceAs('hr1');
    assert.deepEqual(v.items.map((i) => [i.username, i.kind, i.actual, i.expected]), [['cm1', 'post', 0, 3]]);
  });
  test('cm1 logs 2 posts -> reviewer sees posts 2/3 (below expectation)', async () => {
    p1 = (await logOk('cm1', { kind: 'post', title: 'Facebook post' })).id;
    await logOk('cm1', { kind: 'post', title: 'Telegram post' });
    for (const who of ['hr1', 'copresident']) {
      const v = await varianceAs(who);
      assert.deepEqual(v.items.map((i) => [i.username, i.kind, i.actual, i.expected, i.met]), [['cm1', 'post', 2, 3, false]]);
    }
  });
  test('the 3rd post clears the variance; ?all=1 still lists it as met', async () => {
    p3 = (await logOk('cm1', { kind: 'post', title: 'Instagram post' })).id;
    assert.deepEqual((await varianceAs('hr1')).items, []);
    const all = await varianceAs('hr1', '?all=1');
    assert.deepEqual(all.items.map((i) => [i.actual, i.met]), [[3, true]]);
  });
  test('rejecting a post removes it from the count and the variance comes back; rejected post still listed', async () => {
    assert.equal((await review('hr1', p3, 'rejected', 'duplicate of the facebook post')).status, 200);
    assert.deepEqual((await varianceAs('hr1')).items.map((i) => i.actual), [2]);
    const own = (await (await as('cm1', 'GET', `/api/pow?userId=${id.cm1}&status=rejected`)).json()) as { items: Row[]; total: number };
    assert.equal(own.total, 1);
    assert.equal((await notes('cm1', 'pow.rejected')).length, 1);
  });
  test('a variance for a past day with no logs shows 0/3; a multi-day range expects 3 x days', async () => {
    const y = addDays(today, -1);
    assert.deepEqual((await varianceAs('hr1', `?day=${y}`)).items.map((i) => [i.actual, i.expected]), [[0, 3]]);
    const r = await varianceAs('hr1', `?from=${addDays(today, -2)}&to=${today}`);
    assert.deepEqual(r.items.map((i) => [i.actual, i.expected]), [[2, 9]]);
    assert.equal((await as('hr1', 'GET', `/api/pow/variance?day=${y}&from=${y}&to=${today}`)).status, 422);
    assert.equal((await as('hr1', 'GET', `/api/pow/variance?from=${y}`)).status, 422);
  });
  test('reviewing the first post marks it reviewed and notifies cm1; second review -> 409', async () => {
    assert.equal((await review('copresident', p1, 'reviewed')).status, 200);
    assert.equal((await notes('cm1', 'pow.reviewed')).length, 1);
    assert.equal((await review('hr1', p1, 'reviewed')).status, 409);
    assert.equal((await review('hr1', p1, 'rejected', 'late')).status, 409);
  });
});

describe('kinds per role', () => {
  test('cfo cannot log a post (422); cfo can log an operation; cm cannot log management', async () => {
    assert.equal((await log('cfo', { kind: 'post', title: 'x' })).status, 422);
    assert.equal((await log('cfo', { kind: 'operation', title: 'Payroll run prep', units: 2 })).status, 201);
    assert.equal((await log('cm1', { kind: 'management', title: 'x' })).status, 422);
    assert.equal((await log('manager1', { kind: 'post', title: 'x' })).status, 422);
    assert.equal((await log('manager1', { kind: 'management', title: 'Weekly sync' })).status, 201);
  });
  test('interns and unknown kinds are refused', async () => {
    assert.equal((await log('intern_a1', { kind: 'report', title: 'x' })).status, 403); // no pow:log
    assert.equal((await log('cm1', { kind: 'nonsense', title: 'x' })).status, 400); // zod enum
    assert.equal((await log('cm1', { kind: 'post' })).status, 400); // title required
    assert.equal((await log('cm1', { kind: 'post', title: 'x', units: 0 })).status, 400);
    assert.equal((await log('cm1', { kind: 'post', title: 'x', extra: 1 })).status, 400); // strict
    assert.equal((await as(null, 'POST', '/api/pow', { kind: 'post', title: 'x' })).status, 401);
  });
  test('future day -> 422; past day is accepted and counted on that day only', async () => {
    assert.equal((await log('cm1', { kind: 'post', title: 'x', day: addDays(today, 1) })).status, 422);
    assert.equal((await log('cm1', { kind: 'post', title: 'x', day: '2026-02-31' })).status, 422);
    const y = addDays(today, -1);
    assert.equal((await log('cm1', { kind: 'post', title: 'Late entry', day: y })).status, 201);
    assert.deepEqual((await varianceAs('hr1', `?day=${y}`)).items.map((i) => i.actual), [1]);
  });
  test('proof upload must exist and belong to the caller (422)', async () => {
    const [up] = await db.insert(uploads).values({ ownerId: id.cm1!, kind: 'misc', path: 'p.png', mime: 'image/png', size: 10 }).returning();
    assert.equal((await log('cm1', { kind: 'engagement', title: 'Reply thread', proofUploadId: up!.id })).status, 201);
    assert.equal((await log('cfo', { kind: 'report', title: 'x', proofUploadId: up!.id })).status, 422); // someone else's upload
    assert.equal((await log('cm1', { kind: 'report', title: 'x', proofUploadId: crypto.randomUUID() })).status, 422);
  });
});

describe('review rules', () => {
  let ceoLog = '', cfoLog = '', mgrLog = '';
  test('hr1 cannot review the ceo\'s POW (403), nothing changes', async () => {
    ceoLog = (await logOk('ceo', { kind: 'review', title: 'Governance review' })).id;
    assert.equal((await review('hr1', ceoLog, 'reviewed')).status, 403);
    assert.equal((await review('copresident', ceoLog, 'reviewed')).status, 403); // co_president is not a CEO reviewer
    const [row] = await db.select().from(powLogs).where(eq(powLogs.id, ceoLog));
    assert.equal(row!.status, 'logged');
  });
  test('president reviews ceo and cfo; ceo reviews cfo; nobody reviews their own', async () => {
    assert.equal((await review('president', ceoLog, 'reviewed')).status, 200);
    cfoLog = (await logOk('cfo', { kind: 'report', title: 'Budget report' })).id;
    assert.equal((await review('ceo', cfoLog, 'reviewed')).status, 200);
    const pLog = (await logOk('president', { kind: 'operation', title: 'Ops' })).id;
    assert.equal((await review('president', pLog, 'reviewed')).status, 403); // own / wrong role
    assert.equal((await review('ceo', pLog, 'reviewed')).status, 200);
  });
  test('manager POW: hr1 reviews it, copresident does not (403); reject needs a note (422)', async () => {
    mgrLog = (await logOk('manager1', { kind: 'report', title: 'Team report' })).id;
    assert.equal((await review('copresident', mgrLog, 'reviewed')).status, 403);
    assert.equal((await review('hr1', mgrLog, 'rejected')).status, 422);
    assert.equal((await review('hr1', mgrLog, 'rejected', '  ')).status, 422);
    assert.equal((await review('hr1', mgrLog, 'reviewed')).status, 200);
  });
  test('reviewer without pow:review (cm1, cfo) -> 403; unknown id -> 404; bad id -> 400; bad body -> 400', async () => {
    const x = (await logOk('manager1', { kind: 'review', title: 'More' })).id;
    assert.equal((await review('cm1', x, 'reviewed')).status, 403);
    assert.equal((await review('cfo', x, 'reviewed')).status, 403);
    assert.equal((await review('hr1', crypto.randomUUID(), 'reviewed')).status, 404);
    assert.equal((await as('hr1', 'POST', '/api/pow/not-a-uuid/review', { decision: 'reviewed' })).status, 400);
    assert.equal((await as('hr1', 'POST', `/api/pow/${x}/review`, { decision: 'approved' })).status, 400);
  });
  test('reviews are audited and notify the author', async () => {
    const actions = (await db.select({ a: auditLog.action }).from(auditLog)).map((r) => r.a);
    assert.ok(actions.includes('pow.review'));
    assert.ok((await notes('ceo', 'pow.reviewed')).length >= 1);
  });
  test('cto has no pow:review permission: cannot review the cio/ht (documented gap)', async () => {
    assert.equal((await as('cto', 'GET', '/api/pow/summary')).status, 403);
  });
});

describe('listing, scope, summary', () => {
  test('cm1 sees only own entries; others\' userId -> 404; no userId -> own', async () => {
    const mine = (await (await as('cm1', 'GET', '/api/pow')).json()) as { items: Row[]; total: number; page: number; pageSize: number };
    assert.ok(mine.total >= 3 && mine.items.every((r) => r.userId === id.cm1));
    assert.equal(mine.page, 1); assert.equal(mine.pageSize, 20);
    assert.equal((await as('cm1', 'GET', `/api/pow?userId=${id.cfo}`)).status, 404);
    assert.equal((await as('manager1', 'GET', `/api/pow?userId=${id.cm1}`)).status, 404);
    assert.equal((await as('intern_a1', 'GET', '/api/pow')).status, 403);
    assert.equal((await as(null, 'GET', '/api/pow')).status, 401);
  });
  test('reviewers see reviewable users only (hr1: cm + manager; president: c-level + ceo)', async () => {
    const hr = (await (await as('hr1', 'GET', '/api/pow?pageSize=100')).json()) as { items: (Row & { role: string })[] };
    assert.ok(hr.items.length > 0 && hr.items.every((r) => r.role === 'cm' || r.role === 'manager'));
    const pr = (await (await as('president', 'GET', '/api/pow?pageSize=100')).json()) as { items: (Row & { role: string })[] };
    assert.ok(pr.items.length > 0 && pr.items.every((r) => ['ceo', 'cfo', 'cmo', 'cro', 'cto', 'co_president'].includes(r.role)));
    assert.equal((await as('hr1', 'GET', `/api/pow?userId=${id.ceo}`)).status, 404);
    assert.equal((await as('hr1', 'GET', `/api/pow?userId=${id.cm1}&status=reviewed`)).status, 200);
    assert.equal((await as('hr1', 'GET', '/api/pow?status=bogus')).status, 400);
  });
  test('reviewableUserIds', async () => {
    const hr = await reviewableUserIds(db, { id: id.hr1!, role: 'hr' });
    assert.deepEqual(hr.sort(), [id.cm1!, id.manager1!, id.manager2!].sort());
    assert.deepEqual(await reviewableUserIds(db, { id: id.cm1!, role: 'cm' }), []);
  });
  test('summary: units per user per kind, rejected excluded; needs pow:review', async () => {
    const res = (await (await as('president', 'GET', '/api/pow/summary')).json()) as { from: string; to: string; rows: { username: string; kind: string; units: number; entries: number }[] };
    assert.equal(res.to, today); assert.equal(res.from, addDays(today, -6));
    const cfoOp = res.rows.find((r) => r.username === 'cfo' && r.kind === 'operation');
    assert.deepEqual([cfoOp?.units, cfoOp?.entries], [2, 1]);
    const direct = await summary(db, { from: today, to: today, userIds: [id.cm1!] });
    const posts = direct.find((r) => r.kind === 'post');
    assert.deepEqual([posts?.units, posts?.entries], [2, 2]); // p1 reviewed + 1 more logged; p3 rejected; late entry is yesterday
    assert.equal((await as('cm1', 'GET', '/api/pow/summary')).status, 403);
    assert.equal((await as('hr1', 'GET', '/api/pow/summary?from=2026-01-01&to=2026-12-31')).status, 422);
    assert.equal((await as('hr1', 'GET', `/api/pow/summary?from=${today}&to=${addDays(today, -3)}`)).status, 422);
  });
  test('variance needs pow:review (cm1, cfo -> 403) and an inactive cm is skipped', async () => {
    assert.equal((await as('cm1', 'GET', '/api/pow/variance')).status, 403);
    assert.equal((await as('cfo', 'GET', '/api/pow/variance')).status, 403);
    await db.update(users).set({ isActive: false }).where(eq(users.id, id.cm1!));
    assert.deepEqual((await varianceAs('hr1')).items, []);
    await db.update(users).set({ isActive: true }).where(eq(users.id, id.cm1!));
  });
  test('query layer: logPow throws DomainError(unprocessable) for a disallowed kind', async () => {
    await assert.rejects(() => logPow(db, { id: id.cfo!, role: 'cfo' }, { kind: 'post', title: 'x' }), (e) => e instanceof DomainError && e.status === 422);
    const v = await variance(db, { userIds: [], day: today });
    assert.deepEqual(v.items, []);
  });
});
