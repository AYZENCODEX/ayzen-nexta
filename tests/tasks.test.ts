import { test, before, beforeEach, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { and, eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { auditLog, notifications, taskEvents, tasks, teams, uploads, users } from '../db/schema';
import { seedDemo } from '../db/seed';
import { createApp } from '../server/app';

const db = drizzle(new PGlite(), { schema });
let server: Server;
let base = '';
const PW = 'Nexta@123';
const id: Record<string, string> = {};
const ck: Record<string, string> = {};
const teamId: Record<string, string> = {};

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
const json = async <T>(res: Response) => (await res.json()) as T;

type T = {
  id: string; title: string; kind: string; status: string; target: number; done: number;
  assigneeId: string | null; createdBy: string | null; teamId: string | null;
  proofNote: string | null; proofUploadId: string | null; reviewedBy: string | null; reviewNote: string | null;
  claimedAt: string | null; submittedAt: string | null;
  assigneeUsername?: string | null;
};
type Err = { error: { code: string; message: string; details?: unknown } };
type Page = { items: T[]; total: number; page: number; pageSize: number };
type Ev = { fromStatus: string | null; toStatus: string; actorUsername: string | null; note: string | null };

const create = (who: string, body: unknown) => call('/api/tasks', { cookie: ck[who], body });
async function mk(who: string, body: Record<string, unknown>) {
  const res = await create(who, { title: 'Reach out to 10 leads', kind: 'outreach', target: 10, ...body });
  assert.equal(res.status, 201, `create as ${who}`);
  return (await json<{ tasks: T[] }>(res)).tasks;
}
const act = (who: string, tid: string, action: string, body: unknown = {}) =>
  call(`/api/tasks/${tid}/${action}`, { cookie: ck[who], body });
const get = (who: string, tid: string) => call(`/api/tasks/${tid}`, { cookie: ck[who] });
const list = async (who: string, qs: string) => json<Page>(await call(`/api/tasks?${qs}`, { cookie: ck[who] }));
const row = async (tid: string) => (await db.select().from(tasks).where(eq(tasks.id, tid)))[0]!;
const events = async (tid: string) => (await db.select().from(taskEvents).where(eq(taskEvents.taskId, tid))).length;
async function addUpload(who: string) {
  const [u] = await db.insert(uploads).values({ ownerId: id[who]!, kind: 'task_proof', path: `${crypto.randomUUID()}.png`, mime: 'image/png', size: 10 }).returning();
  return u!.id;
}
/** claimed task for `intern` made by `by`, moved all the way to submitted. */
async function submitted(by = 'manager1', intern = 'intern_a1') {
  const [t] = await mk(by, { assigneeIds: [id[intern]] });
  assert.equal((await act(intern, t!.id, 'start')).status, 200);
  assert.equal((await act(intern, t!.id, 'progress', { delta: 3 })).status, 200);
  assert.equal((await act(intern, t!.id, 'submit', { proofNote: 'sent 10 messages' })).status, 200);
  return t!.id;
}

before(async () => {
  await migrate(db, { migrationsFolder: new URL('../db/migrations', import.meta.url).pathname });
  await seedDemo(db);
  for (const u of await db.select({ id: users.id, username: users.username }).from(users)) id[u.username] = u.id;
  for (const t of await db.select().from(teams)) teamId[t.name] = t.id;
  server = createApp(db, { loginLimit: 1000 }).listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const name of ['intern_a1', 'intern_a2', 'intern_b1', 'manager1', 'manager2', 'hr1', 'cmo', 'cm1']) ck[name] = await loginAs(name);
});
after(() => { server.close(); });
beforeEach(async () => {
  await db.delete(notifications);
  await db.delete(tasks); // task_events cascade
  await db.delete(uploads);
});

describe('create', () => {
  test('with an assignee: starts claimed, writes a "created" event, notifies the intern, audits task.create', async () => {
    const [t, ...rest] = await mk('manager1', { assigneeIds: [id.intern_a1], dueAt: '2030-01-01T00:00:00Z' });
    assert.equal(rest.length, 0);
    assert.equal(t!.status, 'claimed');
    assert.equal(t!.assigneeId, id.intern_a1);
    assert.equal(t!.createdBy, id.manager1);
    assert.ok(t!.claimedAt);

    const evs = await db.select().from(taskEvents).where(eq(taskEvents.taskId, t!.id));
    assert.equal(evs.length, 1);
    assert.equal(evs[0]!.fromStatus, null);
    assert.equal(evs[0]!.toStatus, 'claimed');

    const notes = await db.select().from(notifications).where(eq(notifications.userId, id.intern_a1!));
    assert.deepEqual(notes.map((n) => n.kind), ['task.assigned']);

    const logs = await db.select().from(auditLog).where(and(eq(auditLog.action, 'task.create'), eq(auditLog.entityId, t!.id)));
    assert.equal(logs.length, 1);
    assert.equal(logs[0]!.actorId, id.manager1);
  });

  test('several assignees -> one task each', async () => {
    const made = await mk('manager1', { assigneeIds: [id.intern_a1, id.intern_a2, id.intern_a1] }); // duplicate ignored
    assert.equal(made.length, 2);
    assert.deepEqual(made.map((t) => t.assigneeId).sort(), [id.intern_a1, id.intern_a2].sort());
    assert.ok(made.every((t) => t.status === 'claimed'));
  });

  test('no assignee -> one open-pool task', async () => {
    const made = await mk('manager1', { teamId: teamId.M1 });
    assert.equal(made.length, 1);
    assert.equal(made[0]!.status, 'open');
    assert.equal(made[0]!.assigneeId, null);
    assert.equal(made[0]!.teamId, teamId.M1);
  });

  test('assignee outside my scope -> 404, nothing created', async () => {
    const res = await create('manager1', { title: 'x', target: 1, assigneeIds: [id.intern_a1, id.intern_b1] });
    assert.equal(res.status, 404);
    assert.equal((await db.select().from(tasks)).length, 0);
  });

  test('inactive assignee -> 422, non-intern assignee -> 422', async () => {
    await db.update(users).set({ isActive: false }).where(eq(users.id, id.intern_a2!));
    try {
      const res = await create('manager1', { title: 'x', target: 1, assigneeIds: [id.intern_a2] });
      assert.equal(res.status, 422);
    } finally {
      await db.update(users).set({ isActive: true }).where(eq(users.id, id.intern_a2!));
    }
    const res2 = await create('hr1', { title: 'x', target: 1, assigneeIds: [id.manager1] });
    assert.equal(res2.status, 422);
  });

  test('validation: empty title / target 0 / unknown field -> 400; interns cannot create -> 403; no login -> 401', async () => {
    assert.equal((await create('manager1', { title: '  ', target: 1 })).status, 400);
    assert.equal((await create('manager1', { title: 'x', target: 0 })).status, 400);
    assert.equal((await create('manager1', { title: 'x', target: 1, status: 'approved' })).status, 400);
    assert.equal((await create('intern_a1', { title: 'x', target: 1 })).status, 403);
    assert.equal((await call('/api/tasks', { body: { title: 'x', target: 1 } })).status, 401);
  });

  test('unknown team -> 422', async () => {
    assert.equal((await create('manager1', { title: 'x', target: 1, teamId: crypto.randomUUID() })).status, 422);
  });
});

describe('open pool + claim', () => {
  test('open=1 shows pool tasks without a team and of my team, never another team', async () => {
    await mk('manager1', {}); // everyone
    await mk('manager1', { teamId: teamId.M1 });
    await mk('manager2', { teamId: teamId.M2 });
    await mk('manager1', { assigneeIds: [id.intern_a1] }); // assigned, not in the pool

    const a1 = await list('intern_a1', 'open=1');
    assert.equal(a1.total, 2);
    assert.ok(a1.items.every((t) => t.status === 'open' && (t.teamId === null || t.teamId === teamId.M1)));
    const b1 = await list('intern_b1', 'open=1');
    assert.equal(b1.total, 2);
    assert.ok(b1.items.every((t) => t.teamId === null || t.teamId === teamId.M2));
  });

  test('two interns claim the same open task at once: exactly one wins, the other gets 409', async () => {
    const [t] = await mk('manager1', {});
    const [r1, r2] = await Promise.all([act('intern_a1', t!.id, 'claim'), act('intern_a2', t!.id, 'claim')]);
    assert.deepEqual([r1.status, r2.status].sort(), [200, 409]);

    const winner = r1.status === 200 ? id.intern_a1 : id.intern_a2;
    const cur = await row(t!.id);
    assert.equal(cur.status, 'claimed');
    assert.equal(cur.assigneeId, winner);
    assert.ok(cur.claimedAt);
    assert.equal(await events(t!.id), 2); // created + one claim
    const loser = await json<Err>(r1.status === 409 ? r1 : r2);
    assert.equal(loser.error.code, 'conflict');
  });

  test('claiming again after somebody took it -> 409; claiming an assigned task -> 409', async () => {
    const [open] = await mk('manager1', {});
    assert.equal((await act('intern_a1', open!.id, 'claim')).status, 200);
    assert.equal((await act('intern_a2', open!.id, 'claim')).status, 409);
    assert.equal((await act('intern_a1', open!.id, 'claim')).status, 409); // own task, already claimed
  });

  test("another team's open task cannot be claimed and looks missing (404); unknown id -> 404", async () => {
    const [t] = await mk('manager2', { teamId: teamId.M2 });
    assert.equal((await act('intern_a1', t!.id, 'claim')).status, 404);
    assert.equal((await act('intern_a1', crypto.randomUUID(), 'claim')).status, 404);
    assert.equal((await act('intern_a1', 'nope', 'claim')).status, 404);
    assert.equal((await row(t!.id)).status, 'open');
  });

  test('managers cannot claim (task:work is for interns)', async () => {
    const [t] = await mk('manager1', {});
    assert.equal((await act('manager1', t!.id, 'claim')).status, 403);
  });
});

describe('work flow', () => {
  test('claim -> start -> progress -> submit -> approve, with a full event history and notifications', async () => {
    const [t] = await mk('manager1', { teamId: teamId.M1, target: 5 });
    assert.equal((await act('intern_a1', t!.id, 'claim')).status, 200);

    const started = await json<{ task: T }>(await act('intern_a1', t!.id, 'start'));
    assert.equal(started.task.status, 'in_progress');

    const p = await json<{ task: T }>(await act('intern_a1', t!.id, 'progress', { delta: 2 }));
    assert.equal(p.task.done, 2);

    const sub = await json<{ task: T }>(await act('intern_a1', t!.id, 'submit', { proofNote: 'done, see chats' }));
    assert.equal(sub.task.status, 'submitted');
    assert.equal(sub.task.proofNote, 'done, see chats');
    assert.ok(sub.task.submittedAt);

    const rev = await act('manager1', t!.id, 'review', { decision: 'approve', note: 'nice' });
    assert.equal(rev.status, 200);
    const approved = (await json<{ task: T }>(rev)).task;
    assert.equal(approved.status, 'approved');
    assert.equal(approved.reviewedBy, id.manager1);
    assert.equal(approved.reviewNote, 'nice');

    const detail = await json<{ task: T; events: Ev[] }>(await get('intern_a1', t!.id));
    assert.deepEqual(detail.events.map((e) => `${e.fromStatus}>${e.toStatus}`), [
      'null>open', 'open>claimed', 'claimed>in_progress', 'in_progress>submitted', 'submitted>approved',
    ]);
    assert.equal(detail.events[1]!.actorUsername, 'intern_a1');
    assert.equal(detail.events[4]!.actorUsername, 'manager1');

    const kinds = (await db.select().from(notifications).where(eq(notifications.userId, id.intern_a1!))).map((n) => n.kind);
    assert.deepEqual(kinds, ['task.approved']);
  });

  test('progress is clamped to 0..target and only works while claimed / in_progress', async () => {
    const [t] = await mk('manager1', { assigneeIds: [id.intern_a1], target: 5 });
    const bump = async (delta: number) => (await json<{ task: T }>(await act('intern_a1', t!.id, 'progress', { delta }))).task.done;
    assert.equal(await bump(3), 3); // claimed is fine
    assert.equal(await bump(100), 5);
    assert.equal(await bump(-100), 0);
    assert.equal(await bump(-1), 0);

    assert.equal((await act('intern_a1', t!.id, 'progress', { delta: 1.5 })).status, 400);
    assert.equal((await act('intern_a1', t!.id, 'progress', { delta: 'x' })).status, 400);
    assert.equal((await act('intern_a1', t!.id, 'progress', {})).status, 400);

    assert.equal((await act('intern_a1', t!.id, 'start')).status, 200);
    assert.equal((await act('intern_a1', t!.id, 'submit', { proofNote: 'ok' })).status, 200);
    assert.equal((await act('intern_a1', t!.id, 'progress', { delta: 1 })).status, 409); // submitted
  });

  test('parallel progress bumps do not lose updates', async () => {
    const [t] = await mk('manager1', { assigneeIds: [id.intern_a1], target: 100 });
    const rs = await Promise.all(Array.from({ length: 10 }, () => act('intern_a1', t!.id, 'progress', { delta: 1 })));
    assert.ok(rs.every((r) => r.status === 200));
    assert.equal((await row(t!.id)).done, 10);
  });

  test('submit needs a proof note or an upload of mine (422), starts only from in_progress (409)', async () => {
    const [t] = await mk('manager1', { assigneeIds: [id.intern_a1] });
    assert.equal((await act('intern_a1', t!.id, 'submit', { proofNote: 'ok' })).status, 409); // still claimed
    assert.equal((await act('intern_a1', t!.id, 'start')).status, 200);

    assert.equal((await act('intern_a1', t!.id, 'submit', {})).status, 422);
    assert.equal((await act('intern_a1', t!.id, 'submit', { proofNote: '   ' })).status, 422);
    const foreign = await addUpload('intern_a2');
    assert.equal((await act('intern_a1', t!.id, 'submit', { proofUploadId: foreign })).status, 422);
    assert.equal((await act('intern_a1', t!.id, 'submit', { proofUploadId: crypto.randomUUID() })).status, 422);
    assert.equal((await row(t!.id)).status, 'in_progress');

    const mine = await addUpload('intern_a1');
    const ok = await json<{ task: T }>(await act('intern_a1', t!.id, 'submit', { proofUploadId: mine }));
    assert.equal(ok.task.status, 'submitted');
    assert.equal(ok.task.proofUploadId, mine);
  });

  test('release sends the task back to the open pool (progress reset) and another intern can claim it', async () => {
    const [t] = await mk('manager1', { assigneeIds: [id.intern_a1], target: 5 });
    await act('intern_a1', t!.id, 'start');
    await act('intern_a1', t!.id, 'progress', { delta: 2 });

    const rel = await json<{ task: T }>(await act('intern_a1', t!.id, 'release'));
    assert.equal(rel.task.status, 'open');
    assert.equal(rel.task.assigneeId, null);
    assert.equal(rel.task.done, 0);
    assert.equal(rel.task.claimedAt, null);

    assert.equal((await act('intern_a1', t!.id, 'release')).status, 403); // not mine any more, but visible in the pool
    const claimed = await act('intern_a2', t!.id, 'claim');
    assert.equal(claimed.status, 200);
    assert.equal((await json<{ task: T }>(claimed)).task.assigneeId, id.intern_a2);
  });

  test('a submitted task cannot be released', async () => {
    const tid = await submitted();
    assert.equal((await act('intern_a1', tid, 'release')).status, 409);
  });

  test('only the assignee works the task: another intern gets 404, the creating manager 403', async () => {
    const [t] = await mk('manager1', { assigneeIds: [id.intern_a1] });
    assert.equal((await act('intern_a2', t!.id, 'start')).status, 404);
    assert.equal((await act('intern_a2', t!.id, 'progress', { delta: 1 })).status, 404);
    assert.equal((await act('intern_a2', t!.id, 'submit', { proofNote: 'x' })).status, 404);
    assert.equal((await act('intern_a2', t!.id, 'release')).status, 404);
    assert.equal((await act('manager1', t!.id, 'start')).status, 403); // no task:work
    assert.equal((await row(t!.id)).status, 'claimed');
  });
});

describe('review', () => {
  test('illegal move open -> approved is 409', async () => {
    const [t] = await mk('manager1', {});
    const res = await act('manager1', t!.id, 'review', { decision: 'approve' });
    assert.equal(res.status, 409);
    assert.equal((await json<Err>(res)).error.code, 'conflict');
    assert.equal((await row(t!.id)).status, 'open');
  });

  test('reviewing a claimed (not yet submitted) task is 409', async () => {
    const [t] = await mk('manager1', { assigneeIds: [id.intern_a1] });
    assert.equal((await act('manager1', t!.id, 'review', { decision: 'approve' })).status, 409);
  });

  test('reject without a note -> 422; with a note -> rejected + intern notified; intern fixes it and gets approved', async () => {
    const tid = await submitted();
    assert.equal((await act('manager1', tid, 'review', { decision: 'reject' })).status, 422);
    assert.equal((await act('manager1', tid, 'review', { decision: 'reject', note: '  ' })).status, 422);
    assert.equal((await row(tid)).status, 'submitted');

    const rej = await json<{ task: T }>(await act('manager1', tid, 'review', { decision: 'reject', note: 'proof is blurry' }));
    assert.equal(rej.task.status, 'rejected');
    assert.equal(rej.task.reviewNote, 'proof is blurry');
    const notes = await db.select().from(notifications).where(eq(notifications.userId, id.intern_a1!));
    const rejected = notes.find((n) => n.kind === 'task.rejected');
    assert.ok(rejected);
    assert.equal(rejected!.body, 'proof is blurry');

    assert.equal((await act('intern_a1', tid, 'progress', { delta: 1 })).status, 409); // rejected: restart first
    assert.equal((await act('intern_a1', tid, 'start')).status, 200); // rejected -> in_progress
    assert.equal((await act('intern_a1', tid, 'submit', { proofNote: 'better proof' })).status, 200);
    assert.equal((await act('manager1', tid, 'review', { decision: 'approve' })).status, 200);
    assert.equal((await row(tid)).status, 'approved');
  });

  test('an approved task is final', async () => {
    const tid = await submitted();
    assert.equal((await act('manager1', tid, 'review', { decision: 'approve' })).status, 200);
    assert.equal((await act('manager1', tid, 'review', { decision: 'approve' })).status, 409);
    assert.equal((await act('manager1', tid, 'review', { decision: 'reject', note: 'too late' })).status, 409);
    assert.equal((await act('intern_a1', tid, 'start')).status, 409);
  });

  test("reviewer scope: manager2 cannot review manager1's intern (404), HR can, interns cannot (403)", async () => {
    const tid = await submitted(); // intern_a1, created by manager1
    assert.equal((await act('manager2', tid, 'review', { decision: 'approve' })).status, 404);
    assert.equal((await act('intern_a2', tid, 'review', { decision: 'approve' })).status, 403);
    assert.equal((await act('intern_a1', tid, 'review', { decision: 'approve' })).status, 403); // never approves own work
    assert.equal((await row(tid)).status, 'submitted');
    assert.equal((await act('hr1', tid, 'review', { decision: 'approve' })).status, 200);
  });

  test('the creator can review even without task:review (CMO), as long as the task is theirs', async () => {
    const tid = await submitted('cmo', 'intern_a1');
    assert.equal((await act('cmo', tid, 'review', { decision: 'approve' })).status, 200);
    // CMO has task:assign only: a task of somebody else is not theirs to review
    const other = await submitted('manager1', 'intern_a2');
    assert.equal((await act('cmo', other, 'review', { decision: 'approve' })).status, 403);
  });

  test('review is audited', async () => {
    const tid = await submitted();
    await act('manager1', tid, 'review', { decision: 'approve' });
    const logs = await db.select().from(auditLog).where(and(eq(auditLog.action, 'task.review'), eq(auditLog.entityId, tid)));
    assert.equal(logs.length, 1);
    assert.equal(logs[0]!.actorId, id.manager1);
  });

  test('review body validation: bad decision -> 400', async () => {
    const tid = await submitted();
    assert.equal((await act('manager1', tid, 'review', { decision: 'maybe' })).status, 400);
    assert.equal((await act('manager1', tid, 'review', {})).status, 400);
  });
});

describe('lists and detail', () => {
  test('mine=1 lists only my tasks; status / kind / assigneeId filters work', async () => {
    await mk('manager1', { assigneeIds: [id.intern_a1], kind: 'post' });
    await mk('manager1', { assigneeIds: [id.intern_a1], kind: 'outreach' });
    await mk('manager1', { assigneeIds: [id.intern_a2] });
    await mk('manager1', {});

    const mine = await list('intern_a1', 'mine=1');
    assert.equal(mine.total, 2);
    assert.ok(mine.items.every((t) => t.assigneeId === id.intern_a1));
    assert.equal((await list('intern_a1', 'mine=1&kind=post')).total, 1);
    assert.equal((await list('intern_a1', 'mine=1&status=open')).total, 0);
    assert.equal((await list('manager1', `assigneeId=${id.intern_a2}`)).total, 1);
    assert.equal((await list('manager1', '')).total, 4);
    assert.equal((await list('manager1', 'page=2&pageSize=3')).items.length, 1);
    assert.equal((await call('/api/tasks?status=nope', { cookie: ck.manager1 })).status, 400);
    assert.equal((await call('/api/tasks?mine=yes', { cookie: ck.manager1 })).status, 400);
  });

  test('reviewing=1 lists submitted tasks in my scope only', async () => {
    const mine = await submitted('manager1', 'intern_a1');
    await submitted('manager2', 'intern_b1');
    await mk('manager1', { assigneeIds: [id.intern_a2] }); // not submitted

    const m1 = await list('manager1', 'reviewing=1');
    assert.deepEqual(m1.items.map((t) => t.id), [mine]);
    assert.equal((await list('manager2', 'reviewing=1')).total, 1);
    assert.equal((await list('hr1', 'reviewing=1')).total, 2);
    assert.equal((await list('intern_a1', 'reviewing=1')).total, 0);
  });

  test("managers only see their own interns' tasks; interns only their own and the open pool", async () => {
    const [mineT] = await mk('manager1', { assigneeIds: [id.intern_a1] });
    const [otherT] = await mk('manager2', { assigneeIds: [id.intern_b1] });

    assert.equal((await get('intern_a1', mineT!.id)).status, 200);
    assert.equal((await get('intern_a2', mineT!.id)).status, 404);
    assert.equal((await get('manager1', mineT!.id)).status, 200);
    assert.equal((await get('manager2', mineT!.id)).status, 404);
    assert.equal((await get('hr1', mineT!.id)).status, 200);
    assert.equal((await get('manager1', otherT!.id)).status, 404);
    assert.equal((await get('manager1', 'not-a-uuid')).status, 404);

    const m1 = await list('manager1', '');
    assert.deepEqual(m1.items.map((t) => t.id), [mineT!.id]);
    assert.equal((await list('intern_a2', '')).total, 0);
  });

  test('an open pool task is readable by interns it is meant for, not by the other team', async () => {
    const [t] = await mk('manager1', { teamId: teamId.M1 });
    assert.equal((await get('intern_a2', t!.id)).status, 200);
    assert.equal((await get('intern_b1', t!.id)).status, 404);
  });

  test('detail returns the task with usernames and its events', async () => {
    const [t] = await mk('manager1', { assigneeIds: [id.intern_a1] });
    const d = await json<{ task: T; events: Ev[] }>(await get('manager1', t!.id));
    assert.equal(d.task.assigneeUsername, 'intern_a1');
    assert.equal(d.events.length, 1);
    assert.equal(d.events[0]!.actorUsername, 'manager1');
    assert.equal(d.events[0]!.note, 'created');
  });
});
