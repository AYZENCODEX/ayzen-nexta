import { createHash, randomBytes } from 'node:crypto';
import type { Request, Response } from 'express';
import { and, desc, eq, gt, inArray, lt, ne } from 'drizzle-orm';
import { sessions, users } from '../../db/schema';
import type { DB } from '../../db/types';
import type { Role, Pool } from '../../shared/roles';

export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const RENEW_BELOW_MS = 24 * 60 * 60 * 1000;
/**
 * Absolute ceiling on a session, independent of sliding renewal.
 *
 * Before this, `findSession` renewed the expiry every time a session dropped
 * below a day, so a token that was used at all lived forever: a stolen cookie
 * (or one copied out of a browser profile) never aged out. Sliding renewal now
 * stops at 30 days from creation; past that the user signs in again.
 */
export const SESSION_ABSOLUTE_MAX_MS = Number(process.env.SESSION_ABSOLUTE_MAX_MS ?? 30 * 24 * 60 * 60 * 1000);
/** Per-user session cap: login stops hoarding rows (and live tokens) forever. */
export const MAX_SESSIONS_PER_USER = Number(process.env.MAX_SESSIONS_PER_USER ?? 20);

export const cookieName = () => process.env.SESSION_COOKIE_NAME || 'nexta_sid';
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

export type AuthUser = {
  id: string;
  username: string;
  role: Role;
  pool: Pool | null;
  teamId: string | null;
  mustChangePassword: boolean;
  sessionId: string;
};

export async function createSession(db: DB, userId: string, req: Request) {
  const token = randomBytes(32).toString('base64url');
  const [row] = await db
    .insert(sessions)
    .values({
      userId,
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + SESSION_TTL_MS),
      ip: req.ip ?? null,
      userAgent: req.get('user-agent')?.slice(0, 255) ?? null,
    })
    .returning({ id: sessions.id });
  return { token, sessionId: row!.id };
}

const cookieOpts = () => ({
  httpOnly: true,
  sameSite: 'lax' as const,
  secure: process.env.NODE_ENV === 'production',
  path: '/',
});

export function setSessionCookie(res: Response, token: string) {
  res.cookie(cookieName(), token, { ...cookieOpts(), maxAge: SESSION_TTL_MS });
}
export function clearSessionCookie(res: Response) {
  res.clearCookie(cookieName(), cookieOpts());
}

/** Active, unexpired session -> user. Renews expiry when < 1 day is left, up to the absolute cap. */
export async function findSession(db: DB, token: string): Promise<AuthUser | null> {
  const now = new Date();
  const [row] = await db
    .select({
      sessionId: sessions.id,
      expiresAt: sessions.expiresAt,
      createdAt: sessions.createdAt,
      id: users.id,
      username: users.username,
      role: users.role,
      pool: users.pool,
      teamId: users.teamId,
      mustChangePassword: users.mustChangePassword,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.tokenHash, hashToken(token)), gt(sessions.expiresAt, now), eq(users.isActive, true)));
  if (!row) return null;

  const age = now.getTime() - row.createdAt.getTime();
  if (age > SESSION_ABSOLUTE_MAX_MS) {
    // Past the cap: drop it rather than renewing forever.
    await db.delete(sessions).where(eq(sessions.id, row.sessionId));
    return null;
  }
  if (row.expiresAt.getTime() - now.getTime() < RENEW_BELOW_MS) {
    const capped = Math.min(now.getTime() + SESSION_TTL_MS, row.createdAt.getTime() + SESSION_ABSOLUTE_MAX_MS);
    await db
      .update(sessions)
      .set({ expiresAt: new Date(capped) })
      .where(eq(sessions.id, row.sessionId));
  }
  const { expiresAt: _e, createdAt: _c, ...user } = row;
  return user;
}

export async function destroySession(db: DB, sessionId: string) {
  await db.delete(sessions).where(eq(sessions.id, sessionId));
}

export async function destroyUserSessions(db: DB, userId: string, exceptSessionId?: string) {
  await db
    .delete(sessions)
    .where(
      exceptSessionId
        ? and(eq(sessions.userId, userId), ne(sessions.id, exceptSessionId))
        : eq(sessions.userId, userId),
    );
}

/**
 * On login: drop this user's dead rows, then keep only the newest `max`.
 *
 * Two reasons. Expired rows are never garbage-collected otherwise, so
 * `sessions` grows forever. And a user who signs in from many devices keeps a
 * live token per sign-in indefinitely; capping the count bounds how many
 * copies of a valid credential exist at once.
 */
export async function pruneUserSessions(db: DB, userId: string, max = MAX_SESSIONS_PER_USER) {
  const now = new Date();
  await db.delete(sessions).where(and(eq(sessions.userId, userId), lt(sessions.expiresAt, now)));
  const live = await db
    .select({ id: sessions.id })
    .from(sessions)
    .where(eq(sessions.userId, userId))
    .orderBy(desc(sessions.createdAt));
  const excess = live.slice(Math.max(max, 1));
  if (!excess.length) return 0;
  await db.delete(sessions).where(inArray(sessions.id, excess.map((s) => s.id)));
  return excess.length;
}
