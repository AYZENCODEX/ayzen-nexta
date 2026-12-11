// server/lib/notify.ts — S14 `notify` (same signature) + S25 `notifyMany`, `notifyRole`.
// Replaces the S14 file. Pass `db` or a transaction. Insert errors are NOT swallowed here (a swallowed error inside a
// Postgres transaction leaves it aborted); call sites after the main write go through server/lib/notifyTriggers.ts, which logs and continues.
import { and, eq } from 'drizzle-orm';
import { notifications, users } from '../../db/schema';
import type { DB } from '../../db/types';
import type { Role } from '../../shared/roles';
import { safeLink } from './safeLink';

export { safeLink };

export interface NotifyPayload { kind: string; title: string; body?: string | null; link?: string | null }

const MAX_TITLE = 160;
const MAX_BODY = 1000;
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

const row = (userId: string, p: NotifyPayload) => ({
  userId, kind: clip(p.kind, 60), title: clip(p.title, MAX_TITLE), body: p.body ? clip(p.body, MAX_BODY) : null, link: safeLink(p.link),
});

export async function notify(db: DB, userId: string, payload: NotifyPayload): Promise<void> {
  await db.insert(notifications).values(row(userId, payload));
}

/** One row per distinct user id, single insert. Returns how many were created. */
export async function notifyMany(db: DB, userIds: string[], payload: NotifyPayload): Promise<number> {
  const ids = [...new Set(userIds)];
  if (!ids.length) return 0;
  const CHUNK = 500;
  for (let i = 0; i < ids.length; i += CHUNK) {
    await db.insert(notifications).values(ids.slice(i, i + CHUNK).map((id) => row(id, payload)));
  }
  return ids.length;
}

/** Every ACTIVE user with `role`. Optional `exceptUserId` (e.g. the actor, who does not need to be told about their own action). */
export async function notifyRole(db: DB, role: Role, payload: NotifyPayload, opts: { exceptUserId?: string } = {}): Promise<number> {
  const rows = await db.select({ id: users.id }).from(users).where(and(eq(users.role, role), eq(users.isActive, true)));
  return notifyMany(db, rows.map((r) => r.id).filter((id) => id !== opts.exceptUserId), payload);
}
