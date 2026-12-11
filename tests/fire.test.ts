import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { and, eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { auditLog, leads, notifications, sessions, taskEvents, tasks, users } from '../db/schema';
import { votes, voteBallots } from '../db/schema.votes';
import { seedDemo } from '../db/seed';
import { hashPassword } from '../server/lib/password';
import { createApp } from '../server/app';

const db = drizzle(new PGlite(), { schema });
const PW = 'Nexta@123';
const id: Record<string, string> = {};
const ck: Record<string, string> = {};
let server: Server;
let base = '';

const as = (who: string | null, method: string, path: string, body?: unknown) =>
  fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(who ? { cookie: ck[who]! } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
const login = (username: string) => fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password: PW }) });
async function loginAs(username: string) {
  const res = await login(username);
  assert.equal(res.status, 200, `login ${username}`);
  return (res.headers.get('set-cookie') ?? '').split(';')[0]!;
}
const json = async <T = Record<string, unknown>>(r: Response) => (await r.json()) as T;
const notes = (who: string, kind: string) => db.select().from(notifications).where(and(eq(notifications.userId, id[who]!), eq(notifications.kind, kind)));
const auditOf = (action: string) => db.select().from(auditLog).where(eq(auditLog.action, action));
const voteRow = async (vid: string) => (await db.select().from(votes).where(eq(votes.id, vid)))[0]!;
const hoursFromNow = (d: Date | null) => Math.round(((d?.getTime() ?? 0) - Date.now()) / 3_600_000);

before(async () => {
  await migrate(db, { migrationsFolder: new URL('../db/migrations', import.meta.url).pathname });
  await seedDemo(db);
  const hash = await hashPassword(PW);
  for (const u of await db.select({ id: users.id, username: users.username }).from(users)) id[u.username] = u.id;
  // an IT intern (ht1 under cto) so both intern roles are covered
  const [ht] = await db.insert(users).values({ username: 'ht1', role: 'ht', passwordHash: hash, reportsToId: id.cto!, mustChangePassword: false }).returning({ id: users.id });
  id.ht1 = ht!.id;
  const [iti] = await db.insert(users).values({ username: 'iti1', role: 'it_intern', pool: 'it', passwordHash: hash, reportsToId: id.ht1!, mustChangePassword: false }).returning({ id: users.id });
  id.iti1 = iti!.id;

  server = createApp(db, { loginLimit: 1000 }).listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const n of ['ceo', 'president', 'copresident', 'hr1', 'manager1', 'intern_a1', 'intern_b1', 'cfo', 'cmo', 'cro']) ck[n] = await loginAs(n);

  // intern_a1: 2 unworked leads, 1 worked lead, tasks in every state
  const mk = (n: number) => ({ phone: `+88018000${String(n).padStart(5, '0')}`, assignedTo: id.intern_a1!, assignedAt: new Date() });
  await db.insert(leads).values([{ ...mk(1), status: 'assigned' }, { ...mk(2), status: 'assigned' }, { ...mk(3), status: 'messaged' }]);
  await db.insert(tasks).values([
    { title: 'claimed', status: 'claimed', assigneeId: id.intern_a1!, claimedAt: new Date() },
    { title: 'in progress', status: 'in_progress', assigneeId: id.intern_a1!, claimedAt: new Date() },
    { title: 'submitted', status: 'submitted', assigneeId: id.intern_a1!, submittedAt: new Date() },
    { title: 'approved', status: 'approved', assigneeId: id.intern_a1! },
  ]);
});
after(() => { server?.close(); });

describe('intern alert', () => {
  test('only the President: others 403, no login 401', async () => {
    for (const who of ['ceo', 'hr1', 'manager1', 'cfo', 'intern_a1', 'copresident']) assert.equal((await as(who, 'POST', `/api/people/${id.intern_a1}/alert`, { message: 'x' })).status, 403, who);
    assert.equal((await as(null, 'POST', `/api/people/${id.intern_a1}/alert`, { message: 'x' })).status, 401);
  });
  test('validation + targets: bad uuid 400, empty message 400, unknown 404, senior role 422', async () => {
    assert.equal((await as('president', 'POST', '/api/people/not-a-uuid/alert', { message: 'x' })).status, 400);
    assert.equal((await as('president', 'POST', `/api/people/${id.intern_a1}/alert`, { message: '  ' })).status, 400);
    assert.equal((await as('president', 'POST', `/api/people/${id.intern_a1}/alert`, { message: 'x', evil: 1 })).status, 400);
    assert.equal((await as('president', 'POST', '/api/people/00000000-0000-4000-8000-000000000000/alert', { message: 'x' })).status, 404);
    assert.equal((await as('president', 'POST', `/api/people/${id.cfo}/alert`, { message: 'x' })).status, 422);
    assert.equal((await as('president', 'POST', `/api/people/${id.manager1}/alert`, { message: 'x' })).status, 422);
  });
  test('the intern gets a notification and the alert is audited', async () => {
    const r = await as('president', 'POST', `/api/people/${id.intern_a1}/alert`, { message: 'Daily target missed three days in a row.' });
    assert.equal(r.status, 201);
    const n = await notes('intern_a1', 'alert');
    assert.equal(n.length, 1); assert.equal(n[0]!.body, 'Daily target missed three days in a row.');
    assert.equal((await auditOf('person.alert')).length, 1);
    assert.equal((await db.select().from(users).where(eq(users.id, id.intern_a1!)))[0]!.isActive, true); // an alert never deactivates
  });
});

describe('intern fire', () => {
  test('wrong role 403; reason required; senior role 422; nothing changed yet', async () => {
    for (const who of ['ceo', 'hr1', 'manager1', 'intern_b1']) assert.equal((await as(who, 'POST', `/api/people/${id.intern_a1}/fire`, { reason: 'because' })).status, 403, who);
    assert.equal((await as('president', 'POST', `/api/people/${id.intern_a1}/fire`, {})).status, 400);
    assert.equal((await as('president', 'POST', `/api/people/${id.cfo}/fire`, { reason: 'because' })).status, 422);
    assert.equal((await as('president', 'POST', `/api/people/${id.ceo}/fire`, { reason: 'because' })).status, 422);
    assert.equal((await db.select().from(users).where(eq(users.id, id.intern_a1!)))[0]!.isActive, true);
  });
  test('fire: deactivates, ends sessions, frees unworked leads, releases open tasks, keeps history, audits', async () => {
    assert.ok((await db.select().from(sessions).where(eq(sessions.userId, id.intern_a1!))).length > 0);
    const r = await as('president', 'POST', `/api/people/${id.intern_a1}/fire`, { reason: 'Repeated no-shows' });
    assert.equal(r.status, 200);
    assert.deepEqual(await json(r), { userId: id.intern_a1, username: 'intern_a1', role: 'intern', leadsReleased: 2, tasksReleased: 2 });

    assert.equal((await db.select().from(users).where(eq(users.id, id.intern_a1!)))[0]!.isActive, false);
    assert.equal((await db.select().from(sessions).where(eq(sessions.userId, id.intern_a1!))).length, 0);
    const all = await db.select().from(leads).where(eq(leads.phone, '+8801800000001'));
    assert.equal(all[0]!.status, 'new'); assert.equal(all[0]!.assignedTo, null); assert.equal(all[0]!.assignedAt, null);
    const worked = (await db.select().from(leads).where(eq(leads.phone, '+8801800000003')))[0]!;
    assert.equal(worked.status, 'messaged'); assert.equal(worked.assignedTo, id.intern_a1); // history stays
    const byTitle = Object.fromEntries((await db.select().from(tasks)).map((t) => [t.title, t]));
    assert.deepEqual([byTitle['claimed']!.status, byTitle['claimed']!.assigneeId], ['open', null]);
    assert.deepEqual([byTitle['in progress']!.status, byTitle['in progress']!.assigneeId], ['open', null]);
    assert.equal(byTitle['submitted']!.status, 'submitted'); assert.equal(byTitle['submitted']!.assigneeId, id.intern_a1);
    assert.equal(byTitle['approved']!.status, 'approved');
    assert.equal((await db.select().from(taskEvents).where(eq(taskEvents.toStatus, 'open'))).length, 2);

    const a = await auditOf('person.fire');
    assert.equal(a.length, 1); assert.equal(a[0]!.entityId, id.intern_a1);
    assert.equal((await notes('manager1', 'person_fired')).length, 1); // their manager is told
  });
  test('the fired intern cannot log in; the freed leads can be claimed again', async () => {
    assert.notEqual((await login('intern_a1')).status, 200);
    const pool = await db.select().from(leads).where(and(eq(leads.status, 'new')));
    assert.ok(pool.some((l) => l.phone === '+8801800000001'));
  });
  test('second fire / alert on the same person -> 409', async () => {
    assert.equal((await as('president', 'POST', `/api/people/${id.intern_a1}/fire`, { reason: 'again' })).status, 409);
    assert.equal((await as('president', 'POST', `/api/people/${id.intern_a1}/alert`, { message: 'again' })).status, 409);
  });
  test('an it_intern can be fired too', async () => {
    const r = await as('president', 'POST', `/api/people/${id.iti1}/fire`, { reason: 'Left the team' });
    assert.equal(r.status, 200); assert.equal((await json<{ role: string }>(r)).role, 'it_intern');
  });
});

describe('vote weights (CEO)', () => {
  test('only the CEO edits them; unknown user 422, bad weight 400, nothing saved on error', async () => {
    const body = { weights: [{ username: 'ceo', weight: 50 }, { username: 'president', weight: 30 }, { username: 'copresident', weight: 20 }, { username: 'cmo', weight: 10 }, { username: 'cro', weight: 10 }] };
    for (const who of ['president', 'hr1', 'cfo']) assert.equal((await as(who, 'PUT', '/api/votes/weights', body)).status, 403, who);
    assert.equal((await as('ceo', 'PUT', '/api/votes/weights', { weights: [{ username: 'ghost', weight: 5 }] })).status, 422);
    assert.equal((await as('ceo', 'PUT', '/api/votes/weights', { weights: [{ username: 'ceo', weight: 0 }] })).status, 400);
    assert.equal((await as('ceo', 'PUT', '/api/votes/weights', { weights: [{ username: 'ceo', weight: 1 }, { username: 'CEO', weight: 2 }] })).status, 400);
    assert.deepEqual((await json<{ items: unknown[] }>(await as('ceo', 'GET', '/api/votes/weights'))).items, []);
    const ok = await as('ceo', 'PUT', '/api/votes/weights', body);
    assert.equal(ok.status, 200);
    assert.deepEqual((await json<{ items: { username: string; weight: number }[] }>(ok)).items.map((i) => [i.username, i.weight]), [['ceo', 50], ['cmo', 10], ['copresident', 20], ['cro', 10], ['president', 30]]);
    assert.equal((await auditOf('vote.weights.set')).length, 1);
  });
});

describe('senior vote', () => {
  let cfoVote = '';
  test('only the President starts one; subject rules; one running vote per person', async () => {
    const start = (who: string, subject: string) => as(who, 'POST', '/api/votes', { subjectUserId: id[subject], reason: 'Missed the budget review twice' });
    for (const who of ['ceo', 'hr1', 'cfo', 'manager1']) assert.equal((await start(who, 'cfo')).status, 403, who);
    for (const subject of ['ceo', 'intern_b1', 'hr1', 'manager1', 'cm1']) assert.equal((await start('president', subject)).status, 422, subject); // not a senior role
    assert.equal((await start('president', 'president')).status, 422); // not about yourself
    assert.equal((await as('president', 'POST', '/api/votes', { subjectUserId: id.cfo, reason: 'x' })).status, 400);
    const r = await start('president', 'cfo');
    assert.equal(r.status, 201);
    const b = await json<{ id: string; status: string }>(r);
    assert.equal(b.status, 'awaiting_ceo'); cfoVote = b.id;
    assert.equal((await start('president', 'cfo')).status, 409);
    assert.equal((await notes('ceo', 'vote_awaiting_ceo')).length, 1);
  });
  test('a vote against the CFO stays awaiting_ceo until the CEO approves: no ballots, no close, President cannot approve', async () => {
    assert.equal((await as('ceo', 'POST', `/api/votes/${cfoVote}/ballot`, { choice: 'fire' })).status, 409);
    assert.equal((await as('president', 'POST', `/api/votes/${cfoVote}/close`)).status, 409);
    for (const who of ['president', 'copresident', 'hr1', 'cfo']) assert.equal((await as(who, 'POST', `/api/votes/${cfoVote}/ceo-approve`, {})).status, 403, who);
    assert.equal((await voteRow(cfoVote)).status, 'awaiting_ceo');
    assert.equal((await db.select().from(voteBallots).where(eq(voteBallots.voteId, cfoVote))).length, 0);
  });
  test('visibility: voters do not see it yet, the subject never sees it', async () => {
    assert.equal((await as('copresident', 'GET', `/api/votes/${cfoVote}`)).status, 404);
    assert.equal((await as('cfo', 'GET', `/api/votes/${cfoVote}`)).status, 404);
    assert.equal((await as('hr1', 'GET', `/api/votes/${cfoVote}`)).status, 404);
    assert.equal((await as('hr1', 'GET', '/api/votes')).status, 403);
    assert.equal((await json<{ total: number }>(await as('copresident', 'GET', '/api/votes'))).total, 0);
    assert.equal((await as('cfo', 'GET', '/api/votes')).status, 403); // no weight, not a manager
    assert.equal((await json<{ total: number }>(await as('president', 'GET', '/api/votes'))).total, 1);
  });
  test('CEO approves: open for 72 h by default; a second approve is 409; voters are notified', async () => {
    const r = await as('ceo', 'POST', `/api/votes/${cfoVote}/ceo-approve`, {});
    assert.equal(r.status, 200);
    const v = await voteRow(cfoVote);
    assert.equal(v.status, 'open'); assert.equal(v.ceoApprovedBy, id.ceo); assert.equal(hoursFromNow(v.closesAt), 72);
    assert.equal((await as('ceo', 'POST', `/api/votes/${cfoVote}/ceo-approve`, {})).status, 409);
    assert.equal((await notes('copresident', 'vote_open')).length, 1);
    assert.equal((await notes('cfo', 'vote_open')).length, 0); // the subject is not invited
  });
  test('ballots: no weight / the subject -> 403, bad choice 400, one ballot per voter', async () => {
    const ballot = (who: string, choice: unknown) => as(who, 'POST', `/api/votes/${cfoVote}/ballot`, { choice });
    assert.equal((await ballot('hr1', 'fire')).status, 403);
    assert.equal((await ballot('cfo', 'keep')).status, 403);
    assert.equal((await ballot('ceo', 'maybe')).status, 400);
    assert.equal((await ballot('ceo', 'fire')).status, 201);
    assert.equal((await ballot('ceo', 'keep')).status, 409); // second ballot refused, first one stands
    assert.equal((await ballot('president', 'keep')).status, 201);
    assert.equal((await ballot('copresident', 'keep')).status, 201);
    assert.equal((await ballot('cmo', 'fire')).status, 201);
    const rows = await db.select().from(voteBallots).where(eq(voteBallots.voteId, cfoVote));
    assert.equal(rows.length, 4);
    assert.equal(rows.find((b) => b.voterId === id.ceo)!.choice, 'fire');
  });
  test('running tally is for the CEO / President only; a voter sees just their own ballot', async () => {
    const mgr = await json<{ tally: { fire: number; keep: number } | null; ballots: unknown[] | null }>(await as('president', 'GET', `/api/votes/${cfoVote}`));
    assert.deepEqual(mgr.tally, { fire: 60, keep: 50, ballots: 4 }); assert.equal(mgr.ballots!.length, 4);
    const voter = await json<{ tally: unknown; ballots: unknown; myBallot: string | null }>(await as('cmo', 'GET', `/api/votes/${cfoVote}`));
    assert.equal(voter.tally, null); assert.equal(voter.ballots, null); assert.equal(voter.myBallot, 'fire');
  });
  test('close: only CEO / President; weighted tally 60 fire vs 50 keep -> closed_fire; no automatic firing', async () => {
    for (const who of ['hr1', 'cmo', 'copresident', 'cfo']) assert.equal((await as(who, 'POST', `/api/votes/${cfoVote}/close`)).status, 403, who);
    const r = await as('president', 'POST', `/api/votes/${cfoVote}/close`);
    assert.equal(r.status, 200);
    assert.deepEqual(await json(r), { id: cfoVote, status: 'closed_fire', fire: 60, keep: 50, ballots: 4 });
    assert.equal((await voteRow(cfoVote)).status, 'closed_fire');
    assert.equal((await db.select().from(users).where(eq(users.id, id.cfo!)))[0]!.isActive, true); // outcome only; removal stays a human step
    assert.equal((await as('ceo', 'POST', `/api/votes/${cfoVote}/close`)).status, 409);
    assert.equal((await as('copresident', 'POST', `/api/votes/${cfoVote}/ballot`, { choice: 'fire' })).status, 409);
    assert.equal((await auditOf('vote.close')).length, 1);
    assert.equal((await notes('ceo', 'vote_closed')).length, 1); // the CEO approved it and did not close it: told about the outcome
    assert.equal((await notes('president', 'vote_closed')).length, 0); // the closer is not notified about their own action
  });
  test('a closed vote shows everybody its ballots; a new vote about the same person is allowed again', async () => {
    const v = await json<{ ballots: unknown[] | null }>(await as('copresident', 'GET', `/api/votes/${cfoVote}`));
    assert.equal(v.ballots!.length, 4);
    assert.equal((await as('president', 'POST', '/api/votes', { subjectUserId: id.cfo, reason: 'second round' })).status, 201);
  });
  test('tie: equal weight -> `tied`, nobody is removed', async () => {
    const r = await as('president', 'POST', '/api/votes', { subjectUserId: id.cro, reason: 'Tie test' });
    const vid = (await json<{ id: string }>(r)).id;
    assert.equal((await as('ceo', 'POST', `/api/votes/${vid}/ceo-approve`, { durationHours: 24 })).status, 200);
    assert.equal(hoursFromNow((await voteRow(vid)).closesAt), 24);
    assert.equal((await as('ceo', 'POST', `/api/votes/${vid}/ballot`, { choice: 'fire' })).status, 201); // 50
    assert.equal((await as('president', 'POST', `/api/votes/${vid}/ballot`, { choice: 'keep' })).status, 201); // 30
    assert.equal((await as('copresident', 'POST', `/api/votes/${vid}/ballot`, { choice: 'keep' })).status, 201); // 20
    assert.equal((await as('cro', 'POST', `/api/votes/${vid}/ballot`, { choice: 'keep' })).status, 403); // subject
    const c = await json<{ status: string; fire: number; keep: number }>(await as('ceo', 'POST', `/api/votes/${vid}/close`));
    assert.deepEqual([c.status, c.fire, c.keep], ['tied', 50, 50]);
    assert.equal((await db.select().from(users).where(eq(users.id, id.cro!)))[0]!.isActive, true);
  });
  test('the voting window: a ballot after closesAt -> 409; weights are snapshotted per ballot', async () => {
    const vid = (await json<{ id: string }>(await as('president', 'POST', '/api/votes', { subjectUserId: id.cmo, reason: 'Window test' }))).id;
    assert.equal((await as('ceo', 'POST', `/api/votes/${vid}/ceo-approve`, { durationHours: 1 })).status, 200);
    assert.equal((await as('ceo', 'POST', `/api/votes/${vid}/ballot`, { choice: 'fire' })).status, 201);
    await as('ceo', 'PUT', '/api/votes/weights', { weights: [{ username: 'ceo', weight: 999 }, { username: 'president', weight: 30 }] }); // changing weights later...
    const b = (await db.select().from(voteBallots).where(eq(voteBallots.voteId, vid)))[0]!;
    assert.equal(b.weight, '50.00'); // ...does not rewrite a ballot already cast
    await db.update(votes).set({ closesAt: new Date(Date.now() - 1000) }).where(eq(votes.id, vid));
    assert.equal((await as('president', 'POST', `/api/votes/${vid}/ballot`, { choice: 'keep' })).status, 409);
  });
  test('unknown / invalid vote ids', async () => {
    assert.equal((await as('ceo', 'GET', '/api/votes/00000000-0000-4000-8000-000000000000')).status, 404);
    assert.equal((await as('ceo', 'POST', '/api/votes/00000000-0000-4000-8000-000000000000/ceo-approve', {})).status, 404);
    assert.equal((await as('ceo', 'POST', '/api/votes/not-a-uuid/close')).status, 400);
  });
});
