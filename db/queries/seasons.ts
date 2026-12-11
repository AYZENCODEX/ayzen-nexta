// db/queries/seasons.ts — S24. Seasons CRUD (exactly one active), membership (users.season_id), board numbers.
// Business day = Asia/Dhaka. Season window = [startsOn, endsOn] inclusive in Dhaka days; a missing bound is open.
import { and, desc, eq, inArray, isNotNull, ne, sql } from 'drizzle-orm';
import { seasons, users } from '../schema';
import { DomainError } from '../errors';
import { type DB, rowsOf } from '../types';
import { groupBoard, planMembers, seasonDateError, type BoardInternRow } from '../../server/lib/seasonBoard';

export interface SeasonInput { name: string; startsOn?: string | null; endsOn?: string | null; strategyNote?: string | null; isActive?: boolean }
export type SeasonPatch = Partial<SeasonInput>;
type Scope = 'all' | string[];

const INTERN_ROLES = ['intern', 'it_intern'] as const;
const uuidList = (ids: string[]) => sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `);

/** Serialises season writes: every row is locked until the transaction ends, so two "activate" calls cannot both win. */
const lockSeasons = (tx: DB) => tx.execute(sql`SELECT id FROM seasons FOR UPDATE`);

export async function listSeasons(db: DB, scope: Scope) {
  const rows = await db.select().from(seasons).orderBy(desc(seasons.isActive), desc(seasons.startsOn), desc(seasons.createdAt));
  const counts = new Map<string, number>();
  if (scope === 'all' || scope.length) {
    const c = await db
      .select({ seasonId: users.seasonId, n: sql<number>`count(*)::int` })
      .from(users)
      .where(and(isNotNull(users.seasonId), inArray(users.role, [...INTERN_ROLES]), scope === 'all' ? undefined : inArray(users.id, scope)))
      .groupBy(users.seasonId);
    for (const r of c) if (r.seasonId) counts.set(r.seasonId, Number(r.n));
  }
  return rows.map((s) => ({ ...s, memberCount: counts.get(s.id) ?? 0 }));
}

export async function getSeason(db: DB, id: string) {
  const [s] = await db.select().from(seasons).where(eq(seasons.id, id));
  if (!s) throw new DomainError('not_found', 'Season not found');
  return s;
}

async function assertNameFree(tx: DB, name: string, exceptId?: string) {
  const dup = await tx.select({ id: seasons.id }).from(seasons).where(and(eq(seasons.name, name), exceptId ? ne(seasons.id, exceptId) : undefined));
  if (dup.length) throw new DomainError('conflict', 'A season with this name already exists');
}

export async function createSeason(db: DB, input: SeasonInput) {
  const bad = seasonDateError(input.startsOn, input.endsOn);
  if (bad) throw new DomainError('bad_request', bad);
  return db.transaction(async (tx) => {
    await lockSeasons(tx);
    await assertNameFree(tx, input.name);
    if (input.isActive) await tx.update(seasons).set({ isActive: false }).where(eq(seasons.isActive, true));
    const [s] = await tx.insert(seasons).values({
      name: input.name, startsOn: input.startsOn ?? null, endsOn: input.endsOn ?? null,
      strategyNote: input.strategyNote ?? null, isActive: input.isActive ?? false,
    }).returning();
    return s!;
  });
}

export async function updateSeason(db: DB, id: string, patch: SeasonPatch) {
  return db.transaction(async (tx) => {
    await lockSeasons(tx);
    const [cur] = await tx.select().from(seasons).where(eq(seasons.id, id));
    if (!cur) throw new DomainError('not_found', 'Season not found');
    const bad = seasonDateError(patch.startsOn !== undefined ? patch.startsOn : cur.startsOn, patch.endsOn !== undefined ? patch.endsOn : cur.endsOn);
    if (bad) throw new DomainError('bad_request', bad);
    if (patch.name !== undefined && patch.name !== cur.name) await assertNameFree(tx, patch.name, id);
    if (patch.isActive === true) await tx.update(seasons).set({ isActive: false }).where(and(eq(seasons.isActive, true), ne(seasons.id, id)));
    const set: Partial<typeof seasons.$inferInsert> = {};
    if (patch.name !== undefined) set.name = patch.name;
    if (patch.startsOn !== undefined) set.startsOn = patch.startsOn;
    if (patch.endsOn !== undefined) set.endsOn = patch.endsOn;
    if (patch.strategyNote !== undefined) set.strategyNote = patch.strategyNote;
    if (patch.isActive !== undefined) set.isActive = patch.isActive;
    if (!Object.keys(set).length) return cur;
    const [s] = await tx.update(seasons).set(set).where(eq(seasons.id, id)).returning();
    return s!;
  });
}

/**
 * Add / remove interns of a season. EVERY id must be an intern (intern / it_intern) inside `scope`, otherwise the whole request is a
 * 404 and nothing changes (ids from the client are never trusted). `remove` only clears users who are in THIS season.
 */
export async function setMembers(db: DB, scope: Scope, seasonId: string, input: { add?: string[]; remove?: string[] }) {
  const plan = planMembers(input.add, input.remove);
  if (plan.clash.length) throw new DomainError('bad_request', 'An id is in both add and remove');
  const all = [...plan.add, ...plan.remove];
  return db.transaction(async (tx) => {
    await lockSeasons(tx);
    await getSeason(tx, seasonId);
    if (all.length) {
      const found = await tx.select({ id: users.id }).from(users).where(and(inArray(users.id, all), inArray(users.role, [...INTERN_ROLES])));
      const ok = new Set(found.map((f) => f.id));
      const allowed = (id: string) => ok.has(id) && (scope === 'all' || scope.includes(id));
      if (!all.every(allowed)) throw new DomainError('not_found', 'User not found');
    }
    let added = 0;
    let removed = 0;
    if (plan.add.length) {
      const r = await tx.update(users).set({ seasonId }).where(and(inArray(users.id, plan.add), sql`${users.seasonId} IS DISTINCT FROM ${seasonId}::uuid`)).returning({ id: users.id });
      added = r.length;
    }
    if (plan.remove.length) {
      const r = await tx.update(users).set({ seasonId: null }).where(and(inArray(users.id, plan.remove), eq(users.seasonId, seasonId))).returning({ id: users.id });
      removed = r.length;
    }
    return { added, removed };
  });
}

/** Interns the caller may put into a season (dialog list): every in-scope active intern, with the season they are in now. */
export async function memberCandidates(db: DB, scope: Scope, seasonId: string) {
  await getSeason(db, seasonId);
  if (scope !== 'all' && !scope.length) return [];
  const res = await db.execute(sql`
    SELECT u.id, u.username, m.username AS "managerUsername", u.season_id AS "seasonId", s.name AS "seasonName",
           (u.season_id = ${seasonId}::uuid) AS "inSeason"
    FROM users u
    LEFT JOIN users m ON m.id = u.reports_to_id
    LEFT JOIN seasons s ON s.id = u.season_id
    WHERE u.role IN ('intern', 'it_intern')
      AND (u.is_active OR u.season_id = ${seasonId}::uuid)
      ${scope === 'all' ? sql`` : sql`AND u.id IN (${uuidList(scope)})`}
    ORDER BY m.username NULLS LAST, u.username`);
  return rowsOf<{ id: string; username: string; managerUsername: string | null; seasonId: string | null; seasonName: string | null; inSeason: boolean }>(res)
    .map((r) => ({ ...r, inSeason: r.inSeason === true }));
}

/**
 * Board: members of the season inside `scope`, one row each, numbers counted inside the season window (Dhaka days; open bounds allowed):
 *  - msgs   = first touches (assigned -> messaged), same event as the S17 task and the S23 leaderboard
 *  - dotSum = sum of dot_delta of the member's lead activities
 *  - points = VERIFIED sales whose verified_at is in the window
 * Same definitions as db/queries/analytics.ts `leaderboard`, so the two screens agree for the same dates.
 */
export async function seasonBoard(db: DB, scope: Scope, seasonId: string) {
  const s = await getSeason(db, seasonId);
  if (scope !== 'all' && !scope.length) return groupBoard([]);
  const dd = (col: string) => sql.raw(`(${col} AT TIME ZONE 'Asia/Dhaka')::date`);
  const win = (col: string) => sql`${s.startsOn ? sql`${dd(col)} >= ${s.startsOn}::date` : sql`true`} AND ${s.endsOn ? sql`${dd(col)} <= ${s.endsOn}::date` : sql`true`}`;
  const res = await db.execute(sql`
    SELECT u.id, u.username, u.reports_to_id AS "managerId", m.username AS "managerUsername",
      coalesce(act.msgs, 0)::int AS msgs, coalesce(act.dot_sum, 0)::int AS "dotSum", coalesce(sl.points, 0)::int AS points
    FROM users u
    LEFT JOIN users m ON m.id = u.reports_to_id
    LEFT JOIN (
      SELECT a.intern_id, sum(a.dot_delta) AS dot_sum, count(*) FILTER (WHERE a.from_status = 'assigned' AND a.to_status = 'messaged') AS msgs
      FROM lead_activities a WHERE ${win('a.created_at')} GROUP BY a.intern_id
    ) act ON act.intern_id = u.id
    LEFT JOIN (
      SELECT x.intern_id, sum(x.points) AS points
      FROM sales x WHERE x.status = 'verified' AND ${win('x.verified_at')} GROUP BY x.intern_id
    ) sl ON sl.intern_id = u.id
    WHERE u.season_id = ${seasonId}::uuid AND u.role IN ('intern', 'it_intern')
      ${scope === 'all' ? sql`` : sql`AND u.id IN (${uuidList(scope)})`}`);
  const rows = rowsOf<BoardInternRow>(res).map((r) => ({ ...r, msgs: Number(r.msgs), dotSum: Number(r.dotSum), points: Number(r.points) }));
  return groupBoard(rows);
}

/** The user's own season, but only while it is the active one. */
export async function mySeason(db: DB, userId: string) {
  const [row] = await db
    .select({ id: seasons.id, name: seasons.name, startsOn: seasons.startsOn, endsOn: seasons.endsOn, strategyNote: seasons.strategyNote })
    .from(users).innerJoin(seasons, eq(seasons.id, users.seasonId))
    .where(and(eq(users.id, userId), eq(seasons.isActive, true)));
  return row ?? null;
}
