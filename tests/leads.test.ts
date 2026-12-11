import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { and, eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { auditLog, leads, users } from '../db/schema';
import { seedDemo } from '../db/seed';
import { createApp } from '../server/app';
import { MAX_LEAD_ROWS } from '../shared/leadParse';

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

// 5 lines: 3 good, 1 duplicate of line 1, 1 bad number
const TEXT = ['01712345678', '01812345678', '@alice_tg', '01712345678', '0171'].join('\n');

const ck: Record<string, string> = {};

before(async () => {
  await migrate(db, { migrationsFolder: new URL('../db/migrations', import.meta.url).pathname });
  await seedDemo(db);
  for (const u of await db.select({ id: users.id, username: users.username }).from(users)) id[u.username] = u.id;
  server = createApp(db, { loginLimit: 1000 }).listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const name of ['manager1', 'manager2', 'hr1', 'ceo', 'cm1', 'intern_a1']) ck[name] = await loginAs(name);
});
after(() => { server.close(); });

describe('POST /api/leads/import', () => {
  let batchId = '';

  test('5 lines (1 duplicate, 1 bad number) -> added 3, duplicates 1, invalid 1', async () => {
    const res = await call('/api/leads/import', { cookie: ck.manager1, body: { batchName: 'Batch A', source: 'tg-group-1', text: TEXT } });
    assert.equal(res.status, 201);
    const r = await res.json();
    assert.equal(r.total, 5);
    assert.equal(r.added, 3);
    assert.equal(r.duplicates, 1);
    assert.equal(r.invalid, 1);
    assert.equal(r.invalidRows.length, 1);
    assert.equal(r.invalidRows[0].index, 4);
    assert.equal(r.invalidRows[0].reason, 'bad_phone');
    assert.equal(r.invalidRows[0].raw.phone, '0171');
    batchId = r.batchId;
    const stored = await db.select().from(leads).where(eq(leads.batchId, batchId));
    assert.equal(stored.length, 3);
    assert.ok(stored.some((l) => l.phone === '+8801712345678'));
    assert.ok(stored.some((l) => l.username === 'alice_tg'));
    assert.ok(stored.every((l) => l.addedBy === id.manager1 && l.source === 'tg-group-1' && l.status === 'new'));
  });

  test('importing the same text again -> added 0, everything duplicate', async () => {
    const res = await call('/api/leads/import', { cookie: ck.manager1, body: { batchName: 'Batch A again', text: TEXT } });
    assert.equal(res.status, 201);
    const r = await res.json();
    assert.equal(r.added, 0);
    assert.equal(r.duplicates, 4); // 1 repeated inside the text + 3 already stored
    assert.equal(r.invalid, 1);
    assert.equal((await db.select().from(leads)).length, 3); // nothing new stored
  });

  test('another manager importing an existing number is a duplicate too (global dedupe)', async () => {
    const res = await call('/api/leads/import', { cookie: ck.manager2, body: { batchName: 'M2', text: '+8801712345678\n01912345678' } });
    const r = await res.json();
    assert.equal(r.added, 1);
    assert.equal(r.duplicates, 1);
  });

  test('audit row lead.import is written with the actor', async () => {
    const rows = await db.select().from(auditLog).where(and(eq(auditLog.action, 'lead.import'), eq(auditLog.entityId, batchId)));
    assert.equal(rows.length, 1);
    assert.equal(rows[0]!.actorId, id.manager1);
    assert.equal((rows[0]!.meta as { added: number }).added, 3);
  });

  test('HR may import; intern / cm -> 403; anonymous -> 401', async () => {
    const ok = await call('/api/leads/import', { cookie: ck.hr1, body: { batchName: 'HR', text: '01612345678' } });
    assert.equal(ok.status, 201);
    for (const who of ['intern_a1', 'cm1']) {
      const res = await call('/api/leads/import', { cookie: ck[who], body: { batchName: 'x', text: '01712345678' } });
      assert.equal(res.status, 403, who);
      assert.equal(await errCode(res), 'forbidden');
    }
    assert.equal((await call('/api/leads/import', { body: { batchName: 'x', text: '01712345678' } })).status, 401);
  });

  test('validation: bad body 400, no usable lines 422, over the row limit 422', async () => {
    const bad = await call('/api/leads/import', { cookie: ck.manager1, body: { text: '01712345678' } });
    assert.equal(bad.status, 400);
    const extra = await call('/api/leads/import', { cookie: ck.manager1, body: { batchName: 'x', text: '01712345678', addedBy: id.ceo } });
    assert.equal(extra.status, 400); // strict: client cannot choose addedBy
    const empty = await call('/api/leads/import', { cookie: ck.manager1, body: { batchName: 'x', text: '???\n   \n' } });
    assert.equal(empty.status, 422);
    const big = Array.from({ length: MAX_LEAD_ROWS + 1 }, (_, i) => `0171${String(i).padStart(7, '0')}`).join('\n');
    const tooMany = await call('/api/leads/import', { cookie: ck.manager1, body: { batchName: 'big', text: big } });
    assert.equal(tooMany.status, 422);
    assert.equal(await errCode(tooMany), 'unprocessable');
  });

  test('CSV with header and blank source', async () => {
    const res = await call('/api/leads/import', {
      cookie: ck.manager1, body: { batchName: 'CSV', source: '  ', text: 'phone,username\n01512345678,@csv_user_1\n' },
    });
    const r = await res.json();
    assert.equal(r.total, 1);
    assert.equal(r.added, 1);
    const [row] = await db.select().from(leads).where(eq(leads.batchId, r.batchId));
    assert.equal(row!.source, null);
    assert.equal(row!.phone, '+8801512345678');
    assert.equal(row!.username, 'csv_user_1');
  });
});

describe('GET /api/leads/batches', () => {
  type Batch = { id: string; name: string; addedByUsername: string; added: number; duplicates: number; invalid: number };
  const list = async (who: string, qs = '') => {
    const res = await call(`/api/leads/batches${qs}`, { cookie: ck[who] });
    assert.equal(res.status, 200, who);
    return (await res.json()) as { items: Batch[]; total: number; page: number; pageSize: number };
  };

  test('manager sees only own batches; HR and admin see all', async () => {
    const m1 = await list('manager1');
    assert.ok(m1.items.length >= 3 && m1.items.every((b) => b.addedByUsername === 'manager1'));
    const m2 = await list('manager2');
    assert.deepEqual(m2.items.map((b) => b.name), ['M2']);
    const hr = await list('hr1');
    assert.ok(hr.items.some((b) => b.addedByUsername === 'manager1') && hr.items.some((b) => b.addedByUsername === 'manager2'));
    assert.equal((await list('ceo')).total, hr.total);
  });

  test('newest first + paging', async () => {
    const hr = await list('hr1');
    const p1 = await list('hr1', '?page=1&pageSize=2');
    assert.equal(p1.items.length, 2);
    assert.equal(p1.pageSize, 2);
    assert.equal(p1.total, hr.total);
    assert.deepEqual(p1.items.map((b) => b.id), hr.items.slice(0, 2).map((b) => b.id));
    assert.equal(hr.items[0]!.name, 'CSV'); // last one created above
  });

  test('intern / cm -> 403', async () => {
    assert.equal((await call('/api/leads/batches', { cookie: ck.intern_a1 })).status, 403);
    assert.equal((await call('/api/leads/batches', { cookie: ck.cm1 })).status, 403);
  });

  test('detail: counts by status; other manager -> 404; unknown / malformed id -> 404', async () => {
    const mine = (await list('manager1')).items.find((b) => b.name === 'Batch A')!;
    const ok = await call(`/api/leads/batches/${mine.id}`, { cookie: ck.manager1 });
    assert.equal(ok.status, 200);
    const d = await ok.json();
    assert.equal(d.name, 'Batch A');
    assert.equal(d.statusCounts.new, 3);
    assert.equal(d.statusCounts.sold, 0);
    assert.equal((await call(`/api/leads/batches/${mine.id}`, { cookie: ck.hr1 })).status, 200);
    assert.equal((await call(`/api/leads/batches/${mine.id}`, { cookie: ck.manager2 })).status, 404);
    assert.equal((await call(`/api/leads/batches/${crypto.randomUUID()}`, { cookie: ck.manager1 })).status, 404);
    assert.equal((await call('/api/leads/batches/not-a-uuid', { cookie: ck.manager1 })).status, 404);
    assert.equal((await call(`/api/leads/batches/${mine.id}`, { cookie: ck.intern_a1 })).status, 403);
  });
});
