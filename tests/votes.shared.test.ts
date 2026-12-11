import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { canBeFired, canBeVoteSubject, isActiveVote, isVotingOpen, parseWeights, tallyVote } from '../shared/votes';
import { can } from '../shared/permissions';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';

describe('vote rules (pure)', () => {
  test('who can be fired / voted about', () => {
    assert.ok(canBeFired('intern') && canBeFired('it_intern'));
    assert.ok(!canBeFired('manager') && !canBeFired('cfo'));
    for (const r of ['cfo', 'cmo', 'cro', 'president', 'co_president', 'pa', 'cto', 'cio', 'ht'] as const) assert.ok(canBeVoteSubject(r), r);
    for (const r of ['ceo', 'intern', 'it_intern', 'hr', 'manager', 'cm'] as const) assert.ok(!canBeVoteSubject(r), r);
  });
  test('permissions: only the President fires, only the CEO starts a vote', () => {
    assert.ok(can('president', 'fire:intern') && !can('ceo', 'fire:intern') && !can('hr', 'fire:intern'));
    assert.ok(can('ceo', 'fire:vote:start') && !can('president', 'fire:vote:start'));
  });
  test('active = awaiting_ceo | open', () => {
    assert.ok(isActiveVote('awaiting_ceo') && isActiveVote('open'));
    assert.ok(!isActiveVote('closed_fire') && !isActiveVote('tied'));
  });
  test('tally: more weight wins, not more heads', () => {
    const t = tallyVote([{ choice: 'fire', weight: '50.00' }, { choice: 'keep', weight: 30 }, { choice: 'keep', weight: '20.00' }, { choice: 'fire', weight: 10 }]);
    assert.deepEqual(t, { fire: 60, keep: 50, ballots: 4, status: 'closed_fire' });
    assert.equal(tallyVote([{ choice: 'fire', weight: 1 }, { choice: 'keep', weight: 1 }, { choice: 'keep', weight: 1 }]).status, 'closed_keep');
  });
  test('tally: equal weight and no ballots are `tied`; cents do not drift', () => {
    assert.equal(tallyVote([{ choice: 'fire', weight: 50 }, { choice: 'keep', weight: '30.00' }, { choice: 'keep', weight: 20 }]).status, 'tied');
    assert.equal(tallyVote([]).status, 'tied');
    assert.equal(tallyVote([{ choice: 'fire', weight: 0.1 }, { choice: 'fire', weight: 0.2 }, { choice: 'keep', weight: 0.3 }]).status, 'tied');
  });
  test('weights parser keeps only uuid keys with a positive finite weight', () => {
    assert.deepEqual(parseWeights({ [A]: 10, [B]: '2.5', nope: 5, '33333333-3333-4333-8333-333333333333': 0, '44444444-4444-4444-8444-444444444444': -1, '55555555-5555-4555-8555-555555555555': 'x' }), { [A]: 10, [B]: 2.5 });
    assert.deepEqual(parseWeights(null), {}); assert.deepEqual(parseWeights([1]), {}); assert.deepEqual(parseWeights('x'), {});
  });
  test('voting window', () => {
    const now = new Date('2026-12-10T00:00:00Z');
    assert.ok(isVotingOpen({ status: 'open', closesAt: '2026-12-11T00:00:00Z' }, now));
    assert.ok(!isVotingOpen({ status: 'open', closesAt: '2026-12-09T00:00:00Z' }, now));
    assert.ok(!isVotingOpen({ status: 'open', closesAt: null }, now));
    assert.ok(!isVotingOpen({ status: 'awaiting_ceo', closesAt: '2026-12-11T00:00:00Z' }, now));
  });
});
