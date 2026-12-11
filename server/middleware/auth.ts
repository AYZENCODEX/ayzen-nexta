import type { RequestHandler } from 'express';
import type { DB } from '../../db/types';
import { cookieName, findSession, type AuthUser } from '../lib/session';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

/** cookie -> req.user (never rejects; use requireAuth for that). */
export const attachUser =
  (db: DB): RequestHandler =>
  async (req, _res, next) => {
    try {
      const token = (req.cookies as Record<string, unknown> | undefined)?.[cookieName()];
      if (typeof token === 'string' && token) {
        const user = await findSession(db, token);
        if (user) req.user = user;
      }
      next();
    } catch (e) {
      next(e);
    }
  };

export const requireAuth: RequestHandler = (req, res, next) => {
  if (!req.user) {
    return void res.status(401).json({ error: { code: 'unauthorized', message: 'Login required' } });
  }
  next();
};
