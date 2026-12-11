// Pure tests for shared/profile.ts (no database needed). API tests live in profile.test.ts.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { ROLES, type Role } from '../shared/roles';
import {
  ageOn, canSeeKyc, isMinor, isValidDay, profileCompleteness, requiredFields,
} from '../shared/profile';

const TODAY = '2026-12-04';
const adult = {
  fullName: 'Rahim Uddin', phone: '+8801712345678', area: 'Mirpur, Dhaka', occupation: 'job', dateOfBirth: '2000-05-01',
};

describe('dates', () => {
  test('isValidDay', () => {
    assert.equal(isValidDay('2012-02-29'), true); // leap year
    assert.equal(isValidDay('2011-02-29'), false);
    assert.equal(isValidDay('2012-13-01'), false);
    assert.equal(isValidDay('2012-1-1'), false);
    assert.equal(isValidDay(''), false);
    assert.equal(isValidDay(null), false);
  });
  test('ageOn handles birthdays that are not reached yet', () => {
    assert.equal(ageOn('2008-12-04', TODAY), 18); // 18th birthday is today -> adult
    assert.equal(ageOn('2008-12-05', TODAY), 17); // tomorrow -> still 17
    assert.equal(ageOn('2012-06-15', TODAY), 14);
    assert.equal(ageOn('2026-12-05', TODAY), null); // future
    assert.equal(ageOn(null, TODAY), null);
    assert.equal(ageOn('garbage', TODAY), null);
  });
  test('isMinor', () => {
    assert.equal(isMinor('2012-06-15', TODAY), true);
    assert.equal(isMinor('2008-12-04', TODAY), false);
    assert.equal(isMinor('2008-12-05', TODAY), true);
    assert.equal(isMinor(null, TODAY), false);
  });
});

describe('completeness', () => {
  test('empty profile: all four base fields missing, 0%', () => {
    assert.deepEqual(profileCompleteness({}, TODAY), { pct: 0, missing: ['fullName', 'phone', 'area', 'occupation'] });
  });

  test('adult, non-student: complete at 100% without education or guardian', () => {
    assert.deepEqual(profileCompleteness(adult, TODAY), { pct: 100, missing: [] });
    assert.deepEqual(requiredFields(adult, TODAY), ['fullName', 'phone', 'area', 'occupation']);
  });

  test('adult missing one of four -> 75%', () => {
    const r = profileCompleteness({ ...adult, area: '   ' }, TODAY); // blank counts as missing
    assert.deepEqual(r, { pct: 75, missing: ['area'] });
  });

  test('student adult: education fields become required', () => {
    const base = { ...adult, occupation: 'student' };
    assert.deepEqual(profileCompleteness(base, TODAY).missing, ['educationLevel', 'institution', 'institutionKind']);
    const done = { ...base, educationLevel: 'Class 12', institution: 'Dhaka College', institutionKind: 'college' };
    assert.deepEqual(profileCompleteness(done, TODAY), { pct: 100, missing: [] });
    // an unknown institution kind does not count
    assert.deepEqual(profileCompleteness({ ...done, institutionKind: 'academy' }, TODAY).missing, ['institutionKind']);
  });

  test('minor (DOB 2012) without guardian: pct < 100 and the guardian fields are listed', () => {
    const r = profileCompleteness({ ...adult, dateOfBirth: '2012-03-10' }, TODAY);
    assert.ok(r.pct < 100);
    assert.deepEqual(r.missing, ['guardianName', 'guardianPhone', 'guardianConsent']);
  });

  test('minor student: guardian consent must be an explicit true', () => {
    const minor = {
      ...adult, occupation: 'student', dateOfBirth: '2012-03-10',
      educationLevel: 'Class 8', institution: 'Mirpur High School', institutionKind: 'school',
      guardianName: 'Karim Uddin', guardianPhone: '+8801812345678',
    };
    assert.deepEqual(profileCompleteness({ ...minor, guardianConsent: false }, TODAY).missing, ['guardianConsent']);
    assert.deepEqual(profileCompleteness({ ...minor, guardianConsent: null }, TODAY).missing, ['guardianConsent']);
    assert.deepEqual(profileCompleteness({ ...minor, guardianConsent: true }, TODAY), { pct: 100, missing: [] });
  });

  test('turning 18 drops the guardian requirement', () => {
    const p = { ...adult, dateOfBirth: '2008-12-04' };
    assert.deepEqual(requiredFields(p, TODAY), ['fullName', 'phone', 'area', 'occupation']);
    assert.ok(requiredFields(p, '2026-12-03').includes('guardianConsent')); // the day before: still 17
    assert.ok(requiredFields({ ...adult, dateOfBirth: '2008-12-05' }, TODAY).includes('guardianConsent'));
  });

  test('an invalid occupation value counts as missing', () => {
    assert.deepEqual(profileCompleteness({ ...adult, occupation: 'astronaut' }, TODAY).missing, ['occupation']);
  });
});

describe('canSeeKyc matrix', () => {
  const target = { id: 'intern-1', reportsToId: 'mgr-1' };
  const see = (id: string, role: Role) => canSeeKyc({ id, role }, target);

  test('owner, direct manager, HR and the admin group see everything', () => {
    assert.equal(see('intern-1', 'intern'), true);
    assert.equal(see('mgr-1', 'manager'), true);
    assert.equal(see('hr-1', 'hr'), true);
    for (const r of ['ceo', 'pa', 'cto', 'president', 'co_president', 'cfo', 'cmo', 'cro'] as const) {
      assert.equal(see(`x-${r}`, r), true, r);
    }
  });

  test('another manager, CM, IT roles and other interns get the short view', () => {
    assert.equal(see('mgr-2', 'manager'), false);
    for (const r of ['cm', 'cio', 'ht', 'intern', 'it_intern'] as const) assert.equal(see(`x-${r}`, r), false, r);
  });

  test('"direct" means reportsToId: a grand-boss who is not HR/admin does not qualify', () => {
    assert.equal(canSeeKyc({ id: 'ht-1', role: 'ht' }, { id: 'it-1', reportsToId: 'ht-1' }), true);
    assert.equal(canSeeKyc({ id: 'cio-1', role: 'cio' }, { id: 'it-1', reportsToId: 'ht-1' }), false);
  });

  test('a target with no parent never matches a null id', () => {
    assert.equal(canSeeKyc({ id: 'm', role: 'manager' }, { id: 'root', reportsToId: null }), false);
  });

  test('exhaustive: only owner / parent / hr / admin group are true', () => {
    const allowed = new Set<Role>(['hr', 'ceo', 'pa', 'cto', 'president', 'co_president', 'cfo', 'cmo', 'cro']);
    for (const r of ROLES) {
      assert.equal(canSeeKyc({ id: 'someone-else', role: r }, target), allowed.has(r), r);
    }
  });
});
