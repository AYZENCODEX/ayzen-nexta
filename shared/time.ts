// shared/time.ts — business day is Asia/Dhaka. Never use toISOString().slice(0,10) for business days.
export const TZ = 'Asia/Dhaka';

/** 'YYYY-MM-DD' of the given instant in Asia/Dhaka. */
export function dhakaDay(d: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}
/** 'YYYY-MM' of the given instant in Asia/Dhaka. */
export function dhakaMonth(d: Date = new Date()): string {
  return dhakaDay(d).slice(0, 7);
}
/** Add n days to a 'YYYY-MM-DD' string (pure date math, no timezone drift). */
export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}
