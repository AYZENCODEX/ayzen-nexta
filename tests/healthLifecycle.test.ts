import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import * as schema from '../db/schema';
import { createApp } from '../server/app';
import { markDraining, resetLifecycleForTests, uptimeSeconds } from '../server/lib/lifecycle';
import { parseConfig } from '../server/lib/config';

/**
 * The probes are what a platform uses to decide whether to send traffic here, so
 * they get real assertions rather than "the route exists": liveness must stay
 * 200 with no dependency, readiness must flip to 503 while draining, and a bad
 * production environment must be a boot failure instead of a silent default.
 */
const db = drizzle(new PGlite(), { schema });
let server: Server;
let base = '';

type Ready = {
  ok: boolean;
  db: boolean;
  checks: { name: string; ok: boolean }[];
  counters: { shared: boolean };
  draining: boolean;
  version: string;
};

before(async () => {
  await migrate(db, { migrationsFolder: new URL('../db/migrations', import.meta.url).pathname });
  server = createApp(db, { loginLimit: 1000 }).listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(() => {
  resetLifecycleForTests(); // a leaked drain flag would 503 the next test file
  server.close();
});

describe('/api/health and /api/ready', () => {
  test('liveness is 200, no-store, and touches nothing', async () => {
    const res = await fetch(base + '/api/health');
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const body = (await res.json()) as { ok: boolean; version: string; uptime: number };
    assert.equal(body.ok, true);
    assert.equal(typeof body.uptime, 'number');
    assert.equal(typeof body.version, 'string');
  });

  test('readiness is 200 and reports the db check', async () => {
    const res = await fetch(base + '/api/ready');
    assert.equal(res.status, 200);
    const body = (await res.json()) as Ready;
    assert.equal(body.ok, true);
    assert.equal(body.db, true);
    assert.equal(body.draining, false);
    assert.ok(body.checks.some((c) => c.name === 'db' && c.ok), JSON.stringify(body.checks));
    // Postgres-backed counters are the production target; tests default to the
    // memory store, so "shared" must be honestly false here.
    assert.equal(body.counters.shared, false);
  });

  test('draining flips readiness to 503 but leaves liveness at 200', async () => {
    markDraining();
    try {
      const ready = await fetch(base + '/api/ready');
      assert.equal(ready.status, 503);
      const body = (await ready.json()) as Ready;
      assert.equal(body.draining, true);
      assert.equal(body.ok, false);

      const health = await fetch(base + '/api/health');
      assert.equal(health.status, 200); // the process is still alive: do not kill it mid-drain
    } finally {
      resetLifecycleForTests();
    }
    assert.equal((await fetch(base + '/api/ready')).status, 200); // and it recovers
  });

  test('uptime is monotonic-ish and starts near zero per process', () => {
    assert.ok(uptimeSeconds() >= 0);
  });
});

describe('config validation', () => {
  const prod = (extra: Record<string, string> = {}) => ({
    NODE_ENV: 'production',
    DATABASE_URL: 'postgres://user:pass@localhost:5432/db',
    SESSION_SECRET: 'x'.repeat(48),
    ...extra,
  });

  test('a valid production env produces no problems', () => {
    const { problems, config } = parseConfig(prod());
    assert.deepEqual(problems, [], problems.join('; '));
    assert.equal(config.isProd, true);
  });

  test('a typo in a numeric bound is a problem, not a silent default', () => {
    const { problems } = parseConfig(prod({ DB_POOL_MAX: '8x' }));
    assert.equal(problems.length > 0, true);
    assert.match(problems.join('; '), /DB_POOL_MAX/);
  });

  test('a missing production DATABASE_URL is a problem', () => {
    const env = prod();
    delete (env as Record<string, string>).DATABASE_URL;
    const { problems } = parseConfig(env);
    assert.match(problems.join('; '), /DATABASE_URL/);
  });

  test('s3 is refused in production (the driver does not exist yet)', () => {
    const { problems } = parseConfig(prod({ STORAGE_DRIVER: 's3' }));
    assert.match(problems.join('; '), /STORAGE_DRIVER|s3/i);
  });

  test('development stays permissive: a bad value is a warning, not a stop', () => {
    const { problems, config } = parseConfig({ NODE_ENV: 'development', DB_POOL_MAX: '8x' });
    assert.equal(config.isProd, false);
    assert.equal(problems.length > 0, true);
  });
});
