import { sql, inArray } from 'drizzle-orm';
import { users } from '../schema';
import { type DB, rowsOf } from '../types';
import { HR_SCOPE_ROLES, SCOPE, type Role } from '../../shared/roles';

/** Self + all descendants (reports_to tree). Depth-capped so a bad cycle can never loop forever. */
export async function subtreeIds(db: DB, rootId: string, maxDepth = 12): Promise<string[]> {
  const res = await db.execute(sql`
    WITH RECURSIVE tree AS (
      SELECT id, 0 AS depth FROM users WHERE id = ${rootId}::uuid
      UNION ALL
      SELECT u.id, t.depth + 1 FROM users u JOIN tree t ON u.reports_to_id = t.id
      WHERE t.depth < ${maxDepth}::int
    )
    SELECT DISTINCT id FROM tree`);
  return rowsOf<{ id: string }>(res).map((r) => r.id);
}

/** Self first (depth 0), then manager, HR, ... up to the top. */
export async function chainUp(db: DB, userId: string, maxDepth = 12) {
  const res = await db.execute(sql`
    WITH RECURSIVE chain AS (
      SELECT id, reports_to_id, username, role, 0 AS depth FROM users WHERE id = ${userId}::uuid
      UNION ALL
      SELECT u.id, u.reports_to_id, u.username, u.role, c.depth + 1
      FROM users u JOIN chain c ON u.id = c.reports_to_id
      WHERE c.depth < ${maxDepth}::int
    )
    SELECT id, username, role, depth FROM chain ORDER BY depth`);
  return rowsOf<{ id: string; username: string; role: Role; depth: number }>(res);
}

/** Which user ids may `actor` see? 'all' = no filter. Implements SCOPE from shared/roles.ts. */
export async function scopeUserIds(db: DB, actor: { id: string; role: Role }): Promise<'all' | string[]> {
  const kind = SCOPE[actor.role];
  if (kind === 'all') return 'all';
  if (kind === 'self') return [actor.id];
  if (kind === 'subtree') return subtreeIds(db, actor.id);
  const rows = await db.select({ id: users.id }).from(users).where(inArray(users.role, [...HR_SCOPE_ROLES]));
  return Array.from(new Set([actor.id, ...rows.map((r) => r.id)]));
}

export const inScope = (scope: 'all' | string[], id: string) => scope === 'all' || scope.includes(id);
