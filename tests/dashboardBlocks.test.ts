import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { BLOCKS_BY_ROLE, BLOCK_IDS, BLOCK_META, blocksFor } from '../shared/dashboardBlocks';
import { ADMIN_GROUP, ROLES } from '../shared/roles';

describe('shared/dashboardBlocks (pure)', () => {
  test('every admin-group role has blocks; no other role has any', () => {
    for (const r of ROLES) assert.equal(blocksFor(r).length > 0, ADMIN_GROUP.includes(r), r);
  });
  test('every block id has meta and is used by at least one role; no duplicates per role', () => {
    const used = new Set(Object.values(BLOCKS_BY_ROLE).flat());
    for (const id of BLOCK_IDS) { assert.ok(BLOCK_META[id].title, id); assert.ok(used.has(id), `${id} unused`); }
    for (const [r, ids] of Object.entries(BLOCKS_BY_ROLE)) assert.equal(new Set(ids).size, ids!.length, r);
  });
  test('roadmap table: exact blocks per role', () => {
    assert.deepEqual(blocksFor('ceo'), ['revenue', 'approvals_waiting', 'report_compliance', 'pow_variance_count', 'payroll_status']);
    assert.deepEqual(blocksFor('president'), ['reports_final_review', 'pending_sales', 'approvals_inbox', 'payroll_to_approve', 'pow_variance_list']);
    assert.deepEqual(blocksFor('co_president'), ['missing_reports', 'red_dot_reasons', 'green_cases', 'review_queue']);
    assert.deepEqual(blocksFor('cfo'), ['payroll_runs', 'unpaid_total', 'approvals_inbox']);
    assert.deepEqual(blocksFor('cro'), ['funnel', 'sales_vs_target', 'season_hires', 'season_board']);
    assert.deepEqual(blocksFor('cmo'), ['my_requests', 'social_pow']);
    assert.deepEqual(blocksFor('cto'), ['overview']);
    assert.deepEqual(blocksFor('pa'), ['overview']);
  });
  test('no leak: cfo has no revenue/funnel/reports; ceo has no payroll_runs; lower roles have nothing', () => {
    const cfo = blocksFor('cfo') as readonly string[];
    for (const x of ['revenue', 'funnel', 'report_compliance', 'missing_reports', 'pending_sales']) assert.ok(!cfo.includes(x), x);
    assert.ok(!(blocksFor('ceo') as readonly string[]).includes('payroll_runs'));
    for (const r of ['hr', 'manager', 'intern', 'cm', 'cio', 'ht', 'it_intern'] as const) assert.deepEqual(blocksFor(r), []);
  });
});
