import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { and, count, eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { auditLog, profiles, sessions, teams, users } from '../db/schema';
import { DomainError } from '../db/errors';
import { seedDemo } from '../db/seed';
import { createApp } from '../server/app';
import { dhakaDay } from '../shared/time';
import {
  assertCanCreate, assertCanManage, assertNoCycle, assertParentOk, resolvePool,
} from '../server/lib/userRules';

const db = drizzle(new PGlite(), { schema });
let server: Server;
let base = '';
const PW = 'Nexta@123';
const id: Record<string, string> = {};
const teamId: Record<string, string> = {};
const issued: string[] = []; // every temp password handed out (must never reach the audit log)

const call = (path: string, init: { method?: string; body?: unknown; cookie?: string } = {}) =>
  fetch(base + path, {
    method: init.method ?? (init.body !== undefined ? 'POST' : 'GET'),
    headers: { 'content-type': 'application/json', ...(init.cookie ? { cookie: init.cookie } : {}) },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
const cookieOf = (res: Response) => (res.headers.get('set-cookie') ?? '').split(';')[0]!;
async function loginAs(username: string, password = PW) {
  const res = await call('/api/auth/login', { body: { username, password } });
  assert.equal(res.status, 200, `login ${username}`);
  return cookieOf(res);
}
/** create a user via the API, log in with the temp password, change it -> a normal usable session */
async function createAndLogin(creator: string, body: Record<string, unknown>) {
  const res = await call('/api/users', { cookie: creator, body });
  assert.equal(res.status, 201, JSON.stringify(await res.clone().json()));
  const { user, tempPassword } = await res.json();
  issued.push(tempPassword);
  const cookie = await loginAs(user.username, tempPassword);
  assert.equal((await call('/api/auth/change-password', { cookie, body: { currentPassword: tempPassword, newPassword: 'Changed#12345' } })).status, 204);
  return { id: user.id as string, username: user.username as string, cookie };
}
const errCode = async (res: Response) => ((await res.json()) as { error: { code: string } }).error.code;
const is = (code: string) => (e: unknown) => e instanceof DomainError && e.code === code;

before(async () => {
  await migrate(db, { migrationsFolder: new URL('../db/migrations', import.meta.url).pathname });
  await seedDemo(db);
  for (const u of await db.select({ id: users.id, username: users.username }).from(users)) id[u.username] = u.id;
  for (const t of await db.select().from(teams)) teamId[t.name] = t.id;
  server = createApp(db, { loginLimit: 1000 }).listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => { server.close(); });

describe('userRules (pure)', () => {
  test('assertCanCreate', () => {
    assert.doesNotThrow(() => assertCanCreate('hr', 'intern'));
    assert.throws(() => assertCanCreate('hr', 'cm'), is('forbidden'));
    assert.throws(() => assertCanCreate('manager', 'intern'), is('forbidden'));
    assert.throws(() => assertCanCreate('president', 'ceo'), is('forbidden')); // only a CEO makes a CEO
    assert.doesNotThrow(() => assertCanCreate('ceo', 'ceo'));
  });
  test('assertCanManage', () => {
    assert.doesNotThrow(() => assertCanManage('hr', 'manager'));
    assert.throws(() => assertCanManage('hr', 'hr'), is('forbidden'));
    assert.throws(() => assertCanManage('co_president', 'president'), is('forbidden'));
    assert.throws(() => assertCanManage('president', 'ceo'), is('forbidden'));
  });
  test('assertParentOk', () => {
    assert.doesNotThrow(() => assertParentOk('intern', 'manager'));
    assert.throws(() => assertParentOk('intern', 'hr'), is('unprocessable'));
    assert.throws(() => assertParentOk('intern', null), is('unprocessable'));
    assert.doesNotThrow(() => assertParentOk('ceo', null));
    assert.throws(() => assertParentOk('ceo', 'president'), is('unprocessable'));
    assert.doesNotThrow(() => assertParentOk('hr', 'president'));
    assert.doesNotThrow(() => assertParentOk('it_intern', 'ht'));
  });
  test('resolvePool', () => {
    assert.equal(resolvePool('intern', 'community', null), 'community');
    assert.equal(resolvePool('intern', undefined, 'support'), 'support'); // keeps current
    assert.throws(() => resolvePool('intern', undefined, null), is('unprocessable'));
    assert.throws(() => resolvePool('intern', null, 'support'), is('unprocessable')); // clearing is not allowed
    assert.throws(() => resolvePool('intern', 'it', null), is('unprocessable'));
    assert.equal(resolvePool('it_intern', undefined, null), 'it');
    assert.throws(() => resolvePool('it_intern', 'marketing', null), is('unprocessable'));
    assert.equal(resolvePool('manager', undefined, 'marketing'), 'marketing');
    assert.equal(resolvePool('hr', undefined, null), null);
  });
  test('assertNoCycle', async () => {
    await assert.rejects(assertNoCycle(db, id.ceo!, id.intern_a1!), is('unprocessable')); // intern is below ceo
    await assert.rejects(assertNoCycle(db, id.manager1!, id.manager1!), is('unprocessable'));
    await assert.rejects(assertNoCycle(db, id.hr1!, id.intern_b2!), is('unprocessable'));
    await assert.doesNotReject(assertNoCycle(db, id.intern_a1!, id.manager2!));
  });
});

describe('create user', () => {
  test('HR creates an intern under manager1 -> temp password once -> forced to change it', async () => {
    const hr = await loginAs('hr1');
    const res = await call('/api/users', {
      cookie: hr,
      body: { username: 'New_Intern1', role: 'intern', pool: 'marketing', reportsToId: id.manager1, teamId: teamId.M1, fullName: 'New Intern' },
    });
    assert.equal(res.status, 201);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const { user, tempPassword } = await res.json();
    issued.push(tempPassword);
    assert.equal(tempPassword.length, 12);
    assert.equal(user.username, 'new_intern1'); // stored lowercase
    assert.equal(user.role, 'intern');
    assert.equal(user.pool, 'marketing');
    assert.equal(user.reportsToUsername, 'manager1');
    assert.equal(user.teamName, 'M1');
    assert.equal(user.fullName, 'New Intern');
    assert.equal(user.isActive, true);
    assert.equal('passwordHash' in user, false);

    const [row] = await db.select().from(users).where(eq(users.id, user.id));
    assert.equal(row!.mustChangePassword, true);
    const [prof] = await db.select().from(profiles).where(eq(profiles.userId, user.id));
    assert.equal(prof!.joinedOn, dhakaDay());

    // the intern logs in and is pinned to change-password
    const cookie = await loginAs('new_intern1', tempPassword);
    const me = await (await call('/api/auth/me', { cookie })).json();
    assert.equal(me.user.mustChangePassword, true);
    const blocked = await call('/api/users', { cookie });
    assert.equal(blocked.status, 403);
    assert.equal(await errCode(blocked), 'password_change_required');
    assert.equal((await call('/api/auth/change-password', { cookie, body: { currentPassword: tempPassword, newPassword: 'Changed#12345' } })).status, 204);
    const afterChange = await call('/api/users', { cookie });
    assert.equal(await errCode(afterChange), 'forbidden'); // guard lifted; interns just lack user:read
  });

  test('validation: username format, duplicates, unknown keys', async () => {
    const hr = await loginAs('hr1');
    const common = { role: 'intern', pool: 'marketing', reportsToId: id.manager1 };
    assert.equal((await call('/api/users', { cookie: hr, body: { ...common, username: 'ab' } })).status, 400);
    assert.equal((await call('/api/users', { cookie: hr, body: { ...common, username: 'bad name!' } })).status, 400);
    const dup = await call('/api/users', { cookie: hr, body: { ...common, username: 'NEW_INTERN1' } });
    assert.equal(dup.status, 409);
    assert.equal(await errCode(dup), 'conflict');
    const extra = await call('/api/users', { cookie: hr, body: { ...common, username: 'sneaky_one', passwordHash: 'x' } });
    assert.equal(extra.status, 400);
  });

  test('role / parent / pool / team rules', async () => {
    const hr = await loginAs('hr1');
    const post = (body: Record<string, unknown>) => call('/api/users', { cookie: hr, body });
    assert.equal((await post({ username: 'rule_cm', role: 'cm', reportsToId: id.copresident })).status, 403);
    assert.equal((await post({ username: 'rule_a', role: 'intern', pool: 'marketing', reportsToId: id.hr1 })).status, 422); // parent must be a manager
    assert.equal((await post({ username: 'rule_b', role: 'intern', reportsToId: id.manager1 })).status, 422); // intern needs a pool
    assert.equal((await post({ username: 'rule_c', role: 'intern', pool: 'it', reportsToId: id.manager1 })).status, 422);
    assert.equal((await post({ username: 'rule_d', role: 'intern', pool: 'support', reportsToId: id.president })).status, 404); // out of HR's scope
    assert.equal((await post({ username: 'rule_e', role: 'intern', pool: 'support', reportsToId: crypto.randomUUID() })).status, 404);
    assert.equal((await post({ username: 'rule_f', role: 'intern', pool: 'support', reportsToId: id.manager1, teamId: crypto.randomUUID() })).status, 422);
    assert.equal((await post({ username: 'rule_g', role: 'intern', pool: 'support' })).status, 422); // no parent
    const ok = await post({ username: 'rule_ok', role: 'manager', pool: 'marketing', reportsToId: id.hr1 });
    assert.equal(ok.status, 201);
    issued.push((await ok.json()).tempPassword);
    const pres = await call('/api/users', { cookie: await loginAs('president'), body: { username: 'second_ceo', role: 'ceo' } });
    assert.equal(pres.status, 403); // only a CEO creates a CEO
  });

  test('permissions: manager and intern cannot create, anonymous gets 401', async () => {
    const body = { username: 'nope_nope', role: 'intern', pool: 'marketing', reportsToId: id.manager1 };
    assert.equal((await call('/api/users', { cookie: await loginAs('manager1'), body })).status, 403);
    assert.equal((await call('/api/users', { cookie: await loginAs('intern_a1'), body })).status, 403);
    assert.equal((await call('/api/users', { body })).status, 401);
    assert.equal((await call('/api/users', { cookie: await loginAs('intern_a1') })).status, 403);
  });

  test('IT branch: ceo -> cio -> ht -> it_intern (pool forced to it)', async () => {
    const ceo = await loginAs('ceo');
    const cio = await createAndLogin(ceo, { username: 'cio1', role: 'cio', reportsToId: id.cto });
    const ht = await createAndLogin(cio.cookie, { username: 'ht1', role: 'ht', reportsToId: cio.id });
    const res = await call('/api/users', { cookie: ht.cookie, body: { username: 'it_a', role: 'it_intern', reportsToId: ht.id } });
    assert.equal(res.status, 201);
    const { user, tempPassword } = await res.json();
    issued.push(tempPassword);
    assert.equal(user.pool, 'it');
    assert.equal((await call('/api/users', { cookie: ht.cookie, body: { username: 'it_bad', role: 'intern', pool: 'marketing', reportsToId: ht.id } })).status, 403);
    assert.equal((await call('/api/users', { cookie: ht.cookie, body: { username: 'it_bad2', role: 'it_intern', pool: 'marketing', reportsToId: ht.id } })).status, 422);

    const list = await (await call('/api/users?role=it_intern', { cookie: cio.cookie })).json();
    assert.deepEqual(list.items.map((u: { username: string }) => u.username), ['it_a']);
    // HR and managers cannot see IT interns at all
    assert.equal((await call(`/api/users/${user.id}`, { cookie: await loginAs('hr1') })).status, 404);
    assert.equal((await call(`/api/users/${user.id}`, { cookie: await loginAs('manager1') })).status, 404);
  });
});

describe('manager capacity (max 5 active interns)', () => {
  test('6th intern -> 409 manager_full; re-parent and re-activate are checked too', async () => {
    const hr = await loginAs('hr1');
    const mk = (username: string, mgr: string) =>
      call('/api/users', { cookie: hr, body: { username, role: 'intern', pool: 'marketing', reportsToId: id[mgr] } });
    const patch = (uid: string, body: Record<string, unknown>) => call(`/api/users/${uid}`, { method: 'PATCH', cookie: hr, body });

    // manager2 has 3 -> two more is fine
    for (const n of ['fill_b1', 'fill_b2']) {
      const r = await mk(n, 'manager2');
      assert.equal(r.status, 201, n);
      const j = await r.json();
      issued.push(j.tempPassword);
      id[n] = j.user.id;
    }
    const sixth = await mk('fill_b3', 'manager2');
    assert.equal(sixth.status, 409);
    assert.equal(await errCode(sixth), 'manager_full');

    // moving an intern in is blocked as well
    const move = await patch(id.intern_a1!, { reportsToId: id.manager2 });
    assert.equal(move.status, 409);
    assert.equal(await errCode(move), 'manager_full');

    // a deactivated intern frees a seat...
    assert.equal((await patch(id.fill_b2!, { isActive: false })).status, 200);
    const seventh = await mk('fill_b3', 'manager2');
    assert.equal(seventh.status, 201);
    issued.push((await seventh.json()).tempPassword);
    // ...and re-activating the old one now needs a seat that is gone
    const react = await patch(id.fill_b2!, { isActive: true });
    assert.equal(react.status, 409);
    assert.equal(await errCode(react), 'manager_full');

    // manager1 has 4 active: one fits, the next does not
    assert.equal((await patch(id.intern_b1!, { reportsToId: id.manager1 })).status, 200);
    assert.equal((await patch(id.intern_b2!, { reportsToId: id.manager1 })).status, 409);
    assert.equal((await patch(id.intern_b1!, { reportsToId: id.manager2 })).status, 200); // back (manager2 has room again)

    const active = (await db.select({ n: count() }).from(users)
      .where(and(eq(users.reportsToId, id.manager2!), eq(users.role, 'intern'), eq(users.isActive, true))))[0]!.n;
    assert.equal(active, 5);
  });
});

describe('scope', () => {
  test('manager sees only own subtree; other team -> 404', async () => {
    const cookie = await loginAs('manager1');
    const mine = await db.select({ u: users.username }).from(users).where(eq(users.reportsToId, id.manager1!));
    const list = await (await call('/api/users?pageSize=100', { cookie })).json();
    const names = list.items.map((u: { username: string }) => u.username).sort();
    assert.deepEqual(names, ['manager1', ...mine.map((m) => m.u)].sort());
    assert.ok(!names.some((n: string) => n.startsWith('intern_b')));

    assert.equal((await call(`/api/users/${id.intern_a1}`, { cookie })).status, 200);
    assert.equal((await call(`/api/users/${id.intern_b1}`, { cookie })).status, 404);
    assert.equal((await call(`/api/users/${id.ceo}`, { cookie })).status, 404);
    assert.equal((await call('/api/users/not-a-uuid', { cookie })).status, 404);
    assert.equal((await call(`/api/users/${crypto.randomUUID()}`, { cookie })).status, 404);
    // even with a filter that points at the other team, nothing leaks
    const filtered = await (await call(`/api/users?teamId=${teamId.M2}`, { cookie })).json();
    assert.equal(filtered.total, 0);
  });

  test('HR sees managers/interns but not the C-level', async () => {
    const cookie = await loginAs('hr1');
    assert.equal((await call(`/api/users/${id.intern_b1}`, { cookie })).status, 200);
    assert.equal((await call(`/api/users/${id.president}`, { cookie })).status, 404);
    assert.equal((await call(`/api/users/${id.copresident}`, { cookie: cookie })).status, 404);
    const res = await call(`/api/users/${id.copresident}`, { method: 'PATCH', cookie, body: { isActive: false } });
    assert.equal(res.status, 404); // out of scope: 404 before anything else
  });
});

describe('list filters + paging', () => {
  test('filters, search, paging shape', async () => {
    const ceo = await loginAs('ceo');
    const total = (await db.select({ n: count() }).from(users))[0]!.n;

    const p1 = await (await call('/api/users?pageSize=2&page=1', { cookie: ceo })).json();
    assert.equal(p1.items.length, 2);
    assert.equal(p1.total, total);
    assert.equal(p1.page, 1);
    assert.equal(p1.pageSize, 2);
    for (const k of ['id', 'username', 'fullName', 'role', 'pool', 'teamId', 'teamName', 'reportsToId', 'reportsToUsername', 'isActive', 'lastLoginAt']) {
      assert.ok(k in p1.items[0], `missing ${k}`);
    }
    assert.equal((await (await call(`/api/users?page=${total}&pageSize=100`, { cookie: ceo })).json()).items.length, 0);
    assert.equal((await call('/api/users?pageSize=101', { cookie: ceo })).status, 400);

    const mgrs = await (await call('/api/users?role=manager', { cookie: ceo })).json();
    assert.ok(mgrs.items.every((u: { role: string }) => u.role === 'manager'));
    assert.ok(mgrs.items.map((u: { username: string }) => u.username).includes('manager1'));

    const byTeam = await (await call(`/api/users?teamId=${teamId.M1}&role=intern&active=true`, { cookie: ceo })).json();
    assert.ok(byTeam.items.length >= 3);
    assert.ok(byTeam.items.every((u: { teamName: string }) => u.teamName === 'M1'));

    const q = await (await call('/api/users?q=INTERN_A', { cookie: ceo })).json(); // case-insensitive
    assert.ok(q.total >= 3 && q.items.every((u: { username: string }) => u.username.includes('intern_a')));
    assert.equal((await (await call('/api/users?q=%25', { cookie: ceo })).json()).total, 0); // '%' is a literal, not a wildcard

    const inactive = await (await call('/api/users?active=false', { cookie: ceo })).json();
    assert.ok(inactive.items.every((u: { isActive: boolean }) => !u.isActive));
    assert.ok(inactive.items.map((u: { username: string }) => u.username).includes('fill_b2'));
    assert.equal((await call('/api/users?role=wizard', { cookie: ceo })).status, 400);
  });
});

describe('update user', () => {
  test('edit team / pool; validation', async () => {
    const hr = await loginAs('hr1');
    const patch = (body: unknown) => call(`/api/users/${id.intern_a1}`, { method: 'PATCH', cookie: hr, body });
    const r = await patch({ teamId: teamId.M2, pool: 'community' });
    assert.equal(r.status, 200);
    const row = await r.json();
    assert.equal(row.teamName, 'M2');
    assert.equal(row.pool, 'community');
    assert.equal((await patch({ teamId: teamId.M1, pool: 'marketing' })).status, 200);
    assert.equal((await patch({})).status, 400);
    assert.equal((await patch({ nonsense: 1 })).status, 400);
    assert.equal((await patch({ pool: 'it' })).status, 422);
    assert.equal((await patch({ pool: null })).status, 422);
    assert.equal((await patch({ teamId: crypto.randomUUID() })).status, 422);
    assert.equal((await patch({ reportsToId: id.hr1 })).status, 422); // an intern cannot report to HR
  });

  test('role changes: only roles you may create, parent must fit, reports must still fit', async () => {
    const hr = await loginAs('hr1');
    const ceo = await loginAs('ceo');
    const patch = (cookie: string, uid: string, body: unknown) => call(`/api/users/${uid}`, { method: 'PATCH', cookie, body });
    assert.equal((await patch(hr, id.manager1!, { role: 'cm' })).status, 403); // HR cannot hand out cm
    assert.equal((await patch(hr, id.manager1!, { role: 'intern' })).status, 422); // parent (hr) is not a manager
    // ceo may make manager1 an HR under the co-president, but its interns would be orphaned -> blocked
    const blocked = await patch(ceo, id.manager1!, { role: 'hr', reportsToId: id.copresident });
    assert.equal(blocked.status, 409);
    const [m1] = await db.select({ role: users.role }).from(users).where(eq(users.id, id.manager1!));
    assert.equal(m1!.role, 'manager'); // rolled back
  });

  test('self-protection and CEO protection', async () => {
    const president = await loginAs('president');
    const hr = await loginAs('hr1');
    const patch = (cookie: string, uid: string, body: unknown) => call(`/api/users/${uid}`, { method: 'PATCH', cookie, body });
    assert.equal((await patch(president, id.president!, { isActive: false })).status, 403);
    assert.equal((await patch(president, id.president!, { role: 'cfo' })).status, 403);
    assert.equal((await patch(hr, id.hr1!, { isActive: false })).status, 403);
    assert.equal((await patch(hr, id.hr1!, { role: 'manager' })).status, 403);
    // only a ceo may touch a ceo
    assert.equal((await patch(president, id.ceo!, { isActive: false })).status, 403);
    assert.equal((await call(`/api/users/${id.ceo}/reset-password`, { method: 'POST', cookie: president })).status, 403);
    // a co-president cannot touch their boss
    assert.equal((await patch(await loginAs('copresident'), id.president!, { isActive: false })).status, 403);
    const [c] = await db.select({ a: users.isActive }).from(users).where(eq(users.id, id.ceo!));
    assert.equal(c!.a, true);
  });

  test('deactivate kills sessions and blocks login; reactivate restores', async () => {
    const hr = await loginAs('hr1');
    const internCookie = await loginAs('intern_a2');
    assert.equal((await call('/api/auth/me', { cookie: internCookie })).status, 200);

    const off = await call(`/api/users/${id.intern_a2}`, { method: 'PATCH', cookie: hr, body: { isActive: false } });
    assert.equal(off.status, 200);
    assert.equal((await off.json()).isActive, false);
    assert.equal((await call('/api/auth/me', { cookie: internCookie })).status, 401);
    const denied = await call('/api/auth/login', { body: { username: 'intern_a2', password: PW } });
    assert.equal(denied.status, 401);
    const left = (await db.select({ n: count() }).from(sessions).where(eq(sessions.userId, id.intern_a2!)))[0]!.n;
    assert.equal(left, 0);

    assert.equal((await call(`/api/users/${id.intern_a2}`, { method: 'PATCH', cookie: hr, body: { isActive: true } })).status, 200);
    await loginAs('intern_a2');
  });
});

describe('reset password', () => {
  test('HR resets an intern: old password dead, sessions killed, must change on next login', async () => {
    const hr = await loginAs('hr1');
    const oldSession = await loginAs('intern_a3');
    const res = await call(`/api/users/${id.intern_a3}/reset-password`, { method: 'POST', cookie: hr });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const { tempPassword } = await res.json();
    issued.push(tempPassword);
    assert.equal(tempPassword.length, 12);

    assert.equal((await call('/api/auth/me', { cookie: oldSession })).status, 401);
    assert.equal((await call('/api/auth/login', { body: { username: 'intern_a3', password: PW } })).status, 401);
    const cookie = await loginAs('intern_a3', tempPassword);
    assert.equal((await (await call('/api/auth/me', { cookie })).json()).user.mustChangePassword, true);
  });

  test('guards: manager 403, self 403, out of scope 404, unknown 404', async () => {
    const post = (cookie: string, uid: string) => call(`/api/users/${uid}/reset-password`, { method: 'POST', cookie });
    assert.equal((await post(await loginAs('manager1'), id.intern_a1!)).status, 403);
    const hr = await loginAs('hr1');
    assert.equal((await post(hr, id.hr1!)).status, 403);
    assert.equal((await post(hr, id.president!)).status, 404);
    assert.equal((await post(hr, crypto.randomUUID())).status, 404);
    assert.equal((await post(hr, 'nope')).status, 404);
  });
});

describe('audit', () => {
  test('user.create / user.update / user.reset_password are recorded, never with a password', async () => {
    const rows = await db.select().from(auditLog);
    const actions = new Set(rows.map((r) => r.action));
    for (const a of ['user.create', 'user.update', 'user.reset_password']) assert.ok(actions.has(a), a);
    const dump = JSON.stringify(rows);
    assert.ok(issued.length > 5);
    for (const pw of issued) assert.ok(!dump.includes(pw), 'temp password leaked into audit_log');
    assert.ok(!dump.includes('passwordHash'));
    const upd = rows.find((r) => r.action === 'user.update');
    assert.ok((upd!.meta as { changes?: unknown }).changes);
  });
});
