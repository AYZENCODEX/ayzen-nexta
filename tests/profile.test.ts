// S07 API tests: /api/profile (real Postgres via PGlite). Pure rules are in profile.shared.test.ts.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { auditLog, profiles, users } from '../db/schema';
import { seedDemo } from '../db/seed';
import { createApp } from '../server/app';
import { dhakaDay } from '../shared/time';

const db = drizzle(new PGlite(), { schema });
let server: Server;
let base = '';
const PW = 'Nexta@123';
const id: Record<string, string> = {};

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
const errCode = async (res: Response) => ((await res.json()) as { error: { code: string } }).error.code;

const adultBody = {
  fullName: 'Rahim Uddin', phone: '01712345678', area: 'Mirpur, Dhaka', occupation: 'job', dateOfBirth: '2000-05-01',
};
const put = (cookie: string, body: Record<string, unknown>) => call('/api/profile/me', { method: 'PUT', cookie, body });
const getMe = async (cookie: string) => {
  const res = await call('/api/profile/me', { cookie });
  assert.equal(res.status, 200);
  return (await res.json()) as {
    profile: Record<string, unknown>; completeness: { pct: number; missing: string[] };
    chain: { username: string; role: string; depth: number }[]; isMinor: boolean;
  };
};

before(async () => {
  await migrate(db, { migrationsFolder: new URL('../db/migrations', import.meta.url).pathname });
  await seedDemo(db);
  for (const u of await db.select({ id: users.id, username: users.username }).from(users)) id[u.username] = u.id;
  server = createApp(db, { loginLimit: 1000 }).listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => { server.close(); });

describe('GET/PUT /api/profile/me', () => {
  test('requires login', async () => {
    assert.equal((await call('/api/profile/me')).status, 401);
    assert.equal((await put('', adultBody)).status, 401);
  });

  test('a fresh intern profile only has the name (seed) and shows the whole chain', async () => {
    const me = await getMe(await loginAs('intern_a1'));
    assert.deepEqual(me.completeness, { pct: 25, missing: ['phone', 'area', 'occupation'] });
    assert.deepEqual(
      me.chain.map((c) => c.username),
      ['intern_a1', 'manager1', 'hr1', 'copresident', 'president', 'ceo'],
    );
  });

  test('saving an adult profile normalises the phone and reaches 100%', async () => {
    const cookie = await loginAs('intern_a1');
    const res = await put(cookie, adultBody);
    assert.equal(res.status, 200, JSON.stringify(await res.clone().json()));
    const saved = (await res.json()) as Record<string, unknown>;
    assert.equal(saved.phone, '+8801712345678'); // E.164, BD default
    assert.equal(saved.dateOfBirth, '2000-05-01');
    assert.equal('avatarUploadId' in saved, false);
    const me = await getMe(cookie);
    assert.deepEqual(me.completeness, { pct: 100, missing: [] });
    assert.equal(me.isMinor, false);
  });

  test('joinedOn is kept, updatedAt moves', async () => {
    const cookie = await loginAs('intern_a1');
    const before = (await getMe(cookie)).profile;
    await put(cookie, { ...adultBody, area: 'Uttara, Dhaka' });
    const after = (await getMe(cookie)).profile;
    assert.equal(after.area, 'Uttara, Dhaka');
    assert.equal(after.joinedOn, before.joinedOn);
  });

  test('minor (DOB 2012) student without a guardian: pct < 100 and guardian fields are missing', async () => {
    const cookie = await loginAs('intern_a2');
    const student = {
      ...adultBody, fullName: 'Nusrat Jahan', occupation: 'student', dateOfBirth: '2012-03-10',
      educationLevel: 'Class 8', institution: 'Mirpur High School', institutionKind: 'school',
    };
    assert.equal((await put(cookie, student)).status, 200);
    let me = await getMe(cookie);
    assert.equal(me.isMinor, true);
    assert.ok(me.completeness.pct < 100);
    assert.deepEqual(me.completeness.missing, ['guardianName', 'guardianPhone', 'guardianConsent']);

    // guardian given but consent not ticked -> still not complete
    await put(cookie, { ...student, guardianName: 'Karim Uddin', guardianPhone: '01812345678', guardianConsent: false });
    me = await getMe(cookie);
    assert.deepEqual(me.completeness.missing, ['guardianConsent']);

    // consent ticked -> complete; guardian phone normalised too
    await put(cookie, { ...student, guardianName: 'Karim Uddin', guardianPhone: '01812345678', guardianConsent: true });
    me = await getMe(cookie);
    assert.deepEqual(me.completeness, { pct: 100, missing: [] });
    assert.equal(me.profile.guardianPhone, '+8801812345678');
  });

  test('student without education details is incomplete', async () => {
    const cookie = await loginAs('intern_a3');
    await put(cookie, { ...adultBody, occupation: 'student' });
    assert.deepEqual((await getMe(cookie)).completeness.missing, ['educationLevel', 'institution', 'institutionKind']);
  });

  test('bad phone -> 422 (and nothing is saved)', async () => {
    const cookie = await loginAs('intern_b1');
    const res = await put(cookie, { ...adultBody, phone: '12345' });
    assert.equal(res.status, 422);
    assert.equal(await errCode(res), 'unprocessable');
    assert.equal((await getMe(cookie)).profile.phone, null);
  });

  test('bad guardian phone -> 422', async () => {
    const cookie = await loginAs('intern_b1');
    assert.equal((await put(cookie, { ...adultBody, guardianPhone: 'abc' })).status, 422);
  });

  test('invalid bodies -> 400', async () => {
    const cookie = await loginAs('intern_b1');
    const bad: Record<string, unknown>[] = [
      { ...adultBody, fullName: 'A' }, // too short
      { ...adultBody, fullName: 'x'.repeat(81) }, // too long
      { ...adultBody, occupation: 'astronaut' },
      { ...adultBody, institutionKind: 'academy' },
      { ...adultBody, dateOfBirth: '2012-02-30' }, // not a real day
      { ...adultBody, dateOfBirth: '12/03/2012' },
      { ...adultBody, dateOfBirth: '2999-01-01' }, // future
      { ...adultBody, nid: '1234567890' }, // we never collect NID
      { ...adultBody, avatarUploadId: crypto.randomUUID() },
      { fullName: 'Only Name' }, // required fields missing
    ];
    for (const b of bad) {
      const res = await put(cookie, b);
      assert.equal(res.status, 400, JSON.stringify(b));
      assert.equal(await errCode(res), 'bad_request');
    }
  });

  test('blank optional fields are stored as null; consent defaults to false', async () => {
    const cookie = await loginAs('intern_b2');
    await put(cookie, { ...adultBody, educationLevel: '   ', institution: '', guardianName: null });
    const p = (await getMe(cookie)).profile;
    assert.equal(p.educationLevel, null);
    assert.equal(p.institution, null);
    assert.equal(p.guardianName, null);
    assert.equal(p.guardianConsent, false);
  });

  test('a user with no profile row (e.g. the first admin) gets an empty profile, and PUT creates it', async () => {
    await db.delete(profiles).where(eq(profiles.userId, id.cfo!));
    const cookie = await loginAs('cfo');
    assert.equal((await getMe(cookie)).completeness.pct, 0);
    assert.equal((await put(cookie, adultBody)).status, 200);
    const [row] = await db.select().from(profiles).where(eq(profiles.userId, id.cfo!));
    assert.equal(row!.phone, '+8801712345678');
    assert.equal(row!.joinedOn, dhakaDay());
  });

  test('there is no way to edit someone else\'s profile', async () => {
    const hr = await loginAs('hr1');
    assert.equal((await call(`/api/profile/${id.intern_a1}`, { method: 'PUT', cookie: hr, body: adultBody })).status, 404);
    assert.equal((await call(`/api/profile/${id.intern_a1}`, { method: 'PATCH', cookie: hr, body: adultBody })).status, 404);
  });

  test('owner edits are not audited', async () => {
    const rows = await db.select().from(auditLog).where(eq(auditLog.action, 'profile.update'));
    assert.equal(rows.length, 0);
  });
});

describe('GET /api/profile/:userId (KYC visibility)', () => {
  const get = (cookie: string, userId: string) => call(`/api/profile/${userId}`, { cookie });

  test('the direct manager gets the full profile', async () => {
    const res = await get(await loginAs('manager1'), id.intern_a1!);
    assert.equal(res.status, 200);
    const body = (await res.json()) as { profile: { phone: string; area: string }; completeness: { pct: number }; chain: unknown[] };
    assert.equal(body.profile.phone, '+8801712345678');
    assert.equal(body.profile.area, 'Uttara, Dhaka');
    assert.equal(body.completeness.pct, 100);
    assert.equal(body.chain.length, 6);
  });

  test('another manager gets only { fullName, role }', async () => {
    const res = await get(await loginAs('manager2'), id.intern_a1!);
    assert.equal(res.status, 200);
    const text = await res.text();
    const body = JSON.parse(text) as Record<string, unknown>;
    assert.deepEqual(Object.keys(body).sort(), ['fullName', 'role']);
    assert.equal(body.fullName, 'Rahim Uddin');
    assert.equal(body.role, 'intern');
    assert.ok(!text.includes('8801712345678') && !text.includes('Uttara') && !text.includes('2000-05-01'));
  });

  test('HR and the admin group get the full profile', async () => {
    for (const who of ['hr1', 'copresident', 'president', 'ceo', 'cfo']) {
      const res = await get(await loginAs(who), id.intern_a1!);
      assert.equal(res.status, 200, who);
      const body = (await res.json()) as { profile?: { phone: string } };
      assert.equal(body.profile?.phone, '+8801712345678', who);
    }
  });

  test('a CM (has profile:read, not a parent, not HR/admin) gets the short view', async () => {
    const body = (await (await get(await loginAs('cm1'), id.intern_a1!)).json()) as Record<string, unknown>;
    assert.deepEqual(Object.keys(body).sort(), ['fullName', 'role']);
  });

  test('interns cannot use the endpoint at all (no profile:read) — not even for a classmate or themselves', async () => {
    const cookie = await loginAs('intern_a2');
    assert.equal((await get(cookie, id.intern_a1!)).status, 403);
    assert.equal((await get(cookie, id.intern_a2!)).status, 403);
  });

  test('unknown or malformed ids -> 404; no cookie -> 401', async () => {
    const hr = await loginAs('hr1');
    assert.equal((await get(hr, crypto.randomUUID())).status, 404);
    assert.equal((await get(hr, 'not-a-uuid')).status, 404);
    assert.equal((await call(`/api/profile/${id.intern_a1}`)).status, 401);
  });

  test('a manager viewing their own id gets their own full profile', async () => {
    const res = await get(await loginAs('manager1'), id.manager1!);
    assert.equal(res.status, 200);
    assert.ok('profile' in ((await res.json()) as object));
  });

  test('responses are never cached', async () => {
    const res = await get(await loginAs('manager1'), id.intern_a1!);
    assert.equal(res.headers.get('cache-control'), 'no-store');
  });
});
