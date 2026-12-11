import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { APPROVAL_CHAINS, chainFor, isApprovalKind } from '../shared/approvals';
import { IT_TEMPLATES, IT_TEMPLATE_IDS, parseHealthDetail, templateById } from '../shared/community';
import { PERMS, can } from '../shared/permissions';
import { ROLES } from '../shared/roles';

describe('S29 permissions + approval kind (pure)', () => {
  test('H.T and CIO review / list missing reports (they act as HR for IT interns); nobody else new', () => {
    for (const p of ['report:review', 'report:missing'] as const) {
      assert.ok(can('ht', p) && can('cio', p), p);
      for (const r of ['manager', 'hr', 'co_president', 'president'] as const) assert.ok(can(r, p), `${r} ${p}`);
      for (const r of ['cm', 'cmo', 'cfo', 'cro', 'cto', 'ceo', 'intern', 'it_intern'] as const) assert.equal(can(r, p), false, `${r} ${p}`);
    }
    assert.equal(can('ht', 'report:review_hr'), false); // the final HR step stays with HR / Co-President / President
  });
  test('every permission still lists real roles only', () => {
    for (const roles of Object.values(PERMS)) for (const r of roles) assert.ok((ROLES as readonly string[]).includes(r));
  });
  test('community_health approvals: only the Co-President decides', () => {
    assert.deepEqual(chainFor('community_health'), ['co_president']);
    assert.ok(isApprovalKind('community_health'));
    assert.deepEqual(chainFor('custom'), ['president']); // unchanged
    assert.deepEqual(chainFor('campaign'), ['co_president', 'president', 'cfo']);
    assert.equal(Object.keys(APPROVAL_CHAINS).length, 4);
  });
});

describe('shared/community (pure)', () => {
  test('parseHealthDetail accepts the form output only', () => {
    assert.deepEqual(parseHealthDetail(JSON.stringify({ sentiment: 4, badReviews: 2, notes: 'ok' })), { sentiment: 4, badReviews: 2, notes: 'ok' });
    assert.deepEqual(parseHealthDetail(JSON.stringify({ sentiment: 1, badReviews: 0 })), { sentiment: 1, badReviews: 0, notes: '' });
    for (const bad of [null, '', 'not json', '{}', JSON.stringify({ sentiment: 0, badReviews: 0 }), JSON.stringify({ sentiment: 6, badReviews: 0 }), JSON.stringify({ sentiment: 3.5, badReviews: 0 }), JSON.stringify({ sentiment: 3, badReviews: -1 }), JSON.stringify({ sentiment: '3', badReviews: 1 })])
      assert.equal(parseHealthDetail(bad), null, String(bad));
  });
  test('templates: unique ids, titles, a due window', () => {
    assert.deepEqual([...IT_TEMPLATE_IDS], ['maintainability', 'unit_tests', 'cleanup']);
    assert.equal(new Set(IT_TEMPLATES.map((t) => t.title)).size, IT_TEMPLATES.length);
    for (const t of IT_TEMPLATES) assert.ok(t.description.length > 20 && t.dueDays >= 1, t.id);
    assert.equal(templateById('nope'), undefined);
    assert.equal(templateById('maintainability')?.title, 'Free-tier maintainability check');
  });
});
