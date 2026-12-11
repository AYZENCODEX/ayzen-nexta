import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { Writable } from 'node:stream';
import { BOM, csvCell, csvLine, streamCsv, toCsv, type CsvSink } from '../server/lib/csv';

/** A Writable that records chunks and headers; a tiny highWaterMark makes write() return false so the drain path runs. */
function sink() {
  const chunks: string[] = [];
  const headers: Record<string, string> = {};
  const w = new Writable({ highWaterMark: 8, write(c, _e, cb) { chunks.push(c.toString()); setImmediate(cb); } }) as CsvSink;
  w.setHeader = (n, v) => { headers[n] = v; };
  return { w, chunks, headers, text: () => chunks.join('') };
}
const finished = (w: Writable) => new Promise<void>((ok) => w.once('finish', () => ok()));

describe('csvCell', () => {
  test('formula guard: = + - @ tab CR are prefixed with a single quote', () => {
    assert.equal(csvCell('=cmd|x'), "'=cmd|x");
    assert.equal(csvCell('+1+1'), "'+1+1");
    assert.equal(csvCell('-2+3'), "'-2+3");
    assert.equal(csvCell('@SUM(A1)'), "'@SUM(A1)");
    assert.equal(csvCell('\t=1'), "'\t=1");
    assert.equal(csvCell('\r=1'), '"\'\r=1"');
  });
  test('real-world formula payloads: guarded, and quoted only when CSV needs it', () => {
    assert.equal(csvCell("=cmd|' /C calc'!A0"), "'=cmd|' /C calc'!A0"); // no comma / double quote / newline -> no CSV quoting
    assert.equal(csvCell('=HYPERLINK("http://x","y")'), `"'=HYPERLINK(""http://x"",""y"")"`);
  });
  test('plain numbers (also as strings) are left alone, so phones keep their +', () => {
    assert.equal(csvCell('+8801700000000'), '+8801700000000');
    assert.equal(csvCell('-5'), '-5');
    assert.equal(csvCell('12.50'), '12.50');
    assert.equal(csvCell(-5), '-5');
    assert.equal(csvCell(0), '0');
    assert.equal(csvCell(Number.NaN), '');
  });
  test('quotes, commas and newlines are quoted and escaped', () => {
    assert.equal(csvCell('a,b'), '"a,b"');
    assert.equal(csvCell('say "hi"'), '"say ""hi"""');
    assert.equal(csvCell('line1\nline2'), '"line1\nline2"');
    assert.equal(csvCell('plain'), 'plain');
  });
  test('null, undefined, booleans, dates, objects', () => {
    assert.equal(csvCell(null), '');
    assert.equal(csvCell(undefined), '');
    assert.equal(csvCell(true), 'true');
    assert.equal(csvCell(new Date('2026-12-01T00:30:00Z')), '2026-12-01T00:30:00.000Z');
    assert.equal(csvCell(new Date('nope')), '');
    assert.equal(csvCell({ a: 1 }), '"{""a"":1}"');
  });
  test('csvLine ends with CRLF', () => assert.equal(csvLine(['a', 1, null]), 'a,1,\r\n'));
});

describe('toCsv', () => {
  test('BOM first, header names, rows', () => {
    const out = toCsv([{ key: 'u', header: 'user' }, { key: 'n' }], [{ u: '=cmd|x', n: 3 }, { u: 'bob', n: -1 }]);
    assert.ok(out.startsWith(BOM));
    assert.equal(out.slice(1), "user,n\r\n'=cmd|x,3\r\nbob,-1\r\n");
  });
});

describe('streamCsv', () => {
  test('writes headers, BOM, header row, all batches; returns the row count', async () => {
    const s = sink();
    const done = finished(s.w);
    const n = await streamCsv(s.w, {
      filename: 'my file (1).csv', columns: [{ key: 'a', header: 'A' }, { key: 'b' }],
      batches: (async function* () { yield [{ a: '=x', b: 1 }, { a: 'y', b: 2 }]; yield [{ a: 'z', b: 3 }]; })(),
    });
    await done;
    assert.equal(n, 3);
    assert.equal(s.headers['Content-Type'], 'text/csv; charset=utf-8');
    assert.equal(s.headers['Content-Disposition'], 'attachment; filename="my_file__1_.csv"');
    assert.equal(s.headers['Cache-Control'], 'no-store');
    assert.equal(s.text(), `${BOM}A,b\r\n'=x,1\r\ny,2\r\nz,3\r\n`);
  });
  test('no rows -> header only', async () => {
    const s = sink();
    const done = finished(s.w);
    const n = await streamCsv(s.w, { filename: 'e.csv', columns: [{ key: 'a' }], batches: [] });
    await done;
    assert.equal(n, 0);
    assert.equal(s.text(), `${BOM}a\r\n`);
  });
  test('a failure before the first byte rejects and sends nothing (so the route can answer with JSON)', async () => {
    const s = sink();
    await assert.rejects(streamCsv(s.w, { filename: 'e.csv', columns: [{ key: 'a' }], batches: (async function* () { throw new Error('db down'); yield []; })() }), /db down/);
    assert.equal(s.chunks.length, 0);
    assert.deepEqual(s.headers, {});
  });
  test('a failure after the first batch destroys the connection instead of ending cleanly', async () => {
    const s = sink();
    s.w.on('error', () => {});
    const n = await streamCsv(s.w, { filename: 'e.csv', columns: [{ key: 'a' }], batches: (async function* () { yield [{ a: 1 }]; throw new Error('boom'); })() });
    assert.equal(n, 1);
    assert.equal(s.w.destroyed, true);
  });
  test('many rows with back-pressure arrive complete and in order', async () => {
    const s = sink();
    const done = finished(s.w);
    const rows = Array.from({ length: 2000 }, (_, i) => ({ i }));
    const n = await streamCsv(s.w, { filename: 'big.csv', columns: [{ key: 'i' }], batches: (function* () { for (let k = 0; k < rows.length; k += 500) yield rows.slice(k, k + 500); })() });
    await done;
    assert.equal(n, 2000);
    const lines = s.text().slice(1).split('\r\n');
    assert.equal(lines[0], 'i');
    assert.equal(lines[1], '0');
    assert.equal(lines[2000], '1999');
  });
});
