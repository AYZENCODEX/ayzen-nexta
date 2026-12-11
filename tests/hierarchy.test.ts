import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { count, eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { teams, users } from '../db/schema';
import { seedDemo } from '../db/seed';
import { createApp } from '../server/app';
import { buildTree, flattenTree, type TreeNode, type TreeRow } from '../server/lib/tree';

const db = drizzle(new PGlite(), { schema });
let server: Server;
let base = '';
const PW = 'Nexta@123';
const id: Record<string, string> = {};
const teamId: Record<string, string> = {};

const call = (path: string, init: { method?: string; body?: unknown; cookie?: string } = {}) =>
  fetch(base + path, {
    method: init.method ?? (init.body !== undefined ? 'POST' : 'GET'),
    headers: { 'content-type': 'application/json', ...(init.cookie ? { cookie: init.cookie } : {}) },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
async function loginAs(username: string) {
  const res = await call('/api/auth/login', { body: { username, password: PW } });
  assert.equal(res.status, 200, username);
  return (res.headers.get('set-cookie') ?? '').split(';')[0]!;
}
const tree = async (cookie: string, qs = '') => {
  const res = await call(`/api/hierarchy/tree${qs}`, { cookie });
  assert.equal(res.status, 200);
  return ((await res.json()) as { roots: TreeNode[] }).roots;
};
const names = (nodes: TreeNode[]) => flattenTree(nodes).map((n) => n.username);

before(async () => {
  await migrate(db, { migrationsFolder: new URL('../db/migrations', import.meta.url).pathname });
  await seedDemo(db);
  for (const u of await db.select({ id: users.id, username: users.username }).from(users)) id[u.username] = u.id;
  for (const t of await db.select().from(teams)) teamId[t.name] = t.id;
  server = createApp(db, { loginLimit: 1000 }).listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => { server.close(); });

describe('buildTree (pure)', () => {
  const row = (idv: string, role: TreeRow['role'], parent: string | null, extra: Partial<TreeRow> = {}): TreeRow =>
    ({ id: idv, username: idv, fullName: null, role, pool: null, isActive: true, reportsToId: parent, ...extra });

  test('nesting, ordering, internCount (active only, all descendants)', () => {
    const rows = [
      row('i2', 'intern', 'm'), row('i1', 'intern', 'm'), row('i3', 'intern', 'm', { isActive: false }),
      row('m', 'manager', 'h'), row('h', 'hr', null),
    ];
    const [root] = buildTree(rows);
    assert.equal(root!.id, 'h');
    assert.equal(root!.internCount, 2);
    const m = root!.children[0]!;
    assert.equal(m.internCount, 2);
    assert.deepEqual(m.children.map((c) => c.id), ['i1', 'i2', 'i3']); // sorted by username within a role
    assert.equal(m.children[2]!.isActive, false);
  });

  test('explicit roots, unknown roots skipped, orphans dropped', () => {
    const rows = [row('a', 'manager', 'gone'), row('b', 'intern', 'a'), row('c', 'intern', 'zzz')];
    assert.deepEqual(buildTree(rows, ['a']).map((n) => n.id), ['a']);
    assert.deepEqual(buildTree(rows, ['nope']), []);
    assert.deepEqual(names(buildTree(rows, ['a'])), ['a', 'b']); // c is not under a
  });

  test('cycle-safe', () => {
    const rows = [row('x', 'manager', 'y'), row('y', 'manager', 'x')];
    assert.doesNotThrow(() => buildTree(rows, ['x']));
    assert.equal(flattenTree(buildTree(rows, ['x'])).length, 2);
  });
});

describe('GET /api/hierarchy/tree', () => {
  test('manager1: manager + 3 interns', async () => {
    const roots = await tree(await loginAs('manager1'));
    assert.equal(roots.length, 1);
    assert.equal(roots[0]!.username, 'manager1');
    assert.equal(roots[0]!.internCount, 3);
    assert.deepEqual(names(roots).sort(), ['intern_a1', 'intern_a2', 'intern_a3', 'manager1']);
    assert.equal(flattenTree(roots).length, 4);
  });

  test('hr1: 2 managers + 6 interns (9 nodes with HR itself)', async () => {
    const roots = await tree(await loginAs('hr1'));
    assert.equal(roots.length, 1);
    const root = roots[0]!;
    assert.equal(root.username, 'hr1');
    assert.deepEqual(root.children.map((c) => c.username), ['manager1', 'manager2']);
    assert.equal(root.internCount, 6);
    assert.equal(flattenTree(roots).length, 9);
    assert.ok(!names(roots).includes('cm1')); // cm1 is visible to HR but not below hr1
  });

  test('ceo: everything, rooted at the ceo', async () => {
    const roots = await tree(await loginAs('ceo'));
    const total = (await db.select({ n: count() }).from(users))[0]!.n;
    assert.deepEqual(roots.map((r) => r.username), ['ceo']);
    assert.equal(flattenTree(roots).length, total);
    assert.equal(roots[0]!.internCount, 6);
  });

  test('rootId: allowed inside scope, 404 outside, 403 for interns', async () => {
    const mgr = await loginAs('manager1');
    assert.equal(names(await tree(mgr, `?rootId=${id.manager1}`)).length, 4);
    assert.equal((await call(`/api/hierarchy/tree?rootId=${id.manager2}`, { cookie: mgr })).status, 404);
    assert.equal((await call(`/api/hierarchy/tree?rootId=${id.ceo}`, { cookie: mgr })).status, 404);
    assert.equal((await call(`/api/hierarchy/tree?rootId=${crypto.randomUUID()}`, { cookie: mgr })).status, 404);
    assert.equal((await call('/api/hierarchy/tree?rootId=junk', { cookie: mgr })).status, 400);
    const hr = await loginAs('hr1');
    assert.equal((await call(`/api/hierarchy/tree?rootId=${id.president}`, { cookie: hr })).status, 404);
    assert.equal(names(await tree(hr, `?rootId=${id.manager2}`)).length, 4);
    const ceo = await loginAs('ceo');
    assert.equal(flattenTree(await tree(ceo, `?rootId=${id.hr1}`)).length, 9);
    assert.equal((await call('/api/hierarchy/tree', { cookie: await loginAs('intern_a1') })).status, 403);
    assert.equal((await call('/api/hierarchy/tree')).status, 401);
  });

  test('inactive users stay in the tree (greyed) but do not count as interns', async () => {
    await db.update(users).set({ isActive: false }).where(eq(users.username, 'intern_a3'));
    const roots = await tree(await loginAs('manager1'));
    assert.equal(roots[0]!.internCount, 2);
    const a3 = roots[0]!.children.find((c) => c.username === 'intern_a3')!;
    assert.equal(a3.isActive, false);
    await db.update(users).set({ isActive: true }).where(eq(users.username, 'intern_a3'));
  });
});

describe('GET /api/hierarchy/chain', () => {
  test('intern_a1: intern -> manager1 -> hr1 -> copresident -> president -> ceo', async () => {
    const res = await call('/api/hierarchy/chain', { cookie: await loginAs('intern_a1') });
    assert.equal(res.status, 200);
    const chain = await res.json();
    assert.deepEqual(chain.map((c: { username: string }) => c.username), ['intern_a1', 'manager1', 'hr1', 'copresident', 'president', 'ceo']);
    assert.deepEqual(chain.map((c: { depth: number }) => c.depth), [0, 1, 2, 3, 4, 5]);
    assert.deepEqual(chain.map((c: { role: string }) => c.role), ['intern', 'manager', 'hr', 'co_president', 'president', 'ceo']);
  });

  test('userId must be in scope', async () => {
    const mgr = await loginAs('manager1');
    const ok = await call(`/api/hierarchy/chain?userId=${id.intern_a2}`, { cookie: mgr });
    assert.equal(ok.status, 200);
    assert.equal((await ok.json())[0].username, 'intern_a2');
    assert.equal((await call(`/api/hierarchy/chain?userId=${id.intern_b1}`, { cookie: mgr })).status, 404);
    assert.equal((await call(`/api/hierarchy/chain?userId=${id.intern_a2}`, { cookie: await loginAs('intern_a1') })).status, 404);
    assert.equal((await call(`/api/hierarchy/chain?userId=${crypto.randomUUID()}`, { cookie: await loginAs('ceo') })).status, 404);
    assert.equal((await call('/api/hierarchy/chain')).status, 401);
  });

  test('top of the tree: a ceo has a chain of one', async () => {
    const chain = await (await call('/api/hierarchy/chain', { cookie: await loginAs('ceo') })).json();
    assert.equal(chain.length, 1);
  });
});

describe('teams', () => {
  test('list: member counts are limited to what the caller may see', async () => {
    const ceo = await (await call('/api/teams', { cookie: await loginAs('ceo') })).json();
    const find = (list: { name: string; memberCount: number }[], n: string) => list.find((t) => t.name === n)!;
    assert.equal(find(ceo, 'M1').memberCount, 4);
    assert.equal(find(ceo, 'M2').memberCount, 4);
    assert.deepEqual(Object.keys(ceo[0]).sort(), ['id', 'kind', 'memberCount', 'name']);
    const mgr = await (await call('/api/teams', { cookie: await loginAs('manager1') })).json();
    assert.equal(find(mgr, 'M1').memberCount, 4);
    assert.equal(find(mgr, 'M2').memberCount, 0);
    assert.equal((await call('/api/teams', { cookie: await loginAs('intern_a1') })).status, 403);
    assert.equal((await call('/api/teams')).status, 401);
  });

  test('create / rename / change kind / delete (HR has team:manage)', async () => {
    const hr = await loginAs('hr1');
    const created = await call('/api/teams', { cookie: hr, body: { name: 'CS', kind: 'cs' } });
    assert.equal(created.status, 201);
    const t = await created.json();
    assert.deepEqual({ name: t.name, kind: t.kind, memberCount: t.memberCount }, { name: 'CS', kind: 'cs', memberCount: 0 });

    const dup = await call('/api/teams', { cookie: hr, body: { name: 'CS', kind: 'sales' } });
    assert.equal(dup.status, 409);
    assert.equal((await call('/api/teams', { cookie: hr, body: { name: 'X', kind: 'bogus' } })).status, 400);
    assert.equal((await call('/api/teams', { cookie: hr, body: { name: '   ', kind: 'cs' } })).status, 400);
    assert.equal((await call('/api/teams', { cookie: hr, body: { name: 'Y', kind: 'cs', extra: 1 } })).status, 400);

    const renamed = await call(`/api/teams/${t.id}`, { method: 'PATCH', cookie: hr, body: { name: 'Support', kind: 'community' } });
    assert.equal(renamed.status, 200);
    assert.deepEqual(await renamed.json(), { id: t.id, name: 'Support', kind: 'community', memberCount: 0 });
    assert.equal((await call(`/api/teams/${t.id}`, { method: 'PATCH', cookie: hr, body: { name: 'M1' } })).status, 409);
    assert.equal((await call(`/api/teams/${t.id}`, { method: 'PATCH', cookie: hr, body: {} })).status, 400);
    assert.equal((await call(`/api/teams/${crypto.randomUUID()}`, { method: 'PATCH', cookie: hr, body: { name: 'Z' } })).status, 404);

    assert.equal((await call(`/api/teams/${t.id}`, { method: 'DELETE', cookie: hr })).status, 204);
    assert.equal((await call(`/api/teams/${t.id}`, { method: 'DELETE', cookie: hr })).status, 404);
  });

  test('delete is blocked while the team has members', async () => {
    const hr = await loginAs('hr1');
    const res = await call(`/api/teams/${teamId.M1}`, { method: 'DELETE', cookie: hr });
    assert.equal(res.status, 409);
    const still = (await db.select({ n: count() }).from(teams).where(eq(teams.id, teamId.M1!)))[0]!.n;
    assert.equal(still, 1);
  });

  test('a manager cannot manage teams', async () => {
    const mgr = await loginAs('manager1');
    assert.equal((await call('/api/teams', { cookie: mgr, body: { name: 'Nope', kind: 'sales' } })).status, 403);
    assert.equal((await call(`/api/teams/${teamId.M1}`, { method: 'PATCH', cookie: mgr, body: { name: 'Nope' } })).status, 403);
    assert.equal((await call(`/api/teams/${teamId.M1}`, { method: 'DELETE', cookie: mgr })).status, 403);
  });
});
