// server/lib/csv.ts — safe, streamed CSV. Pure apart from the Writable it is given (works with an Express response).
import type { Writable } from 'node:stream';

export const BOM = '\uFEFF';
// Cells that a spreadsheet could read as a formula start with one of these (OWASP CSV injection).
const FORMULA_START = /^[=+\-@\t\r]/;
// A pure number ("+8801700000000", "-5", "12.50") can never be a formula, so it is left alone. Phones stay intact.
// Replace with /(?!)/ (never matches) for the strict "always prefix" rule.
const PLAIN_NUMBER = /^[+-]?\d+(\.\d+)?$/;

/** One cell -> CSV text. null/undefined -> empty. Dates -> ISO. Strings are formula-guarded, then quoted if needed. */
export function csvCell(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
  if (typeof v === 'bigint') return String(v);
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  let s: string;
  if (v instanceof Date) s = Number.isNaN(v.getTime()) ? '' : v.toISOString();
  else s = typeof v === 'string' ? v : JSON.stringify(v);
  if (FORMULA_START.test(s) && !PLAIN_NUMBER.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const csvLine = (cells: unknown[]): string => `${cells.map(csvCell).join(',')}\r\n`;

export interface CsvColumn<T> { key: keyof T & string; header?: string }

/** Whole CSV as a string (tests, tiny exports). Includes the BOM. */
export function toCsv<T extends Record<string, unknown>>(columns: CsvColumn<T>[], rows: T[]): string {
  return BOM + csvLine(columns.map((c) => c.header ?? c.key)) + rows.map((r) => csvLine(columns.map((c) => r[c.key]))).join('');
}

/** What streamCsv needs from an Express Response (a Writable with setHeader). */
export type CsvSink = Writable & { setHeader(name: string, value: string): unknown };

const safeName = (n: string) => n.replace(/[^A-Za-z0-9._-]/g, '_');

/**
 * Stream batches of rows as a CSV download. Resolves with the number of data rows written.
 * - The first batch is fetched BEFORE any byte is sent, so a failing query still becomes a normal JSON error.
 * - Honours back-pressure; stops if the client goes away. A failure after the first byte destroys the connection.
 */
export async function streamCsv<T extends Record<string, unknown>>(
  res: CsvSink,
  o: { filename: string; columns: CsvColumn<T>[]; batches: AsyncIterable<T[]> | Iterable<T[]> },
): Promise<number> {
  const src = o.batches as AsyncIterable<T[]> & Iterable<T[]>;
  const iter: AsyncIterator<T[]> | Iterator<T[]> = src[Symbol.asyncIterator] ? src[Symbol.asyncIterator]() : src[Symbol.iterator]();
  let next = await iter.next();

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${safeName(o.filename)}"`);
  res.setHeader('Cache-Control', 'no-store');

  const write = (chunk: string) => new Promise<void>((resolve, reject) => {
    if (res.destroyed) return reject(new Error('client closed the connection'));
    if (res.write(chunk)) return resolve();
    const onDrain = () => { cleanup(); resolve(); };
    const onClose = () => { cleanup(); reject(new Error('client closed the connection')); };
    const cleanup = () => { res.removeListener('drain', onDrain); res.removeListener('close', onClose); };
    res.once('drain', onDrain);
    res.once('close', onClose);
  });

  let count = 0;
  try {
    await write(BOM + csvLine(o.columns.map((c) => c.header ?? c.key)));
    while (!next.done) {
      let chunk = '';
      for (const row of next.value) { chunk += csvLine(o.columns.map((c) => row[c.key])); count++; }
      if (chunk) await write(chunk);
      next = await iter.next();
    }
  } catch (err) {
    await iter.return?.();
    res.destroy(err instanceof Error ? err : new Error(String(err))); // headers are already out: cut the connection, the browser shows a failed download
    return count;
  }
  res.end();
  return count;
}
