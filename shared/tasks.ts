// shared/tasks.ts — task state machine (pure, used by server and client).
export const TASK_STATUSES = ['open', 'claimed', 'in_progress', 'submitted', 'approved', 'rejected'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const TASK_KINDS = ['outreach', 'engagement', 'post', 'campaign', 'custom'] as const;
export type TaskKind = (typeof TASK_KINDS)[number];

/** Who is making the move: the intern holding the task, someone reviewing it, or the system (auto tasks). */
export type TaskActorKind = 'assignee' | 'reviewer' | 'system';

const MOVES: Record<TaskActorKind, ReadonlyArray<readonly [TaskStatus, TaskStatus]>> = {
  assignee: [
    ['open', 'claimed'],
    ['claimed', 'in_progress'],
    ['claimed', 'open'],
    ['in_progress', 'open'],
    ['in_progress', 'submitted'],
    ['rejected', 'in_progress'],
  ],
  reviewer: [
    ['submitted', 'approved'],
    ['submitted', 'rejected'],
  ],
  system: [['claimed', 'approved']],
};

export function canTaskTransition(from: TaskStatus, to: TaskStatus, actorKind: TaskActorKind): boolean {
  return MOVES[actorKind].some(([f, t]) => f === from && t === to);
}

/** A task created with an assignee starts claimed; without one it goes to the open pool. */
export const initialTaskStatus = (hasAssignee: boolean): TaskStatus => (hasAssignee ? 'claimed' : 'open');

/** New `done` after adding `delta`, always kept inside 0..target. */
export function clampDone(done: number, delta: number, target: number): number {
  return Math.max(0, Math.min(target, done + delta));
}

/** Statuses in which the assignee may still add progress. */
export const PROGRESS_STATUSES: readonly TaskStatus[] = ['claimed', 'in_progress'];
/** Statuses in which the assignee may hand the task back to the pool. */
export const RELEASE_STATUSES: readonly TaskStatus[] = ['claimed', 'in_progress'];
