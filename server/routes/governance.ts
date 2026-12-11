import { Router } from 'express';
import { z } from 'zod';
import {
  alertIntern, castBallot, ceoApproveVote, closeVote, createVote, fireIntern, getVote, listVotes, listWeights, setWeights, voteCandidates,
} from '../../db/queries/governance';
import type { DB } from '../../db/types';
import { DEFAULT_VOTE_HOURS, MAX_VOTE_HOURS, MAX_WEIGHT, VOTE_CHOICES } from '../../shared/votes';
import { audit } from '../lib/audit';
import { asyncHandler } from '../lib/http';
import { requireAuth } from '../middleware/auth';
import { requireAnyPerm, requirePerm } from '../middleware/rbac';

const idParams = z.object({ id: z.uuid() });
const alertBody = z.object({ message: z.string().trim().min(1).max(1000) }).strict();
const fireBody = z.object({ reason: z.string().trim().min(3).max(1000) }).strict();
const createBody = z.object({ subjectUserId: z.uuid(), reason: z.string().trim().min(3).max(2000) }).strict();
const approveBody = z.object({ durationHours: z.number().int().min(1).max(MAX_VOTE_HOURS).default(DEFAULT_VOTE_HOURS) }).strict();
const ballotBody = z.object({ choice: z.enum(VOTE_CHOICES) }).strict();
const weightsBody = z.object({
  weights: z.array(z.object({ username: z.string().trim().toLowerCase().min(1).max(64), weight: z.number().min(0.01).max(MAX_WEIGHT) }).strict()).max(100),
}).strict();
const pageQuery = z.object({ page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(20) });

/** Mounted at /api/people — President only (perm fire:intern). Target must be an intern / it_intern inside the caller's scope. */
export function peopleRouter(db: DB) {
  const r = Router();
  const guard = [requireAuth, requirePerm('fire:intern')] as const;

  // POST /api/people/:id/alert {message} -> notification to the intern + audit
  r.post('/:id/alert', ...guard, asyncHandler(async (req, res) => {
    const { id } = idParams.parse(req.params);
    const b = alertBody.parse(req.body);
    const out = await alertIntern(db, req.user!, id, b.message);
    await audit(req, 'person.alert', 'user', id, { message: b.message });
    res.status(201).json(out);
  }));

  // POST /api/people/:id/fire {reason} -> deactivate, end sessions, unworked leads + open tasks back to the pool
  r.post('/:id/fire', ...guard, asyncHandler(async (req, res) => {
    const { id } = idParams.parse(req.params);
    const b = fireBody.parse(req.body);
    const out = await fireIntern(db, req.user!, id, b.reason);
    await audit(req, 'person.fire', 'user', id, { reason: b.reason, leadsReleased: out.leadsReleased, tasksReleased: out.tasksReleased });
    res.json(out);
  }));
  return r;
}

/**
 * Mounted at /api/votes.
 * Deviation from rule 1: ballot / list / detail have no dedicated permission code (shared/permissions.ts is not edited in S30);
 * the CEO-managed weight in app_settings `vote_weights` is the authorization for them, checked inside the query layer.
 */
export function votesRouter(db: DB) {
  const r = Router();

  // CEO: the weight map
  r.get('/weights', requireAuth, requirePerm('fire:vote:start'), asyncHandler(async (_req, res) => { res.json({ items: await listWeights(db) }); }));
  r.put('/weights', requireAuth, requirePerm('fire:vote:start'), asyncHandler(async (req, res) => {
    const b = weightsBody.parse(req.body);
    const items = await setWeights(db, req.user!, b.weights);
    await audit(req, 'vote.weights.set', 'app_settings', 'vote_weights', { count: items.length });
    res.json({ items });
  }));

  // President: who can a vote be about
  r.get('/candidates', requireAuth, requirePerm('fire:intern'), asyncHandler(async (req, res) => { res.json({ items: await voteCandidates(db, req.user!) }); }));

  r.get('/', requireAuth, asyncHandler(async (req, res) => { res.json(await listVotes(db, req.user!, pageQuery.parse(req.query))); }));
  r.get('/:id', requireAuth, asyncHandler(async (req, res) => { res.json(await getVote(db, req.user!, idParams.parse(req.params).id)); }));

  // POST /api/votes {subjectUserId, reason} -> status awaiting_ceo (nothing can be voted until the CEO approves)
  r.post('/', requireAuth, requirePerm('fire:intern'), asyncHandler(async (req, res) => {
    const b = createBody.parse(req.body);
    const v = await createVote(db, req.user!, b);
    await audit(req, 'vote.create', 'vote', v.id, { subjectUserId: b.subjectUserId, reason: b.reason });
    res.status(201).json({ id: v.id, status: v.status });
  }));

  // POST /api/votes/:id/ceo-approve {durationHours?} -> open, closesAt = now + hours (default 72)
  r.post('/:id/ceo-approve', requireAuth, requirePerm('fire:vote:start'), asyncHandler(async (req, res) => {
    const { id } = idParams.parse(req.params);
    const b = approveBody.parse(req.body ?? {});
    const v = await ceoApproveVote(db, req.user!, id, b.durationHours);
    await audit(req, 'vote.ceo_approve', 'vote', id, { durationHours: b.durationHours });
    res.json({ id: v.id, status: v.status, closesAt: v.closesAt });
  }));

  // POST /api/votes/:id/ballot {choice}
  r.post('/:id/ballot', requireAuth, asyncHandler(async (req, res) => {
    const { id } = idParams.parse(req.params);
    const b = ballotBody.parse(req.body);
    const out = await castBallot(db, req.user!, id, b.choice);
    await audit(req, 'vote.ballot', 'vote', id, { choice: b.choice, weight: out.weight });
    res.status(201).json(out);
  }));

  // POST /api/votes/:id/close (CEO / President) -> weighted tally
  r.post('/:id/close', requireAuth, requireAnyPerm('fire:intern', 'fire:vote:start'), asyncHandler(async (req, res) => {
    const { id } = idParams.parse(req.params);
    const out = await closeVote(db, req.user!, id);
    await audit(req, 'vote.close', 'vote', id, { status: out.status, fire: out.fire, keep: out.keep, ballots: out.ballots });
    res.json(out);
  }));
  return r;
}

