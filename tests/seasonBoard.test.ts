import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { groupBoard, planMembers, seasonDateError, sumGroups, type BoardInternRow } from '../server/lib/seasonBoard';

const row = (id: string, username: string, managerId: string | null, msgs: number, dotSum: number, points: number): BoardInternRow =>
  ({ id, username, managerId, managerUsername: managerId ? `m_${managerId}` : null, msgs, dotSum, points });

describe('groupBoard', () => {
  const rows = [
    row('1', 'zed', 'b', 5, 3, 6), row('2', 'amy', 'a', 30, 12, 18), row('3', 'bob', 'a', 30, 12, 18),
    row('4', 'cat', 'a', 10, 40, 0), row('5', 'orphan', null, 1, -2, 0),
  ];
  const g = groupBoard(rows);
  test('groups by manager, managers sorted, no-manager group last', () => {
    assert.deepEqual(g.map((x) => x.manager?.username ?? null), ['m_a', 'm_b', null]);
  });
  test('interns sorted by points, dot sum, messages, then username', () => {
    assert.deepEqual(g[0]!.interns.map((i) => i.username), ['amy', 'bob', 'cat']);
  });
  test('group totals and the grand total equal the sum of the intern rows', () => {
    assert.deepEqual(g[0]!.totals, { interns: 3, msgs: 70, dotSum: 64, points: 36 });
    const grand = sumGroups(g);
    assert.deepEqual(grand, { interns: 5, msgs: rows.reduce((s, r) => s + r.msgs, 0), dotSum: rows.reduce((s, r) => s + r.dotSum, 0), points: rows.reduce((s, r) => s + r.points, 0) });
  });
  test('empty input', () => {
    assert.deepEqual(groupBoard([]), []);
    assert.deepEqual(sumGroups([]), { interns: 0, msgs: 0, dotSum: 0, points: 0 });
  });
});

describe('seasonDateError / planMembers', () => {
  test('end before start is an error; open ends and equal dates are fine', () => {
    assert.ok(seasonDateError('2026-12-10', '2026-12-09'));
    assert.equal(seasonDateError('2026-12-10', '2026-12-10'), null);
    assert.equal(seasonDateError(null, '2026-12-10'), null);
    assert.equal(seasonDateError('2026-12-10', undefined), null);
  });
  test('planMembers drops duplicates and reports ids in both lists', () => {
    assert.deepEqual(planMembers(['a', 'a', 'b'], ['c']), { add: ['a', 'b'], remove: ['c'], clash: [] });
    assert.deepEqual(planMembers(['a'], ['a']).clash, ['a']);
    assert.deepEqual(planMembers(), { add: [], remove: [], clash: [] });
  });
});
