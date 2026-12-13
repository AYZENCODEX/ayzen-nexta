/**
 * Failed-login lockout, shared across instances.
 *
 * The old tracker was a module-level Map: five wrong passwords locked the
 * account for fifteen minutes on *that process only*. With two instances (or a
 * rolling deploy that keeps the old one serving) the attacker gets five fresh
 * attempts per instance, and a restart clears the lock entirely. That is not a
 * lockout, it is a speed bump.
 *
 * `memoryAuthLock` / `postgresAuthLock` keep the same semantics (N failures -> locked for M
 * minutes, a success clears it) and stores them in Postgres when the shared
 * store is configured. Rules:
 *  - the window is a single INSERT ... ON CONFLICT, so two instances cannot
 *    both read "4 failures" and both write "5";
 *  - `shared` is reported so /api/ready can show whether lockout is actually
 *    fleet-wide, and production refuses the per-instance version at boot
 *    (see lib/config.ts) unless explicitly opted into;
 *  - a DB error is logged and treated as "not locked": login would fail on the
 *    same connection anyway, and refusing every login because a counter table
 *    blipped is worse than the limiter that already runs in front of it.
 */
import { sql } from 'drizzle-orm';
import type { DB } from '../../db/types';
import { rowsOf } from '../../db/types';
import { config } from './config';
import { logger } from './logger';

export const MAX_FAILS = 5;
export const LOCK_MS = 15 * 60 * 1000;
const MAX_TRACKED = 10_000;
const SWEEP_EVERY_MS = 60 * 60 * 1000;

export interface AuthLock {
  /** Is this key (username or ip+username) currently locked out? */
  isLocked(key: string): Promise<boolean>;
  /** Record one failed attempt, locking the key once it reaches MAX_FAILS. */
  fail(key: string): Promise<void>;
  /** A successful login clears the counter. */
  reset(key: string): Promise<void>;
  /** true when the state is visible to every instance. */
  readonly shared: boolean;
  readonly kind: 'memory' | 'postgres';
}

const DDL = `
create table if not exists auth_locks (
  key text primary key,
  fails integer not null default 0,
  locked_until timestamptz,
  updated_at timestamptz not null default now()
);
create index if not exists auth_locks_locked_until_idx on auth_locks (locked_until);
`;

/** Per-process tracker: correct on exactly one instance, and says so. */
export function memoryAuthLock(): AuthLock {
  const m = new Map<string, { fails: number; until: number }>();
  return {
    shared: false,
    kind: 'memory',
    async isLocked(key) {
      const e = m.get(key);
      if (!e) return false;
      if (e.until > Date.now()) return true;
      if (e.until) m.delete(key); // lock expired
      return false;
    },
    async fail(key) {
      if (m.size >= MAX_TRACKED) m.delete(m.keys().next().value!);
      const e = m.get(key) ?? { fails: 0, until: 0 };
      e.fails += 1;
      if (e.fails >= MAX_FAILS) e.until = Date.now() + LOCK_MS;
      m.set(key, e);
    },
    async reset(key) {
      m.delete(key);
    },
  };
}

export function postgresAuthLock(db: DB): AuthLock {
  let schemaReady: Promise<boolean> | null = null;
  let lastSweep = 0;

  // The table also ships as a migration; this is the same idempotent statement
  // so an older database keeps working after a code-only rollback.
  const ensureSchema = () => (schemaReady ??= (async () => {
    try {
      await db.execute(sql.raw(DDL));
      return true;
    } catch (e) {
      logger.error('auth lock table init failed, lockout becomes advisory', { err: e });
      return false;
    }
  })());

  const sweep = async () => {
    const now = Date.now();
    if (now - lastSweep < SWEEP_EVERY_MS) return;
    lastSweep = now;
    try {
      await db.execute(sql`delete from auth_locks where updated_at < now() - interval '1 day'`);
    } catch {
      // housekeeping must never break a login
    }
  };

  return {
    shared: true,
    kind: 'postgres',
    async isLocked(key) {
      if (!(await ensureSchema())) return false;
      try {
        const res = await db.execute(sql`
          select 1 as hit from auth_locks
          where key = ${key} and locked_until is not null and locked_until > now()
          limit 1
        `);
        return rowsOf<{ hit: number }>(res).length > 0;
      } catch (e) {
        logger.error('auth lock check failed, treating as unlocked', { err: e });
        return false;
      }
    },
    async fail(key) {
      if (!(await ensureSchema())) return;
      try {
        await db.execute(sql`
          insert into auth_locks (key, fails, locked_until, updated_at)
          values (${key}, 1, null, now())
          on conflict (key) do update set
            fails = case
              when auth_locks.locked_until is not null and auth_locks.locked_until <= now() then 1
              else auth_locks.fails + 1
            end,
            locked_until = case
              when auth_locks.locked_until is not null and auth_locks.locked_until <= now() then null
              when (case
                when auth_locks.locked_until is not null and auth_locks.locked_until <= now() then 0
                else auth_locks.fails
              end) + 1 >= ${MAX_FAILS}
                then now() + make_interval(secs => ${LOCK_MS / 1000})
              else null
            end,
            updated_at = now()
        `);
        await sweep();
      } catch (e) {
        logger.error('auth lock record failed', { err: e });
      }
    },
    async reset(key) {
      if (!(await ensureSchema())) return;
      try {
        await db.execute(sql`delete from auth_locks where key = ${key}`);
      } catch (e) {
        logger.error('auth lock reset failed', { err: e });
      }
    },
  };
}

/**
 * Pick the lockout backend from config. Production resolves to the shared
 * store unless the operator explicitly accepted the single-instance tradeoff
 * (`RATE_LIMIT_STORE=memory` + `ALLOW_MEMORY_RATE_LIMIT=1`, validated at boot).
 */
export function chooseAuthLock(db: DB | null): AuthLock {
  const cfg = config();
  if (cfg.rateLimitStore === 'postgres' && db) return postgresAuthLock(db);
  return memoryAuthLock();
}

/** Readiness: is the shared lockout actually usable right now? */
export async function checkAuthLockStore(db: DB): Promise<boolean> {
  try {
    await db.execute(sql`select 1 from auth_locks limit 1`);
    return true;
  } catch {
    return false;
  }
}
