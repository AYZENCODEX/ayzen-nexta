/**
 * Shared rate-limit store.
 *
 * express-rate-limit defaults to MemoryStore, which counts per *process*. The
 * moment there is more than one instance (a rolling deploy, a second Render
 * dyno, a preview alongside prod) every limit multiplies by the instance count
 * and a login-lockout stops meaning 20 attempts per 15 minutes.
 *
 * `postgresStore(db, { prefix })` moves the counters into Postgres with one
 * atomic upsert per hit, so all instances share one window. It is opt-in
 * (`RATE_LIMIT_STORE=postgres`): the table is created lazily with IF NOT
 * EXISTS, and if creation fails the caller falls back to memory rather than
 * making the API refuse traffic because a counter table is missing.
 *
 * Not a distributed lock and not a precise algorithm: it is a fixed window per
 * key, same as the default store. It removes the per-instance multiplication,
 * nothing more.
 */
import type { Store } from 'express-rate-limit';
import { sql } from 'drizzle-orm';
import type { DB } from '../../db/types';
import { rowsOf } from '../../db/types';
import { logger } from './logger';

export type RateLimitRow = { key: string; count: number; reset_at: string | Date };

const DDL = `
create table if not exists rate_limit_hits (
  key text primary key,
  count integer not null default 0,
  reset_at timestamptz not null
);
create index if not exists rate_limit_hits_reset_idx on rate_limit_hits (reset_at);
`;

export type PgRateLimitStoreOptions = {
  db: DB;
  /** Namespace so a login limiter and an upload limiter never share a key. */
  prefix: string;
  /** Rows older than this are sweepable; defaults to a day. */
  sweepMs?: number;
};

export class PgRateLimitStore implements Store {
  private db: DB;
  private ns: string;
  private ready: Promise<boolean> | null = null;
  private lastSweep = 0;
  private readonly sweepMs: number;
  private windowMs = 15 * 60 * 1000;

  constructor(opts: PgRateLimitStoreOptions) {
    this.db = opts.db;
    this.ns = opts.prefix;
    this.sweepMs = opts.sweepMs ?? 24 * 60 * 60 * 1000;
  }

  /** express-rate-limit hands us the limiter's own window here. */
  init(options: { windowMs?: number } = {}): void {
    if (options.windowMs && options.windowMs > 0) this.windowMs = options.windowMs;
    void this.ensureTable();
  }

  /** Create the table once per process. Resolves false when the DB refused it. */
  private ensureTable(): Promise<boolean> {
    this.ready ??= (async () => {
      try {
        await this.db.execute(sql.raw(DDL));
        return true;
      } catch (e) {
        logger.error('rate limit store init failed, counters unavailable', { err: e });
        return false;
      }
    })();
    return this.ready;
  }

  private k(key: string) {
    // Keep the namespace short; the raw key can be a uuid or an ip.
    return `${this.ns}:${key}`.slice(0, 200);
  }

  async increment(key: string): Promise<{ totalHits: number; resetTime: Date | undefined }> {
    if (!(await this.ensureTable())) throw new Error('rate limit store unavailable');
    const reset = new Date(Date.now() + this.windowMs);
    const res = await this.db.execute(sql`
      insert into rate_limit_hits (key, count, reset_at)
      values (${this.k(key)}, 1, ${reset.toISOString()})
      on conflict (key) do update set
        count = case when rate_limit_hits.reset_at <= now() then 1 else rate_limit_hits.count + 1 end,
        reset_at = case when rate_limit_hits.reset_at <= now() then excluded.reset_at else rate_limit_hits.reset_at end
      returning count, reset_at
    `);
    const row = rowsOf<RateLimitRow>(res)[0];
    if (!row) throw new Error('rate limit increment returned no row');
    await this.maybeSweep();
    return { totalHits: Number(row.count), resetTime: new Date(row.reset_at) };
  }

  async decrement(key: string): Promise<void> {
    if (!(await this.ensureTable())) return;
    await this.db.execute(sql`
      update rate_limit_hits set count = greatest(count - 1, 0)
      where key = ${this.k(key)} and reset_at > now()
    `);
  }

  async resetKey(key: string): Promise<void> {
    if (!(await this.ensureTable())) return;
    await this.db.execute(sql`delete from rate_limit_hits where key = ${this.k(key)}`);
  }

  async resetAll(): Promise<void> {
    if (!(await this.ensureTable())) return;
    await this.db.execute(sql`delete from rate_limit_hits where key like ${`${this.ns}:%`}`);
  }

  /** Drop expired windows so the table cannot grow without bound. */
  private async maybeSweep() {
    const now = Date.now();
    if (now - this.lastSweep < this.sweepMs) return;
    this.lastSweep = now;
    try {
      await this.db.execute(sql`delete from rate_limit_hits where reset_at < now() - interval '1 hour'`);
    } catch {
      // a sweep failure is not worth a request failure
    }
  }
}

/** Test helper: does the table exist and hold what we expect? */
export async function readRow(db: DB, key: string): Promise<RateLimitRow | null> {
  const res = await db.execute(sql`select key, count, reset_at from rate_limit_hits where key = ${key}`);
  return rowsOf<RateLimitRow>(res)[0] ?? null;
}

/**
 * Pick the store for a limiter. Memory when the operator did not ask for a
 * shared one (single instance, or tests), Postgres otherwise.
 */
export function chooseStore(db: DB, prefix: string): Store | undefined {
  const which = (process.env.RATE_LIMIT_STORE ?? 'memory').toLowerCase();
  if (which !== 'postgres') return undefined; // undefined -> express-rate-limit's MemoryStore
  return new PgRateLimitStore({ db, prefix });
}
