import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { safeLink } from '../server/lib/safeLink';
import * as m from '../server/lib/notifyMessages';

describe('safeLink', () => {
  test('keeps in-app paths', () => {
    assert.equal(safeLink('/intern/reports'), '/intern/reports');
    assert.equal(safeLink('/hr/reports?day=2026-12-01'), '/hr/reports?day=2026-12-01');
  });
  test('drops everything that could leave the app', () => {
    for (const bad of ['//evil.com', '/\\evil.com', 'https://evil.com', 'javascript:alert(1)', 'intern/reports', '/a b', '', null, undefined, `/${'x'.repeat(300)}`]) {
      assert.equal(safeLink(bad as string | null | undefined), null, String(bad));
    }
  });
});

describe('message builders', () => {
  test('every link is a safe in-app path', () => {
    const all = [
      m.reportApprovedByManager('2026-12-01'), m.reportReviewedByHr('2026-12-01'), m.reportReturned('2026-12-01', 'fix it'),
      m.taskAssigned('t', 'intern'), m.taskApproved('t', 'it_intern'), m.taskRejected('t', 'manager', 'no'),
      m.saleVerified(6), m.saleRejected(), m.payrollPaid('2026-11'), m.leadsAssigned(3),
    ];
    for (const p of all) {
      assert.equal(safeLink(p.link), p.link, p.kind);
      assert.ok(p.title.length > 0 && p.kind.includes('.'), p.kind);
    }
  });
  test('report returned shows the reviewer note, with a fallback', () => {
    assert.equal(m.reportReturned('2026-12-01', '  add screenshots ').body, 'add screenshots');
    assert.match(m.reportReturned('2026-12-01', '   ').body!, /submit again/);
    assert.equal(m.reportReturned('2026-12-01').link, '/intern/reports');
  });
  test('task link follows the assignee portal (it_intern uses the intern portal)', () => {
    assert.equal(m.taskAssigned('x', 'intern').link, '/intern/tasks');
    assert.equal(m.taskAssigned('x', 'it_intern').link, '/intern/tasks');
    assert.equal(m.taskAssigned('x', 'manager').link, '/manager/tasks');
    assert.equal(m.taskAssigned('x', 'ht').link, '/it/tasks');
  });
  test('plural forms', () => {
    assert.equal(m.leadsAssigned(1).title, '1 new lead assigned to you');
    assert.equal(m.leadsAssigned(20).title, '20 new leads assigned to you');
    assert.equal(m.saleVerified(1).body, '+1 point.');
    assert.equal(m.saleVerified(6).body, '+6 points.');
  });
});
