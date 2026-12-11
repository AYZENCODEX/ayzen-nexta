import { Router } from 'express';
import { eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { DomainError } from '../../db/errors';
import { chainUp, inScope } from '../../db/queries/hierarchy';
import { profiles, users } from '../../db/schema';
import type { DB } from '../../db/types';
import { asyncHandler } from '../lib/http';
import { buildTree } from '../lib/tree';
import { requireAuth } from '../middleware/auth';
import { assertInScope, getScope, requirePerm } from '../middleware/rbac';

const treeQuery = z.object({ rootId: z.uuid().optional() });
const chainQuery = z.object({ userId: z.uuid().optional() });

export function hierarchyRouter(db: DB) {
  const r = Router();

  /**
   * GET /api/hierarchy/tree -> { roots: TreeNode[] }
   * Default root = the caller; callers who see everyone (admin group) get every root.
   * `rootId` must be in the caller's scope (else 404).
   */
  r.get('/tree', requireAuth, requirePerm('user:read'), asyncHandler(async (req, res) => {
    const { rootId } = treeQuery.parse(req.query);
    const scope = await getScope(req);
    if (rootId && !inScope(scope, rootId)) throw new DomainError('not_found', 'Not found');

    // one query: everybody the caller may see (+ names); the tree is assembled in memory
    const rows = await db
      .select({
        id: users.id, username: users.username, fullName: profiles.fullName, role: users.role,
        pool: users.pool, isActive: users.isActive, reportsToId: users.reportsToId,
      })
      .from(users)
      .leftJoin(profiles, eq(profiles.userId, users.id))
      .where(scope === 'all' ? undefined : inArray(users.id, scope));

    if (rootId && !rows.some((x) => x.id === rootId)) throw new DomainError('not_found', 'Not found');
    const roots = rootId
      ? buildTree(rows, [rootId])
      : scope === 'all'
        ? buildTree(rows)
        : buildTree(rows, [req.user!.id]);
    res.json({ roots });
  }));

  /** GET /api/hierarchy/chain -> [{id,username,role,depth}] self first, top last. Anyone may ask for their own. */
  r.get('/chain', requireAuth, asyncHandler(async (req, res) => {
    const { userId } = chainQuery.parse(req.query);
    const targetId = userId ?? req.user!.id;
    if (targetId !== req.user!.id) await assertInScope(req, targetId);
    const chain = await chainUp(db, targetId);
    if (!chain.length) throw new DomainError('not_found', 'Not found');
    res.json(chain);
  }));

  return r;
}
