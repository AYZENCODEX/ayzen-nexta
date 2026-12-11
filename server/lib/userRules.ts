// server/lib/userRules.ts — who may create/manage whom. Pure helpers first, then the few that need the DB.
import { and, count, eq, ne, sql } from 'drizzle-orm';
import { users } from '../../db/schema';
import { DomainError } from '../../db/errors';
import { subtreeIds } from '../../db/queries/hierarchy';
import type { DB } from '../../db/types';
import {
  CREATABLE_ROLES, MAX_INTERNS_PER_MANAGER, PARENT_ROLES, type Pool, type Role,
} from '../../shared/roles';

/** Pools a plain `intern` may have (`it_intern` is always `it`). */
export const INTERN_POOLS: readonly Pool[] = ['marketing', 'community', 'support'];

/** Roles the actor may hand out. Only a CEO may create (or promote someone to) a CEO. */
export function assertCanCreate(actorRole: Role, role: Role): void {
  if (!CREATABLE_ROLES[actorRole].includes(role) || (role === 'ceo' && actorRole !== 'ceo')) {
    throw new DomainError('forbidden', `You cannot create a ${role}`);
  }
}

/** Roles the actor may edit: the same set they may create. A CEO is only ever editable by a CEO. */
export function assertCanManage(actorRole: Role, targetRole: Role): void {
  if (!CREATABLE_ROLES[actorRole].includes(targetRole) || (targetRole === 'ceo' && actorRole !== 'ceo')) {
    throw new DomainError('forbidden', `You cannot manage a ${targetRole}`);
  }
}

/** `parentRole` = role of the chosen reports_to user (null/undefined = no parent). Only `ceo` has no parent. */
export function assertParentOk(role: Role, parentRole: Role | null | undefined): void {
  const allowed = PARENT_ROLES[role];
  if (allowed.length === 0) {
    if (parentRole) throw new DomainError('unprocessable', `A ${role} has no parent`);
    return;
  }
  if (!parentRole) {
    throw new DomainError('unprocessable', `A ${role} must report to a ${allowed.join(' or ')}`);
  }
  if (!allowed.includes(parentRole)) {
    throw new DomainError('unprocessable', `A ${role} cannot report to a ${parentRole} (allowed: ${allowed.join(', ')})`);
  }
}

/**
 * Final pool for a role. `explicit` = what the request sent (undefined = not sent, null = clear),
 * `current` = what the user has now (null on create).
 */
export function resolvePool(role: Role, explicit: Pool | null | undefined, current: Pool | null): Pool | null {
  if (role === 'it_intern') {
    if (explicit && explicit !== 'it') throw new DomainError('unprocessable', 'An it_intern is always in the it pool');
    return 'it';
  }
  if (role === 'intern') {
    const p = explicit !== undefined ? explicit : current;
    if (!p || !INTERN_POOLS.includes(p)) {
      throw new DomainError('unprocessable', `An intern needs a pool (${INTERN_POOLS.join(', ')})`);
    }
    return p;
  }
  return explicit !== undefined ? explicit : current;
}

/** New parent must not be the user itself or one of its descendants. */
export async function assertNoCycle(db: DB, userId: string, newParentId: string): Promise<void> {
  if (newParentId === userId) throw new DomainError('unprocessable', 'A user cannot report to themselves');
  const below = await subtreeIds(db, userId, 100);
  if (below.includes(newParentId)) {
    throw new DomainError('unprocessable', 'That would create a loop in the reporting tree');
  }
}

/** A manager may have at most MAX_INTERNS_PER_MANAGER active interns. `excludeUserId` = the intern being moved/edited. */
export async function assertManagerHasRoom(db: DB, managerId: string, excludeUserId?: string): Promise<void> {
  const [row] = await db
    .select({ n: count() })
    .from(users)
    .where(
      and(
        eq(users.reportsToId, managerId),
        eq(users.role, 'intern'),
        eq(users.isActive, true),
        excludeUserId ? ne(users.id, excludeUserId) : undefined,
      ),
    );
  if ((row?.n ?? 0) >= MAX_INTERNS_PER_MANAGER) {
    throw new DomainError('manager_full', `A manager can have at most ${MAX_INTERNS_PER_MANAGER} interns`);
  }
}

/** Serialise concurrent edits around one user row (call inside a transaction). */
export async function lockUser(tx: DB, id: string): Promise<void> {
  await tx.execute(sql`select 1 from users where id = ${id}::uuid for update`);
}

/** pg unique violation (node-postgres, PGlite, and drizzle's wrapped `cause`). */
export function isPgError(e: unknown, code: string): boolean {
  const x = e as { code?: string; cause?: { code?: string } } | null;
  return x?.code === code || x?.cause?.code === code;
}
