import { test, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { users, leads, leadActivities } from '../db/schema';
import { seedDemo } from '../db/seed';
import { subtreeIds, chainUp, scopeUserIds } from '../db/queries/hierarchy';
import { importLeads, claimLeads, changeLeadStatus, dayStats, pipelineCounts, normalizePhone, normalizeUsername } from '../db/queries/leads';
import { DomainError } from '../db/errors';
import { can } from '../shared/permissions';
import { ROLES, PARENT_ROLES, CREATABLE_ROLES, ROLE_PORTAL, SCOPE } from '../shared/roles';
import { canTransition, nextStatuses, DOT, LEAD_STATUSES } from '../shared/dots';
import { computeSalary, scaleToBudget } from '../shared/salary';
import { dhakaDay, addDays } from '../shared/time';
import { hashPassword, verifyPassword, generateTempPassword } from '../server/lib/password';

const client = new PGlite();
const db = drizzle(client, { schema });
let org: Awaited<ReturnType<typeof seedDemo>>;

before(async () => {
  await migrate(db, { migrationsFolder: new URL('../db/migrations', import.meta.url).pathname });
  org = await seedDemo(db);
});

describe('shared (pure)', () => {
  test('every role has portal, parent rule, scope, creatable entry', () => {
    for (const r of ROLES) {
      assert.ok(ROLE_PORTAL[r] && SCOPE[r] && PARENT_ROLES[r] && CREATABLE_ROLES[r], r);
    }
    assert.deepEqual(PARENT_ROLES.ceo, []);
  });
  test('permissions follow the PDF', () => {
    assert.ok(can('manager', 'lead:import'));
    assert.ok(!can('intern', 'lead:import'));
    assert.ok(can('president', 'salary:approve') && !can('hr', 'salary:approve'));
    assert.ok(can('cfo', 'salary:pay') && !can('president', 'salary:pay'));
    assert.ok(can('ceo', 'fire:vote:start') && !can('cmo', 'fire:vote:start'));
  });
  test('dot transitions', () => {
    assert.ok(canTransition('assigned', 'messaged'));
    assert.ok(!canTransition('assigned', 'sold') && !canTransition('assigned', 'replied')); // first touch must be a message
    assert.ok(canTransition('messaged', 'interested'));   // forward skip on green path ok
    assert.ok(!canTransition('replied', 'messaged'));     // no going back
    assert.ok(canTransition('messaged', 'no_seen') && canTransition('no_seen', 'no_reply'));
    assert.ok(!canTransition('no_reply', 'no_seen'));
    assert.ok(canTransition('no_reply', 'replied'));      // soft red can recover
    for (const t of ['sold', 'not_interested', 'spam', 'dnc'] as const) assert.deepEqual(nextStatuses(t), []);
    assert.ok(!canTransition('new', 'messaged'));          // must claim first
    assert.equal(DOT.sold, 5); assert.equal(DOT.spam, -4);
    assert.equal(LEAD_STATUSES.length, 12);
  });
  test('salary v1 formula + pool scaling', () => {
    const rule = { targetPoints: 36, pointValue: 100, baseAmount: 3000 };
    assert.deepEqual(computeSalary(rule, 12), { points: 12, targetPoints: 36, requirementMet: false, progressPct: 33, base: 0, pointsPay: 1200, total: 1200 });
    assert.equal(computeSalary(rule, 36).total, 6600);
    assert.equal(computeSalary(rule, 60).progressPct, 100);
    assert.deepEqual(scaleToBudget([100, 300], 200), [50, 150]);   // same ratio for everyone
    assert.deepEqual(scaleToBudget([100, 100], 500), [100, 100]);  // under budget: unchanged
  });
  test('dhaka day', () => {
    assert.equal(dhakaDay(new Date('2026-11-30T20:00:00Z')), '2026-12-01'); // 02:00 next day in Dhaka
    assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  });
  test('password hashing (argon2id)', async () => {
    const h = await hashPassword('Nexta@123');
    assert.ok(h.startsWith('$argon2id$'));
    assert.ok(await verifyPassword(h, 'Nexta@123'));
    assert.ok(!(await verifyPassword(h, 'wrong')));
    assert.equal(generateTempPassword().length, 12);
  });
});

describe('normalisation', () => {
  test('phone', () => {
    assert.equal(normalizePhone('01712345678'), '+8801712345678');
    assert.equal(normalizePhone('+880 1712-345678'), '+8801712345678');
    assert.equal(normalizePhone('+2348012345678'), '+2348012345678');
    assert.equal(normalizePhone('12345'), null);
  });
  test('username', () => {
    assert.equal(normalizeUsername('@Foo_Bar1'), 'foo_bar1');
    assert.equal(normalizeUsername('https://t.me/Foo_Bar1'), 'foo_bar1');
    assert.equal(normalizeUsername('t.me/foo_bar1?start=x'), 'foo_bar1');
    assert.equal(normalizeUsername('ab'), null);
    assert.equal(normalizeUsername('1startsdigit'), null);
  });
});

describe('db: schema + hierarchy', () => {
  test('migration created all tables + demo org', async () => {
    const all = await db.select().from(users);
    assert.equal(all.length, 17);
  });
  test('username must be lowercase (check constraint)', async () => {
    await assert.rejects(() => db.insert(users).values({ username: 'BadCase', passwordHash: 'x', role: 'intern' }));
  });
  test('subtree + chain', async () => {
    const tree = await subtreeIds(db, org.hr.id);
    assert.equal(tree.length, 1 + 2 + 6);                     // hr + 2 managers + 6 interns
    const mgrTree = await subtreeIds(db, org.mgr1.id);
    assert.equal(mgrTree.length, 4);                           // manager + 3 interns
    const chain = await chainUp(db, org.interns[0]!.id);
    assert.deepEqual(chain.map((c) => c.role), ['intern', 'manager', 'hr', 'co_president', 'president', 'ceo']);
  });
  test('scope per role', async () => {
    assert.equal(await scopeUserIds(db, { id: org.ceo.id, role: 'ceo' }), 'all');
    const intern = org.interns[0]!;
    assert.deepEqual(await scopeUserIds(db, { id: intern.id, role: 'intern' }), [intern.id]);
    const mgr = (await scopeUserIds(db, { id: org.mgr1.id, role: 'manager' })) as string[];
    assert.ok(mgr.includes(intern.id) && !mgr.includes(org.interns[3]!.id)); // not the other team's intern
    const hr = (await scopeUserIds(db, { id: org.hr.id, role: 'hr' })) as string[];
    assert.ok(hr.includes(org.mgr2.id) && hr.includes(org.interns[5]!.id) && !hr.includes(org.ceo.id));
  });
  test('cycle cannot hang the CTE', async () => {
    const [a] = await db.insert(users).values({ username: 'cyc_a', passwordHash: 'x', role: 'intern' }).returning();
    const [b] = await db.insert(users).values({ username: 'cyc_b', passwordHash: 'x', role: 'intern', reportsToId: a!.id }).returning();
    await db.update(users).set({ reportsToId: b!.id }).where(eq(users.id, a!.id));
    assert.equal((await subtreeIds(db, a!.id)).length, 2);
    assert.ok((await chainUp(db, a!.id)).length <= 13);
  });
});

describe('db: leads', () => {
  test('import: dedupe in input, against DB, invalid rows, both keys', async () => {
    const r1 = await importLeads(db, {
      batchName: 't1', source: 'g1', addedBy: org.mgr1.id,
      rows: [
        { phone: '01711111111' }, { phone: '+8801711111111' },        // same number twice in input
        { username: '@alice_tg' }, { username: 'https://t.me/Alice_TG' }, // same username twice
        { phone: '01722222222', username: 'bob_tg1' },
        { phone: '123' },                                               // bad phone
        { username: 'x' },                                              // bad username
        {},                                                             // empty
      ],
    });
    assert.deepEqual({ total: r1.total, added: r1.added, dup: r1.duplicates, inv: r1.invalid }, { total: 8, added: 3, dup: 2, inv: 3 });
    assert.deepEqual(r1.invalidRows.map((x) => x.reason), ['bad_phone', 'bad_username', 'empty']);
    const r2 = await importLeads(db, { batchName: 't2', addedBy: org.mgr2.id, rows: [{ phone: '01711111111' }, { username: 'bob_tg1' }, { phone: '01733333333' }] });
    assert.deepEqual({ added: r2.added, dup: r2.duplicates }, { added: 1, dup: 2 }); // already in DB from batch t1
  });
  test('db refuses lead without contact', async () => {
    await assert.rejects(() => db.insert(leads).values({ source: 'x' }));
  });
  test('claim: no overlap between interns, count honoured, empty pool ok', async () => {
    const [a, b] = [org.interns[0]!, org.interns[1]!];
    const ca = await claimLeads(db, a.id, 30, { batchId: org.batchId });
    const cb = await claimLeads(db, b.id, 30, { batchId: org.batchId });
    assert.equal(ca.length, 30); assert.equal(cb.length, 30);
    assert.equal(new Set([...ca, ...cb].map((x) => x.id)).size, 60);
    const ca2 = await claimLeads(db, a.id, 50, { batchId: org.batchId });
    assert.equal(ca2.length, 40);                                   // only 40 left of the 100
    assert.equal((await claimLeads(db, b.id, 10, { batchId: org.batchId })).length, 0);
    assert.ok(ca.every((x) => x.status === 'assigned'));
  });
  test('parallel claims (Promise.all) never overlap', async () => {
    await importLeads(db, { batchName: 'p', addedBy: org.mgr1.id, source: 'par', rows: Array.from({ length: 40 }, (_, i) => ({ username: `par_user_${String(i).padStart(2, '0')}` })) });
    const ids = org.interns.slice(2, 6);
    const res = await Promise.all(ids.map((u) => claimLeads(db, u.id, 10, { source: 'par' })));
    const all = res.flat().map((x) => x.id);
    assert.equal(all.length, 40); assert.equal(new Set(all).size, 40);
  });
  test('status flow: owner, transition, red reason, dot, activity', async () => {
    const intern = org.interns[0]!, other = org.interns[1]!;
    const [lead] = await db.select().from(leads).where(eq(leads.assignedTo, intern.id)).limit(1);
    const id = lead!.id;
    await assert.rejects(() => changeLeadStatus(db, { leadId: id, internId: other.id, to: 'messaged' }), (e: DomainError) => e.status === 403);
    await assert.rejects(() => changeLeadStatus(db, { leadId: id, internId: intern.id, to: 'sold' }), (e: DomainError) => e.status === 409);
    const m = await changeLeadStatus(db, { leadId: id, internId: intern.id, to: 'messaged' });
    assert.equal(m.dotDelta, 1);
    await assert.rejects(() => changeLeadStatus(db, { leadId: id, internId: intern.id, to: 'no_reply' }), (e: DomainError) => e.status === 422);
    const red = await changeLeadStatus(db, { leadId: id, internId: intern.id, to: 'no_reply', redReason: 'Seen, no answer' });
    assert.equal(red.dotDelta, -3);                                  // 1 -> -2
    const back = await changeLeadStatus(db, { leadId: id, internId: intern.id, to: 'replied' });
    assert.equal(back.lead.dot, 2);
    const acts = await db.select().from(leadActivities).where(eq(leadActivities.leadId, id));
    assert.equal(acts.length, 3);
    await changeLeadStatus(db, { leadId: id, internId: intern.id, to: 'spam', redReason: 'Said it feels like spam' });
    await assert.rejects(() => changeLeadStatus(db, { leadId: id, internId: intern.id, to: 'replied' }), (e: DomainError) => e.status === 409); // terminal
  });
  test('dayStats + pipelineCounts (Asia/Dhaka day)', async () => {
    const intern = org.interns[0]!;
    const rows = await db.select().from(leads).where(eq(leads.assignedTo, intern.id));
    const fresh = rows.filter((l) => l.status === 'assigned').slice(0, 3);
    await assert.rejects(() => changeLeadStatus(db, { leadId: fresh[0]!.id, internId: intern.id, to: 'replied' }), (e: DomainError) => e.status === 409); // must message first
    for (const l of fresh) await changeLeadStatus(db, { leadId: l.id, internId: intern.id, to: 'messaged' });
    await changeLeadStatus(db, { leadId: fresh[1]!.id, internId: intern.id, to: 'replied' });
    await changeLeadStatus(db, { leadId: fresh[2]!.id, internId: intern.id, to: 'no_seen', redReason: 'Not seen after 1 day' });
    const s = await dayStats(db, intern.id, dhakaDay());
    assert.equal(s.msgs, 4);            // 1 from the status-flow test + 3 here
    assert.equal(s.replies, 2);         // 1 there (no_reply -> replied) + 1 here
    assert.equal(s.red, 3);             // no_reply + spam there, no_seen here
    const p = await pipelineCounts(db, intern.id);
    assert.ok((p.assigned ?? 0) > 0 && p.spam === 1 && p.no_seen === 1);
    assert.equal((await dayStats(db, intern.id, '2020-01-01')).msgs, 0);
  });
});
