import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  POW_EXPECT, POW_KINDS, POW_KINDS_BY_ROLE, POW_REVIEWER, POW_ROLES, allowedKinds, canReviewRole, checkReviewer, dayError, daysInRange,
  expectRoles, expectationProgress, isPowRole, kindAllowed, powPath, rangeError, reviewableRoles,
} from '../shared/pow';
import { ROLES } from '../shared/roles';
import { PERMS, can } from '../shared/permissions';

describe('shared/pow (pure)', () => {
  test('every POW role has kinds, a reviewer list, and holds pow:log', () => {
    for (const r of POW_ROLES) {
      assert.ok(POW_KINDS_BY_ROLE[r].length > 0, r);
      assert.ok(POW_REVIEWER[r].length > 0, r);
      assert.ok(can(r, 'pow:log'), `${r} needs pow:log`);
      assert.ok(!POW_REVIEWER[r].includes(r), `${r} must not review itself`);
    }
    for (const r of ['intern', 'it_intern', 'pa'] as const) { assert.equal(isPowRole(r), false); assert.deepEqual(allowedKinds(r), []); }
    assert.deepEqual([...PERMS['pow:log']].sort(), [...POW_ROLES].sort()); // pow:log holders == POW roles
  });
  test('kinds per role follow the roadmap', () => {
    assert.deepEqual(POW_KINDS_BY_ROLE.cm, ['post', 'engagement', 'report', 'task']);
    assert.deepEqual(POW_KINDS_BY_ROLE.manager, ['management', 'report', 'review']);
    assert.deepEqual(POW_KINDS_BY_ROLE.hr, ['management', 'report', 'review', 'counseling']);
    for (const r of ['cmo', 'cfo', 'cro', 'cto', 'president', 'ceo', 'co_president', 'cio', 'ht'] as const) {
      assert.equal(kindAllowed(r, 'post'), false, `${r} cannot log a post`);
      assert.equal(kindAllowed(r, 'operation'), true);
      assert.equal(POW_KINDS_BY_ROLE[r].length, 9);
    }
    for (const kinds of Object.values(POW_KINDS_BY_ROLE)) for (const k of kinds) assert.ok(POW_KINDS.includes(k));
  });
  test('reviewers', () => {
    assert.ok(canReviewRole('president', 'cfo')); assert.ok(canReviewRole('ceo', 'cfo')); assert.ok(canReviewRole('president', 'ceo'));
    assert.ok(canReviewRole('hr', 'cm')); assert.ok(canReviewRole('co_president', 'cm')); assert.ok(canReviewRole('co_president', 'hr'));
    assert.ok(canReviewRole('hr', 'manager')); assert.ok(canReviewRole('cto', 'ht')); assert.ok(canReviewRole('cio', 'ht')); assert.ok(canReviewRole('cto', 'cio'));
    assert.equal(canReviewRole('hr', 'ceo'), false);
    assert.equal(canReviewRole('co_president', 'manager'), false);
    assert.equal(canReviewRole('president', 'intern'), false);
    assert.deepEqual(reviewableRoles('hr').sort(), ['cm', 'manager']);
    assert.deepEqual(reviewableRoles('cm'), []);
  });
  test('checkReviewer', () => {
    assert.equal(checkReviewer({ id: 'a', role: 'ceo' }, { id: 'b', role: 'hr' }), 'wrong_role');
    assert.equal(checkReviewer({ id: 'a', role: 'cfo' }, { id: 'b', role: 'president' }), null);
    assert.equal(checkReviewer({ id: 'a', role: 'cm' }, { id: 'a', role: 'hr' }), 'own');
  });
  test('POW_EXPECT: only cm posts 3/day; expectRoles', () => {
    assert.deepEqual(POW_EXPECT, { cm: { post: { perDay: 3 } } });
    assert.deepEqual(expectRoles(), ['cm']);
  });
  test('expectationProgress: 2/3 red, 3/3 clears, rejected and other kinds do not count, multi-day', () => {
    const post = (units: number, status = 'logged') => ({ kind: 'post', units, status });
    assert.deepEqual(expectationProgress('cm', [post(1), post(1)]), [{ kind: 'post', expected: 3, actual: 2, ok: false }]);
    assert.equal(expectationProgress('cm', [post(1), post(1), post(1)])[0]!.ok, true);
    assert.equal(expectationProgress('cm', [post(2), post(1, 'rejected')])[0]!.actual, 2);
    assert.equal(expectationProgress('cm', [{ kind: 'engagement', units: 9, status: 'logged' }])[0]!.actual, 0);
    assert.equal(expectationProgress('cm', [post(5)], 2)[0]!.expected, 6);
    assert.deepEqual(expectationProgress('cfo', [post(1)]), []);
    assert.deepEqual(expectationProgress('intern', []), []);
  });
  test('dayError / daysInRange / rangeError', () => {
    assert.equal(dayError('2026-12-09', '2026-12-09'), null);
    assert.equal(dayError('2026-12-10', '2026-12-09'), 'Day cannot be in the future');
    assert.equal(dayError('2026-02-30', '2026-12-09'), 'Invalid day');
    assert.equal(dayError('09-12-2026', '2026-12-09'), 'Invalid day');
    assert.equal(daysInRange('2026-12-01', '2026-12-01'), 1);
    assert.equal(daysInRange('2026-12-01', '2026-12-07'), 7);
    assert.equal(rangeError('2026-12-01', '2026-12-07'), null);
    assert.ok(rangeError('2026-12-07', '2026-12-01'));
    assert.ok(rangeError('2026-01-01', '2026-12-31'));
  });
  test('powPath', () => {
    assert.equal(powPath('cm'), '/cm/pow'); assert.equal(powPath('ht'), '/it/pow'); assert.equal(powPath('cfo'), '/admin/pow');
    assert.equal(powPath('hr'), null); assert.equal(powPath('manager'), null);
    for (const r of ROLES) assert.ok(powPath(r) === null || powPath(r)!.endsWith('/pow'));
  });
});
