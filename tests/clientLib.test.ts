import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { parseInline, parseMarkdown } from '../client/src/lib/markdown';
import { timeAgo } from '../client/src/lib/timeAgo';
import { safeLink } from '../client/src/lib/links';
import { seasonSeenKey } from '../client/src/lib/seasonSeen';

describe('markdown subset', () => {
  test('headings, paragraphs (soft line breaks join), lists, quote, hr', () => {
    const b = parseMarkdown('# Title\n\nline one\nline two\n\n- a\n- b\n\n1. x\n2) y\n\n> quote\n\n---');
    assert.deepEqual(b.map((x) => x.t), ['h', 'p', 'ul', 'ol', 'quote', 'hr']);
    assert.deepEqual((b[1] as any).c, [{ t: 'text', v: 'line one line two' }]);
    assert.equal((b[2] as any).items.length, 2);
    assert.equal((b[3] as any).items.length, 2);
  });
  test('inline: bold, italic, code, links', () => {
    assert.deepEqual(parseInline('a **b** *c* `d`'), [
      { t: 'text', v: 'a ' }, { t: 'strong', c: [{ t: 'text', v: 'b' }] }, { t: 'text', v: ' ' }, { t: 'em', c: [{ t: 'text', v: 'c' }] }, { t: 'text', v: ' ' }, { t: 'code', v: 'd' },
    ]);
    assert.deepEqual(parseInline('[site](https://example.com/x?y=1)'), [{ t: 'link', href: 'https://example.com/x?y=1', c: [{ t: 'text', v: 'site' }] }]);
  });
  test('unsafe links stay plain text; raw HTML is just text', () => {
    const bad = parseInline('[x](javascript:alert(1))');
    assert.ok(bad.every((n) => n.t === 'text')); // no link node is ever made for a non-http(s) URL
    assert.equal(bad.map((n) => (n as { v: string }).v).join(''), '[x](javascript:alert(1))'); // and the text is shown unchanged
    assert.deepEqual(parseInline('<img src=x onerror=alert(1)>'), [{ t: 'text', v: '<img src=x onerror=alert(1)>' }]);
  });
  test('empty / whitespace input -> no blocks; a lone * is not emphasis', () => {
    assert.deepEqual(parseMarkdown('  \n\n'), []);
    assert.deepEqual(parseInline('2 * 3 * 4'), [{ t: 'text', v: '2 * 3 * 4' }]);
  });
});

describe('timeAgo / links / seen key', () => {
  const now = new Date('2026-12-07T12:00:00Z');
  test('relative times', () => {
    assert.equal(timeAgo('2026-12-07T11:59:50Z', now), 'just now');
    assert.equal(timeAgo('2026-12-07T11:55:00Z', now), '5 min ago');
    assert.equal(timeAgo('2026-12-07T09:00:00Z', now), '3 h ago');
    assert.equal(timeAgo('2026-12-05T12:00:00Z', now), '2 d ago');
    assert.match(timeAgo('2026-11-01T12:00:00Z', now), /Nov 2026/);
    assert.equal(timeAgo('2026-12-07T12:00:30Z', now), 'just now'); // clock skew: future -> not negative
  });
  test('client safeLink matches the server rule', () => {
    assert.equal(safeLink('/intern/reports'), '/intern/reports');
    for (const bad of ['//x.com', 'https://x.com', 'javascript:1', '', null]) assert.equal(safeLink(bad as any), null);
  });
  test('localStorage key is exactly season-seen-<id>', () => assert.equal(seasonSeenKey('abc'), 'season-seen-abc'));
});
