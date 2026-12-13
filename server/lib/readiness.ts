/**
 * Liveness vs readiness, split.
 *
 * `/api/health` used to answer `{ok:true, db:false}` with HTTP 200 for a dead
 * database, and render.yaml pointed its healthCheckPath at it. A container whose
 * DB is gone therefore stayed "healthy" forever: the platform kept routing
 * traffic to an instance that could not answer a single real request.
 *
 *  - `/api/health` stays a *liveness* probe: is the process up. 200, no DB touch.
 *  - `/api/ready` is a *readiness* probe: can it serve. 503 when the DB probe
 *    fails or times out, so the platform drains/restarts instead of serving 500s.
 *
 * Both are cheap and neither throws.
 */
import { sql } from 'drizzle-orm';
import type { DB } from '../../db/types';

export type Readiness = { ok: boolean; db: boolean; ms: number };

export async function probeDb(db: DB, timeoutMs = Number(process.env.DB_READY_TIMEOUT_MS ?? 2_000)): Promise<Readiness> {
  const started = Date.now();
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      db.execute(sql`select 1`),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('db probe timeout')), timeoutMs);
      }),
    ]);
    return { ok: true, db: true, ms: Date.now() - started };
  } catch {
    return { ok: false, db: false, ms: Date.now() - started };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
