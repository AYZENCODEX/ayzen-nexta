// shared/votes.ts — S30. Fire / vote rules (PDF 3.2.2). Pure: used by server, tests and the UI.
import type { Role } from './roles';

export const VOTE_STATUSES = ['awaiting_ceo', 'open', 'closed_fire', 'closed_keep', 'tied'] as const;
export type VoteStatus = (typeof VOTE_STATUSES)[number];
export const VOTE_CHOICES = ['fire', 'keep'] as const;
export type VoteChoice = (typeof VOTE_CHOICES)[number];

/** A vote is "active" while it blocks a second vote about the same person. */
export const isActiveVote = (s: string) => s === 'awaiting_ceo' || s === 'open';

/** Interns are removed directly by the President (fire:intern); nobody else in this flow. */
export const FIRE_TARGET_ROLES: readonly Role[] = ['intern', 'it_intern'];
export const canBeFired = (role: Role) => FIRE_TARGET_ROLES.includes(role);

/** Senior roles that need a vote. Not the CEO (out of scope), not interns (direct fire), not hr/manager/cm (normal hierarchy). */
export const VOTE_SUBJECT_ROLES: readonly Role[] = ['pa', 'president', 'co_president', 'cto', 'cfo', 'cmo', 'cro', 'cio', 'ht'];
export const canBeVoteSubject = (role: Role) => VOTE_SUBJECT_ROLES.includes(role);

export const DEFAULT_VOTE_HOURS = 72;
export const MAX_VOTE_HOURS = 24 * 30;
export const MAX_WEIGHT = 1_000_000_000;

/** app_settings `vote_weights`: { userId: weight }, edited by the CEO. No entry = cannot vote. (On-chain balances are never read.) */
export type VoteWeights = Record<string, number>;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const round2 = (n: number) => Math.round(n * 100) / 100;
export const isValidWeight = (w: unknown): w is number => typeof w === 'number' && Number.isFinite(w) && w > 0 && w <= MAX_WEIGHT;

/** Tolerant reader for the stored JSON: keeps only uuid keys with a positive finite weight (2 decimals). Anything else is dropped. */
export function parseWeights(raw: unknown): VoteWeights {
  const out: VoteWeights = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const n = typeof v === 'string' ? Number(v) : v;
    if (UUID.test(k) && isValidWeight(n) && round2(n) > 0) out[k.toLowerCase()] = round2(n);
  }
  return out;
}

export type Tally = { fire: number; keep: number; ballots: number; status: 'closed_fire' | 'closed_keep' | 'tied' };
/** Weighted tally in whole hundredths (no float drift). More weight wins; equal weight (also zero ballots) = `tied` -> a human decides. */
export function tallyVote(ballots: readonly { choice: VoteChoice; weight: number | string }[]): Tally {
  let fire = 0;
  let keep = 0;
  for (const b of ballots) {
    const u = Math.round(Number(b.weight) * 100);
    if (!Number.isFinite(u) || u < 0) continue;
    if (b.choice === 'fire') fire += u;
    else if (b.choice === 'keep') keep += u;
  }
  const status = fire > keep ? 'closed_fire' : keep > fire ? 'closed_keep' : 'tied';
  return { fire: fire / 100, keep: keep / 100, ballots: ballots.length, status };
}

/** Ballots are accepted only while the vote is `open` and its window has not passed. */
export const isVotingOpen = (v: { status: string; closesAt: Date | string | null }, now: Date = new Date()) =>
  v.status === 'open' && v.closesAt != null && new Date(v.closesAt).getTime() > now.getTime();
