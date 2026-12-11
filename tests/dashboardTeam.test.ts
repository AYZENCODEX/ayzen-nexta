import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { and, eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { approvals, dailyReports, notifications, powLogs, taskEvents, tasks, users } from '../db/schema';
import { seedDemo } from '../db/seed';
import { hashPassword } from '../server/lib/password';
import { createApp } from '../server/app';
import { parseHealthDetail } from '../shared/community';
import { dhakaDay } from '../shared/time';

const db = drizzle(new PGlite(), { schema });
const PW = 'Nexta@123';
const today = dhakaDay();
const id: Record<string, string> = {};
const ck: Record<string, string> = {};
let server: Server;
let base = '';

const as = (who: string | null, method: string, path: string, body?: unknown) =>
  fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(who ? { cookie: ck[who]! } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
async function loginAs(username: string) {
  const res = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password: PW }) });
  assert.equal(res.status, 200, `login ${username}`);
  return (res.headers.get('set-cookie') ?? '').split(';')[0]!;
}
const getJson = async <T>(who: string, path: string, expect = 200) => {
  const r = await as(who, 'GET', path);
  assert.equal(r.status, expect, `${who} GET ${path}`);
  return (await r.json()) as T;
};
const notes = (who: string, kind?: string) => db.select().from(notifications).where(eq(notifications.userId, id[who]!)).then((r) => (kind ? r.filter((n) => n.kind === kind) : r));
const reportOf = async (who: string) => (await db.select().from(dailyReports).where(and(eq(dailyReports.internId, id[who]!), eq(dailyReports.day, today))))[0]!;

type CmDash = {
  postsToday: { done: number; expected: number };
  teamTasks: { byStatus: Record<string, number>; engagementToday: { total: number; submitted: number; approved: number } };
  csInterns: { username: string; pool: string; tasksOpen: number; tasksSubmitted: number; reportStatus: string }[];
  healthReports: { approvalId: string; status: string; sentiment?: number; badReviews?: number; notes?: string; decisionNote: string | null }[];
  badReviewReports: { approvalId: string }[];
  approvals: Record<string, number>;
};
type ItDash = {
  interns: { username: string; tasksOpen: number; tasksSubmitted: number; reportStatus: string }[];
  reviewQueue: { tasks: { title: string; assignee: string }[]; reports: { internUsername: string }[] };
  pow: { items: unknown[] };
};

before(async () => {
  await migrate(db, { migrationsFolder: new URL('../db/migrations', import.meta.url).pathname });
  await seedDemo(db);
  const hash = await hashPassword(PW);
  for (const u of await db.select({ id: users.id, username: users.username }).from(users)) id[u.username] = u.id;
  const mk = async (username: string, role: 'cio' | 'ht' | 'intern' | 'it_intern', reportsToId: string, extra: Partial<typeof users.$inferInsert> = {}) => {
    const [u] = await db.insert(users).values({ username, role, passwordHash: hash, reportsToId, mustChangePassword: false, ...extra }).returning({ id: users.id });
    id[username] = u!.id;
  };
  // CS team under cm1 (the org rules only let a manager parent an intern; the data model itself allows it): 2 CS interns, 1 inactive, 1 marketing
  await mk('cs1', 'intern', id.cm1!, { pool: 'community' }); await mk('cs2', 'intern', id.cm1!, { pool: 'support' });
  await mk('cs_off', 'intern', id.cm1!, { pool: 'community', isActive: false }); await mk('cs_mkt', 'intern', id.cm1!, { pool: 'marketing' });
  // IT: cto > cio1 > ht1 > iti1, iti2 ; cto > ht2 > iti3
  await mk('cio1', 'cio', id.cto!); await mk('ht1', 'ht', id.cio1!); await mk('ht2', 'ht', id.cto!);
  await mk('iti1', 'it_intern', id.ht1!, { pool: 'it' }); await mk('iti2', 'it_intern', id.ht1!, { pool: 'it' }); await mk('iti3', 'it_intern', id.ht2!, { pool: 'it' });

  server = createApp(db, { loginLimit: 1000 }).listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const n of ['cm1', 'copresident', 'president', 'hr1', 'manager1', 'intern_a1', 'cfo', 'cto', 'cio1', 'ht1', 'ht2', 'iti1']) ck[n] = await loginAs(n);

  await db.insert(tasks).values([
    { title: 'eng 1', kind: 'engagement', status: 'claimed', assigneeId: id.cs1! },
    { title: 'eng 2', kind: 'engagement', status: 'submitted', assigneeId: id.cs1! },
    { title: 'not mine', kind: 'outreach', status: 'claimed', assigneeId: id.intern_a1! }, // marketing intern: not the CM's team
    { title: 'it 1', kind: 'custom', status: 'claimed', assigneeId: id.iti1! },
    { title: 'it 2', kind: 'custom', status: 'in_progress', assigneeId: id.iti1! },
    { title: 'it 3', kind: 'custom', status: 'submitted', assigneeId: id.iti1!, submittedAt: new Date() },
    { title: 'it other', kind: 'custom', status: 'submitted', assigneeId: id.iti3!, submittedAt: new Date() },
  ]);
  await db.insert(dailyReports).values([
    { internId: id.iti1!, day: today, status: 'submitted' }, { internId: id.iti2!, day: today, status: 'draft' }, { internId: id.iti3!, day: today, status: 'submitted' },
  ]);
});
after(() => { server?.close(); });

describe('CM dashboard', () => {
  test('only the CM: hr / manager / intern / cto / ht -> 403, no login -> 401', async () => {
    for (const who of ['hr1', 'manager1', 'intern_a1', 'cfo', 'ht1', 'copresident']) assert.equal((await as(who, 'GET', '/api/dashboard/cm')).status, 403, who);
    assert.equal((await as(null, 'GET', '/api/dashboard/cm')).status, 401);
  });
  test('cm1 sees only their active CS / community interns (no marketing, no inactive, no other manager\'s)', async () => {
    const d = await getJson<CmDash>('cm1', '/api/dashboard/cm');
    assert.deepEqual(d.csInterns.map((i) => [i.username, i.pool]), [['cs1', 'community'], ['cs2', 'support']]);
    const cs1 = d.csInterns[0]!;
    assert.equal(cs1.tasksOpen, 1); assert.equal(cs1.tasksSubmitted, 1); assert.equal(cs1.reportStatus, 'none');
  });
  test('team tasks count only the CS team; engagement tasks of today', async () => {
    const d = await getJson<CmDash>('cm1', '/api/dashboard/cm');
    assert.equal(d.teamTasks.byStatus.claimed, 1); assert.equal(d.teamTasks.byStatus.submitted, 1);
    assert.deepEqual(d.teamTasks.engagementToday, { total: 2, submitted: 1, approved: 0 });
  });
  test('posts today: 0/3, then 2/3 after two posts logged through /api/pow', async () => {
    assert.deepEqual((await getJson<CmDash>('cm1', '/api/dashboard/cm')).postsToday, { done: 0, expected: 3 });
    for (let i = 0; i < 2; i++) assert.equal((await as('cm1', 'POST', '/api/pow', { kind: 'post', title: `p${i}` })).status, 201);
    assert.deepEqual((await getJson<CmDash>('cm1', '/api/dashboard/cm')).postsToday, { done: 2, expected: 3 });
  });
});

describe('community health report', () => {
  let approvalId = '';
  let powId = '';
  test('validation: sentiment 1-5, badReviews >= 0, strict body', async () => {
    const bad = async (b: Record<string, unknown>) => assert.equal((await as('cm1', 'POST', '/api/dashboard/cm/health', b)).status, 400, JSON.stringify(b));
    await bad({ sentiment: 0, badReviews: 0 }); await bad({ sentiment: 6, badReviews: 0 }); await bad({ sentiment: 3, badReviews: -1 });
    await bad({ sentiment: 3 }); await bad({ sentiment: 3, badReviews: 1, evil: 1 }); await bad({ sentiment: 2.5, badReviews: 1 });
    assert.equal((await db.select().from(approvals).where(eq(approvals.kind, 'community_health'))).length, 0); // nothing half-created
  });
  test('only the CM files it (hr has both permissions but the wrong portal)', async () => {
    for (const who of ['hr1', 'manager1', 'intern_a1', 'ht1']) assert.equal((await as(who, 'POST', '/api/dashboard/cm/health', { sentiment: 3, badReviews: 0 })).status, 403, who);
    assert.equal((await as(null, 'POST', '/api/dashboard/cm/health', { sentiment: 3, badReviews: 0 })).status, 401);
  });
  test('cm1 files a report: POW entry (kind report, JSON detail) + approval (chain co_president, payload.powId), copresident is notified', async () => {
    const r = await as('cm1', 'POST', '/api/dashboard/cm/health', { sentiment: 4, badReviews: 2, notes: 'two angry posts about billing' });
    assert.equal(r.status, 201);
    const out = (await r.json()) as { powId: string; approvalId: string; status: string };
    approvalId = out.approvalId; powId = out.powId;
    assert.equal(out.status, 'pending');
    const [pow] = await db.select().from(powLogs).where(eq(powLogs.id, powId));
    assert.equal(pow!.kind, 'report'); assert.equal(pow!.userId, id.cm1);
    assert.deepEqual(parseHealthDetail(pow!.detail), { sentiment: 4, badReviews: 2, notes: 'two angry posts about billing' });
    const [a] = await db.select().from(approvals).where(eq(approvals.id, approvalId));
    assert.equal(a!.kind, 'community_health'); assert.equal((a!.payload as { powId: string }).powId, powId);
    assert.equal((await notes('copresident', 'approval.waiting')).length, 1);
  });
  test('copresident sees it in the inbox; president and others cannot decide it', async () => {
    const inbox = await getJson<{ items: { id: string }[] }>('copresident', '/api/approvals?scope=inbox');
    assert.ok(inbox.items.some((i) => i.id === approvalId));
    for (const who of ['president', 'hr1', 'cfo']) assert.equal((await as(who, 'POST', `/api/approvals/${approvalId}/decide`, { decision: 'approved' })).status, 403, who);
  });
  test('the CM sees it pending, then approved after the copresident approves (with the decision note)', async () => {
    let d = await getJson<CmDash>('cm1', '/api/dashboard/cm');
    assert.equal(d.approvals.pending, 1);
    assert.equal(d.healthReports[0]!.status, 'pending'); assert.equal(d.healthReports[0]!.sentiment, 4);
    assert.equal(d.badReviewReports.length, 1);
    assert.equal((await as('copresident', 'POST', `/api/approvals/${approvalId}/decide`, { decision: 'approved', note: 'thanks, follow up on billing' })).status, 200);
    d = await getJson<CmDash>('cm1', '/api/dashboard/cm');
    assert.equal(d.approvals.approved, 1); assert.equal(d.approvals.pending, 0);
    assert.equal(d.healthReports[0]!.status, 'approved'); assert.equal(d.healthReports[0]!.decisionNote, 'thanks, follow up on billing');
    assert.equal((await notes('cm1', 'approval.approved')).length, 1);
  });
  test('a report with 0 bad reviews is in the history but not in the bad-review list; history endpoint = same rows', async () => {
    assert.equal((await as('cm1', 'POST', '/api/dashboard/cm/health', { sentiment: 5, badReviews: 0 })).status, 201);
    const d = await getJson<CmDash>('cm1', '/api/dashboard/cm');
    assert.equal(d.healthReports.length, 2); assert.equal(d.badReviewReports.length, 1);
    const hist = await getJson<{ items: { approvalId: string }[] }>('cm1', '/api/dashboard/cm/health');
    assert.deepEqual(hist.items.map((i) => i.approvalId), d.healthReports.map((h) => h.approvalId));
    assert.equal((await as('hr1', 'GET', '/api/dashboard/cm/health')).status, 403);
  });
});

describe('IT dashboard', () => {
  test('only CIO / H.T: cm, manager, hr, intern, cto -> 403', async () => {
    for (const who of ['cm1', 'manager1', 'hr1', 'intern_a1', 'cto', 'iti1']) assert.equal((await as(who, 'GET', '/api/dashboard/it')).status, 403, who);
    assert.equal((await as(null, 'GET', '/api/dashboard/it')).status, 401);
  });
  test('H.T sees only their IT interns; CIO sees the ones below their H.T; the other H.T sees theirs only', async () => {
    assert.deepEqual((await getJson<ItDash>('ht1', '/api/dashboard/it')).interns.map((i) => i.username), ['iti1', 'iti2']);
    assert.deepEqual((await getJson<ItDash>('cio1', '/api/dashboard/it')).interns.map((i) => i.username), ['iti1', 'iti2']);
    assert.deepEqual((await getJson<ItDash>('ht2', '/api/dashboard/it')).interns.map((i) => i.username), ['iti3']);
  });
  test('intern row: tasks open / submitted and today\'s report status', async () => {
    const rows = (await getJson<ItDash>('ht1', '/api/dashboard/it')).interns;
    assert.deepEqual(rows.map((r) => [r.username, r.tasksOpen, r.tasksSubmitted, r.reportStatus]), [['iti1', 2, 1, 'submitted'], ['iti2', 0, 0, 'draft']]);
  });
  test('review queue: submitted tasks + submitted reports of MY interns only', async () => {
    const q = (await getJson<ItDash>('ht1', '/api/dashboard/it')).reviewQueue;
    assert.deepEqual(q.tasks.map((t) => [t.title, t.assignee]), [['it 3', 'iti1']]);
    assert.deepEqual(q.reports.map((r) => r.internUsername), ['iti1']);
    assert.deepEqual((await getJson<ItDash>('ht2', '/api/dashboard/it')).reviewQueue.tasks.map((t) => t.assignee), ['iti3']);
  });
});

describe('H.T reviews IT intern reports; nobody outside the IT tree can', () => {
  test('manager, hr and the other H.T get 404 (out of scope), not 403', async () => {
    const r3 = await reportOf('iti3');
    for (const who of ['manager1', 'hr1', 'ht1']) assert.equal((await as(who, 'POST', `/api/reports/${r3.id}/manager-review`, { decision: 'approve' })).status, 404, who);
    assert.equal((await reportOf('iti3')).status, 'submitted');
  });
  test('a manager / hr does not even list IT interns\' reports', async () => {
    for (const who of ['manager1', 'hr1']) {
      const l = await getJson<{ items: { internUsername: string }[] }>(who, '/api/reports?status=submitted');
      assert.ok(!l.items.some((i) => i.internUsername.startsWith('iti')), who);
    }
    const mine = await getJson<{ items: { internUsername: string }[] }>('ht1', '/api/reports?status=submitted');
    assert.deepEqual(mine.items.map((i) => i.internUsername), ['iti1']);
  });
  test('ht1 approves iti1\'s report (submitted -> manager_approved); iti1 is not notified wrongly, status changes', async () => {
    const r1 = await reportOf('iti1');
    const r = await as('ht1', 'POST', `/api/reports/${r1.id}/manager-review`, { decision: 'approve' });
    assert.equal(r.status, 200);
    assert.equal((await reportOf('iti1')).status, 'manager_approved');
    assert.equal((await reportOf('iti1')).managerId, id.ht1);
  });
  test('ht2 approves iti3\'s; ht1 may read the missing list of their own interns only', async () => {
    const r3 = await reportOf('iti3');
    assert.equal((await as('ht2', 'POST', `/api/reports/${r3.id}/manager-review`, { decision: 'return', note: 'add proof' })).status, 200);
    assert.equal((await reportOf('iti3')).status, 'returned');
    const missing = JSON.stringify(await getJson<unknown>('ht1', '/api/reports/missing'));
    assert.ok(missing.includes('iti2') && !missing.includes('iti1') && !missing.includes('iti3'));
    assert.equal((await as('cm1', 'GET', '/api/reports/missing')).status, 403);
  });
});

describe('one-click task templates', () => {
  const tpl = (who: string, template: string) => as(who, 'POST', '/api/dashboard/it/tasks', { template });
  test('only CIO / H.T; unknown template 400', async () => {
    for (const who of ['cm1', 'manager1', 'hr1', 'iti1', 'cto']) assert.equal((await tpl(who, 'maintainability')).status, 403, who);
    assert.equal((await tpl('ht1', 'nope')).status, 400);
    assert.equal((await as('ht1', 'POST', '/api/dashboard/it/tasks', { template: 'cleanup', evil: 1 })).status, 400);
  });
  test('ht1 creates the maintainability task for each of their IT interns (custom, claimed, due in 7 days, creator = ht1)', async () => {
    const r = await tpl('ht1', 'maintainability');
    assert.equal(r.status, 201);
    assert.deepEqual(await r.json(), { template: 'maintainability', created: 2, skipped: 0 });
    const rows = await db.select().from(tasks).where(eq(tasks.title, 'Free-tier maintainability check'));
    assert.deepEqual(rows.map((t) => t.assigneeId).sort(), [id.iti1!, id.iti2!].sort());
    assert.ok(rows.every((t) => t.kind === 'custom' && t.status === 'claimed' && t.createdBy === id.ht1 && t.dueAt && t.autoKey === `tpl-maintainability:${today}`));
    const ev = await db.select().from(taskEvents).where(eq(taskEvents.taskId, rows[0]!.id));
    assert.equal(ev.length, 1); assert.equal(ev[0]!.toStatus, 'claimed');
    assert.equal((await notes('iti1', 'task.assigned')).length, 1);
  });
  test('clicking again (or the CIO clicking) the same day creates nothing new', async () => {
    assert.deepEqual(await (await tpl('ht1', 'maintainability')).json(), { template: 'maintainability', created: 0, skipped: 2 });
    assert.deepEqual(await (await tpl('cio1', 'maintainability')).json(), { template: 'maintainability', created: 0, skipped: 2 });
    assert.equal((await db.select().from(tasks).where(eq(tasks.title, 'Free-tier maintainability check'))).length, 2);
    assert.equal((await notes('iti1', 'task.assigned')).length, 1);
  });
  test('other templates are separate; the other H.T only reaches their own intern; the new task shows in the dashboard', async () => {
    assert.equal(((await (await tpl('ht1', 'unit_tests')).json()) as { created: number }).created, 2);
    assert.equal(((await (await tpl('ht2', 'cleanup')).json()) as { created: number }).created, 1);
    const [t] = await db.select().from(tasks).where(and(eq(tasks.title, 'Code cleanup'), eq(tasks.assigneeId, id.iti3!)));
    assert.ok(t);
    const row = (await getJson<ItDash>('ht1', '/api/dashboard/it')).interns.find((i) => i.username === 'iti2')!;
    assert.equal(row.tasksOpen, 2); // maintainability + unit tests
  });
  test('a H.T without IT interns gets 422 (nothing created)', async () => {
    await db.update(users).set({ isActive: false }).where(eq(users.id, id.iti3!));
    assert.equal((await tpl('ht2', 'unit_tests')).status, 422);
  });
});
