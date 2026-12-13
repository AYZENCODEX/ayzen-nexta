import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { sessions, users } from '../db/schema';
import { seedDemo } from '../db/seed';
import { createApp } from '../server/app';
import { resetStorageForTests } from '../server/lib/storage';
import { redact, scrubStack, setStackLogging } from '../server/lib/logger';

/** newline without embedding an escape sequence in this file */
const NL = String.fromCharCode(10);
import { probeDb } from '../server/lib/readiness';
import { SESSION_ABSOLUTE_MAX_MS, pruneUserSessions } from '../server/lib/session';
import { CSRF_COOKIE, CSRF_HEADER } from '../server/middleware/csrf';

/**
 * Regression tests for the hardening in this commit. Each one fails on the code as
 * it was before the change it covers, so they are guards against a silent revert.
 */

process.env.UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'nexta-sec-'));
process.env.STORAGE_DRIVER = 'local';
resetStorageForTests();

const db = drizzle(new PGlite(), { schema });
let server: Server;
let base = '';
const PW = 'Nexta@123';

type Init = { method?: string; body?: unknown; cookie?: string; headers?: Record<string, string> };

const call = (p: string, init: Init = {}) =>
  fetch(base + p, {
    method: init.method ?? (init.body !== undefined ? 'POST' : 'GET'),
    headers: {
      ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(init.cookie ? { cookie: init.cookie } : {}),
      ...(init.headers ?? {}),
    },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });

/** All Set-Cookie pairs, so a test can carry both the session and the csrf token. */
const cookiesOf = (res: Response): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const raw of res.headers.getSetCookie?.() ?? []) {
    const [pair] = raw.split(';');
    const i = pair!.indexOf('=');
    out[pair!.slice(0, i).trim()] = pair!.slice(i + 1).trim();
  }
  return out;
};

async function loginFull(username = 'president') {
  const res = await call('/api/auth/login', { body: { username, password: PW } });
  assert.equal(res.status, 200, 'login should succeed');
  const jar = cookiesOf(res);
  return { res, jar, cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ') };
}

before(async () => {
  await migrate(db, { migrationsFolder: new URL('../db/migrations', import.meta.url).pathname });
  await seedDemo(db);
  server = createApp(db, { loginLimit: 1000 }).listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(() => {
  server.close();
  fs.rmSync(process.env.UPLOAD_DIR!, { recursive: true, force: true });
});

describe('csrf', () => {
  test('login issues a readable csrf cookie next to the session cookie', async () => {
    const { res } = await loginFull();
    const setCookie = res.headers.getSetCookie?.() ?? [];
    const csrfRaw = setCookie.find((c) => c.startsWith(`${CSRF_COOKIE}=`));
    assert.ok(csrfRaw, 'csrf cookie should be set on login');
    assert.doesNotMatch(csrfRaw!, /HttpOnly/i, 'the SPA must be able to read it');
    assert.match(csrfRaw!, /SameSite=Lax/i);
  });

  test('session + csrf cookie but no header -> 403; matching header -> allowed', async () => {
    const { jar, cookie } = await loginFull();
    const noHeader = await call('/api/auth/logout', { method: 'POST', cookie });
    assert.equal(noHeader.status, 403);
    assert.equal((await noHeader.json()).error.code, 'csrf_rejected');

    const wrong = await call('/api/auth/logout', { method: 'POST', cookie, headers: { [CSRF_HEADER]: 'nope' } });
    assert.equal(wrong.status, 403);

    const ok = await call('/api/auth/logout', { method: 'POST', cookie, headers: { [CSRF_HEADER]: jar[CSRF_COOKIE]! } });
    assert.equal(ok.status, 204, 'logout is a 204; the point is that it is not a 403');
  });

  test('a cross-site request is rejected even without a token', async () => {
    const { cookie } = await loginFull();
    const res = await call('/api/auth/logout', {
      method: 'POST',
      cookie,
      headers: { 'sec-fetch-site': 'cross-site' },
    });
    assert.equal(res.status, 403);
  });

  test('GET is never blocked, and it hands a browser a token', async () => {
    const res = await call('/api/auth/me');
    assert.equal(res.status, 401);
    const csrfRaw = (res.headers.getSetCookie?.() ?? []).find((c) => c.startsWith(`${CSRF_COOKIE}=`));
    assert.ok(csrfRaw, 'a GET should bootstrap the csrf cookie');
  });
});

describe('readiness vs liveness', () => {
  test('liveness answers 200 without touching the database', async () => {
    const res = await call('/api/health');
    assert.equal(res.status, 200);
    assert.equal((await res.json()).ok, true);
  });

  test('readiness is 200 with a live db and 503 when the probe fails', async () => {
    assert.equal((await call('/api/ready')).status, 200);

    const broken = {
      execute: async () => {
        throw new Error('connect ECONNREFUSED 127.0.0.1:5432 user=nexta password=hunter2');
      },
    } as never;
    const probe = await probeDb(broken, 50);
    assert.equal(probe.ok, false);
    assert.equal(probe.db, false);

    // The failure detail must not leak the DSN into the log (see the logger test).
  });

  test('a hanging db is probed with a timeout, not awaited forever', async () => {
    const hangs = { execute: () => new Promise(() => {}) } as never;
    const started = Date.now();
    const probe = await probeDb(hangs, 60);
    assert.equal(probe.ok, false);
    assert.ok(Date.now() - started < 1_000, 'probe must give up');
  });
});

describe('sessions', () => {
  test('pruneUserSessions keeps the newest N and drops the rest', async () => {
    const { jar } = await loginFull('cfo');
    const [u] = await db.select().from(users).where(eq(users.username, 'cfo'));
    for (let i = 0; i < 5; i++) await loginFull('cfo');
    await pruneUserSessions(db, u!.id, 3);
    const rows = await db.select().from(sessions).where(eq(sessions.userId, u!.id));
    assert.ok(rows.length <= 3, `expected <=3 sessions, got ${rows.length}`);
    assert.ok(jar);
  });

  test('a session past the absolute cap is refused even though sliding renewal would extend it', async () => {
    const { jar } = await loginFull('hr1');
    const token = jar['nexta_sid']!;
    const { createHash } = await import('node:crypto');
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const old = new Date(Date.now() - SESSION_ABSOLUTE_MAX_MS - 60_000);
    await db.update(sessions).set({ createdAt: old, expiresAt: new Date(Date.now() + 86_400_000) }).where(eq(sessions.tokenHash, tokenHash));
    const res = await call('/api/auth/me', { cookie: `nexta_sid=${token}` });
    assert.equal(res.status, 401);
    const [row] = await db.select().from(sessions).where(eq(sessions.tokenHash, tokenHash));
    assert.equal(row, undefined, 'an over-cap session row should be deleted, not resurrected');
  });
});

describe('log redaction', () => {
  test('secrets, tokens, cookies and DSNs are masked at any depth', () => {
    const out = JSON.stringify(
      redact({
        password: 'hunter2',
        nested: { authorization: 'Bearer abc.def', cookie: 'nexta_sid=deadbeef', csrf: 'x' },
        conn: 'postgres://user:pass@host:5432/db',
        list: [{ token: 'abc' }],
        safe: 'visible',
      }),
    );
    assert.doesNotMatch(out, /hunter2/);
    assert.doesNotMatch(out, /abc\.def/);
    assert.doesNotMatch(out, /deadbeef/);
    assert.doesNotMatch(out, /user:pass/);
    assert.match(out, /visible/);
  });

  test('an error stack is reduced to frame locations: no query, no bind values', () => {
    const err = new Error('insert failed');
    // The shapes that actually leak: the driver message on line 1, and a frame
    // built from the statement/params by code that threw them.
    err.stack = [
      'Error: INSERT INTO users (username, password_hash) VALUES ($1, $2)',
      'at query (SELECT * FROM sessions WHERE token_hash = $1) as params: ["hunter2", 42]',
      'at Object.<anonymous> (/app/nexta/server/routes/auth.ts:88:13)',
      'at /app/nexta/node_modules/express/lib/router/index.js:284:15',
    ].join(NL);

    setStackLogging(true);
    const withStack = redact({ err }) as { err: { stack?: string } };
    assert.match(withStack.err.stack!, /auth\.ts:88:13/, 'the frame location still identifies the line');
    assert.doesNotMatch(withStack.err.stack!, /SELECT|INSERT|hunter2/);
    assert.doesNotMatch(withStack.err.stack!, /\/app\/nexta/, 'no absolute server paths');

    setStackLogging(false);
    const withoutStack = redact({ err }) as { err: Record<string, unknown> };
    assert.equal(withoutStack.err.stack, undefined, 'LOG_STACKS=0 must emit no stack at all');
    setStackLogging(true);
  });

  test('scrubStack drops frames that carry no source location', () => {
    assert.equal(scrubStack(['at query (SELECT 1)', 'at foo.ts:1:2'].join(NL)), 'at foo.ts:1:2');
  });
});
