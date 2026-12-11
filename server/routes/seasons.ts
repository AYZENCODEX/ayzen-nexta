import { Router } from 'express';
import { z } from 'zod';
import { createSeason, listSeasons, memberCandidates, mySeason, seasonBoard, setMembers, updateSeason } from '../../db/queries/seasons';
import { scopeUserIds } from '../../db/queries/hierarchy';
import { DomainError } from '../../db/errors';
import type { DB } from '../../db/types';
import { audit } from '../lib/audit';
import { day } from '../lib/dateQuery';
import { asyncHandler } from '../lib/http';
import { requireAuth } from '../middleware/auth';
import { requirePerm } from '../middleware/rbac';

const id = z.uuid();
const name = z.string().trim().min(1).max(80);
const note = z.string().max(20_000).nullable();
const createBody = z.object({ name, startsOn: day.nullable().optional(), endsOn: day.nullable().optional(), strategyNote: note.optional(), isActive: z.boolean().optional() }).strict();
const patchBody = createBody.partial().strict().refine((b) => Object.keys(b).length > 0, 'Nothing to update');
const membersBody = z.object({ add: z.array(id).max(200).optional(), remove: z.array(id).max(200).optional() }).strict()
  .refine((b) => (b.add?.length ?? 0) + (b.remove?.length ?? 0) > 0, 'add or remove is required');

/** Mounted at /api/seasons. Reading needs a login; everything that changes or analyses needs `season:manage`. */
export function seasonsRouter(db: DB) {
  const r = Router();
  const manage = [requireAuth, requirePerm('season:manage')] as const;

  // GET /api/seasons -> [{...season, memberCount}] (memberCount counts only members the caller may see)
  r.get('/', requireAuth, asyncHandler(async (req, res) => {
    res.json(await listSeasons(db, await scopeUserIds(db, req.user!)));
  }));

  // POST /api/seasons  — creating with isActive:true deactivates every other season (one transaction)
  r.post('/', ...manage, asyncHandler(async (req, res) => {
    const s = await createSeason(db, createBody.parse(req.body));
    await audit(req, 'season.create', 'season', s.id, { name: s.name, isActive: s.isActive });
    res.status(201).json(s);
  }));

  // PATCH /api/seasons/:id
  r.patch('/:id', ...manage, asyncHandler(async (req, res) => {
    const sid = id.parse(req.params.id);
    const body = patchBody.parse(req.body);
    const s = await updateSeason(db, sid, body);
    await audit(req, 'season.update', 'season', sid, { fields: Object.keys(body), ...(body.isActive !== undefined ? { isActive: body.isActive } : {}) });
    res.json(s);
  }));

  // GET /api/seasons/:id/members -> interns the caller may assign (+ whether they are in this season)
  r.get('/:id/members', ...manage, asyncHandler(async (req, res) => {
    res.json(await memberCandidates(db, await scopeUserIds(db, req.user!), id.parse(req.params.id)));
  }));

  // PATCH /api/seasons/:id/members {add?, remove?} — sets users.seasonId; every id must be an in-scope intern, else 404
  r.patch('/:id/members', ...manage, asyncHandler(async (req, res) => {
    const sid = id.parse(req.params.id);
    const body = membersBody.parse(req.body);
    const out = await setMembers(db, await scopeUserIds(db, req.user!), sid, body);
    await audit(req, 'season.members', 'season', sid, { ...out, add: body.add ?? [], remove: body.remove ?? [] });
    res.json(out);
  }));

  // GET /api/seasons/:id/board -> [{manager:{id,username}|null, interns:[{id,username,msgs,dotSum,points}], totals}]
  r.get('/:id/board', ...manage, asyncHandler(async (req, res) => {
    res.json(await seasonBoard(db, await scopeUserIds(db, req.user!), id.parse(req.params.id)));
  }));

  return r;
}

/** Mounted at /api/me/season -> the caller's season while it is active, else null. */
export function meSeasonRouter(db: DB) {
  const r = Router();
  r.get('/', requireAuth, asyncHandler(async (req, res) => {
    if (!req.user) throw new DomainError('forbidden', 'Login required');
    res.json(await mySeason(db, req.user.id));
  }));
  return r;
}
