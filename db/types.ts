import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
/** Works with node-postgres (prod) and PGlite (tests). Also accepted: a transaction. */
export type DB = PgDatabase<PgQueryResultHKT, any>;

/** db.execute() returns {rows} on node-postgres/pglite; normalise to an array. */
export function rowsOf<T = Record<string, unknown>>(res: unknown): T[] {
  const r = res as { rows?: T[] } | T[];
  return Array.isArray(r) ? r : (r.rows ?? []);
}
