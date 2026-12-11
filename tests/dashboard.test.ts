import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { eq, inArray } from 'drizzle-orm';
import * as schema from '../db/schema';
import { appSettings, dailyReports, leadActivities, leads, sales, tasks, users } from '../db/schema';
import { seedDemo } from '../db/seed';
import { changeLeadStatus, dayStats, pipelineCounts } from '../db/queries/leads';
import { DEFAULT_MANAGER_TARGETS, internDashboard, internFlags, managerDashboard, parseMsgTarget, parseTargets } from '../db/queries/dashboard';
import { clearSettingsCache } from '../server/lib/settings';
import { addDays, dhakaDay } from '../shared/time';
import { createApp } from '../server/app';

const db = drizzle(new PGlite(), { schema });
const PW = 'Nexta@123';
const today = dhakaDay();
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000);
const dhakaNoon = (day: string) => new Date(`${day}T12:00:00+06:00`);
const id: Record<string, string> = {};
const ck: Record<string, string> = {};
let server: Server;
let base = '';
let teamM1 = '';
let teamM2 = '';
let seq = 0;

const call = (path: string, cookie?: string) => fetch(base + path, { headers: cookie ? { cookie } : {} });
async function loginAs(username: string) {
  const res = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password: PW }) });
  assert.equal(res.status, 200, `login ${username}`);
  return (res.headers.get('set-cookie') ?? '').split(';')[0]!;
}
async function extraLead(who: string, status: 'sold' | 'new' = 'sold') {
  seq++;
  const [l] = await db.insert(leads).values({ phone: `+88018000${String(seq).padStart(5, '0')}`, source: 's21', addedBy: id.manager1!, assignedTo: id[who]!, status, dot: status === 'sold' ? 5 : 0 }).returning();
  return l!;
}
const mkTask = (who: string | null, status: (typeof tasks.$inferInsert)['status'], extra: Partial<typeof tasks.$inferInsert> = {}) =>
  db.insert(tasks).values({ title: `t${++seq}`, status, assigneeId: who ? id[who]! : null, ...extra });

before(async () => {
  await migrate(db, { migrationsFolder: new URL('../db/migrations', import.meta.url).pathname });
  const demo = await seedDemo(db);
  for (const u of await db.select({ id: users.id, username: users.username }).from(users)) id[u.username] = u.id;
  const [a1] = await db.select({ t: users.teamId }).from(users).where(eq(users.id, id.intern_a1!));
  const [b1] = await db.select({ t: users.teamId }).from(users).where(eq(users.id, id.intern_b1!));
  teamM1 = a1!.t!; teamM2 = b1!.t!;

  // 100 demo leads, all new + unassigned. a1 holds 32, a2 holds 5, b1 holds 3 -> 60 stay in the pool.
  const all = await db.select({ id: leads.id }).from(leads).where(eq(leads.batchId, demo.batchId)).orderBy(leads.phone);
  const take = (from: number, n: number) => all.slice(from, from + n).map((l) => l.id);
  const give = async (who: string, ids: string[]) => db.update(leads).set({ assignedTo: id[who]!, status: 'assigned', assignedAt: new Date() }).where(inArray(leads.id, ids));
  const a1Leads = take(0, 32), a2Leads = take(32, 5), b1Leads = take(37, 3);
  await give('intern_a1', a1Leads); await give('intern_a2', a2Leads); await give('intern_b1', b1Leads);

  for (const l of a1Leads.slice(0, 30)) await changeLeadStatus(db, { leadId: l, internId: id.intern_a1!, to: 'messaged' });
  for (const l of a1Leads.slice(0, 2)) await changeLeadStatus(db, { leadId: l, internId: id.intern_a1!, to: 'replied' });
  for (const l of a2Leads.slice(0, 2)) await changeLeadStatus(db, { leadId: l, internId: id.intern_a2!, to: 'messaged' });
  await changeLeadStatus(db, { leadId: b1Leads[0]!, internId: id.intern_b1!, to: 'messaged' });
  // an older activity of a1: 2 Dhaka days ago, +3 dot, not a first message
  await db.insert(leadActivities).values({ leadId: a1Leads[5]!, internId: id.intern_a1!, fromStatus: 'messaged', toStatus: 'replied', dotDelta: 3, createdAt: hoursAgo(48) });

  // sales: a1 verified 6m today; a2 pending 4 days ago (outside the 3-day window); a3 rejected today (does not count)
  const l1 = await extraLead('intern_a1'), l2 = await extraLead('intern_a2'), l3 = await extraLead('intern_a3');
  await db.insert(sales).values([
    { internId: id.intern_a1!, leadId: l1.id, plan: '6m', points: 3, status: 'verified', verifiedBy: id.manager1!, verifiedAt: new Date() },
    { internId: id.intern_a2!, leadId: l2.id, plan: '1m', points: 1, status: 'pending', createdAt: hoursAgo(96) },
    { internId: id.intern_a3!, leadId: l3.id, plan: '1m', points: 1, status: 'rejected', verifiedBy: id.manager1!, verifiedAt: new Date() },
  ]);

  // reports today: a1 submitted, a2 draft, a3 none
  await db.insert(dailyReports).values([
    { internId: id.intern_a1!, day: today, status: 'submitted', msgs: 30, submittedAt: new Date() },
    { internId: id.intern_a2!, day: today, status: 'draft' },
  ]);

  // tasks for a1: claimed due today, in_progress due tomorrow, approved (ignored), submitted (review queue);
  // pool: no team (counts), team M1 (counts), team M2 (hidden)
  await mkTask('intern_a1', 'claimed', { dueAt: dhakaNoon(today) });
  await mkTask('intern_a1', 'in_progress', { dueAt: dhakaNoon(addDays(today, 1)) });
  await mkTask('intern_a1', 'approved', { dueAt: dhakaNoon(today) });
  await mkTask('intern_a1', 'submitted');
  await mkTask(null, 'open'); await mkTask(null, 'open', { teamId: teamM1 }); await mkTask(null, 'open', { teamId: teamM2 });

  server = createApp(db, { loginLimit: 1000 }).listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const n of ['manager1', 'manager2', 'hr1', 'intern_a1', 'intern_a3', 'intern_b1', 'cfo']) ck[n] = await loginAs(n);
});
after(() => { server?.close(); });

describe('pure helpers', () => {
  test('parseTargets falls back field by field', () => {
    assert.deepEqual(parseTargets(undefined), DEFAULT_MANAGER_TARGETS);
    assert.deepEqual(parseTargets({ msgsPerDay: 40, daysPerSale: 'x', salesPerMonth: -1 }), { msgsPerDay: 40, daysPerSale: 3, salesPerMonth: 12 });
    assert.equal(parseMsgTarget(25), 25);
    assert.equal(parseMsgTarget('30'), 30);
    assert.equal(parseMsgTarget(0), 30);
  });
  test('internFlags', () => {
    const t = DEFAULT_MANAGER_TARGETS;
    assert.deepEqual(internFlags({ msgsToday: 30, reportStatus: 'submitted', salesWindow: 1 }, t), []);
    assert.deepEqual(internFlags({ msgsToday: 29, reportStatus: 'hr_reviewed', salesWindow: 2 }, t), ['below_msgs']);
    assert.deepEqual(internFlags({ msgsToday: 40, reportStatus: 'manager_approved', salesWindow: 0 }, t), ['no_sale_3d']);
    for (const s of ['none', 'draft', 'returned'] as const) assert.deepEqual(internFlags({ msgsToday: 30, reportStatus: s, salesWindow: 1 }, t), ['no_report']);
    assert.deepEqual(internFlags({ msgsToday: 0, reportStatus: 'none', salesWindow: 0 }, t), ['below_msgs', 'no_sale_3d', 'no_report']);
  });
});

describe('internDashboard', () => {
  test('numbers equal the sources the other pages use', async () => {
    const d = await internDashboard(db, id.intern_a1!);
    const stats = await dayStats(db, id.intern_a1!, today);
    assert.deepEqual(d.today, { msgs: 30, target: 30 });
    assert.equal(d.today.msgs, stats.msgs);
    assert.equal(d.dot.today, stats.dotDelta);
    assert.equal(d.dot.today, 32); // 30 messaged (+1) + 2 replied (+1 each)
    assert.deepEqual(d.pipeline, await pipelineCounts(db, id.intern_a1!));
    assert.equal(d.pipeline.messaged, 28);
    assert.equal(d.pipeline.replied, 2);
    assert.equal(d.pipeline.sold, 1);
    assert.equal(d.dot.total, 28 + 2 * 2 + 5); // sum of the current dots of a1's leads
  });
  test('7-day sparkline: oldest first, zero filled', async () => {
    const { dot } = await internDashboard(db, id.intern_a1!);
    assert.equal(dot.week.length, 7);
    assert.deepEqual(dot.week.map((x) => x.day), Array.from({ length: 7 }, (_, k) => addDays(today, k - 6)));
    assert.equal(dot.week[6]!.delta, 32);
    assert.equal(dot.week[4]!.delta, 3);
    assert.equal(dot.week[0]!.delta, 0);
  });
  test('tasks: open pool (mine + no team), in progress, due today', async () => {
    const { tasks: t } = await internDashboard(db, id.intern_a1!);
    assert.deepEqual(t, { open: 2, inProgress: 2, dueToday: 1 });
    assert.deepEqual((await internDashboard(db, id.intern_b1!)).tasks, { open: 2, inProgress: 0, dueToday: 0 }); // M2 sees no-team + M2
  });
  test('report status, salary progress, chain', async () => {
    const d = await internDashboard(db, id.intern_a1!);
    assert.equal(d.reportToday.status, 'submitted');
    assert.equal((await internDashboard(db, id.intern_a2!)).reportToday.status, 'draft');
    assert.equal((await internDashboard(db, id.intern_a3!)).reportToday.status, 'none');
    assert.deepEqual(d.salary, { points: 3, target: 36, progressPct: 8 });
    assert.deepEqual(d.chain.map((c) => c.username).slice(0, 3), ['intern_a1', 'manager1', 'hr1']);
  });
  test('the daily_msg_target setting moves the ring', async () => {
    await db.insert(appSettings).values({ key: 'daily_msg_target', value: 20 });
    clearSettingsCache(db);
    assert.equal((await internDashboard(db, id.intern_a1!)).today.target, 20);
    await db.delete(appSettings).where(eq(appSettings.key, 'daily_msg_target'));
    clearSettingsCache(db);
    assert.equal((await internDashboard(db, id.intern_a1!)).today.target, 30);
  });
});

describe('managerDashboard', () => {
  test('lists only the manager\'s interns, with flags from a seeded day', async () => {
    const d = await managerDashboard(db, id.manager1!);
    assert.deepEqual(d.interns.map((i) => i.username), ['intern_a1', 'intern_a2', 'intern_a3']);
    const by = Object.fromEntries(d.interns.map((i) => [i.username, i]));
    // a1: 30 msgs, submitted report, sale today -> clean
    assert.deepEqual(by.intern_a1, { id: id.intern_a1, username: 'intern_a1', msgsToday: 30, target: 30, reportStatus: 'submitted', dotWeek: 35, sales3d: 1, salesMonth: 1, flags: [] });
    // a2: 2 msgs, draft report, only sale is 4 days old
    assert.equal(by.intern_a2!.msgsToday, 2);
    assert.equal(by.intern_a2!.sales3d, 0);
    assert.equal(by.intern_a2!.salesMonth, addDays(today, -4).slice(0, 7) === today.slice(0, 7) ? 1 : 0);
    assert.deepEqual(by.intern_a2!.flags, ['below_msgs', 'no_sale_3d', 'no_report']);
    // a3: nothing, rejected sale does not count
    assert.equal(by.intern_a3!.reportStatus, 'none');
    assert.equal(by.intern_a3!.sales3d, 0);
    assert.deepEqual(by.intern_a3!.flags, ['below_msgs', 'no_sale_3d', 'no_report']);
  });
  test('msgsToday equals dayStats for every intern', async () => {
    const d = await managerDashboard(db, id.manager1!);
    for (const i of d.interns) assert.equal(i.msgsToday, (await dayStats(db, i.id, today)).msgs, i.username);
  });
  test('pool card and review counters', async () => {
    const d = await managerDashboard(db, id.manager1!);
    assert.deepEqual(d.pool, { unassigned: 60, assignedUnworked: 5 }); // 100 - 32 - 5 - 3 ; a1 2 + a2 3
    assert.deepEqual(d.pending, { reports: 1, sales: 1, tasks: 1 });
  });
  test('manager_targets setting changes the flags', async () => {
    await db.insert(appSettings).values({ key: 'manager_targets', value: { msgsPerDay: 2, daysPerSale: 7, salesPerMonth: 12 } });
    clearSettingsCache(db);
    const d = await managerDashboard(db, id.manager1!);
    const a2 = d.interns.find((i) => i.username === 'intern_a2')!;
    assert.equal(a2.target, 2);
    assert.ok(!a2.flags.includes('below_msgs'));
    assert.ok(!a2.flags.includes('no_sale_3d')); // the 4-day-old sale is inside a 7-day window
    await db.delete(appSettings).where(eq(appSettings.key, 'manager_targets'));
    clearSettingsCache(db);
  });
  test('a manager without interns gets an empty dashboard, other manager is separate', async () => {
    const m2 = await managerDashboard(db, id.manager2!);
    assert.deepEqual(m2.interns.map((i) => i.username), ['intern_b1', 'intern_b2', 'intern_b3']);
    assert.equal(m2.interns[0]!.msgsToday, 1);
    assert.equal(m2.pending.reports, 0);
    const none = await managerDashboard(db, id.intern_a1!);
    assert.deepEqual(none.interns, []);
    assert.deepEqual(none.pending, { reports: 0, sales: 0, tasks: 0 });
  });
});

describe('API', () => {
  const get = async (who: string | null, path: string) => call(path, who ? ck[who] : undefined);
  test('401 without a session', async () => {
    assert.equal((await get(null, '/api/dashboard/intern')).status, 401);
    assert.equal((await get(null, '/api/dashboard/manager')).status, 401);
  });
  test('intern dashboard: interns only', async () => {
    const res = await get('intern_a1', '/api/dashboard/intern');
    assert.equal(res.status, 200);
    const body: any = await res.json();
    assert.deepEqual(body.today, { msgs: 30, target: 30 });
    for (const k of ['dot', 'pipeline', 'tasks', 'reportToday', 'salary', 'chain']) assert.ok(k in body, k);
    assert.equal((await get('manager1', '/api/dashboard/intern')).status, 403);
    assert.equal((await get('cfo', '/api/dashboard/intern')).status, 403);
  });
  test('manager dashboard: manager1 sees only his 3 interns, interns are refused', async () => {
    const m1: any = await (await get('manager1', '/api/dashboard/manager')).json();
    assert.deepEqual(m1.interns.map((i: any) => i.username), ['intern_a1', 'intern_a2', 'intern_a3']);
    const m2: any = await (await get('manager2', '/api/dashboard/manager')).json();
    assert.deepEqual(m2.interns.map((i: any) => i.username), ['intern_b1', 'intern_b2', 'intern_b3']);
    assert.equal((await get('intern_a1', '/api/dashboard/manager')).status, 403);
    assert.equal((await get('cfo', '/api/dashboard/manager')).status, 403);
  });
  test('ids from the client are ignored (no IDOR surface)', async () => {
    const body: any = await (await get('intern_a3', `/api/dashboard/intern?internId=${id.intern_a1}`)).json();
    assert.equal(body.today.msgs, 0);
    assert.equal(body.chain[0].username, 'intern_a3');
    const m: any = await (await get('manager2', `/api/dashboard/manager?managerId=${id.manager1}`)).json();
    assert.ok(m.interns.every((i: any) => i.username.startsWith('intern_b')));
  });
  test('HR sees the interns of both managers', async () => {
    const hr: any = await (await get('hr1', '/api/dashboard/manager')).json();
    assert.equal(hr.interns.length, 6);
  });
});
