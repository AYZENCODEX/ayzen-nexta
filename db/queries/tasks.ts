// S15 — tasks: create / list / detail, atomic claim, guarded transitions (every move writes a task_events row), progress.
import { and, asc, desc, eq, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { INTERN_ROLES, type Role } from '../../shared/roles';
import { can } from '../../shared/permissions';
import {
  PROGRESS_STATUSES, RELEASE_STATUSES, canTaskTransition, initialTaskStatus,
  type TaskActorKind, type TaskKind, type TaskStatus,
} from '../../shared/tasks';
import { DomainError } from '../errors';
import { seasons, taskEvents, tasks, teams, uploads, users } from '../schema';
import type { DB } from '../types';
import { inScope } from './hierarchy';

type Scope = 'all' | string[];
/** The caller. `req.user` already has this shape. */
export type TaskActor = { id: string; role: Role; teamId: string | null };
export type Task = typeof tasks.$inferSelect;
export type TaskView = Task & { assigneeUsername: string | null; createdByUsername: string | null };

const taskNotFound = () => new DomainError('not_found', 'Task not found');

// ---------- visibility ----------
/** Open pool: nobody holds it, and it is for everyone (no team) or for my team. */
function openPoolCond(actor: TaskActor): SQL {
  return and(
    eq(tasks.status, 'open'),
    isNull(tasks.assigneeId),
    or(isNull(tasks.teamId), actor.teamId ? eq(tasks.teamId, actor.teamId) : undefined),
  )!;
}

/** SQL twin of canSeeTask(). `undefined` = no filter (scope 'all'). */
function visibleCond(actor: TaskActor, scope: Scope): SQL | undefined {
  if (scope === 'all') return undefined;
  const parts: SQL[] = [eq(tasks.assigneeId, actor.id), openPoolCond(actor)];
  if (scope.length) parts.push(inArray(tasks.assigneeId, scope), inArray(tasks.createdBy, scope));
  return or(...parts);
}

/** May the caller see this task at all? Anything else must look like a missing id (404). */
export function canSeeTask(t: Pick<Task, 'assigneeId' | 'createdBy' | 'status' | 'teamId'>, actor: TaskActor, scope: Scope): boolean {
  if (scope === 'all') return true;
  if (t.assigneeId === actor.id) return true;
  if (t.assigneeId && inScope(scope, t.assigneeId)) return true;
  if (t.createdBy && inScope(scope, t.createdBy)) return true;
  return t.status === 'open' && !t.assigneeId && (!t.teamId || t.teamId === actor.teamId);
}

/** Reviewer = the creator, or anyone with `task:review` whose scope includes the assignee. */
export function isReviewerFor(t: Pick<Task, 'assigneeId' | 'createdBy'>, actor: TaskActor, scope: Scope): boolean {
  if (t.createdBy === actor.id) return true;
  return can(actor.role, 'task:review') && !!t.assigneeId && inScope(scope, t.assigneeId);
}

/** SQL twin of isReviewerFor(). */
function reviewerCond(actor: TaskActor, scope: Scope): SQL {
  const parts: SQL[] = [eq(tasks.createdBy, actor.id)];
  if (can(actor.role, 'task:review')) {
    if (scope === 'all') parts.push(sql`${tasks.assigneeId} is not null`);
    else if (scope.length) parts.push(inArray(tasks.assigneeId, scope));
  }
  return or(...parts)!;
}

// ---------- reads ----------
const assigneeU = alias(users, 'task_assignee');
const creatorU = alias(users, 'task_creator');
const viewCols = { t: tasks, assigneeUsername: assigneeU.username, createdByUsername: creatorU.username };
const toView = (r: { t: Task; assigneeUsername: string | null; createdByUsername: string | null }): TaskView => ({
  ...r.t, assigneeUsername: r.assigneeUsername, createdByUsername: r.createdByUsername,
});

export type TaskListFilter = {
  actor: TaskActor; scope: Scope;
  mine?: boolean; open?: boolean; reviewing?: boolean;
  status?: TaskStatus; kind?: TaskKind; assigneeId?: string;
  page: number; pageSize: number;
};

export async function listTasks(db: DB, f: TaskListFilter) {
  const conds: (SQL | undefined)[] = [visibleCond(f.actor, f.scope)];
  if (f.mine) conds.push(eq(tasks.assigneeId, f.actor.id));
  if (f.open) conds.push(openPoolCond(f.actor));
  if (f.reviewing) conds.push(eq(tasks.status, 'submitted'), reviewerCond(f.actor, f.scope));
  if (f.status) conds.push(eq(tasks.status, f.status));
  if (f.kind) conds.push(eq(tasks.kind, f.kind));
  if (f.assigneeId) conds.push(eq(tasks.assigneeId, f.assigneeId));
  const where = and(...conds);

  const [{ n } = { n: 0 }] = await db.select({ n: sql<number>`count(*)::int` }).from(tasks).where(where);
  const rows = await db
    .select(viewCols)
    .from(tasks)
    .leftJoin(assigneeU, eq(assigneeU.id, tasks.assigneeId))
    .leftJoin(creatorU, eq(creatorU.id, tasks.createdBy))
    .where(where)
    .orderBy(...(f.reviewing ? [asc(tasks.submittedAt), asc(tasks.id)] : [desc(tasks.createdAt), asc(tasks.id)]))
    .limit(f.pageSize)
    .offset((f.page - 1) * f.pageSize);
  return { items: rows.map(toView), total: Number(n), page: f.page, pageSize: f.pageSize };
}

/** One task + its history (oldest first). Invisible or unknown id -> 404. */
export async function getTaskDetail(db: DB, taskId: string, actor: TaskActor, scope: Scope) {
  const [row] = await db
    .select(viewCols)
    .from(tasks)
    .leftJoin(assigneeU, eq(assigneeU.id, tasks.assigneeId))
    .leftJoin(creatorU, eq(creatorU.id, tasks.createdBy))
    .where(eq(tasks.id, taskId));
  if (!row || !canSeeTask(row.t, actor, scope)) throw taskNotFound();
  const actorU = alias(users, 'task_event_actor');
  const events = await db
    .select({ e: taskEvents, actorUsername: actorU.username })
    .from(taskEvents)
    .leftJoin(actorU, eq(actorU.id, taskEvents.actorId))
    .where(eq(taskEvents.taskId, taskId))
    .orderBy(asc(taskEvents.createdAt), asc(taskEvents.id));
  return { task: toView(row), events: events.map(({ e, actorUsername }) => ({ ...e, actorUsername })) };
}

// ---------- create ----------
export type CreateTasksInput = {
  creatorId: string; scope: Scope;
  title: string; description?: string | null; kind: TaskKind; target: number; dueAt?: Date | null;
  assigneeIds: string[]; teamId?: string | null; seasonId?: string | null;
};

/** One task per assignee (assigned = `claimed`), or ONE open-pool task when there is no assignee. */
export async function createTasks(db: DB, input: CreateTasksInput): Promise<Task[]> {
  const assigneeIds = Array.from(new Set(input.assigneeIds));

  if (assigneeIds.length) {
    const found = await db
      .select({ id: users.id, username: users.username, role: users.role, isActive: users.isActive })
      .from(users)
      .where(inArray(users.id, assigneeIds));
    const byId = new Map(found.map((u) => [u.id, u]));
    for (const aid of assigneeIds) {
      const u = byId.get(aid);
      if (!u || !inScope(input.scope, aid)) throw new DomainError('not_found', 'Assignee not found'); // out of scope looks missing
      if (!u.isActive) throw new DomainError('unprocessable', `${u.username} is not active`);
      if (!INTERN_ROLES.includes(u.role)) throw new DomainError('unprocessable', `${u.username} cannot work on tasks`);
    }
  }
  if (input.teamId) {
    const [t] = await db.select({ id: teams.id }).from(teams).where(eq(teams.id, input.teamId));
    if (!t) throw new DomainError('unprocessable', 'Unknown team');
  }
  if (input.seasonId) {
    const [s] = await db.select({ id: seasons.id }).from(seasons).where(eq(seasons.id, input.seasonId));
    if (!s) throw new DomainError('unprocessable', 'Unknown season');
  }

  const base = {
    title: input.title, description: input.description ?? null, kind: input.kind, target: input.target,
    dueAt: input.dueAt ?? null, createdBy: input.creatorId, teamId: input.teamId ?? null, seasonId: input.seasonId ?? null,
  };
  const now = new Date();
  const rows: (typeof tasks.$inferInsert)[] = assigneeIds.length
    ? assigneeIds.map((aid) => ({ ...base, assigneeId: aid, status: initialTaskStatus(true), claimedAt: now }))
    : [{ ...base, assigneeId: null, status: initialTaskStatus(false), claimedAt: null }];

  return db.transaction(async (tx) => {
    const created = await tx.insert(tasks).values(rows).returning();
    await tx.insert(taskEvents).values(created.map((t) => ({
      taskId: t.id, actorId: input.creatorId, fromStatus: null, toStatus: t.status, note: 'created',
    })));
    return created;
  });
}

// ---------- claim (atomic) ----------
/**
 * `UPDATE ... WHERE status='open' AND assignee_id IS NULL`: of two parallel claims exactly one gets a row back.
 * The loser gets 409. A task of another team looks missing (404).
 */
export async function claimTask(db: DB, taskId: string, actor: TaskActor): Promise<Task> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(tasks)
      .set({ assigneeId: actor.id, status: 'claimed', claimedAt: sql`now()` })
      .where(and(eq(tasks.id, taskId), openPoolCond(actor)))
      .returning();
    if (!row) {
      const [cur] = await tx.select().from(tasks).where(eq(tasks.id, taskId));
      if (!cur || (cur.status === 'open' && !cur.assigneeId)) throw taskNotFound(); // unknown, or open for another team
      throw new DomainError('conflict', 'This task was already taken');
    }
    await tx.insert(taskEvents).values({ taskId, actorId: actor.id, fromStatus: 'open', toStatus: 'claimed', note: null });
    return row;
  });
}

// ---------- transitions ----------
async function loadFor(db: DB, taskId: string, actor: TaskActor, scope: Scope, kind: 'assignee' | 'reviewer'): Promise<Task> {
  const [task] = await db.select().from(tasks).where(eq(tasks.id, taskId));
  if (!task || !canSeeTask(task, actor, scope)) throw taskNotFound();
  if (kind === 'assignee' && task.assigneeId !== actor.id) throw new DomainError('forbidden', 'Only the assignee can do this');
  if (kind === 'reviewer' && !isReviewerFor(task, actor, scope)) throw new DomainError('forbidden', 'You cannot review this task');
  return task;
}

function assertLegal(from: TaskStatus, to: TaskStatus, kind: TaskActorKind) {
  if (!canTaskTransition(from, to, kind)) throw new DomainError('conflict', `A ${from} task cannot move to ${to}`);
}

/** Status-guarded UPDATE + event row in one transaction. A concurrent change makes it 409, never a silent overwrite. */
async function applyMove(
  db: DB, task: Task, to: TaskStatus, actorId: string | null, note: string | null | undefined,
  patch: Partial<typeof tasks.$inferInsert> = {},
): Promise<Task> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(tasks)
      .set({ ...patch, status: to })
      .where(and(
        eq(tasks.id, task.id),
        eq(tasks.status, task.status),
        task.assigneeId ? eq(tasks.assigneeId, task.assigneeId) : isNull(tasks.assigneeId),
      ))
      .returning();
    if (!row) throw new DomainError('conflict', 'The task was changed by someone else. Reload and try again.');
    await tx.insert(taskEvents).values({ taskId: task.id, actorId, fromStatus: task.status, toStatus: to, note: note ?? null });
    return row;
  });
}

export type TransitionInput = {
  taskId: string; to: TaskStatus; kind: TaskActorKind; note?: string | null;
  actor?: TaskActor; scope?: Scope; // required unless kind === 'system'
  patch?: Partial<typeof tasks.$inferInsert>;
};

/** Generic guarded move. The cron (S17) uses it with kind 'system' (claimed -> approved for auto tasks). */
export async function transitionTask(db: DB, i: TransitionInput): Promise<Task> {
  let task: Task;
  if (i.kind === 'system') {
    const [t] = await db.select().from(tasks).where(eq(tasks.id, i.taskId));
    if (!t) throw taskNotFound();
    task = t;
  } else {
    if (!i.actor || !i.scope) throw new Error('transitionTask: actor and scope are required for non-system moves');
    task = await loadFor(db, i.taskId, i.actor, i.scope, i.kind);
  }
  assertLegal(task.status, i.to, i.kind);
  return applyMove(db, task, i.to, i.actor?.id ?? null, i.note, i.patch);
}

/** claimed | rejected -> in_progress (assignee). */
export function startTask(db: DB, taskId: string, actor: TaskActor, scope: Scope) {
  return transitionTask(db, { taskId, to: 'in_progress', kind: 'assignee', actor, scope });
}

/** claimed | in_progress -> open. The task goes back to the pool with its progress reset. */
export async function releaseTask(db: DB, taskId: string, actor: TaskActor, scope: Scope) {
  const task = await loadFor(db, taskId, actor, scope, 'assignee');
  if (!RELEASE_STATUSES.includes(task.status)) throw new DomainError('conflict', `A ${task.status} task cannot be released`);
  assertLegal(task.status, 'open', 'assignee');
  return applyMove(db, task, 'open', actor.id, 'released', { assigneeId: null, claimedAt: null, done: 0 });
}

export type SubmitInput = { proofNote?: string | null; proofUploadId?: string | null };

/** in_progress -> submitted. A proof note or an upload of the assignee is required (422). */
export async function submitTask(db: DB, taskId: string, actor: TaskActor, scope: Scope, input: SubmitInput) {
  const task = await loadFor(db, taskId, actor, scope, 'assignee');
  const proofNote = input.proofNote?.trim() || null;
  const proofUploadId = input.proofUploadId ?? null;
  if (!proofNote && !proofUploadId) throw new DomainError('unprocessable', 'Add a proof note or upload a proof file');
  if (proofUploadId) {
    const [up] = await db.select({ id: uploads.id }).from(uploads)
      .where(and(eq(uploads.id, proofUploadId), eq(uploads.ownerId, actor.id)));
    if (!up) throw new DomainError('unprocessable', 'Proof file not found'); // also covers other people's uploads
  }
  assertLegal(task.status, 'submitted', 'assignee');
  return applyMove(db, task, 'submitted', actor.id, proofNote, { submittedAt: new Date(), proofNote, proofUploadId });
}

export type ReviewInput = { decision: 'approve' | 'reject'; note?: string | null };

/** submitted -> approved | rejected. Reject needs a note (422). */
export async function reviewTask(db: DB, taskId: string, actor: TaskActor, scope: Scope, input: ReviewInput) {
  const task = await loadFor(db, taskId, actor, scope, 'reviewer');
  const note = input.note?.trim() || null;
  if (input.decision === 'reject' && !note) throw new DomainError('unprocessable', 'A note is required when rejecting a task');
  const to: TaskStatus = input.decision === 'approve' ? 'approved' : 'rejected';
  assertLegal(task.status, to, 'reviewer');
  return applyMove(db, task, to, actor.id, note, { reviewedBy: actor.id, reviewedAt: new Date(), reviewNote: note });
}

// ---------- progress ----------
/**
 * `done = least(target, greatest(0, done + delta))` in ONE statement, so parallel bumps never lose an update
 * and `done` can never leave 0..target. Only the assignee, only while claimed / in_progress.
 */
export async function bumpProgress(db: DB, taskId: string, actor: TaskActor, scope: Scope, delta: number): Promise<Task> {
  const task = await loadFor(db, taskId, actor, scope, 'assignee');
  if (!PROGRESS_STATUSES.includes(task.status)) throw new DomainError('conflict', `Progress cannot be added to a ${task.status} task`);
  const [row] = await db
    .update(tasks)
    .set({ done: sql`least(${tasks.target}, greatest(0, ${tasks.done} + ${delta}::int))` })
    .where(and(eq(tasks.id, taskId), eq(tasks.assigneeId, actor.id), inArray(tasks.status, [...PROGRESS_STATUSES])))
    .returning();
  if (!row) throw new DomainError('conflict', 'The task was changed by someone else. Reload and try again.');
  return row;
}
