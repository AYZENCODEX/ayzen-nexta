// db/queries/governance.ts — S30. Alert / fire an intern, and the weighted fire vote for senior roles.
import { and, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { appSettings, leads, taskEvents, tasks, users } from '../schema';
import { voteBallots, votes } from '../schema.votes';
import { DomainError } from '../errors';
import type { DB } from '../types';
import { inScope, scopeUserIds } from './hierarchy';
import { notify, notifyMany, notifyRole } from '../../server/lib/notify';
import { destroyUserSessions } from '../../server/lib/session';
import { can, canAny } from '../../shared/permissions';
import type { Role } from '../../shared/roles';
import {
  canBeFired, canBeVoteSubject, isActiveVote, isVotingOpen, parseWeights, tallyVote, VOTE_SUBJECT_ROLES,
  type VoteChoice, type VoteWeights,
} from '../../shared/votes';

export type Actor = { id: string; role: Role };
const WEIGHTS_KEY = 'vote_weights';
const round2 = (n: number) => Math.round(n * 100) / 100;
const isUnique = (e: unknown) => {
  const x = e as { code?: string; cause?: { code?: string } };
  return x?.code === '23505' || x?.cause?.code === '23505';
};

// ---------- intern alert / fire (perm fire:intern) ----------
/** The target must be inside the caller's scope (else 404, no id probing) and be an intern / it_intern (else 422). */
async function internTarget(db: DB, actor: Actor, id: string) {
  if (!inScope(await scopeUserIds(db, actor), id)) throw new DomainError('not_found', 'Person not found');
  const [u] = await db.select({ id: users.id, username: users.username, role: users.role, isActive: users.isActive, reportsToId: users.reportsToId }).from(users).where(eq(users.id, id));
  if (!u) throw new DomainError('not_found', 'Person not found');
  if (!canBeFired(u.role)) throw new DomainError('unprocessable', 'Only interns can be alerted or removed here; senior roles go through a vote');
  return u;
}

export async function alertIntern(db: DB, actor: Actor, id: string, message: string) {
  const u = await internTarget(db, actor, id);
  if (!u.isActive) throw new DomainError('conflict', 'This person is already deactivated');
  await notify(db, u.id, { kind: 'alert', title: 'Official alert from the President', body: message });
  return { userId: u.id, username: u.username };
}

/** One transaction: deactivate, kill sessions, unworked leads back to the pool, open tasks back to the open pool. Worked leads and submitted/approved tasks stay (history). */
export async function fireIntern(db: DB, actor: Actor, id: string, reason: string) {
  return db.transaction(async (tx) => {
    const u = await internTarget(tx, actor, id);
    if (!u.isActive) throw new DomainError('conflict', 'This person is already deactivated');
    await tx.update(users).set({ isActive: false }).where(eq(users.id, id));
    await destroyUserSessions(tx, id);
    const freed = await tx.update(leads).set({ assignedTo: null, assignedAt: null, status: 'new' })
      .where(and(eq(leads.assignedTo, id), eq(leads.status, 'assigned'))).returning({ id: leads.id });
    const open = await tx.select({ id: tasks.id, status: tasks.status }).from(tasks)
      .where(and(eq(tasks.assigneeId, id), inArray(tasks.status, ['claimed', 'in_progress', 'rejected'])));
    if (open.length) {
      await tx.update(tasks).set({ assigneeId: null, status: 'open', claimedAt: null }).where(inArray(tasks.id, open.map((t) => t.id)));
      await tx.insert(taskEvents).values(open.map((t) => ({ taskId: t.id, actorId: actor.id, fromStatus: t.status, toStatus: 'open' as const, note: 'released: intern removed' })));
    }
    if (u.reportsToId) await notify(tx, u.reportsToId, { kind: 'person_fired', title: `${u.username} was removed`, body: reason });
    return { userId: u.id, username: u.username, role: u.role, leadsReleased: freed.length, tasksReleased: open.length };
  });
}

// ---------- vote weights (CEO) ----------
export async function getWeights(db: DB): Promise<VoteWeights> {
  const [row] = await db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, WEIGHTS_KEY));
  return parseWeights(row?.value);
}
export async function listWeights(db: DB) {
  const w = await getWeights(db);
  const ids = Object.keys(w);
  if (!ids.length) return [];
  const rows = await db.select({ id: users.id, username: users.username, role: users.role, isActive: users.isActive }).from(users).where(inArray(users.id, ids)).orderBy(users.username);
  return rows.map((r) => ({ userId: r.id, username: r.username, role: r.role, isActive: r.isActive, weight: w[r.id]! }));
}
/** Replaces the whole map. Usernames are resolved to ids; unknown / inactive names are refused (nothing is saved). */
export async function setWeights(db: DB, actor: Actor, entries: { username: string; weight: number }[]) {
  const names = entries.map((e) => e.username.toLowerCase());
  if (new Set(names).size !== names.length) throw new DomainError('bad_request', 'Duplicate usernames');
  const rows = names.length ? await db.select({ id: users.id, username: users.username }).from(users).where(and(inArray(users.username, names), eq(users.isActive, true))) : [];
  const byName = new Map(rows.map((r) => [r.username, r.id]));
  const missing = names.filter((n) => !byName.has(n));
  if (missing.length) throw new DomainError('unprocessable', `Unknown or inactive user: ${missing.join(', ')}`);
  const map: VoteWeights = {};
  for (const e of entries) map[byName.get(e.username.toLowerCase())!] = round2(e.weight);
  await db.insert(appSettings).values({ key: WEIGHTS_KEY, value: map, updatedBy: actor.id })
    .onConflictDoUpdate({ target: appSettings.key, set: { value: map, updatedBy: actor.id, updatedAt: new Date() } });
  return listWeights(db);
}

// ---------- votes ----------
const subj = alias(users, 'subj');
const starter = alias(users, 'starter');
const voteCols = {
  id: votes.id, status: votes.status, reason: votes.reason, closesAt: votes.closesAt, createdAt: votes.createdAt,
  subjectUserId: votes.subjectUserId, subjectUsername: subj.username, subjectRole: subj.role,
  startedBy: votes.startedBy, startedByUsername: starter.username, ceoApprovedBy: votes.ceoApprovedBy,
};
const voteBase = (db: DB) => db.select(voteCols).from(votes).innerJoin(subj, eq(subj.id, votes.subjectUserId)).innerJoin(starter, eq(starter.id, votes.startedBy));

type Level = 'manager' | 'voter' | null;
/** manager = CEO / President (see everything, run the vote); voter = has a weight; null = not part of any vote. */
async function levelOf(db: DB, actor: Actor, weights?: VoteWeights): Promise<Level> {
  if (canAny(actor.role, ['fire:intern', 'fire:vote:start'])) return 'manager';
  return (weights ?? (await getWeights(db)))[actor.id] ? 'voter' : null;
}
export const voteMe = async (db: DB, actor: Actor) => {
  const w = await getWeights(db);
  return { canCreate: can(actor.role, 'fire:intern'), canApprove: can(actor.role, 'fire:vote:start'), canClose: canAny(actor.role, ['fire:intern', 'fire:vote:start']), weight: w[actor.id] ?? 0 };
};

/** People the President may start a vote about (active, senior role, not themselves). */
export async function voteCandidates(db: DB, actor: Actor) {
  return db.select({ id: users.id, username: users.username, role: users.role }).from(users)
    .where(and(eq(users.isActive, true), inArray(users.role, [...VOTE_SUBJECT_ROLES]), ne(users.id, actor.id))).orderBy(users.username);
}

export async function createVote(db: DB, actor: Actor, input: { subjectUserId: string; reason: string }) {
  if (input.subjectUserId === actor.id) throw new DomainError('unprocessable', 'You cannot start a vote about yourself');
  const [s] = await db.select({ id: users.id, username: users.username, role: users.role, isActive: users.isActive }).from(users).where(eq(users.id, input.subjectUserId));
  if (!s) throw new DomainError('not_found', 'Person not found');
  if (!canBeVoteSubject(s.role)) throw new DomainError('unprocessable', 'A vote can only be about a senior role (not the CEO, interns, HR, managers or CMs)');
  if (!s.isActive) throw new DomainError('unprocessable', 'This person is already deactivated');
  const running = await db.select({ id: votes.id, status: votes.status }).from(votes).where(eq(votes.subjectUserId, s.id));
  if (running.some((v) => isActiveVote(v.status))) throw new DomainError('conflict', 'There is already a running vote about this person');
  let row;
  try {
    [row] = await db.insert(votes).values({ subjectUserId: s.id, reason: input.reason, startedBy: actor.id }).returning();
  } catch (e) {
    if (isUnique(e)) throw new DomainError('conflict', 'There is already a running vote about this person');
    throw e;
  }
  await notifyRole(db, 'ceo', { kind: 'vote_awaiting_ceo', title: `Vote request: ${s.username}`, body: input.reason, link: '/admin/votes' });
  return row!;
};

/** CEO permission: awaiting_ceo -> open. One atomic UPDATE, so two approvals can never both succeed. */
export async function ceoApproveVote(db: DB, actor: Actor, id: string, hours: number) {
  const [row] = await db.update(votes)
    .set({ status: 'open', ceoApprovedBy: actor.id, closesAt: new Date(Date.now() + hours * 3_600_000) })
    .where(and(eq(votes.id, id), eq(votes.status, 'awaiting_ceo'))).returning();
  if (!row) {
    const [ex] = await db.select({ id: votes.id }).from(votes).where(eq(votes.id, id));
    if (!ex) throw new DomainError('not_found', 'Vote not found');
    throw new DomainError('conflict', 'This vote is not waiting for the CEO');
  }
  const weights = await getWeights(db);
  await notifyMany(db, Object.keys(weights).filter((uid) => uid !== row.subjectUserId), { kind: 'vote_open', title: 'A vote is open', body: 'Cast your ballot before it closes.', link: '/admin/votes' });
  return row;
}

export async function castBallot(db: DB, voter: Actor, id: string, choice: VoteChoice) {
  return db.transaction(async (tx) => {
    const [v] = await tx.select().from(votes).where(eq(votes.id, id)).for('update'); // serialises with close
    if (!v) throw new DomainError('not_found', 'Vote not found');
    const w = (await getWeights(tx))[voter.id];
    if (!w) throw new DomainError('forbidden', 'You have no voting weight');
    if (v.subjectUserId === voter.id) throw new DomainError('forbidden', 'You cannot vote about yourself');
    if (v.status === 'awaiting_ceo') throw new DomainError('conflict', 'The CEO has not approved this vote yet');
    if (!isVotingOpen(v)) throw new DomainError('conflict', 'Voting is closed');
    const ins = await tx.insert(voteBallots).values({ voteId: id, voterId: voter.id, choice, weight: String(w) }).onConflictDoNothing().returning({ voteId: voteBallots.voteId });
    if (!ins.length) throw new DomainError('conflict', 'You have already voted');
    return { voteId: id, choice, weight: w };
  });
}

/** CEO / President: weighted tally. More weight wins; equal = `tied` (a human decides). The person is NOT deactivated here: removing a senior role stays a manual step. */
export async function closeVote(db: DB, actor: Actor, id: string) {
  return db.transaction(async (tx) => {
    const [v] = await tx.select().from(votes).where(eq(votes.id, id)).for('update');
    if (!v) throw new DomainError('not_found', 'Vote not found');
    if (v.subjectUserId === actor.id) throw new DomainError('forbidden', 'You cannot close a vote about yourself');
    if (v.status !== 'open') throw new DomainError('conflict', v.status === 'awaiting_ceo' ? 'The CEO has not approved this vote yet' : 'This vote is already closed');
    const t = tallyVote(await tx.select({ choice: voteBallots.choice, weight: voteBallots.weight }).from(voteBallots).where(eq(voteBallots.voteId, id)));
    await tx.update(votes).set({ status: t.status }).where(eq(votes.id, id));
    await notifyMany(tx, [v.startedBy, v.ceoApprovedBy].filter((x): x is string => !!x && x !== actor.id), { kind: 'vote_closed', title: `Vote closed: ${t.status.replace('_', ' ')}`, body: `fire ${t.fire} · keep ${t.keep}`, link: '/admin/votes' });
    return { id, status: t.status, fire: t.fire, keep: t.keep, ballots: t.ballots };
  });
}

export async function listVotes(db: DB, actor: Actor, page: { page: number; pageSize: number }) {
  const weights = await getWeights(db);
  const level = await levelOf(db, actor, weights);
  if (!level) throw new DomainError('forbidden', 'Not allowed');
  const where = and(ne(votes.subjectUserId, actor.id), level === 'voter' ? ne(votes.status, 'awaiting_ceo') : undefined);
  const [{ n } = { n: 0 }] = await db.select({ n: sql<number>`count(*)::int` }).from(votes).where(where);
  const rows = await voteBase(db).where(where).orderBy(desc(votes.createdAt), desc(votes.id)).limit(page.pageSize).offset((page.page - 1) * page.pageSize);
  const ids = rows.map((r) => r.id);
  const mine = new Map<string, { choice: VoteChoice; weight: string }>();
  const counts = new Map<string, number>();
  if (ids.length) {
    for (const b of await db.select({ voteId: voteBallots.voteId, choice: voteBallots.choice, weight: voteBallots.weight }).from(voteBallots).where(and(inArray(voteBallots.voteId, ids), eq(voteBallots.voterId, actor.id)))) mine.set(b.voteId, b);
    for (const c of await db.select({ voteId: voteBallots.voteId, n: sql<number>`count(*)::int` }).from(voteBallots).where(inArray(voteBallots.voteId, ids)).groupBy(voteBallots.voteId)) counts.set(c.voteId, Number(c.n));
  }
  return {
    items: rows.map((r) => ({ ...r, ballots: counts.get(r.id) ?? 0, myBallot: mine.get(r.id)?.choice ?? null })),
    total: Number(n), page: page.page, pageSize: page.pageSize,
    me: { canCreate: can(actor.role, 'fire:intern'), canApprove: can(actor.role, 'fire:vote:start'), canClose: canAny(actor.role, ['fire:intern', 'fire:vote:start']), weight: weights[actor.id] ?? 0 },
  };
}

/** Detail. Not a participant / the subject themself / a voter looking at awaiting_ceo -> 404. Managers see every ballot; voters see only their own until it is closed. */
export async function getVote(db: DB, actor: Actor, id: string) {
  const [v] = await voteBase(db).where(eq(votes.id, id));
  if (!v || v.subjectUserId === actor.id) throw new DomainError('not_found', 'Vote not found');
  const level = await levelOf(db, actor);
  if (!level || (level === 'voter' && v.status === 'awaiting_ceo')) throw new DomainError('not_found', 'Vote not found');
  const voter = alias(users, 'voter');
  const ballots = await db.select({ voterId: voteBallots.voterId, username: voter.username, choice: voteBallots.choice, weight: voteBallots.weight, createdAt: voteBallots.createdAt })
    .from(voteBallots).innerJoin(voter, eq(voter.id, voteBallots.voterId)).where(eq(voteBallots.voteId, id)).orderBy(voteBallots.createdAt);
  const mine = ballots.find((b) => b.voterId === actor.id) ?? null;
  const showAll = level === 'manager' || !isActiveVote(v.status);
  const t = tallyVote(ballots);
  return {
    ...v,
    myBallot: mine ? mine.choice : null,
    tally: showAll ? { fire: t.fire, keep: t.keep, ballots: t.ballots } : null,
    ballots: showAll ? ballots.map((b) => ({ username: b.username, choice: b.choice, weight: b.weight, createdAt: b.createdAt })) : null,
  };
}
