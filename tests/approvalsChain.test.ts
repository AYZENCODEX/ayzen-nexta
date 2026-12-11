import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { APPROVAL_CHAINS, APPROVAL_KINDS, applyDecision, chainFor, checkDecide, isApprovalKind, payloadError } from '../shared/approvals';
import { ROLES } from '../shared/roles';
import * as m from '../server/lib/approvalMessages';

describe('chains + state machine', () => {
  test('chains follow the spec and use real roles', () => {
    assert.deepEqual(chainFor('campaign'), ['co_president', 'president', 'cfo']);
    assert.deepEqual(chainFor('finance'), ['president']);
    assert.deepEqual(chainFor('custom'), ['president']);
    for (const k of APPROVAL_KINDS) for (const r of APPROVAL_CHAINS[k]) assert.ok((ROLES as readonly string[]).includes(r));
    assert.ok(isApprovalKind('campaign') && !isApprovalKind('toString') && !isApprovalKind('nope'));
  });
  test('approve walks the chain, last approve finishes, reject ends at once', () => {
    assert.deepEqual(applyDecision(3, 1, 'approved'), { status: 'pending', currentStep: 2 });
    assert.deepEqual(applyDecision(3, 2, 'approved'), { status: 'pending', currentStep: 3 });
    assert.deepEqual(applyDecision(3, 3, 'approved'), { status: 'approved', currentStep: 3 });
    assert.deepEqual(applyDecision(3, 2, 'rejected'), { status: 'rejected', currentStep: 2 });
    assert.deepEqual(applyDecision(1, 1, 'approved'), { status: 'approved', currentStep: 1 });
  });
  test('checkDecide: pending, current role, not the requester', () => {
    const a = { status: 'pending' as const, requesterId: 'u1' };
    assert.equal(checkDecide(a, 'president', { id: 'u2', role: 'president' }), 'ok');
    assert.equal(checkDecide(a, 'president', { id: 'u2', role: 'hr' }), 'wrong_role');
    assert.equal(checkDecide(a, undefined, { id: 'u2', role: 'president' }), 'wrong_role');
    assert.equal(checkDecide(a, 'co_president', { id: 'u1', role: 'co_president' }), 'own_request');
    for (const status of ['approved', 'rejected', 'cancelled'] as const) assert.equal(checkDecide({ ...a, status }, 'president', { id: 'u2', role: 'president' }), 'not_pending');
  });
  test('payload.budget rules', () => {
    assert.equal(payloadError({}), null);
    assert.equal(payloadError({ budget: 1500.5, note: 'x' }), null);
    for (const bad of [-1, '100', NaN, Infinity, 2e9, null]) assert.ok(payloadError({ budget: bad }), String(bad));
    assert.ok(payloadError({ blob: 'x'.repeat(11_000) }));
  });
});

describe('notification texts', () => {
  const a = { id: 'abc', title: 'Eid campaign' };
  test('admin-group roles get a deep link, others none', () => {
    assert.equal(m.approvalWaiting(a, 'cmo', 'president').link, '/admin/approvals?open=abc');
    assert.equal(m.approvalRejected(a, 'cmo', 'president', 'too costly').link, '/admin/approvals?open=abc');
    assert.equal(m.approvalFinished(a, 'hr').link, null); // hr has no approvals page
  });
  test('rejection carries the note; step approval names the next role', () => {
    assert.equal(m.approvalRejected(a, 'cmo', 'co_president', 'too costly').body, 'too costly');
    assert.match(m.approvalRejected(a, 'cmo', 'co_president', 'x').title, /co-president/);
    assert.equal(m.approvalStepApproved(a, 'cmo', 'co_president', 'president').body, 'Now waiting for president.');
  });
});
