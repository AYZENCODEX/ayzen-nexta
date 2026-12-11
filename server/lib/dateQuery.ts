// server/lib/dateQuery.ts — shared query-string pieces for the S23 routes.
import { z } from 'zod';
import { DomainError } from '../../db/errors';
import { addDays, dhakaDay } from '../../shared/time';

export const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => {
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(s);
}, 'Not a real date');
export const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use YYYY-MM');
export const emptyToUndef = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);
export const optional = <T extends z.ZodType>(s: T) => z.preprocess(emptyToUndef, s.optional());

/** Default = last `defaultDays` Dhaka days up to today; longest allowed range is one year. */
export function resolveRange(q: { from?: string | undefined; to?: string | undefined }, defaultDays = 30): { from: string; to: string } {
  const to = q.to ?? dhakaDay();
  const from = q.from ?? addDays(to, -(defaultDays - 1));
  if (from > to) throw new DomainError('bad_request', 'from is after to');
  if (Date.parse(to) - Date.parse(from) > 366 * 86_400_000) throw new DomainError('bad_request', 'Range is longer than a year');
  return { from, to };
}
