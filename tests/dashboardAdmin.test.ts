import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { dailyReports, leadActivities, leads, payrollRuns, salaryEntries, sales, seasons, tasks, users } from '../db/schema';
import { seedDemo } from '../db/seed';
import { createApproval, decide, listApprovals } from '../db/queries/approvals';
import { buildAdminBlocks, type AnalyticsDeps } from '../db/queries/dashboardAdmin';
import { logPow } from '../db/queries/pow';
import { DomainError } from '../db/errors';
import { blocksFor } from '../shared/dashboardBlocks';
import { addDays, dhakaDay } from '../shared/time';
import { createApp } from '../server/app';

const db = drizzle(new PGlite(), { schema });
const PW = 'Nexta@123';
const id: Record<string, string> = {};
const ck: Record<string, string> = {};
const today = dhakaDay();
const yesterday = addDays(today, -1);
const actor = (u: string, role: string) => ({ id: id[u]!, role: role as never });
const deps: AnalyticsDeps = {
  revenue: async (_db, a) => ({ mrr: 12, target: 1000, month: a.month }),
  funnel: async (_db, a) => [{ stage: 'messaged', count: 5, from: a.from }],
};
const data = async (u: string, role: string, block: string) => {
  const res = await buildAdminBlocks(db, actor(u, role), deps, today);
  const b = res.blocks.find((x) => x.id === block);
  assert.ok(b, `${role} has block ${block}`);
  assert.equal(b.error, undefined, `${block}: ${b.error}`);
  return b.data as any;
};
let server: Server;
let base = '';
const get = (who: string | null) => fetch(`${base}/api/dashboard/admin`, { headers: who ? { cookie: ck[who]! } : {} });

before(async () => {
  await migrate(db, { migrationsFolder: new URL('../db/migrations', import.meta.url).pathname });
  await seedDemo(db);
  for (const u of await db.select({ id: users.id, username: users.username }).from(users)) id[u.username] = u.id;

  // reports for the last full day: 6 interns, 2 submitted + 1 manager_approved + 1 draft  -> 3 of 6 in (50%)
  const interns = ['intern_a1', 'intern_a2', 'intern_a3', 'intern_b1'];
  const status = ['submitted', 'submitted', 'manager_approved', 'draft'] as const;
  await db.insert(dailyReports).values(interns.map((n, i) => ({ internId: id[n]!, day: yesterday, status: status[i]! })));
  // sales + leads
  const L = await db.select({ id: leads.id }).from(leads).limit(4);
  await db.insert(sales).values([
    { internId: id.intern_a1!, leadId: L[0]!.id, plan: '1m', points: 1, status: 'pending' },
    { internId: id.intern_a2!, leadId: L[1]!.id, plan: '6m', points: 3, status: 'pending' },
    { internId: id.intern_a3!, leadId: L[2]!.id, plan: '1m', points: 1, status: 'verified' },
  ]);
  // red reasons (normalised) + a sold lead without a green review
  await db.insert(leadActivities).values([
    { leadId: L[0]!.id, internId: id.intern_a1!, toStatus: 'no_reply', redReason: 'No reply ' },
    { leadId: L[1]!.id, internId: id.intern_a2!, toStatus: 'no_reply', redReason: 'no reply' },
    { leadId: L[2]!.id, internId: id.intern_a3!, toStatus: 'spam', redReason: 'Spam account' },
    { leadId: L[3]!.id, internId: id.intern_b1!, toStatus: 'sold' },
  ]);
  // payroll: 2026-10 prepared (100), 2026-09 approved (100.50 + 49.50 - 10), 2026-08 paid
  const [pPrep, pAppr, pPaid] = await db.insert(payrollRuns).values([
    { period: '2026-10', status: 'prepared' }, { period: '2026-09', status: 'approved' }, { period: '2026-08', status: 'paid' },
  ]).returning();
  await db.insert(salaryEntries).values([
    { runId: pPrep!.id, userId: id.intern_a1!, period: '2026-10', kind: 'base', amount: '100.00' },
    { runId: pAppr!.id, userId: id.intern_a1!, period: '2026-09', kind: 'base', amount: '100.50' },
    { runId: pAppr!.id, userId: id.intern_a2!, period: '2026-09', kind: 'base', amount: '49.50' },
    { runId: pAppr!.id, userId: id.intern_a2!, period: '2026-09', kind: 'deduction', amount: '-10.00' },
    { runId: pPaid!.id, userId: id.intern_a1!, period: '2026-08', kind: 'base', amount: '77.00', status: 'paid' },
  ]);
  // season + hires, tasks
  const [s] = await db.insert(seasons).values({ name: 'S-test', isActive: true }).returning();
  await db.update(users).set({ seasonId: s!.id }).where(eq(users.id, id.intern_a1!));
  await db.update(users).set({ seasonId: s!.id }).where(eq(users.id, id.intern_a2!));
  await db.insert(tasks).values([{ title: 't1', status: 'submitted' }, { title: 't2', status: 'open' }, { title: 't3', status: 'in_progress' }]);
  // approvals: A (cmo campaign, left waiting for copresident), B (cmo campaign, waiting for cfo), C (cfo finance, waiting for president)
  await createApproval(db, actor('cmo', 'cmo'), { kind: 'campaign', title: 'A' });
  const b = await createApproval(db, actor('cmo', 'cmo'), { kind: 'campaign', title: 'B' });
  await decide(db, actor('copresident', 'co_president'), b.id, { decision: 'approved' });
  await decide(db, actor('president', 'president'), b.id, { decision: 'approved' });
  await createApproval(db, actor('cfo', 'cfo'), { kind: 'finance', title: 'C' });
  // POW: cm1 has 2 of 3 posts today
  await logPow(db, actor('cm1', 'cm'), { kind: 'post', title: 'p1' }, today);
  await logPow(db, actor('cm1', 'cm'), { kind: 'post', title: 'p2' }, today);
  await logPow(db, actor('cm1', 'cm'), { kind: 'engagement', title: 'e1', units: 4 }, today);
});

describe('blocks per role (query layer)', () => {
  test('each role gets exactly its blocks, in order', async () => {
    for (const [u, role] of [['ceo', 'ceo'], ['president', 'president'], ['copresident', 'co_president'], ['cfo', 'cfo'], ['cro', 'cro'], ['cmo', 'cmo'], ['cto', 'cto']] as const) {
      const res = await buildAdminBlocks(db, actor(u, role), deps, today);
      assert.equal(res.role, role);
      assert.deepEqual(res.blocks.map((b) => b.id), blocksFor(role), role);
      assert.ok(res.blocks.every((b) => !b.error && b.title), `${role}: no block errors`);
    }
  });
  test('roles without a dashboard -> 403', async () => {
    await assert.rejects(() => buildAdminBlocks(db, actor('hr1', 'hr'), deps, today), (e) => e instanceof DomainError && e.status === 403);
    await assert.rejects(() => buildAdminBlocks(db, actor('cm1', 'cm'), deps, today), (e) => e instanceof DomainError && e.status === 403);
  });
  test('a failing block does not break the others', async () => {
    const bad: AnalyticsDeps = { revenue: async () => { throw new Error('boom'); }, funnel: deps.funnel };
    const res = await buildAdminBlocks(db, actor('ceo', 'ceo'), bad, today);
    assert.equal(res.blocks.find((b) => b.id === 'revenue')!.error, 'Could not load this block');
    assert.equal(res.blocks.find((b) => b.id === 'revenue')!.data, null);
    assert.equal(res.blocks.find((b) => b.id === 'payroll_status')!.error, undefined);
  });
});

describe('numbers', () => {
  test('revenue / funnel are the S23 results, untouched', async () => {
    assert.deepEqual((await data('ceo', 'ceo', 'revenue')).revenue, { mrr: 12, target: 1000, month: today.slice(0, 7) });
    assert.deepEqual((await data('cro', 'cro', 'funnel')).funnel, [{ stage: 'messaged', count: 5, from: `${today.slice(0, 7)}-01` }]);
  });
  test('report compliance: last full day, drafts do not count', async () => {
    assert.deepEqual(await data('ceo', 'ceo', 'report_compliance'), { day: yesterday, expected: 6, submitted: 3, pct: 50 });
    const m = await data('copresident', 'co_president', 'missing_reports');
    assert.equal(m.count, 3);
    assert.deepEqual(m.items.map((i: any) => i.username), ['intern_b1', 'intern_b2', 'intern_b3']); // b1 only has a draft
  });
  test('final review / queue / pending sales', async () => {
    assert.deepEqual(await data('president', 'president', 'reports_final_review'), { count: 1, oldestDay: yesterday });
    assert.deepEqual(await data('copresident', 'co_president', 'review_queue'), { reportsAwaitingManager: 2, reportsAwaitingHr: 1, tasksAwaitingReview: 1 });
    assert.deepEqual(await data('president', 'president', 'pending_sales'), { count: 2, points: 4 });
  });
  test('red-dot reasons are normalised; green cases to review', async () => {
    const r = await data('copresident', 'co_president', 'red_dot_reasons');
    assert.deepEqual(r.items, [{ reason: 'no reply', count: 2 }, { reason: 'spam account', count: 1 }]);
    assert.deepEqual(await data('copresident', 'co_president', 'green_cases'), { toReview: 1, soldTotal: 1, from: addDays(today, -29), to: today });
  });
  test('payroll blocks', async () => {
    const st = await data('ceo', 'ceo', 'payroll_status');
    assert.deepEqual([st.run.period, st.run.status, st.run.total], ['2026-10', 'prepared', '100.00']);
    const pa = await data('president', 'president', 'payroll_to_approve');
    assert.deepEqual(pa.runs.map((r: any) => [r.period, r.total]), [['2026-10', '100.00']]);
    const cf = await data('cfo', 'cfo', 'payroll_runs');
    assert.deepEqual(cf.byStatus, { draft: 0, prepared: 1, approved: 1, paid: 1 });
    assert.deepEqual(cf.runs.map((r: any) => r.period), ['2026-10', '2026-09', '2026-08']);
    const un = await data('cfo', 'cfo', 'unpaid_total');
    assert.equal(un.total, '140.00'); assert.deepEqual(un.runs.map((r: any) => r.period), ['2026-09']);
  });
  test('approvals blocks equal the Approvals page queries', async () => {
    const wait = await data('ceo', 'ceo', 'approvals_waiting');
    assert.equal(wait.total, 3);
    const same = await listApprovals(db, actor('ceo', 'ceo'), { scope: 'all', status: 'pending', page: 1, pageSize: 5 });
    assert.deepEqual(wait, same);
    const cfoInbox = await data('cfo', 'cfo', 'approvals_inbox');
    assert.deepEqual(cfoInbox.items.map((a: any) => a.title), ['B']); // C is cfo's own request, A waits for copresident
    assert.deepEqual((await data('president', 'president', 'approvals_inbox')).items.map((a: any) => a.title), ['C']);
    assert.equal((await data('cmo', 'cmo', 'my_requests')).total, 2);
  });
  test('POW blocks: cm1 2/3 posts -> 1 below expectation; social totals', async () => {
    assert.deepEqual(await data('ceo', 'ceo', 'pow_variance_count'), { count: 1 });
    const l = await data('president', 'president', 'pow_variance_list');
    assert.deepEqual(l.items.map((i: any) => [i.username, i.kind, i.actual, i.expected]), [['cm1', 'post', 2, 3]]);
    const s = await data('cmo', 'cmo', 'social_pow');
    assert.deepEqual([s.posts, s.engagement], [2, 4]);
  });
  test('season + overview', async () => {
    const h = await data('cro', 'cro', 'season_hires');
    assert.deepEqual([h.season.name, h.hires], ['S-test', 2]);
    assert.equal((await data('cro', 'cro', 'season_board')).season.name, 'S-test');
    const o = await data('cto', 'cto', 'overview');
    assert.deepEqual(o.tasks, { open: 1, inProgress: 1, submitted: 1 });
    assert.equal(o.users.interns, 6); assert.equal(o.reportsToday, 0);
  });
});

describe('HTTP', () => {
  before(async () => {
    server = createApp(db, { loginLimit: 1000 }).listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    for (const n of ['ceo', 'cfo', 'hr1', 'cm1', 'intern_a1', 'cto']) {
      const res = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: n, password: PW }) });
      assert.equal(res.status, 200, n);
      ck[n] = (res.headers.get('set-cookie') ?? '').split(';')[0]!;
    }
  });
  after(() => { server?.close(); });
  test('GET /api/dashboard/admin returns only the caller\'s block ids', async () => {
    for (const [who, role] of [['ceo', 'ceo'], ['cfo', 'cfo'], ['cto', 'cto']] as const) {
      const res = await get(who);
      assert.equal(res.status, 200, who);
      const body = (await res.json()) as { role: string; blocks: { id: string }[] };
      assert.equal(body.role, role);
      assert.deepEqual(body.blocks.map((b) => b.id), blocksFor(role));
    }
  });
  test('hr1 (has analytics:read, not admin group), cm1, intern -> 403; anonymous -> 401', async () => {
    for (const who of ['hr1', 'cm1', 'intern_a1']) assert.equal((await get(who)).status, 403, who);
    assert.equal((await get(null)).status, 401);
  });
});
