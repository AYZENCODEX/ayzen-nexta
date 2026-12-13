import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema/index";

/**
 * Nexta's database layer.
 *
 * The monolith's lib/db does a lot more than this (it owns every module's tables,
 * the config package, DR restore helpers, Replit target switching). The
 * standalone keeps exactly what Nexta needs: one pool, one drizzle client, the
 * nexta_* schema. `selectDatabaseUrl()` from @ayzen/config is replaced by a
 * two-name env lookup so the repo has no dependency on monolith internals.
 */

export type Database = NodePgDatabase<typeof schema>;

export const DEFAULT_DATABASE_URL = "postgres://postgres:postgres@127.0.0.1:5432/nexta";

export function databaseUrl(): string {
  return process.env.NEXTA_DATABASE_URL ?? process.env.DATABASE_URL ?? DEFAULT_DATABASE_URL;
}

export function buildPoolConfig(connectionString = databaseUrl()): pg.PoolConfig {
  let url = connectionString;
  let needsSsl = process.env.NEXTA_DB_SSL === "1";

  try {
    const parsed = new URL(url);
    // Supabase session pooler (5432) speaks prepared statements; the transaction
    // pooler (6543) does not, and drizzle relies on them.
    if (/supabase\.co$|pooler\.supabase\.com$/.test(parsed.hostname)) {
      needsSsl = true;
      if (parsed.port === "6543") {
        parsed.port = "5432";
        url = parsed.toString();
      }
    }
  } catch {
    /* not a URL: hand it to pg as-is */
  }

  return {
    connectionString: url,
    max: Number(process.env.NEXTA_DB_POOL_MAX ?? 10),
    ssl: needsSsl ? { rejectUnauthorized: false } : undefined,
  };
}

export function createDb(connectionString = databaseUrl()) {
  const pool = new pg.Pool(buildPoolConfig(connectionString));
  const db = drizzle(pool, { schema });
  return {
    db: db as Database,
    pool,
    close: () => pool.end(),
  };
}

const shared = createDb();

/** Singleton client. Constructing it does not open a socket, so importing the
 *  route file stays side-effect free until the first query. */
export const db: Database = shared.db;
export const pool: pg.Pool = shared.pool;

export * from "./schema";
export { schema };
