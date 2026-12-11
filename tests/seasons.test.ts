import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { auditLog, leadActivities, leads, sales, seasons, users } from '../db/schema';
import { seedDemo } from '../db/seed';
import { leaderboard } from '../db/queries/analytics';
import { createSeason, seasonBoard, setMembers, updateSeason } from '../db/queries/seasons';
import { DomainError } from '../db/errors';
import { SALE_POINTS } from '../shared/dots';
import { addDays, dhakaDay } from '../shared/time';
import { sumGroups } from '../server/lib/seasonBoard';
import { createApp } from '../server/app';

const db = drizzle(new PGlite(), { schema });
const PW = 'Nexta@123';
const today = dhakaDay();
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000);
const id: Record<string, string> = {};
const ck: Record<string, string> = {};
let server: Server;
let base = '';
let seq = 0;

const call = (path: string, init: { cookie?: string; body?: unknown; method?: string } = {}) =>
  fetch(base + path, {
    method: init.method ?? (init.body !== undefined ? 'POST' : 'GET'),
    headers: { 'content-type': 'application/json', ...(init.cookie ? { cookie: init.cookie } : {}) },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
const as = (who: string | null, method: string, path: string, body?: unknown) =>
  call(path, { method, ...(who ? { cookie: ck[who]! } : {}), ...(body !== undefined ? { body } : {}) });
async function loginAs(username: string) {
  const res = await call('/api/auth/login', { body: { username, password: PW } });
  assert.equal(res.status, 200, `login ${username}`);
  return (res.headers.get('set-cookie') ?? '').split(';')[0]!;
}
async function mkLead(who: string) {
  seq++;
  const [l] = await db.insert(leads).values({ phone: `+88017100${String(seq).padStart(5, '0')}`, source: 's24', addedBy: id.manager1!, assignedTo: id[who]!, status: 'messaged' }).returning();
  return l!;
}
const touch = async (who: string, hAgo: number) => {
  const l = await mkLead(who);
  await db.insert(leadActivities).values({ leadId: l.id, internId: id[who]!, fromStatus: 'assigned', toStatus: 'messaged', dotDelta: 1, createdAt: hoursAgo(hAgo) });
  return l;
};
const activeIds = async () => (await db.select({ id: seasons.id }).from(seasons).where(eq(seasons.isActive, true))).map((s) => s.id);

before(async () => {
  await migrate(db, { migrationsFolder: new URL('../db/migrations', import.meta.url).pathname });
  await seedDemo(db);
  for (const u of await db.select({ id: users.id, username: users.username }).from(users)) id[u.username] = u.id;
  server = createApp(db, { loginLimit: 1000 }).listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const n of ['hr1', 'president', 'cro', 'cfo', 'manager1', 'intern_a1', 'intern_b2']) ck[n] = await loginAs(n);
});
after(() => { server?.close(); });

describe('seasons CRUD + single active season', () => {
  let a = '';
  let b = '';
  test('create A active, then B active -> only B is active', async () => {
    const ra = await as('hr1', 'POST', '/api/seasons', { name: 'Season A', startsOn: addDays(today, -60), endsOn: addDays(today, -31), strategyNote: '# Plan A', isActive: true });
    assert.equal(ra.status, 201);
    a = (await ra.json()).id;
    assert.deepEqual(await activeIds(), [a]);
    const rb = await as('president', 'POST', '/api/seasons', { name: 'Season B', startsOn: addDays(today, -5), endsOn: addDays(today, 25), strategyNote: '# Plan B\n\n- one\n- two', isActive: true });
    assert.equal(rb.status, 201);
    b = (await rb.json()).id;
    assert.deepEqual(await activeIds(), [b]);
  });
  test('PATCH isActive:true on A deactivates B; PATCH isActive:false leaves none active', async () => {
    const r = await as('cro', 'PATCH', `/api/seasons/${a}`, { isActive: true });
    assert.equal(r.status, 200);
    assert.deepEqual(await activeIds(), [a]);
    assert.equal((await as('cro', 'PATCH', `/api/seasons/${a}`, { isActive: false })).status, 200);
    assert.deepEqual(await activeIds(), []);
    assert.equal((await as('cro', 'PATCH', `/api/seasons/${b}`, { isActive: true })).status, 200); // B is the one we keep
    assert.deepEqual(await activeIds(), [b]);
  });
  test('two activations at once never leave two active seasons', async () => {
    await Promise.allSettled([updateSeason(db, a, { isActive: true }), updateSeason(db, b, { isActive: true })]);
    assert.equal((await activeIds()).length, 1);
    await updateSeason(db, b, { isActive: true });
  });
  test('validation: duplicate name 409, end before start 400, empty patch 400, unknown fields 400, bad uuid 400, unknown season 404', async () => {
    assert.equal((await as('hr1', 'POST', '/api/seasons', { name: 'Season A' })).status, 409);
    assert.equal((await as('hr1', 'POST', '/api/seasons', { name: 'X', startsOn: '2026-12-10', endsOn: '2026-12-09' })).status, 400);
    assert.equal((await as('hr1', 'PATCH', `/api/seasons/${a}`, { endsOn: addDays(today, -90) })).status, 400); // before its own start
    assert.equal((await as('hr1', 'PATCH', `/api/seasons/${a}`, {})).status, 400);
    assert.equal((await as('hr1', 'PATCH', `/api/seasons/${a}`, { name: 'Z', isActive: false, evil: 1 })).status, 400);
    assert.equal((await as('hr1', 'PATCH', '/api/seasons/not-a-uuid', { name: 'Z' })).status, 400);
    assert.equal((await as('hr1', 'PATCH', '/api/seasons/00000000-0000-4000-8000-000000000000', { name: 'Z' })).status, 404);
    assert.equal((await as('hr1', 'POST', '/api/seasons', { name: '   ' })).status, 400);
    assert.equal((await as('hr1', 'PATCH', `/api/seasons/${a}`, { name: 'Season B' })).status, 409);
  });
  test('permissions: GET needs login; write needs season:manage', async () => {
    assert.equal((await as(null, 'GET', '/api/seasons')).status, 401);
    assert.equal((await as('intern_a1', 'GET', '/api/seasons')).status, 200);
    for (const who of ['manager1', 'intern_a1', 'cfo']) {
      assert.equal((await as(who, 'POST', '/api/seasons', { name: `nope-${who}` })).status, 403, who);
      assert.equal((await as(who, 'PATCH', `/api/seasons/${b}`, { name: 'hack' })).status, 403, who);
      assert.equal((await as(who, 'GET', `/api/seasons/${b}/board`)).status, 403, who);
    }
  });
  test('writes are audited', async () => {
    const rows = await db.select({ action: auditLog.action }).from(auditLog);
    const actions = new Set(rows.map((r) => r.action));
    assert.ok(actions.has('season.create') && actions.has('season.update'));
  });
  test('GET /api/seasons lists them with memberCount', async () => {
    const list = (await (await as('hr1', 'GET', '/api/seasons')).json()) as { id: string; isActive: boolean; memberCount: number }[];
    assert.ok(list.length >= 2);
    assert.equal(list.filter((s) => s.isActive).length, 1);
    assert.ok(list.every((s) => typeof s.memberCount === 'number'));
  });
});

describe('members', () => {
  let s = '';
  before(async () => { s = (await createSeason(db, { name: 'Members season', isActive: false })).id; });

  test('hr adds interns, they get users.seasonId; the candidate list shows them in season', async () => {
    const r = await as('hr1', 'PATCH', `/api/seasons/${s}/members`, { add: [id.intern_a1!, id.intern_a2!, id.intern_b1!, id.intern_a1!] });
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { added: 3, removed: 0 });
    const [u] = await db.select({ seasonId: users.seasonId }).from(users).where(eq(users.id, id.intern_a1!));
    assert.equal(u!.seasonId, s);
    const cands = (await (await as('hr1', 'GET', `/api/seasons/${s}/members`)).json()) as { username: string; inSeason: boolean }[];
    assert.equal(cands.filter((c) => c.inSeason).length, 3);
    assert.equal(cands.length, 6); // all six demo interns, nobody else
  });
  test('adding the same intern again changes nothing', async () => {
    const r = await as('hr1', 'PATCH', `/api/seasons/${s}/members`, { add: [id.intern_a1!] });
    assert.deepEqual(await r.json(), { added: 0, removed: 0 });
  });
  test('remove clears only members of THIS season', async () => {
    const other = (await createSeason(db, { name: 'Other season' })).id;
    await setMembers(db, 'all', other, { add: [id.intern_b3!] });
    const r = await as('hr1', 'PATCH', `/api/seasons/${s}/members`, { remove: [id.intern_b1!, id.intern_b3!] });
    assert.deepEqual(await r.json(), { added: 0, removed: 1 }); // b3 belongs to "other": untouched
    const [b3] = await db.select({ seasonId: users.seasonId }).from(users).where(eq(users.id, id.intern_b3!));
    assert.equal(b3!.seasonId, other);
  });
  test('only interns: a manager / HR id -> 404 and NOTHING in the same request is applied', async () => {
    const r = await as('hr1', 'PATCH', `/api/seasons/${s}/members`, { add: [id.intern_b2!, id.manager1!] });
    assert.equal(r.status, 404);
    const [b2] = await db.select({ seasonId: users.seasonId }).from(users).where(eq(users.id, id.intern_b2!));
    assert.equal(b2!.seasonId, null);
    assert.equal((await as('hr1', 'PATCH', `/api/seasons/${s}/members`, { add: ['00000000-0000-4000-8000-000000000000'] })).status, 404);
  });
  test('scope limit (query level): ids outside the given scope -> 404, inside -> ok', async () => {
    await assert.rejects(() => setMembers(db, [id.intern_a1!], s, { add: [id.intern_a1!, id.intern_b2!] }), (e: unknown) => e instanceof DomainError && e.status === 404);
    assert.deepEqual(await setMembers(db, [id.intern_a1!], s, { remove: [id.intern_a1!] }), { added: 0, removed: 1 });
    await assert.rejects(() => setMembers(db, [], s, { add: [id.intern_a1!] }), (e: unknown) => e instanceof DomainError && e.status === 404);
    await setMembers(db, 'all', s, { add: [id.intern_a1!] });
  });
  test('body rules: both lists with the same id 400, empty body 400, unknown season 404, wrong role 403', async () => {
    assert.equal((await as('hr1', 'PATCH', `/api/seasons/${s}/members`, { add: [id.intern_a1!], remove: [id.intern_a1!] })).status, 400);
    assert.equal((await as('hr1', 'PATCH', `/api/seasons/${s}/members`, {})).status, 400);
    assert.equal((await as('hr1', 'PATCH', '/api/seasons/00000000-0000-4000-8000-000000000000/members', { add: [id.intern_a1!] })).status, 404);
    assert.equal((await as('manager1', 'PATCH', `/api/seasons/${s}/members`, { add: [id.intern_a1!] })).status, 403);
  });
});

describe('GET /api/me/season (briefing banner)', () => {
  let s = '';
  before(async () => {
    s = (await createSeason(db, { name: 'Briefing season', strategyNote: '## Strategy\n\nTalk to people.', isActive: true })).id;
    await setMembers(db, 'all', s, { add: [id.intern_a1!] });
  });
  test('member sees the active season with its strategy note', async () => {
    const body = await (await as('intern_a1', 'GET', '/api/me/season')).json();
    assert.equal(body.id, s);
    assert.equal(body.strategyNote, '## Strategy\n\nTalk to people.');
  });
  test('non-member and managers get null', async () => {
    assert.equal(await (await as('intern_b2', 'GET', '/api/me/season')).json(), null);
    assert.equal(await (await as('manager1', 'GET', '/api/me/season')).json(), null);
  });
  test('activating season B (another one) removes the banner of A: null again', async () => {
    const other = (await createSeason(db, { name: 'Next season', isActive: true })).id;
    assert.equal(await (await as('intern_a1', 'GET', '/api/me/season')).json(), null);
    assert.deepEqual(await activeIds(), [other]);
    await updateSeason(db, s, { isActive: true });
    assert.equal((await (await as('intern_a1', 'GET', '/api/me/season')).json()).id, s);
  });
  test('login required', async () => { assert.equal((await as(null, 'GET', '/api/me/season')).status, 401); });
});

describe('board', () => {
  let s = '';
  const FROM = addDays(today, -5);
  before(async () => {
    s = (await createSeason(db, { name: 'Board season', startsOn: FROM, endsOn: today })).id;
    await setMembers(db, 'all', s, { add: [id.intern_a1!, id.intern_a2!, id.intern_b1!] });
    // intern_a1: 2 first touches in the window + 1 outside; intern_a2: 1 + a red dot; intern_b1: nothing; intern_a3: touches but NOT a member
    await touch('intern_a1', 2); await touch('intern_a1', 30);
    await touch('intern_a1', 24 * 40); // outside the window
    const l = await touch('intern_a2', 3);
    await db.insert(leadActivities).values({ leadId: l.id, internId: id.intern_a2!, fromStatus: 'messaged', toStatus: 'no_seen', dotDelta: -2, redReason: 'seen', createdAt: hoursAgo(2) });
    await touch('intern_a3', 2);
    const sold = await mkLead('intern_a1');
    await db.insert(sales).values({ internId: id.intern_a1!, leadId: sold.id, plan: '6m', points: SALE_POINTS['6m'], status: 'verified', verifiedAt: new Date() });
    const pend = await mkLead('intern_a2');
    await db.insert(sales).values({ internId: id.intern_a2!, leadId: pend.id, plan: '1m', points: SALE_POINTS['1m'], status: 'pending' });
    const old = await mkLead('intern_b1');
    await db.insert(sales).values({ internId: id.intern_b1!, leadId: old.id, plan: '1m', points: SALE_POINTS['1m'], status: 'verified', verifiedAt: hoursAgo(24 * 40) }); // before the season
  });

  test('numbers per intern: first touches, dot sum, verified points inside the window', async () => {
    const r = await as('hr1', 'GET', `/api/seasons/${s}/board`);
    assert.equal(r.status, 200);
    const groups = (await r.json()) as { manager: { username: string } | null; interns: { username: string; msgs: number; dotSum: number; points: number }[]; totals: { interns: number; msgs: number; dotSum: number; points: number } }[];
    assert.deepEqual(groups.map((g) => g.manager?.username), ['manager1', 'manager2']);
    const by = Object.fromEntries(groups.flatMap((g) => g.interns).map((i) => [i.username, i]));
    assert.deepEqual(Object.keys(by).sort(), ['intern_a1', 'intern_a2', 'intern_b1']); // intern_a3 is not a member
    assert.deepEqual(by.intern_a1, { id: id.intern_a1, username: 'intern_a1', msgs: 2, dotSum: 2, points: SALE_POINTS['6m'] });
    assert.deepEqual(by.intern_a2, { id: id.intern_a2, username: 'intern_a2', msgs: 1, dotSum: -1, points: 0 }); // pending sale is not counted
    assert.deepEqual(by.intern_b1, { id: id.intern_b1, username: 'intern_b1', msgs: 0, dotSum: 0, points: 0 }); // old sale is outside
  });
  test('board totals equal the sum of the interns\' own numbers; manager1 group is sorted by points', async () => {
    const groups = (await (await as('president', 'GET', `/api/seasons/${s}/board`)).json()) as any[];
    for (const g of groups) {
      assert.equal(g.totals.msgs, g.interns.reduce((x: number, i: any) => x + i.msgs, 0));
      assert.equal(g.totals.dotSum, g.interns.reduce((x: number, i: any) => x + i.dotSum, 0));
      assert.equal(g.totals.points, g.interns.reduce((x: number, i: any) => x + i.points, 0));
    }
    assert.deepEqual(groups[0].interns.map((i: any) => i.username), ['intern_a1', 'intern_a2']);
    assert.equal(sumGroups(groups).interns, 3);
  });
  test('same numbers as the S23 leaderboard for the same dates', async () => {
    const lb = await leaderboard(db, { from: FROM, to: today });
    const board = (await seasonBoard(db, 'all', s)).flatMap((g) => g.interns);
    for (const i of board) {
      const row = lb.find((x) => x.internId === i.id)!;
      assert.deepEqual({ msgs: i.msgs, dotSum: i.dotSum, points: i.points }, { msgs: row.messages, dotSum: row.dotSum, points: row.points }, i.username);
    }
  });
  test('open window (no dates) counts everything', async () => {
    const open = (await createSeason(db, { name: 'Open season' })).id;
    await setMembers(db, 'all', open, { add: [id.intern_a1!] });
    const g = await seasonBoard(db, 'all', open);
    assert.equal(g[0]!.interns[0]!.msgs, 3); // includes the touch from 40 days ago
    await setMembers(db, 'all', s, { add: [id.intern_a1!] }); // put a1 back into the board season for the next tests
  });
  test('scope: a restricted scope sees only its members; empty scope sees none; unknown season 404', async () => {
    const one = await seasonBoard(db, [id.intern_a1!], s);
    assert.deepEqual(one.flatMap((g) => g.interns.map((i) => i.username)), ['intern_a1']);
    assert.deepEqual(await seasonBoard(db, [], s), []);
    assert.equal((await as('hr1', 'GET', '/api/seasons/00000000-0000-4000-8000-000000000000/board')).status, 404);
  });
});
