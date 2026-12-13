import { Router, type Request } from 'express';
import rateLimit from 'express-rate-limit';
import { randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { users } from '../../db/schema';
import type { DB } from '../../db/types';
import { ROLE_PORTAL } from '../../shared/roles';
import { asyncHandler } from '../lib/http';
import { hashPassword, verifyPassword } from '../lib/password';
import {
  clearSessionCookie, createSession, destroySession, destroyUserSessions, pruneUserSessions,
  setSessionCookie, type AuthUser,
} from '../lib/session';
import { rotateCsrfCookie } from '../middleware/csrf';
import { chooseStore } from '../lib/rateLimitStore';
import { requireAuth } from '../middleware/auth';

const MAX_FAILS = 5;
const LOCK_MS = 15 * 60 * 1000;
const MAX_TRACKED = 10_000;

/** In-memory failed-attempt tracker (per app instance). */
function createLock() {
  const m = new Map<string, { fails: number; until: number }>();
  return {
    isLocked(key: string) {
      const e = m.get(key);
      if (!e) return false;
      if (e.until && e.until > Date.now()) return true;
      if (e.until) m.delete(key); // lock expired
      return false;
    },
    fail(key: string) {
      if (m.size >= MAX_TRACKED) m.delete(m.keys().next().value!);
      const e = m.get(key) ?? { fails: 0, until: 0 };
      e.fails += 1;
      if (e.fails >= MAX_FAILS) e.until = Date.now() + LOCK_MS;
      m.set(key, e);
    },
    reset(key: string) { m.delete(key); },
  };
}

// Verified against when the username is unknown, so response time matches a real check.
let dummyHash: Promise<string> | undefined;
const getDummyHash = () => (dummyHash ??= hashPassword(randomBytes(16).toString('hex')));

const loginBody = z.object({
  username: z.string().trim().toLowerCase().min(1).max(64),
  password: z.string().min(1).max(256),
});
const changeBody = z.object({
  currentPassword: z.string().min(1).max(256),
  newPassword: z.string().min(10, 'at least 10 characters').max(256),
});

const publicUser = (u: Omit<AuthUser, 'sessionId'>) => ({
  user: {
    id: u.id, username: u.username, role: u.role, pool: u.pool, teamId: u.teamId,
    mustChangePassword: u.mustChangePassword,
  },
  portal: ROLE_PORTAL[u.role],
});

const invalid = (res: import('express').Response) =>
  res.status(401).json({ error: { code: 'invalid_credentials', message: 'Invalid username or password' } });
const locked = (res: import('express').Response) =>
  res.status(429).json({ error: { code: 'too_many_attempts', message: 'Too many attempts. Try again later.' } });

export function authRouter(db: DB, opts: { loginLimit?: number } = {}) {
  const r = Router();
  const lock = createLock();
  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: opts.loginLimit ?? 20,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (_req, res) => locked(res),
    // Shared counters across instances when RATE_LIMIT_STORE=postgres.
    store: chooseStore(db, 'login'),
    // If the shared store is unreachable, count the request rather than 500 it.
    passOnStoreError: true,
  });

  r.post('/login', loginLimiter, asyncHandler(async (req: Request, res) => {
    const { username, password } = loginBody.parse(req.body);
    if (lock.isLocked(username)) return void locked(res);

    const [u] = await db.select().from(users).where(eq(users.username, username));
    const ok = await verifyPassword(u ? u.passwordHash : await getDummyHash(), password);
    if (!u || !ok || !u.isActive) {
      lock.fail(username);
      return void invalid(res);
    }
    lock.reset(username);
    // Housekeeping before the new row lands: expired rows out, oldest over the
    // per-user cap out, so tokens do not accumulate per sign-in.
    await pruneUserSessions(db, u.id);
    const { token } = await createSession(db, u.id, req);
    await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, u.id));
    setSessionCookie(res, token);
    // Fresh CSRF token per login: a pre-existing cookie (cookie tossing from a
    // sibling subdomain) can never be paired with this session.
    rotateCsrfCookie(res);
    res.setHeader('Cache-Control', 'no-store');
    res.json(publicUser(u));
  }));

  r.get('/me', requireAuth, (req, res) => {
    res.json(publicUser(req.user!));
  });

  r.post('/logout', requireAuth, asyncHandler(async (req, res) => {
    await destroySession(db, req.user!.sessionId);
    clearSessionCookie(res);
    res.status(204).end();
  }));

  r.post('/change-password', requireAuth, asyncHandler(async (req, res) => {
    const me = req.user!;
    const { currentPassword, newPassword } = changeBody.parse(req.body);
    const lockKey = `chg:${me.id}`;
    if (lock.isLocked(lockKey)) return void locked(res);

    const bad = (message: string) =>
      res.status(400).json({ error: { code: 'bad_request', message } });
    if (newPassword.toLowerCase() === me.username) return void bad('Password must not equal username');
    if (newPassword === currentPassword) return void bad('New password must differ from the current one');

    const [u] = await db.select({ passwordHash: users.passwordHash }).from(users).where(eq(users.id, me.id));
    if (!u || !(await verifyPassword(u.passwordHash, currentPassword))) {
      lock.fail(lockKey);
      return void bad('Current password is incorrect');
    }
    lock.reset(lockKey);
    await db
      .update(users)
      .set({ passwordHash: await hashPassword(newPassword), mustChangePassword: false })
      .where(eq(users.id, me.id));
    await destroyUserSessions(db, me.id, me.sessionId);
    res.status(204).end();
  }));

  return r;
}
