import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { DOT, LEAD_STATUSES, pipelineSummary, type LeadStatus } from '../shared/dots';
import { DEFAULT_SALARY_RULE, computeSalary, scaleToBudget } from '../shared/salary';

describe('shared/dots pipelineSummary (pure)', () => {
  test('counts, dot score, active and conversion', () => {
    const leads = [
      { status: 'sold' }, { status: 'sold' },
      { status: 'messaged' }, { status: 'interested' },
      { status: 'no_reply' }, { status: 'spam' }, { status: 'dnc' },
    ];
    const s = pipelineSummary(leads);
    assert.equal(s.total, 7);
    assert.equal(s.sold, 2);
    assert.equal(s.dots, DOT.sold * 2 + DOT.messaged + DOT.interested + DOT.no_reply + DOT.spam + DOT.dnc);
    assert.equal(s.active, 3); // 7 - 2 sold - 0 not_interested - 1 spam - 1 dnc
    assert.equal(s.conversionPct, 29); // round(2 / 7 * 100)
    assert.deepEqual(Object.keys(s.byStatus).sort(), [...LEAD_STATUSES].sort());
  });

  test('empty set is all zeroes and an unknown status counts as new', () => {
    const empty = pipelineSummary([]);
    assert.equal(empty.total, 0);
    assert.equal(empty.conversionPct, 0);
    assert.equal(empty.dots, 0);

    const odd = pipelineSummary([{ status: 'bogus' }]);
    assert.equal(odd.byStatus.new, 1);
    assert.equal(odd.total, 1);
  });

  test('every status lands in its own bucket once', () => {
    const leads = LEAD_STATUSES.map((status) => ({ status: status as LeadStatus | string }));
    const s = pipelineSummary(leads);
    assert.equal(s.total, LEAD_STATUSES.length);
    for (const status of LEAD_STATUSES) assert.equal(s.byStatus[status], 1, status);
  });
});

describe('shared/salary DEFAULT_SALARY_RULE', () => {
  test('matches the v1 defaults and is frozen', () => {
    assert.equal(DEFAULT_SALARY_RULE.targetPoints, 36);
    assert.equal(DEFAULT_SALARY_RULE.pointValue, 100);
    assert.equal(DEFAULT_SALARY_RULE.baseAmount, 4000);
    assert.ok(Object.isFrozen(DEFAULT_SALARY_RULE));
    assert.equal(computeSalary(DEFAULT_SALARY_RULE, 36).total, 4000 + 36 * 100);
    assert.deepEqual(scaleToBudget([100, 100], 200), [100, 100]);
  });
});
