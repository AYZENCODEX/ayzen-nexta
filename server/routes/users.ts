import { Router, type Request } from 'express';
import { and, asc, count, eq, ilike, inArray, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import { DomainError } from '../../db/errors';
import { inScope } from '../../db/queries/hierarchy';
import { profiles, seasons, teams, users } from '../../db/schema';
import type { DB } from '../../db/types';
import { POOLS, ROLES, PARENT_ROLES, type Pool, type Role } from '../../shared/roles';
import { dhakaDay } from '../../shared/time';
import { audit } from '../lib/audit';
import { asyncHandler } from '../lib/http';
import { pagingQuery } from '../lib/paging';
import { generateTempPassword, hashPassword } from '../lib/password';
import { destroyUserSessions } from '../lib/session';
import {
  assertCanCreate, assertCanManage, assertManagerHasRoom, assertNoCycle, assertParentOk,
  isPgError, lockUser, resolvePool,
} from '../lib/userRules';
import { requireAuth } from '../middleware/auth';
import { assertInScope, getScope, requirePerm } from '../middleware/rbac';

// ---------- schemas ----------
const listQuery = pagingQuery.extend({
  role: z.enum(ROLES).optional(),
  pool: z.enum(POOLS).optional(),
  teamId: z.uuid().optional(),
  seasonId: z.uuid().optional(),
  active: z.enum(['true', 'false']).transform((v) => v === 'true').optional(),
  q: z.string().trim().min(1).max(100).optional(),
});

const createBody = z.strictObject({
  username: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9_.]{3,30}$/, '3–30 characters: a-z, 0-9, "_" or "."'),
  role: z.enum(ROLES),
  pool: z.enum(POOLS).nullish(),
  reportsToId: z.uuid().nullish(),
  teamId: z.uuid().nullish(),
  seasonId: z.uuid().nullish(),
  fullName: z.string().trim().min(1).max(100).optional(),
});

const patchBody = z
  .strictObject({
    role: z.enum(ROLES).optional(),
    pool: z.enum(POOLS).nullable().optional(),
    reportsToId: z.uuid().optional(),
    teamId: z.uuid().nullable().optional(),
    seasonId: z.uuid().nullable().optional(),
    isActive: z.boolean().optional(),
  })
  .refine((b) => Object.keys(b).length > 0, { message: 'Nothing to update' });

// ---------- helpers ----------
const notFound = () => new DomainError('not_found', 'Not found');

function paramId(req: Request): string {
  const r = z.uuid().safeParse(String(req.params.id));
  if (!r.success) throw notFound();
  return r.data;
}

const parentAlias = alias(users, 'parent_user');

/** One row of the people list / detail. */
const rowSelect = {
  id: users.id,
  username: users.username,
  fullName: profiles.fullName,
  role: users.role,
  pool: users.pool,
  teamId: users.teamId,
  teamName: teams.name,
  seasonId: users.seasonId,
  reportsToId: users.reportsToId,
  reportsToUsername: parentAlias.username,
  isActive: users.isActive,
  lastLoginAt: users.lastLoginAt,
};

const rowQuery = (db: DB) =>
  db
    .select(rowSelect)
    .from(users)
    .leftJoin(profiles, eq(profiles.userId, users.id))
    .leftJoin(teams, eq(teams.id, users.teamId))
    .leftJoin(parentAlias, eq(parentAlias.id, users.reportsToId));

async function loadRow(db: DB, id: string) {
  const [row] = await rowQuery(db).where(eq(users.id, id));
  return row;
}

async function assertTeamAndSeason(tx: DB, teamId?: string | null, seasonId?: string | null) {
  if (teamId) {
    const [t] = await tx.select({ id: teams.id }).from(teams).where(eq(teams.id, teamId));
    if (!t) throw new DomainError('unprocessable', 'Unknown team');
  }
  if (seasonId) {
    const [s] = await tx.select({ id: seasons.id }).from(seasons).where(eq(seasons.id, seasonId));
    if (!s) throw new DomainError('unprocessable', 'Unknown season');
  }
}

const noStore = (res: import('express').Response) => void res.set('Cache-Control', 'no-store');

// ---------- router ----------
export function usersRouter(db: DB) {
  const r = Router();

  // GET /api/users — scoped, filtered, paged
  r.get('/', requireAuth, requirePerm('user:read'), asyncHandler(async (req, res) => {
    const q = listQuery.parse(req.query);
    const scope = await getScope(req);

    const conds: SQL[] = [];
    if (scope !== 'all') conds.push(scope.length ? inArray(users.id, scope) : sql`false`);
    if (q.role) conds.push(eq(users.role, q.role));
    if (q.pool) conds.push(eq(users.pool, q.pool));
    if (q.teamId) conds.push(eq(users.teamId, q.teamId));
    if (q.seasonId) conds.push(eq(users.seasonId, q.seasonId));
    if (q.active !== undefined) conds.push(eq(users.isActive, q.active));
    if (q.q) {
      const like = `%${q.q.replace(/[\\%_]/g, '\\$&')}%`; // escape LIKE wildcards typed by the user
      conds.push(or(ilike(users.username, like), ilike(profiles.fullName, like))!);
    }
    const where = conds.length ? and(...conds) : undefined;

    const [items, [total]] = await Promise.all([
      rowQuery(db)
        .where(where)
        .orderBy(asc(users.username), asc(users.id))
        .limit(q.pageSize)
        .offset((q.page - 1) * q.pageSize),
      db
        .select({ n: count() })
        .from(users)
        .leftJoin(profiles, eq(profiles.userId, users.id))
        .where(where),
    ]);
    res.json({ items, total: total?.n ?? 0, page: q.page, pageSize: q.pageSize });
  }));

  // GET /api/users/:id — out of scope looks like missing
  r.get('/:id', requireAuth, requirePerm('user:read'), asyncHandler(async (req, res) => {
    const id = paramId(req);
    await assertInScope(req, id);
    const row = await loadRow(db, id);
    if (!row) throw notFound();
    res.json(row);
  }));

  // POST /api/users
  r.post('/', requireAuth, requirePerm('user:create'), asyncHandler(async (req, res) => {
    const actor = req.user!;
    const body = createBody.parse(req.body);
    assertCanCreate(actor.role, body.role);
    const pool = resolvePool(body.role, body.pool ?? undefined, null);
    const scope = await getScope(req);

    const tempPassword = generateTempPassword();
    const passwordHash = await hashPassword(tempPassword); // slow by design: keep it outside the transaction

    let createdId: string;
    try {
      createdId = await db.transaction(async (tx) => {
        let parent: { id: string; role: Role; isActive: boolean } | undefined;
        if (body.reportsToId) {
          if (!inScope(scope, body.reportsToId)) throw new DomainError('not_found', 'Parent not found');
          await lockUser(tx, body.reportsToId);
          [parent] = await tx
            .select({ id: users.id, role: users.role, isActive: users.isActive })
            .from(users)
            .where(eq(users.id, body.reportsToId));
          if (!parent) throw new DomainError('not_found', 'Parent not found');
          if (!parent.isActive) throw new DomainError('unprocessable', 'Parent is deactivated');
        }
        assertParentOk(body.role, parent?.role ?? null);
        if (body.role === 'intern') await assertManagerHasRoom(tx, parent!.id);
        await assertTeamAndSeason(tx, body.teamId, body.seasonId);

        const [taken] = await tx.select({ id: users.id }).from(users).where(eq(users.username, body.username));
        if (taken) throw new DomainError('conflict', 'Username already taken');

        const [u] = await tx
          .insert(users)
          .values({
            username: body.username,
            passwordHash,
            role: body.role,
            pool,
            reportsToId: parent?.id ?? null,
            teamId: body.teamId ?? null,
            seasonId: body.seasonId ?? null,
            mustChangePassword: true,
          })
          .returning({ id: users.id });
        await tx.insert(profiles).values({ userId: u!.id, fullName: body.fullName ?? null, joinedOn: dhakaDay() });
        return u!.id;
      });
    } catch (e) {
      if (isPgError(e, '23505')) throw new DomainError('conflict', 'Username already taken'); // lost a race
      throw e;
    }

    // never put the temp password in audit meta
    await audit(req, 'user.create', 'user', createdId, {
      username: body.username, role: body.role, pool, reportsToId: body.reportsToId ?? null, teamId: body.teamId ?? null,
    });
    noStore(res);
    res.status(201).json({ user: await loadRow(db, createdId), tempPassword });
  }));

  // PATCH /api/users/:id
  r.patch('/:id', requireAuth, requirePerm('user:update'), asyncHandler(async (req, res) => {
    const actor = req.user!;
    const id = paramId(req);
    await assertInScope(req, id); // 404 first: don't reveal anything about out-of-scope users
    const body = patchBody.parse(req.body);
    const scope = await getScope(req);

    const changes: Record<string, { from: unknown; to: unknown }> = {};

    await db.transaction(async (tx) => {
      await lockUser(tx, id);
      const [target] = await tx
        .select({
          id: users.id, role: users.role, pool: users.pool, reportsToId: users.reportsToId,
          teamId: users.teamId, seasonId: users.seasonId, isActive: users.isActive,
        })
        .from(users)
        .where(eq(users.id, id));
      if (!target) throw notFound();

      // --- who may do what ---
      if (target.id === actor.id) {
        if (body.role !== undefined && body.role !== target.role) {
          throw new DomainError('forbidden', 'You cannot change your own role');
        }
        if (body.isActive === false) throw new DomainError('forbidden', 'You cannot deactivate yourself');
        if (body.reportsToId !== undefined && body.reportsToId !== target.reportsToId) {
          throw new DomainError('forbidden', 'You cannot change who you report to');
        }
      }
      assertCanManage(actor.role, target.role);

      const nextRole: Role = body.role ?? target.role;
      const roleChanged = nextRole !== target.role;
      if (roleChanged) assertCanCreate(actor.role, nextRole); // may only hand out roles you could create

      // --- parent ---
      const parentChanged = body.reportsToId !== undefined && body.reportsToId !== target.reportsToId;
      const nextParentId = body.reportsToId ?? target.reportsToId;
      if (roleChanged || parentChanged) {
        let parentRole: Role | null = null;
        if (nextParentId) {
          if (parentChanged && !inScope(scope, nextParentId)) throw new DomainError('not_found', 'Parent not found');
          await lockUser(tx, nextParentId);
          const [parent] = await tx
            .select({ role: users.role, isActive: users.isActive })
            .from(users)
            .where(eq(users.id, nextParentId));
          if (!parent) throw new DomainError('not_found', 'Parent not found');
          if (parentChanged && !parent.isActive) throw new DomainError('unprocessable', 'Parent is deactivated');
          parentRole = parent.role;
        }
        assertParentOk(nextRole, parentRole);
        if (parentChanged && nextParentId) await assertNoCycle(tx, target.id, nextParentId);
      }
      if (roleChanged) {
        // existing reports must still be valid under the new role
        const kids = await tx.selectDistinct({ role: users.role }).from(users).where(eq(users.reportsToId, target.id));
        if (kids.some((k) => !PARENT_ROLES[k.role].includes(nextRole))) {
          throw new DomainError('conflict', 'Reassign this user\'s reports before changing their role');
        }
      }

      // --- pool / team / season / active ---
      const nextPool: Pool | null = resolvePool(nextRole, body.pool, target.pool);
      await assertTeamAndSeason(tx, body.teamId, body.seasonId);
      const nextActive = body.isActive ?? target.isActive;

      if (
        nextRole === 'intern' && nextActive && nextParentId &&
        (roleChanged || parentChanged || (body.isActive === true && !target.isActive))
      ) {
        await assertManagerHasRoom(tx, nextParentId, target.id);
      }

      // --- write ---
      const set: Partial<typeof users.$inferInsert> = {};
      const track = <K extends keyof typeof users.$inferInsert>(key: K, from: unknown, to: unknown) => {
        if (from === to) return;
        set[key] = to as never;
        changes[key] = { from, to };
      };
      track('role', target.role, nextRole);
      track('pool', target.pool, nextPool);
      track('reportsToId', target.reportsToId, nextParentId);
      if (body.teamId !== undefined) track('teamId', target.teamId, body.teamId);
      if (body.seasonId !== undefined) track('seasonId', target.seasonId, body.seasonId);
      track('isActive', target.isActive, nextActive);

      if (Object.keys(set).length) await tx.update(users).set(set).where(eq(users.id, id));
      if (target.isActive && !nextActive) await destroyUserSessions(tx, id);
    });

    if (Object.keys(changes).length) await audit(req, 'user.update', 'user', id, { changes });
    const row = await loadRow(db, id);
    if (!row) throw notFound();
    res.json(row);
  }));

  // POST /api/users/:id/reset-password
  r.post('/:id/reset-password', requireAuth, requirePerm('user:update'), asyncHandler(async (req, res) => {
    const actor = req.user!;
    const id = paramId(req);
    await assertInScope(req, id);
    if (id === actor.id) throw new DomainError('forbidden', 'Use change-password for your own account');

    const [target] = await db.select({ role: users.role }).from(users).where(eq(users.id, id));
    if (!target) throw notFound();
    assertCanManage(actor.role, target.role);

    const tempPassword = generateTempPassword();
    const passwordHash = await hashPassword(tempPassword);
    await db.transaction(async (tx) => {
      await tx.update(users).set({ passwordHash, mustChangePassword: true }).where(eq(users.id, id));
      await destroyUserSessions(tx, id);
    });
    await audit(req, 'user.reset_password', 'user', id);
    noStore(res);
    res.json({ tempPassword });
  }));

  return r;
}
