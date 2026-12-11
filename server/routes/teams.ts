import { Router } from 'express';
import { and, asc, count, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { DomainError } from '../../db/errors';
import { teamKindEnum, teams, users } from '../../db/schema';
import type { DB } from '../../db/types';
import { audit } from '../lib/audit';
import { asyncHandler } from '../lib/http';
import { isPgError } from '../lib/userRules';
import { requireAuth } from '../middleware/auth';
import { getScope, requirePerm } from '../middleware/rbac';

const name = z.string().trim().min(1).max(40);
const kind = z.enum(teamKindEnum.enumValues);
const createBody = z.strictObject({ name, kind });
const patchBody = z
  .strictObject({ name: name.optional(), kind: kind.optional() })
  .refine((b) => Object.keys(b).length > 0, { message: 'Nothing to update' });

const cols = { id: teams.id, name: teams.name, kind: teams.kind };

/** Unique-name violation -> 409; anything else is rethrown as is. */
const mapDup = (e: unknown): never => {
  if (isPgError(e, '23505')) throw new DomainError('conflict', 'A team with that name already exists');
  throw e;
};

const notFound = () => new DomainError('not_found', 'Team not found');

function teamId(raw: unknown): string {
  const r = z.uuid().safeParse(String(raw));
  if (!r.success) throw notFound();
  return r.data;
}

export function teamsRouter(db: DB) {
  const r = Router();

  // GET /api/teams — every team; memberCount only counts people the caller may see
  r.get('/', requireAuth, requirePerm('user:read'), asyncHandler(async (req, res) => {
    const scope = await getScope(req);
    const visible = scope === 'all' ? undefined : scope.length ? inArray(users.id, scope) : sql`false`;
    const [all, counts] = await Promise.all([
      db.select({ id: teams.id, name: teams.name, kind: teams.kind }).from(teams).orderBy(asc(teams.name)),
      db
        .select({ teamId: users.teamId, n: count() })
        .from(users)
        .where(and(isNotNull(users.teamId), visible))
        .groupBy(users.teamId),
    ]);
    const n = new Map(counts.map((c) => [c.teamId, c.n]));
    res.json(all.map((t) => ({ ...t, memberCount: n.get(t.id) ?? 0 })));
  }));

  r.post('/', requireAuth, requirePerm('team:manage'), asyncHandler(async (req, res) => {
    const body = createBody.parse(req.body);
    const rows = await db.insert(teams).values(body).returning(cols).catch(mapDup);
    const team = rows[0]!;
    await audit(req, 'team.create', 'team', team.id, body);
    res.status(201).json({ ...team, memberCount: 0 });
  }));

  r.patch('/:id', requireAuth, requirePerm('team:manage'), asyncHandler(async (req, res) => {
    const id = teamId(req.params.id);
    const body = patchBody.parse(req.body);
    const rows = await db.update(teams).set(body).where(eq(teams.id, id)).returning(cols).catch(mapDup);
    const team = rows[0];
    if (!team) throw notFound();
    const [m] = await db.select({ n: count() }).from(users).where(eq(users.teamId, id));
    await audit(req, 'team.update', 'team', id, body);
    res.json({ ...team, memberCount: m?.n ?? 0 });
  }));

  r.delete('/:id', requireAuth, requirePerm('team:manage'), asyncHandler(async (req, res) => {
    const id = teamId(req.params.id);
    const [t] = await db.select({ id: teams.id, name: teams.name }).from(teams).where(eq(teams.id, id));
    if (!t) throw notFound();
    const inUse = () => new DomainError('conflict', 'Team still has members — move them first');
    const [m] = await db.select({ n: count() }).from(users).where(eq(users.teamId, id)); // global count, not scoped
    if ((m?.n ?? 0) > 0) throw inUse();
    try {
      await db.delete(teams).where(eq(teams.id, id));
    } catch (e) {
      if (isPgError(e, '23503')) throw inUse(); // someone joined in between
      throw e;
    }
    await audit(req, 'team.delete', 'team', id, { name: t.name });
    res.status(204).end();
  }));

  return r;
}
