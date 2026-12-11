import type { Request, RequestHandler } from 'express';
import { can, canAny, type Perm } from '../../shared/permissions';
import { inScope, scopeUserIds } from '../../db/queries/hierarchy';
import { DomainError } from '../../db/errors';
import type { DB } from '../../db/types';

const forbidden = { error: { code: 'forbidden', message: 'You do not have permission to do this' } };

/** Route guard. Always put after requireAuth. */
export const requirePerm =
  (perm: Perm): RequestHandler =>
  (req, res, next) => {
    if (!req.user) {
      return void res.status(401).json({ error: { code: 'unauthorized', message: 'Login required' } });
    }
    if (!can(req.user.role, perm)) return void res.status(403).json(forbidden);
    next();
  };

/** Route guard: the caller needs at least ONE of these permissions. Always put after requireAuth. */
export const requireAnyPerm =
  (...perms: Perm[]): RequestHandler =>
  (req, res, next) => {
    if (!req.user) {
      return void res.status(401).json({ error: { code: 'unauthorized', message: 'Login required' } });
    }
    if (!canAny(req.user.role, perms)) return void res.status(403).json(forbidden);
    next();
  };

/** Users who must change their password can only reach /api/auth/* (and the public health check). */
export const passwordChangeGuard: RequestHandler = (req, res, next) => {
  if (req.user?.mustChangePassword) {
    const url = req.originalUrl.split('?')[0]!;
    const allowed = url === '/api/auth' || url.startsWith('/api/auth/') || url === '/api/health';
    if (!allowed) {
      return void res
        .status(403)
        .json({ error: { code: 'password_change_required', message: 'Change your password first' } });
    }
  }
  next();
};

const scopeCache = new WeakMap<Request, Promise<'all' | string[]>>();

/** Which user ids may the caller see? Computed once per request. */
export function getScope(req: Request): Promise<'all' | string[]> {
  if (!req.user) throw new Error('getScope called without an authenticated user');
  let p = scopeCache.get(req);
  if (!p) {
    p = scopeUserIds(req.app.locals.db as DB, req.user);
    scopeCache.set(req, p);
  }
  return p;
}

/** Out-of-scope ids look exactly like missing ones (404, never 403). */
export async function assertInScope(req: Request, targetUserId: string): Promise<void> {
  const scope = await getScope(req);
  if (!inScope(scope, targetUserId)) throw new DomainError('not_found', 'Not found');
}
