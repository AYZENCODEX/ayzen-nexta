import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { classifyCell, LeadParseError, MAX_LEAD_ROWS, parseLeadText } from '../shared/leadParse';

const P = (phone: string | null, username: string | null = null) => ({ phone, username });

describe('parseLeadText', () => {
  test('phone and username on one line', () => {
    const r = parseLeadText('01711111111, @alice_tg');
    assert.deepEqual(r.rows, [P('01711111111', '@alice_tg')]);
    assert.equal(r.headerDetected, false);
  });

  test('one per line, mixed', () => {
    const r = parseLeadText('01711111111\n@alice_tg\nbob_tg_user\n+8801811111111\n');
    assert.deepEqual(r.rows, [P('01711111111'), P(null, '@alice_tg'), P(null, 'bob_tg_user'), P('+8801811111111')]);
  });

  test('CSV with header', () => {
    const r = parseLeadText('phone,username\n01711111111,@alice_tg\n01822222222,\n');
    assert.equal(r.headerDetected, true);
    assert.deepEqual(r.rows, [P('01711111111', '@alice_tg'), P('01822222222')]);
    assert.equal(parseLeadText('Mobile Number;Telegram\n01711111111;@a_user').headerDetected, true);
  });

  test('tab separated, semicolons and 2+ spaces', () => {
    assert.deepEqual(parseLeadText('01711111111\t@alice_tg').rows, [P('01711111111', '@alice_tg')]);
    assert.deepEqual(parseLeadText('01711111111;@alice_tg').rows, [P('01711111111', '@alice_tg')]);
    assert.deepEqual(parseLeadText('01711111111   @alice_tg').rows, [P('01711111111', '@alice_tg')]);
  });

  test('t.me links are usernames', () => {
    assert.deepEqual(parseLeadText('https://t.me/foo_bar').rows, [P(null, 'https://t.me/foo_bar')]);
    assert.deepEqual(parseLeadText('t.me/foo_bar, 01711111111').rows, [P('01711111111', 't.me/foo_bar')]);
  });

  test('+880 numbers, spaces and dashes stay in one phone cell', () => {
    assert.deepEqual(parseLeadText('+8801711111111').rows, [P('+8801711111111')]);
    assert.deepEqual(parseLeadText('+880 1711-111111').rows, [P('+880 1711-111111')]);
  });

  test('junk cells ignored, junk-only lines produce no row', () => {
    assert.deepEqual(parseLeadText('01711111111, ???, @alice_tg').rows, [P('01711111111', '@alice_tg')]);
    assert.deepEqual(parseLeadText('???\n!!!, ***\n01711111111').rows, [P('01711111111')]);
  });

  test('blank lines, CRLF, BOM and quotes', () => {
    const r = parseLeadText('\uFEFFphone,username\r\n\r\n"01711111111","@alice_tg"\r\n   \r\n');
    assert.equal(r.headerDetected, true);
    assert.deepEqual(r.rows, [P('01711111111', '@alice_tg')]);
  });

  test('header only counts on the first non-blank line', () => {
    const r = parseLeadText('01711111111\nphone');
    assert.equal(r.headerDetected, false);
    assert.deepEqual(r.rows, [P('01711111111'), P(null, 'phone')]);
  });

  test('extra values on a line become extra rows', () => {
    assert.deepEqual(parseLeadText('01711111111, 01822222222, @alice_tg').rows, [
      P('01711111111', '@alice_tg'), P('01822222222'),
    ]);
  });

  test('empty text', () => {
    assert.deepEqual(parseLeadText('  \n\n'), { rows: [], headerDetected: false });
  });

  test(`${MAX_LEAD_ROWS} rows ok, ${MAX_LEAD_ROWS + 1} rejected`, () => {
    const make = (n: number) => Array.from({ length: n }, (_, i) => `0171${String(i).padStart(7, '0')}`).join('\n');
    assert.equal(parseLeadText(make(MAX_LEAD_ROWS)).rows.length, MAX_LEAD_ROWS);
    assert.throws(() => parseLeadText(make(MAX_LEAD_ROWS + 1)), (e: unknown) => e instanceof LeadParseError && e.code === 'too_many_rows');
  });
});

describe('classifyCell', () => {
  test('kinds', () => {
    assert.equal(classifyCell('01711111111'), 'phone');
    assert.equal(classifyCell('foo_bar'), 'username');
    assert.equal(classifyCell('@x'), 'username');
    assert.equal(classifyCell('12ab'), 'junk');
    assert.equal(classifyCell(''), 'junk');
  });
});
