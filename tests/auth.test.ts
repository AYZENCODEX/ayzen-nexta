import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { users, sessions } from '../db/schema';
import { seedDemo } from '../db/seed';
import { createApp } from '../server/app';

const db = drizzle(new PGlite(), { schema });
let server: Server;
let base = '';
const PW = 'Nexta@123';

const call = (path: string, init: { method?: string; body?: unknown; cookie?: string } = {}) =>
  fetch(base + path, {
    method: init.method ?? (init.body !== undefined ? 'POST' : 'GET'),
    headers: { 'content-type': 'application/json', ...(init.cookie ? { cookie: init.cookie } : {}) },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
const cookieOf = (res: Response) => (res.headers.get('set-cookie') ?? '').split(';')[0]!;
const login = (username: string, password = PW) => call('/api/auth/login', { body: { username, password } });

before(async () => {
  await migrate(db, { migrationsFolder: new URL('../db/migrations', import.meta.url).pathname });
  await seedDemo(db);
  server = createApp(db, { loginLimit: 1000 }).listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => { server.close(); });

describe('auth api', () => {
  test('ok login returns user + portal + cookie; /me works', async () => {
    const res = await login('ceo');
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.user.role, 'ceo');
    assert.equal(body.portal, 'admin');
    assert.equal('passwordHash' in body.user, false);
    const me = await call('/api/auth/me', { cookie: cookieOf(res) });
    assert.equal(me.status, 200);
    assert.equal((await me.json()).user.username, 'ceo');
    const [row] = await db.select().from(users).where(eq(users.username, 'ceo'));
    assert.ok(row!.lastLoginAt);
  });

  test('username is case-insensitive and trimmed', async () => {
    assert.equal((await login('  CEO ')).status, 200);
  });

  test('cookie flags + token stored only as sha256 hash', async () => {
    const res = await login('president');
    const raw = res.headers.get('set-cookie')!;
    assert.match(raw, /^nexta_sid=/);
    assert.match(raw, /HttpOnly/i);
    assert.match(raw, /SameSite=Lax/i);
    assert.match(raw, /Path=\//);
    assert.doesNotMatch(raw, /Secure/i); // not production
    const token = cookieOf(res).split('=')[1]!;
    const rows = await db.select().from(sessions);
    assert.ok(rows.every((s) => s.tokenHash !== token && /^[0-9a-f]{64}$/.test(s.tokenHash)));
  });

  test('bad password and unknown user give the same 401 body', async () => {
    const a = await login('hr1', 'wrong-password-1');
    const b = await login('no_such_user', 'wrong-password-1');
    assert.equal(a.status, 401);
    assert.equal(b.status, 401);
    assert.deepEqual(await a.json(), await b.json());
  });

  test('/me and /logout without cookie -> 401; garbage cookie -> 401', async () => {
    assert.equal((await call('/api/auth/me')).status, 401);
    assert.equal((await call('/api/auth/logout', { method: 'POST' })).status, 401);
    assert.equal((await call('/api/auth/me', { cookie: 'nexta_sid=garbage' })).status, 401);
  });

  test('logout kills the session and clears the cookie', async () => {
    const res = await login('cmo');
    const cookie = cookieOf(res);
    const out = await call('/api/auth/logout', { method: 'POST', cookie });
    assert.equal(out.status, 204);
    assert.match(out.headers.get('set-cookie') ?? '', /nexta_sid=;/);
    assert.equal((await call('/api/auth/me', { cookie })).status, 401);
  });

  test('inactive user cannot log in; deactivated user session dies', async () => {
    const live = await login('cro');
    const cookie = cookieOf(live);
    await db.update(users).set({ isActive: false }).where(eq(users.username, 'cro'));
    assert.equal((await call('/api/auth/me', { cookie })).status, 401);
    const res = await login('cro');
    assert.equal(res.status, 401);
    assert.equal((await res.json()).error.code, 'invalid_credentials');
  });

  test('expired session is rejected; near-expiry session is renewed', async () => {
    const res = await login('cto');
    const cookie = cookieOf(res);
    const [s] = await db.select().from(sessions).innerJoin(users, eq(users.id, sessions.userId)).where(eq(users.username, 'cto'));
    await db.update(sessions).set({ expiresAt: new Date(Date.now() + 60 * 60 * 1000) }).where(eq(sessions.id, s!.sessions.id));
    assert.equal((await call('/api/auth/me', { cookie })).status, 200);
    const [after1] = await db.select().from(sessions).where(eq(sessions.id, s!.sessions.id));
    assert.ok(after1!.expiresAt.getTime() > Date.now() + 6 * 24 * 60 * 60 * 1000);
    await db.update(sessions).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(sessions.id, s!.sessions.id));
    assert.equal((await call('/api/auth/me', { cookie })).status, 401);
  });

  test('5 failures lock the username (429), even with the right password', async () => {
    for (let i = 0; i < 5; i++) assert.equal((await login('manager1', `bad-pass-${i}`)).status, 401);
    assert.equal((await login('manager1', 'bad-pass-x')).status, 429);
    assert.equal((await login('manager1')).status, 429);
    // other users unaffected
    assert.equal((await login('manager2')).status, 200);
  });

  test('unknown usernames get locked too (no enumeration via 429)', async () => {
    for (let i = 0; i < 5; i++) await login('ghost_user', 'nope-nope-nope');
    assert.equal((await login('ghost_user', 'nope-nope-nope')).status, 429);
  });

  test('invalid body -> 400 bad_request', async () => {
    const res = await call('/api/auth/login', { body: { username: '' } });
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error.code, 'bad_request');
  });

  test('change-password flow: validation, success, other sessions die, old password dead', async () => {
    await db.update(users).set({ mustChangePassword: true }).where(eq(users.username, 'cfo'));
    const a = await login('cfo');
    assert.equal((await a.json()).user.mustChangePassword, true);
    const ca = cookieOf(a);
    const cb = cookieOf(await login('cfo'));

    const chg = (body: unknown) => call('/api/auth/change-password', { body, cookie: ca });
    assert.equal((await chg({ currentPassword: PW, newPassword: 'short' })).status, 400);
    assert.equal((await chg({ currentPassword: PW, newPassword: 'CFO' })).status, 400);
    assert.equal((await chg({ currentPassword: PW, newPassword: PW })).status, 400);
    assert.equal((await chg({ currentPassword: 'wrong-current-pw', newPassword: 'BrandNew#Pass99' })).status, 400);
    assert.equal((await call('/api/auth/change-password', { body: { currentPassword: PW, newPassword: 'BrandNew#Pass99' } })).status, 401);

    const ok = await chg({ currentPassword: PW, newPassword: 'BrandNew#Pass99' });
    assert.equal(ok.status, 204);
    assert.equal((await call('/api/auth/me', { cookie: ca })).status, 200); // current session survives
    assert.equal((await call('/api/auth/me', { cookie: cb })).status, 401); // other session killed
    assert.equal((await login('cfo', PW)).status, 401);
    const fresh = await login('cfo', 'BrandNew#Pass99');
    assert.equal(fresh.status, 200);
    assert.equal((await fresh.json()).user.mustChangePassword, false);
  });

  test('login endpoint is rate limited per IP (20 / 15 min)', async () => {
    const s2 = createApp(db).listen(0);
    const b2 = `http://127.0.0.1:${(s2.address() as AddressInfo).port}`;
    const hit = (i: number) =>
      fetch(b2 + '/api/auth/login', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: `rl_${i}`, password: 'whatever-pass' }),
      });
    for (let i = 0; i < 20; i++) assert.equal((await hit(i)).status, 401);
    assert.equal((await hit(99)).status, 429);
    s2.close();
  });
});
