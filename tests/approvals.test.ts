import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { approvals, approvalSteps, auditLog, notifications, users } from '../db/schema';
import { seedDemo } from '../db/seed';
import { createApproval, decide } from '../db/queries/approvals';
import { DomainError } from '../db/errors';
import { createApp } from '../server/app';

const db = drizzle(new PGlite(), { schema });
const PW = 'Nexta@123';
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
const mk = async (who: string, kind = 'campaign', extra: Record<string, unknown> = {}) => {
  const r = await as(who, 'POST', '/api/approvals', { kind, title: `${kind} by ${who}`, ...extra });
  assert.equal(r.status, 201);
  return (await r.json()) as { id: string; status: string; currentStep: number; steps: { stepNo: number; role: string; decision: string | null }[] };
};
const decideAs = (who: string, aid: string, decision: 'approved' | 'rejected', note?: string) => as(who, 'POST', `/api/approvals/${aid}/decide`, { decision, ...(note !== undefined ? { note } : {}) });
const notes = (who: string, kind?: string) => db.select().from(notifications).where(eq(notifications.userId, id[who]!)).then((r) => (kind ? r.filter((n) => n.kind === kind) : r));

before(async () => {
  await migrate(db, { migrationsFolder: new URL('../db/migrations', import.meta.url).pathname });
  await seedDemo(db);
  for (const u of await db.select({ id: users.id, username: users.username }).from(users)) id[u.username] = u.id;
  server = createApp(db, { loginLimit: 1000 }).listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const n of ['cmo', 'copresident', 'president', 'cfo', 'hr1', 'ceo', 'cro', 'intern_a1']) ck[n] = await loginAs(n);
});
after(() => { server?.close(); });

describe('campaign chain', () => {
  let aid = '';
  test('cmo creates a campaign: 3 steps, step 1 pending, copresident notified (cmo is not)', async () => {
    const a = await mk('cmo', 'campaign', { body: 'Eid push', payload: { budget: 5000 } });
    aid = a.id;
    assert.equal(a.status, 'pending'); assert.equal(a.currentStep, 1);
    assert.deepEqual(a.steps.map((s) => s.role), ['co_president', 'president', 'cfo']);
    assert.equal((await notes('copresident', 'approval.waiting')).length, 1);
    assert.equal((await notes('cmo', 'approval.waiting')).length, 0);
  });
  test('hr1 deciding a campaign step -> 403, nothing changes', async () => {
    assert.equal((await decideAs('hr1', aid, 'approved')).status, 403);
    assert.equal((await decideAs('president', aid, 'approved')).status, 403); // right role, wrong step (step 1 is co_president)
    const [row] = await db.select().from(approvals).where(eq(approvals.id, aid));
    assert.equal(row!.currentStep, 1);
  });
  test('copresident -> president -> cfo approve: status approved, requester told at every step', async () => {
    assert.equal((await decideAs('copresident', aid, 'approved')).status, 200);
    assert.equal((await notes('president', 'approval.waiting')).length, 1);
    assert.equal((await decideAs('president', aid, 'approved', 'ok')).status, 200);
    assert.equal((await notes('cfo', 'approval.waiting')).length, 1);
    const last = await decideAs('cfo', aid, 'approved');
    assert.equal(last.status, 200);
    assert.equal(((await last.json()) as { status: string }).status, 'approved');
    assert.equal((await notes('cmo', 'approval.step_approved')).length, 2);
    assert.equal((await notes('cmo', 'approval.approved')).length, 1);
  });
  test('double decision after it is finished -> 409; cancel after finished -> 409', async () => {
    assert.equal((await decideAs('cfo', aid, 'approved')).status, 409);
    assert.equal((await as('cmo', 'POST', `/api/approvals/${aid}/cancel`)).status, 409);
  });
  test('decisions are audited', async () => {
    const actions = (await db.select({ a: auditLog.action }).from(auditLog)).map((r) => r.a);
    assert.ok(actions.includes('approval.create') && actions.includes('approval.decide'));
  });
});

describe('reject, cancel, races', () => {
  test('reject at step 2 needs a note, ends the flow, notifies cmo with the note', async () => {
    const a = await mk('cmo');
    await decideAs('copresident', a.id, 'approved');
    assert.equal((await decideAs('president', a.id, 'rejected')).status, 422);
    assert.equal((await decideAs('president', a.id, 'rejected', '   ')).status, 422);
    assert.equal((await decideAs('president', a.id, 'rejected', 'too expensive')).status, 200);
    const [row] = await db.select().from(approvals).where(eq(approvals.id, a.id));
    assert.equal(row!.status, 'rejected');
    const steps = await db.select().from(approvalSteps).where(eq(approvalSteps.approvalId, a.id));
    assert.equal(steps.find((s) => s.stepNo === 3)!.decision, null);
    const [n] = (await notes('cmo', 'approval.rejected')).filter((x) => x.body === 'too expensive');
    assert.ok(n);
    assert.equal((await decideAs('cfo', a.id, 'approved')).status, 409); // flow is over
  });
  test('requester cancels while pending; others cannot; nobody can decide afterwards', async () => {
    const a = await mk('cmo', 'finance');
    assert.equal((await as('cfo', 'POST', `/api/approvals/${a.id}/cancel`)).status, 403);
    const r = await as('cmo', 'POST', `/api/approvals/${a.id}/cancel`);
    assert.equal(r.status, 200);
    assert.equal(((await r.json()) as { status: string }).status, 'cancelled');
    assert.equal((await decideAs('president', a.id, 'approved')).status, 409);
  });
  test('nobody decides their own request (co_president creates a campaign -> step 1 is their own role)', async () => {
    const a = await mk('copresident');
    assert.equal((await decideAs('copresident', a.id, 'approved')).status, 403);
    assert.equal((await as('copresident', 'POST', `/api/approvals/${a.id}/cancel`)).status, 200); // way out
  });
  test('two simultaneous decisions on one step: exactly one wins', async () => {
    const a = await mk('cmo', 'finance');
    const results = await Promise.allSettled([decide(db, { id: id.president!, role: 'president' }, a.id, { decision: 'approved' }), decide(db, { id: id.president!, role: 'president' }, a.id, { decision: 'approved' })]);
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
    const lost = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    assert.ok(lost.reason instanceof DomainError && lost.reason.status === 409);
  });
});

describe('create + read rules', () => {
  test('create: perm approval:create, kind and fields validated', async () => {
    assert.equal((await as('president', 'POST', '/api/approvals', { kind: 'custom', title: 'x' })).status, 403); // president lacks approval:create
    assert.equal((await as('intern_a1', 'POST', '/api/approvals', { kind: 'custom', title: 'x' })).status, 403);
    assert.equal((await as(null, 'POST', '/api/approvals', { kind: 'custom', title: 'x' })).status, 401);
    assert.equal((await as('cmo', 'POST', '/api/approvals', { kind: 'toString', title: 'x' })).status, 400);
    assert.equal((await as('cmo', 'POST', '/api/approvals', { kind: 'custom', title: '  ' })).status, 400);
    assert.equal((await as('cmo', 'POST', '/api/approvals', { kind: 'custom', title: 'x', evil: 1 })).status, 400);
    assert.equal((await as('cmo', 'POST', '/api/approvals', { kind: 'campaign', title: 'x', payload: { budget: -5 } })).status, 422);
  });
  test('inbox = pending and my role is the CURRENT step; mine = I asked; all needs approval:read_all', async () => {
    const a = await mk('cro', 'campaign');
    const inbox = async (who: string) => ((await (await as(who, 'GET', '/api/approvals?scope=inbox')).json()) as { items: { id: string }[] }).items.map((i) => i.id);
    assert.ok((await inbox('copresident')).includes(a.id));
    assert.ok(!(await inbox('president')).includes(a.id)); // step 2 not reached yet
    assert.ok(!(await inbox('cro')).includes(a.id));
    await decideAs('copresident', a.id, 'approved');
    assert.ok(!(await inbox('copresident')).includes(a.id));
    assert.ok((await inbox('president')).includes(a.id));
    const mine = (await (await as('cro', 'GET', '/api/approvals?scope=mine')).json()) as { items: { id: string; currentRole: string; totalSteps: number }[]; total: number };
    assert.ok(mine.items.some((i) => i.id === a.id && i.currentRole === 'president' && i.totalSteps === 3));
    assert.equal((await as('cmo', 'GET', '/api/approvals?scope=all')).status, 403);
    assert.equal((await as('ceo', 'GET', '/api/approvals?scope=all')).status, 200);
    assert.equal((await as('ceo', 'GET', '/api/approvals?scope=all&pageSize=500')).status, 400);
    assert.equal((await as(null, 'GET', '/api/approvals')).status, 401);
  });
  test('detail: requester, a role in the chain and read_all see it; everyone else 404; unknown 404; bad id 400', async () => {
    const a = await mk('cmo', 'finance');
    for (const who of ['cmo', 'president', 'ceo']) assert.equal((await as(who, 'GET', `/api/approvals/${a.id}`)).status, 200, who);
    for (const who of ['hr1', 'cro', 'intern_a1']) assert.equal((await as(who, 'GET', `/api/approvals/${a.id}`)).status, 404, who);
    assert.equal((await as('ceo', 'GET', '/api/approvals/00000000-0000-4000-8000-000000000000')).status, 404);
    assert.equal((await as('ceo', 'GET', '/api/approvals/nope')).status, 400);
    const body = (await (await as('cmo', 'GET', `/api/approvals/${a.id}`)).json()) as { steps: unknown[]; requester: { username: string } };
    assert.equal(body.steps.length, 1); assert.equal(body.requester.username, 'cmo');
  });
  test('createApproval directly: steps are numbered from the chain', async () => {
    const a = await createApproval(db, { id: id.cfo!, role: 'cfo' }, { kind: 'finance', title: 'Q1 budget', payload: { budget: 100 } });
    assert.deepEqual(a.steps.map((s) => [s.stepNo, s.role]), [[1, 'president']]);
  });
});
