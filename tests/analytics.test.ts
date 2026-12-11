import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { appSettings, auditLog, dailyReports, leadActivities, leads, salaryEntries, salaryRequirements, sales, teams, users } from '../db/schema';
import { seedDemo } from '../db/seed';
import { FUNNEL_STAGES, funnel, funnelSteps, leaderboard, revenue, revenueOf } from '../db/queries/analytics';
import { DomainError } from '../db/errors';
import { SALE_POINTS } from '../shared/dots';
import { addDays, dhakaDay, dhakaMonth } from '../shared/time';
import { SETTINGS, SETTING_KEYS, clearSettingsCache, getRegistered, getSetting, listSettings, parseSetting, setSetting, updateSetting } from '../server/lib/settings';
import { createApp } from '../server/app';

const db = drizzle(new PGlite(), { schema });
const PW = 'Nexta@123';
const today = dhakaDay();
const FROM = addDays(today, -29);
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000);
const id: Record<string, string> = {};
const ck: Record<string, string> = {};
let server: Server;
let base = '';
let seq = 0;
let teamId = '';
const L: Record<string, string> = {}; // lead ids by label
const PRICES = { '1m': 3, '6m': 18, '6m_discount': 10 };
const TARGETS = { mrrUsd: 1000, arpuUsd: 3, monthlyUsersTarget: 300 };
const DELTA: Record<string, number> = { messaged: 1, replied: 1, interested: 1, convinced: 1, sold: 1, no_seen: -2 };

const call = (path: string, init: { cookie?: string; body?: unknown; method?: string } = {}) =>
  fetch(base + path, {
    method: init.method ?? (init.body !== undefined ? 'POST' : 'GET'),
    headers: { 'content-type': 'application/json', ...(init.cookie ? { cookie: init.cookie } : {}) },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
const get = (who: string | null, path: string) => call(path, who ? { cookie: ck[who]! } : {});
async function loginAs(username: string) {
  const res = await call('/api/auth/login', { body: { username, password: PW } });
  assert.equal(res.status, 200, `login ${username}`);
  return (res.headers.get('set-cookie') ?? '').split(';')[0]!;
}
/** Download as bytes: fetch().text() would strip a leading BOM, and the BOM is part of what we test. */
async function download(who: string | null, path: string) {
  const res = await get(who, path);
  const buf = Buffer.from(await res.arrayBuffer());
  return { res, buf, text: buf.toString('utf8') };
}
const table = (csv: string) => {
  const [head, ...rows] = csv.replace(/^\uFEFF/, '').split('\r\n').filter(Boolean).map((l) => l.split(','));
  return { head: head!, rows: rows.map((r) => Object.fromEntries(head!.map((h, i) => [h, r[i]]))) as Record<string, string>[] };
};

async function mkLead(who: string, status: string, over: { username?: string } = {}) {
  seq++;
  const [l] = await db.insert(leads).values({
    phone: over.username ? null : `+88017000${String(seq).padStart(5, '0')}`, username: over.username ?? null, source: 's23',
    addedBy: id.manager1!, assignedTo: id[who]!, status: status as any,
  }).returning();
  return l!;
}
/** One lead activity; dot delta follows DELTA. `h` = hours ago. */
const step = (lead: string, who: string, from: string | null, to: string, h = 1) =>
  db.insert(leadActivities).values({ leadId: lead, internId: id[who]!, fromStatus: from as any, toStatus: to as any, dotDelta: DELTA[to] ?? 0, redReason: to === 'no_seen' ? 'seen, ignored' : null, createdAt: hoursAgo(h) });
const path = async (label: string, who: string, status: string, steps: [string | null, string][]) => {
  const l = await mkLead(who, status); L[label] = l.id;
  for (const [i, [from, to]] of steps.entries()) await step(l.id, who, from, to, 4 + (steps.length - i)); // oldest first, all within the last day
};
const mkSale = async (who: string, plan: '1m' | '6m', status: 'pending' | 'verified' | 'rejected', verifiedAt: Date | null, lead?: string) => {
  const leadId = lead ?? (await mkLead(who, 'sold')).id;
  await db.insert(sales).values({ internId: id[who]!, leadId, plan, points: SALE_POINTS[plan], status, verifiedAt });
};

before(async () => {
  await migrate(db, { migrationsFolder: new URL('../db/migrations', import.meta.url).pathname });
  await seedDemo(db);
  for (const u of await db.select({ id: users.id, username: users.username }).from(users)) id[u.username] = u.id;

  // funnel data (all inside the default window unless noted)
  await path('L1', 'intern_a1', 'messaged', [['assigned', 'messaged']]);
  await path('L2', 'intern_a1', 'replied', [['assigned', 'messaged'], ['messaged', 'replied']]);
  await path('L3', 'intern_a2', 'interested', [['assigned', 'messaged'], ['messaged', 'replied'], ['replied', 'interested']]);
  await path('L4', 'intern_a2', 'convinced', [['assigned', 'messaged'], ['messaged', 'convinced']]); // skipped replied/interested
  await path('L5', 'intern_a3', 'sold', [['assigned', 'messaged'], ['messaged', 'replied'], ['replied', 'interested'], ['interested', 'convinced'], ['convinced', 'sold']]);
  await path('L6', 'intern_b1', 'no_seen', [['assigned', 'messaged'], ['messaged', 'no_seen']]);
  const old = await mkLead('intern_a1', 'messaged'); L.L7 = old.id;
  await step(old.id, 'intern_a1', 'assigned', 'messaged', 24 * 40); // 40 days ago: outside the window

  // sales for the leaderboard (now) — one verified 6m, one verified 1m, one pending (not counted)
  await mkSale('intern_a3', '6m', 'verified', new Date(), L.L5);
  await mkSale('intern_a1', '1m', 'verified', new Date(), L.L1);
  await mkSale('intern_a2', '1m', 'pending', null, L.L3);

  // revenue data in a fixed past month pair so the Dhaka month boundary is tested without depending on today's date
  await mkSale('intern_a1', '6m', 'verified', new Date('2025-06-30T18:30:00Z')); // = 2025-07-01 00:30 Dhaka -> July
  await mkSale('intern_a2', '1m', 'verified', new Date('2025-06-30T17:30:00Z')); // = 2025-06-30 23:30 Dhaka -> June
  await mkSale('intern_a2', '1m', 'verified', new Date('2025-07-15T06:00:00Z')); // July
  await mkSale('intern_a3', '1m', 'pending', new Date('2025-07-20T06:00:00Z')); // pending: never counted
  await mkSale('intern_b1', '1m', 'rejected', new Date('2025-07-21T06:00:00Z')); // rejected: never counted

  const [t] = await db.insert(teams).values({ name: 'S23-T', kind: 'sales' }).returning();
  teamId = t!.id;
  await db.update(users).set({ teamId }).where(eq(users.id, id.intern_a3!));

  server = createApp(db, { loginLimit: 1000 }).listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const n of ['hr1', 'president', 'ceo', 'cro', 'cfo', 'manager1', 'intern_a1']) ck[n] = await loginAs(n);
});
after(() => { server?.close(); });

describe('pure helpers', () => {
  test('funnelSteps: % of previous stage and of the first stage', () => {
    const s = funnelSteps([6, 4, 3, 2, 1]);
    assert.deepEqual(s.map((x) => x.stage), [...FUNNEL_STAGES]);
    assert.deepEqual(s.map((x) => x.reached), [6, 4, 3, 2, 1]);
    assert.deepEqual(s.map((x) => x.pctOfPrev), [null, 66.7, 75, 66.7, 50]);
    assert.deepEqual(s.map((x) => x.pctOfFirst), [null, 66.7, 50, 33.3, 16.7]);
  });
  test('funnelSteps: no division by zero', () => {
    const s = funnelSteps([0, 0, 0, 0, 0]);
    assert.ok(s.every((x) => x.pctOfPrev === null && x.pctOfFirst === null));
    assert.equal(funnelSteps([2, 0, 0, 0, 0])[2]!.pctOfPrev, null); // previous stage is 0
  });
  test('revenueOf: list price, discounted price, arpu, progress (not capped)', () => {
    const r = revenueOf({ '1m': 2, '6m': 1 }, PRICES, TARGETS);
    assert.equal(r.users, 3);
    assert.equal(r.revenueUsd, 24);
    assert.equal(r.revenueAtDiscountUsd, 16);
    assert.equal(r.arpuUsd, 8);
    assert.deepEqual(r.progress, { revenuePct: 2.4, usersPct: 1, arpuPct: 266.7 });
    assert.equal(revenueOf({ '1m': 0, '6m': 0 }, PRICES, { ...TARGETS, mrrUsd: 0 }).progress.revenuePct, null); // target 0 -> null, not Infinity
  });
});

describe('settings registry', () => {
  test('every default is valid for its own schema', () => {
    for (const k of SETTING_KEYS) assert.deepEqual(parseSetting(k, SETTINGS[k].default), SETTINGS[k].default, k);
  });
  test('spec defaults', () => {
    assert.equal(SETTINGS.daily_msg_target.default, 30);
    assert.equal(SETTINGS.report_cutoff_hour.default, 23);
    assert.deepEqual(SETTINGS.manager_targets.default, { msgsPerDay: 30, daysPerSale: 3, salesPerMonth: 12 });
    assert.deepEqual(SETTINGS.plan_prices.default, { '1m': 3, '6m': 18, '6m_discount': 10 });
    assert.deepEqual(SETTINGS.revenue_targets.default, { mrrUsd: 1000, arpuUsd: 3, monthlyUsersTarget: 300 });
  });
  test('validation: bad values, extra keys, discount above price, rounding', () => {
    assert.throws(() => parseSetting('daily_msg_target', 0));
    assert.throws(() => parseSetting('daily_msg_target', 30.5));
    assert.throws(() => parseSetting('daily_msg_target', '30'));
    assert.throws(() => parseSetting('report_cutoff_hour', 24));
    assert.throws(() => parseSetting('manager_targets', { msgsPerDay: 30, daysPerSale: 3 })); // missing key
    assert.throws(() => parseSetting('manager_targets', { msgsPerDay: 30, daysPerSale: 3, salesPerMonth: 12, extra: 1 })); // strict
    assert.throws(() => parseSetting('plan_prices', { '1m': 3, '6m': 18, '6m_discount': 19 }));
    assert.deepEqual(parseSetting('plan_prices', { '1m': 3.456, '6m': 18, '6m_discount': 10 }), { '1m': 3.46, '6m': 18, '6m_discount': 10 });
  });
  test('unknown key -> DomainError 404', () => {
    assert.throws(() => parseSetting('nope', 1), (e: unknown) => e instanceof DomainError && e.status === 404);
    assert.throws(() => parseSetting('__proto__', 1), (e: unknown) => e instanceof DomainError && e.status === 404);
  });
  test('getSetting: fallback, update, 30 s cache, invalid stored value', async () => {
    clearSettingsCache(db);
    assert.equal(await getSetting(db, 'daily_msg_target', 30), 30);                 // nothing stored -> fallback
    await updateSetting(db, 'daily_msg_target', 35, id.president!);
    assert.equal(await getRegistered(db, 'daily_msg_target'), 35);                 // write-through: visible at once
    await db.update(appSettings).set({ value: 99 }).where(eq(appSettings.key, 'daily_msg_target'));
    assert.equal(await getRegistered(db, 'daily_msg_target'), 35);                 // cached for 30 s
    clearSettingsCache(db);
    assert.equal(await getRegistered(db, 'daily_msg_target'), 99);                 // after the cache is gone: the table
    await setSetting(db, 'daily_msg_target', 'garbage', null);                     // low-level write bypasses validation...
    clearSettingsCache(db);
    assert.equal(await getRegistered(db, 'daily_msg_target'), 30);                 // ...but reads fall back to the default
    await db.delete(appSettings).where(eq(appSettings.key, 'daily_msg_target'));
    clearSettingsCache(db);
  });
  test('listSettings: all keys, isDefault flag, who changed it', async () => {
    clearSettingsCache(db);
    let items = await listSettings(db);
    assert.deepEqual(items.map((i) => i.key).sort(), [...SETTING_KEYS].sort());
    assert.ok(items.every((i) => i.isDefault && i.updatedBy === null));
    await updateSetting(db, 'report_cutoff_hour', 22, id.ceo!);
    items = await listSettings(db);
    const it = items.find((i) => i.key === 'report_cutoff_hour')!;
    assert.deepEqual([it.value, it.isDefault, it.updatedBy, it.default], [22, false, 'ceo', 23]);
    await db.delete(appSettings).where(eq(appSettings.key, 'report_cutoff_hour'));
    clearSettingsCache(db);
  });
});

describe('funnel', () => {
  const all = [id.intern_a1!, id.intern_a2!, id.intern_a3!, id.intern_b1!, id.intern_b2!, id.intern_b3!];
  test('distinct leads that reached each stage (a lead that skipped a stage still reached it)', async () => {
    const f = await funnel(db, { from: FROM, to: today });
    assert.deepEqual(f.stages.map((s) => s.reached), [6, 4, 3, 2, 1]); // L7 (40 days ago) and the red no_seen step are not counted
    assert.deepEqual(f.stages.map((s) => s.pctOfPrev), [null, 66.7, 75, 66.7, 50]);
  });
  test('never grows downwards', async () => {
    const r = (await funnel(db, { from: FROM, to: today })).stages.map((s) => s.reached);
    for (let i = 1; i < r.length; i++) assert.ok(r[i]! <= r[i - 1]!);
  });
  test('date range: the 40-day-old lead appears in a wider window', async () => {
    const f = await funnel(db, { from: addDays(today, -60), to: today });
    assert.equal(f.stages[0]!.reached, 7);
    const none = await funnel(db, { from: addDays(today, -400), to: addDays(today, -380) });
    assert.deepEqual(none.stages.map((s) => s.reached), [0, 0, 0, 0, 0]);
  });
  test('filters: internId, internIds (scope), teamId, empty scope', async () => {
    assert.deepEqual((await funnel(db, { from: FROM, to: today, internId: id.intern_a2! })).stages.map((s) => s.reached), [2, 2, 2, 1, 0]);
    assert.deepEqual((await funnel(db, { from: FROM, to: today, internIds: [id.intern_a1!, id.intern_a2!] })).stages.map((s) => s.reached), [4, 3, 2, 1, 0]);
    assert.deepEqual((await funnel(db, { from: FROM, to: today, teamId })).stages.map((s) => s.reached), [1, 1, 1, 1, 1]);
    assert.deepEqual((await funnel(db, { from: FROM, to: today, internIds: [] })).stages.map((s) => s.reached), [0, 0, 0, 0, 0]);
    assert.deepEqual((await funnel(db, { from: FROM, to: today, internIds: all })).stages.map((s) => s.reached), [6, 4, 3, 2, 1]);
  });
});

describe('leaderboard', () => {
  const six = ['intern_a1', 'intern_a2', 'intern_a3', 'intern_b1', 'intern_b2', 'intern_b3'];
  test('verified sales + points, dot sum, first-touch messages; sorted by points, dot, messages, name', async () => {
    const rows = (await leaderboard(db, { from: FROM, to: today })).filter((r) => six.includes(r.username));
    assert.deepEqual(rows.map((r) => r.username), ['intern_a3', 'intern_a1', 'intern_a2', 'intern_b2', 'intern_b3', 'intern_b1']);
    const by = Object.fromEntries(rows.map((r) => [r.username, r]));
    assert.deepEqual([by.intern_a3!.points, by.intern_a3!.sales, by.intern_a3!.dotSum, by.intern_a3!.messages], [3, 1, 5, 1]);
    assert.deepEqual([by.intern_a1!.points, by.intern_a1!.sales, by.intern_a1!.dotSum, by.intern_a1!.messages], [1, 1, 3, 2]); // the 40-day-old step is outside
    assert.deepEqual([by.intern_a2!.points, by.intern_a2!.sales, by.intern_a2!.dotSum, by.intern_a2!.messages], [0, 0, 5, 2]); // pending sale not counted
    assert.deepEqual([by.intern_b1!.points, by.intern_b1!.dotSum, by.intern_b1!.messages], [0, -1, 1]);
    assert.ok(rows.every((r, i) => i === 0 || rows[i - 1]!.rank < r.rank), 'ranks increase in list order');
  });
  test('filters: teamId, internIds, empty scope, inactive interns', async () => {
    assert.deepEqual((await leaderboard(db, { from: FROM, to: today, teamId })).map((r) => r.username), ['intern_a3']);
    assert.deepEqual((await leaderboard(db, { from: FROM, to: today, internIds: [id.intern_a1!, id.intern_a2!] })).map((r) => r.username), ['intern_a1', 'intern_a2']);
    assert.deepEqual(await leaderboard(db, { from: FROM, to: today, internIds: [] }), []);
    await db.update(users).set({ isActive: false }).where(eq(users.id, id.intern_b3!));
    const names = (await leaderboard(db, { from: FROM, to: today })).map((r) => r.username);
    assert.ok(!names.includes('intern_b3'), 'inactive intern without activity is hidden');
    await db.update(users).set({ isActive: false }).where(eq(users.id, id.intern_a3!));
    assert.ok((await leaderboard(db, { from: FROM, to: today })).map((r) => r.username).includes('intern_a3'), 'inactive intern WITH activity stays');
    await db.update(users).set({ isActive: true }).where(eq(users.id, id.intern_b3!));
    await db.update(users).set({ isActive: true }).where(eq(users.id, id.intern_a3!));
  });
  test('sales outside the window do not count (July 2025 sales are far in the past)', async () => {
    const rows = await leaderboard(db, { from: '2025-06-01', to: '2025-07-31', internIds: [id.intern_a1!, id.intern_a2!] });
    assert.deepEqual(rows.map((r) => [r.username, r.sales, r.points]), [['intern_a1', 1, 3], ['intern_a2', 2, 2]]);
  });
});

describe('revenue', () => {
  test('July 2025: a sale verified at 18:30 UTC on 30 June is a July (Dhaka) sale; pending/rejected never count', async () => {
    const r = await revenue(db, { month: '2025-07', prices: PRICES, targets: TARGETS });
    assert.deepEqual(r.sales, { '1m': 1, '6m': 1 });
    assert.equal(r.users, 2);
    assert.equal(r.revenueUsd, 21);
    assert.equal(r.revenueAtDiscountUsd, 13);
    assert.equal(r.arpuUsd, 10.5);
    assert.equal(r.progress.revenuePct, 2.1);
  });
  test('June 2025: the sale at 17:30 UTC on 30 June is still June in Dhaka', async () => {
    const r = await revenue(db, { month: '2025-06', prices: PRICES, targets: TARGETS });
    assert.deepEqual(r.sales, { '1m': 1, '6m': 0 });
    assert.equal(r.revenueUsd, 3);
  });
  test('prices come from the caller (settings), scope narrows it, empty month is zeros, bad month is 400', async () => {
    assert.equal((await revenue(db, { month: '2025-07', prices: { '1m': 5, '6m': 20, '6m_discount': 12 }, targets: TARGETS })).revenueUsd, 25);
    assert.equal((await revenue(db, { month: '2025-07', prices: PRICES, targets: TARGETS, internIds: [id.intern_a2!] })).revenueUsd, 3);
    assert.equal((await revenue(db, { month: '2025-07', prices: PRICES, targets: TARGETS, internIds: [] })).users, 0);
    assert.equal((await revenue(db, { month: '2019-01', prices: PRICES, targets: TARGETS })).users, 0);
    await assert.rejects(revenue(db, { month: '2025-13', prices: PRICES, targets: TARGETS }), (e: unknown) => e instanceof DomainError && e.status === 400);
  });
});

describe('analytics API', () => {
  test('401 without a session, 403 without analytics:read', async () => {
    for (const p of ['/api/analytics/funnel', '/api/analytics/leaderboard', '/api/analytics/revenue', '/api/settings']) {
      assert.equal((await get(null, p)).status, 401, p);
      for (const who of ['manager1', 'intern_a1']) assert.equal((await get(who, p)).status, 403, `${who} ${p}`);
    }
  });
  test('funnel as hr1 matches the activity data', async () => {
    const res = await get('hr1', '/api/analytics/funnel');
    assert.equal(res.status, 200);
    const j = await res.json() as { from: string; to: string; stages: { stage: string; reached: number }[] };
    assert.equal(j.to, today);
    assert.equal(j.from, addDays(today, -29));
    assert.deepEqual(j.stages.map((s) => s.reached), [6, 4, 3, 2, 1]);
  });
  test('funnel filters; out-of-scope / unknown intern is 404; bad input is a 4xx', async () => {
    const one = await (await get('president', `/api/analytics/funnel?internId=${id.intern_a2}`)).json() as { stages: { reached: number }[] };
    assert.deepEqual(one.stages.map((s) => s.reached), [2, 2, 2, 1, 0]);
    const team = await (await get('president', `/api/analytics/funnel?teamId=${teamId}&from=&to=`)).json() as { stages: { reached: number }[] };
    assert.deepEqual(team.stages.map((s) => s.reached), [1, 1, 1, 1, 1]);
    assert.equal((await get('hr1', `/api/analytics/funnel?internId=${id.manager1}`)).status, 404); // a manager, not an intern
    assert.equal((await get('hr1', '/api/analytics/funnel?internId=00000000-0000-4000-8000-000000000000')).status, 404);
    assert.equal((await get('hr1', `/api/analytics/funnel?from=${today}&to=${addDays(today, -1)}`)).status, 400);
    assert.equal((await get('hr1', `/api/analytics/funnel?from=${addDays(today, -400)}&to=${today}`)).status, 400);
    assert.ok([400, 422].includes((await get('hr1', '/api/analytics/funnel?from=2026-02-31')).status));
    assert.ok([400, 422].includes((await get('hr1', '/api/analytics/funnel?teamId=nope')).status));
  });
  test('leaderboard', async () => {
    const j = await (await get('cro', '/api/analytics/leaderboard')).json() as { rows: { username: string; points: number }[] };
    assert.equal(j.rows[0]!.username, 'intern_a3');
    assert.equal(j.rows[0]!.points, 3);
    const team = await (await get('cro', `/api/analytics/leaderboard?teamId=${teamId}`)).json() as { rows: { username: string }[] };
    assert.deepEqual(team.rows.map((r) => r.username), ['intern_a3']);
  });
  test('revenue uses the prices from settings', async () => {
    const r1 = await (await get('ceo', '/api/analytics/revenue?month=2025-07')).json() as { revenueUsd: number; progress: { revenuePct: number } };
    assert.equal(r1.revenueUsd, 21);
    assert.equal((await call('/api/settings/plan_prices', { cookie: ck.ceo!, method: 'PUT', body: { value: { '1m': 5, '6m': 20, '6m_discount': 12 } } })).status, 200);
    const r2 = await (await get('ceo', '/api/analytics/revenue?month=2025-07')).json() as { revenueUsd: number };
    assert.equal(r2.revenueUsd, 25); // 20 + 5
    assert.equal((await call('/api/settings/plan_prices', { cookie: ck.ceo!, method: 'PUT', body: { value: PRICES } })).status, 200);
    const cur = await (await get('ceo', '/api/analytics/revenue')).json() as { month: string };
    assert.equal(cur.month, dhakaMonth());
    assert.ok([400, 422].includes((await get('ceo', '/api/analytics/revenue?month=2025-13')).status));
  });
});

describe('settings API', () => {
  test('GET lists every registered key; canEdit follows settings:edit', async () => {
    const cro = await (await get('cro', '/api/settings')).json() as { canEdit: boolean; items: { key: string }[] };
    assert.equal(cro.canEdit, false);
    assert.deepEqual(cro.items.map((i) => i.key).sort(), [...SETTING_KEYS].sort());
    assert.equal(((await (await get('president', '/api/settings')).json()) as { canEdit: boolean }).canEdit, true);
  });
  test('PUT: only settings:edit roles (ceo, president); the value is validated by the registry', async () => {
    const put = (who: string | null, key: string, body: unknown) => call(`/api/settings/${key}`, { method: 'PUT', body, ...(who ? { cookie: ck[who]! } : {}) });
    assert.equal((await put(null, 'daily_msg_target', { value: 40 })).status, 401);
    for (const who of ['hr1', 'cro', 'manager1', 'intern_a1']) assert.equal((await put(who, 'daily_msg_target', { value: 40 })).status, 403, who);
    assert.equal((await put('president', 'nope', { value: 1 })).status, 404);
    assert.equal((await put('president', 'daily_msg_target', {})).status, 400);
    for (const bad of [0, -1, 30.5, '30', null, 5000]) assert.ok([400, 422].includes((await put('president', 'daily_msg_target', { value: bad })).status), `bad value ${String(bad)}`);
    assert.ok([400, 422].includes((await put('president', 'plan_prices', { value: { '1m': 3, '6m': 18, '6m_discount': 99 } })).status));
  });
  test('PUT daily_msg_target changes what the rest of the app reads, and is audited with from/to', async () => {
    clearSettingsCache(db);
    const res = await call('/api/settings/daily_msg_target', { cookie: ck.president!, method: 'PUT', body: { value: 40 } });
    assert.equal(res.status, 200);
    const item = await res.json() as { key: string; value: number; isDefault: boolean; updatedBy: string };
    assert.deepEqual([item.key, item.value, item.isDefault, item.updatedBy], ['daily_msg_target', 40, false, 'president']);
    assert.equal(await getRegistered(db, 'daily_msg_target'), 40); // what dailyTasks / the intern page read via getSetting
    await call('/api/settings/daily_msg_target', { cookie: ck.ceo!, method: 'PUT', body: { value: 45 } });
    assert.equal(await getRegistered(db, 'daily_msg_target'), 45);
    const logs = await db.select().from(auditLog).where(eq(auditLog.action, 'settings.update'));
    const mine = logs.filter((l) => l.entityId === 'daily_msg_target');
    assert.equal(mine.length, 2);
    assert.deepEqual(mine.map((l) => l.meta).sort((a, b) => Number((a as any).to) - Number((b as any).to)), [{ from: null, to: 40 }, { from: 40, to: 45 }]);
    const listed = await (await get('hr1', '/api/settings')).json() as { items: { key: string; value: unknown }[] };
    assert.equal(listed.items.find((i) => i.key === 'daily_msg_target')!.value, 45);
  });
  test('object settings round-trip', async () => {
    const v = { msgsPerDay: 25, daysPerSale: 2, salesPerMonth: 15 };
    assert.equal((await call('/api/settings/manager_targets', { cookie: ck.ceo!, method: 'PUT', body: { value: v } })).status, 200);
    assert.deepEqual(await getRegistered(db, 'manager_targets'), v);
    assert.ok([400, 422].includes((await call('/api/settings/manager_targets', { cookie: ck.ceo!, method: 'PUT', body: { value: { ...v, extra: 1 } } })).status));
  });
});

describe('CSV export API', () => {
  before(async () => {
    // a lead whose username is a formula, a report with formula text, a salary rule and a booked salary entry
    const evil = await mkLead('intern_a1', 'assigned', { username: '=cmd|x' }); L.evil = evil.id;
    await db.insert(dailyReports).values({ internId: id.intern_a1!, day: today, msgs: 5, status: 'submitted', note: '=HYPERLINK("http://x","y")', redDotReasons: '-1+1' });
    await db.delete(salaryRequirements);
    await db.insert(salaryRequirements).values({ pool: null, targetPoints: 10, pointValue: '100', baseAmount: '3000' });
    await db.insert(salaryEntries).values({ userId: id.intern_a3!, period: dhakaMonth(), kind: 'points', points: 3, amount: '300.00', status: 'approved' });
  });

  test('401 / 403: scope of roles, and salary needs salary:read_all', async () => {
    for (const p of ['/api/export/leads.csv', '/api/export/reports.csv', '/api/export/salary.csv']) {
      assert.equal((await get(null, p)).status, 401, p);
      for (const who of ['manager1', 'intern_a1']) assert.equal((await get(who, p)).status, 403, `${who} ${p}`);
    }
    assert.equal((await get('cro', '/api/export/salary.csv')).status, 403); // analytics:read but not salary:read_all
    assert.equal((await get('cro', '/api/export/leads.csv')).status, 200);
    assert.equal((await get('cfo', '/api/export/salary.csv')).status, 200);
  });

  test('leads.csv: headers, BOM, CSV-injection guard, phones untouched', async () => {
    const { res, buf, text } = await download('hr1', '/api/export/leads.csv');
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') ?? '', /^text\/csv; charset=utf-8/);
    assert.match(res.headers.get('content-disposition') ?? '', new RegExp(`^attachment; filename="leads-${dhakaDay()}\\.csv"$`));
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.deepEqual([...buf.subarray(0, 3)], [0xef, 0xbb, 0xbf]); // UTF-8 BOM
    assert.ok(text.startsWith('\uFEFFphone,telegram_username,source,batch,status,dot,intern,manager,'));
    assert.ok(text.includes("'=cmd|x"), 'formula username is exported as \'=cmd|x');
    assert.ok(!/(^|,)=cmd\|x/m.test(text.replace("'=cmd|x", '')), 'no unguarded formula cell');
    assert.ok(text.includes(',+8801700000'), 'normal E.164 phone is not prefixed');
  });
  test('leads.csv: row count equals the leads table; filters and scope', async () => {
    const total = (await db.select({ id: leads.id }).from(leads)).length;
    assert.equal(table((await download('president', '/api/export/leads.csv')).text).rows.length, total);
    const sold = table((await download('hr1', '/api/export/leads.csv?status=sold')).text).rows;
    assert.ok(sold.length >= 1 && sold.every((r) => r.status === 'sold'));
    const a2 = table((await download('hr1', `/api/export/leads.csv?internId=${id.intern_a2}`)).text).rows;
    assert.ok(a2.length >= 2 && a2.every((r) => r.intern === 'intern_a2'));
    assert.equal((await get('hr1', `/api/export/leads.csv?internId=${id.manager1}`)).status, 404);
    assert.equal((await get('hr1', '/api/export/leads.csv?internId=00000000-0000-4000-8000-000000000000')).status, 404);
    assert.ok([400, 422].includes((await get('hr1', '/api/export/leads.csv?status=bogus')).status));
    assert.equal((await get('hr1', `/api/export/leads.csv?from=${today}&to=${addDays(today, -1)}`)).status, 400);
    const future = table((await download('hr1', `/api/export/leads.csv?from=${addDays(today, 5)}`)).text);
    assert.equal(future.rows.length, 0); // header only
    assert.ok(future.head.includes('phone'));
  });
  test('reports.csv: formula text in free-text columns is guarded', async () => {
    const { res, text } = await download('hr1', '/api/export/reports.csv');
    assert.equal(res.status, 200);
    assert.ok(text.startsWith('\uFEFFday,intern,manager,msgs,replies,interested,convinced,sold,red_count,status,'));
    assert.ok(text.includes(`"'=HYPERLINK(""http://x"",""y"")"`), 'quoted + guarded');
    assert.ok(text.includes("'-1+1"), 'guarded');
    const rows = table(text).rows;
    assert.equal(rows.filter((r) => r.day === today && r.intern === 'intern_a1').length, 1);
    assert.equal(table((await download('hr1', `/api/export/reports.csv?status=hr_reviewed`)).text).rows.length, 0);
    assert.equal(table((await download('hr1', `/api/export/reports.csv?internId=${id.intern_a2}`)).text).rows.length, 0);
    assert.equal((await get('hr1', `/api/export/reports.csv?internId=${id.manager1}`)).status, 404);
  });
  test('salary.csv: estimate equals computeSalary (rule 10 pts / 100 / base 3000), entries shown, period filter', async () => {
    const { res, text } = await download('cfo', '/api/export/salary.csv');
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-disposition') ?? '', new RegExp(`salary-${dhakaMonth()}\\.csv`));
    const a3 = table(text).rows.find((r) => r.intern === 'intern_a3')!;
    assert.deepEqual(
      [a3.period, a3.verified_points, a3.target_points, a3.requirement_met, a3.progress_pct, a3.base, a3.points_pay, a3.estimated_total, a3.salary_entries_total, a3.salary_entry_status],
      [dhakaMonth(), '3', '10', 'false', '30', '0', '300', '300', '300', 'approved'],
    );
    const a1 = table(text).rows.find((r) => r.intern === 'intern_a1')!;
    assert.deepEqual([a1.verified_points, a1.estimated_total, a1.salary_entries_total], ['1', '100', '0']);
    // 2025-07 (Dhaka): a1 has the 6m sale verified at 18:30 UTC on 30 June, a2 one 1m sale -> boundary respected
    const jul = table((await download('cfo', '/api/export/salary.csv?period=2025-07')).text).rows;
    assert.equal(jul.find((r) => r.intern === 'intern_a1')!.verified_points, '3');
    assert.equal(jul.find((r) => r.intern === 'intern_a2')!.verified_points, '1');
    const jun = table((await download('cfo', '/api/export/salary.csv?period=2025-06')).text).rows;
    assert.equal(jun.find((r) => r.intern === 'intern_a1')!.verified_points, '0');
    assert.equal(jun.find((r) => r.intern === 'intern_a2')!.verified_points, '1');
    assert.ok([400, 422].includes((await get('cfo', '/api/export/salary.csv?period=2025-7')).status));
  });
  test('every download is audited', async () => {
    const logs = await db.select().from(auditLog).where(eq(auditLog.action, 'export.download'));
    const kinds = new Set(logs.map((l) => l.entityId));
    for (const k of ['leads', 'reports', 'salary']) assert.ok(kinds.has(k), k);
  });
});
