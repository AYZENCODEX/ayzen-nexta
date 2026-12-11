import { createHash, randomBytes } from 'node:crypto';
import type { Request, Response } from 'express';
import { and, eq, gt, ne } from 'drizzle-orm';
import { sessions, users } from '../../db/schema';
import type { DB } from '../../db/types';
import type { Role, Pool } from '../../shared/roles';

export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const RENEW_BELOW_MS = 24 * 60 * 60 * 1000;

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

/** Active, unexpired session -> user. Renews expiry when < 1 day is left. */
export async function findSession(db: DB, token: string): Promise<AuthUser | null> {
  const now = new Date();
  const [row] = await db
    .select({
      sessionId: sessions.id,
      expiresAt: sessions.expiresAt,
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
  if (row.expiresAt.getTime() - now.getTime() < RENEW_BELOW_MS) {
    await db
      .update(sessions)
      .set({ expiresAt: new Date(now.getTime() + SESSION_TTL_MS) })
      .where(eq(sessions.id, row.sessionId));
  }
  const { expiresAt: _e, ...user } = row;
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
