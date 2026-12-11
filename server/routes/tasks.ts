import { Router } from 'express';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { DomainError } from '../../db/errors';
import { users } from '../../db/schema';
import {
  bumpProgress, claimTask, createTasks, getTaskDetail, listTasks, releaseTask, reviewTask, startTask, submitTask,
  type Task,
} from '../../db/queries/tasks';
import type { DB } from '../../db/types';
import type { Role } from '../../shared/roles';
import { TASK_KINDS, TASK_STATUSES } from '../../shared/tasks';
import { audit } from '../lib/audit';
import { asyncHandler } from '../lib/http';
import { onTaskApproved, onTaskAssigned, onTaskRejected } from '../lib/notifyTriggers';
import { pagingQuery } from '../lib/paging';
import { requireAuth } from '../middleware/auth';
import { getScope, requireAnyPerm, requirePerm } from '../middleware/rbac';

const emptyToNull = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? null : v);
const flag = z.enum(['0', '1']).optional().transform((v) => v === '1');

const createBody = z.strictObject({
  title: z.string().trim().min(1).max(200),
  description: z.preprocess(emptyToNull, z.string().trim().max(2000).nullable()).optional(),
  kind: z.enum(TASK_KINDS).default('custom'),
  target: z.number().int().min(1).max(100000),
  dueAt: z.preprocess(emptyToNull, z.iso.datetime({ offset: true }).nullable()).optional(),
  assigneeIds: z.array(z.uuid()).max(50).optional(),
  teamId: z.uuid().nullish(),
  seasonId: z.uuid().nullish(),
});

const listQuery = pagingQuery.extend({
  mine: flag,
  open: flag,
  reviewing: flag,
  status: z.enum(TASK_STATUSES).optional(),
  kind: z.enum(TASK_KINDS).optional(),
  assigneeId: z.uuid().optional(),
});

const progressBody = z.strictObject({ delta: z.number().int().min(-10000).max(10000) });
// "one of the two is required" is a 422 rule (checked in submitTask), not a 400 shape error
const submitBody = z.strictObject({
  proofNote: z.preprocess(emptyToNull, z.string().trim().max(2000).nullable()).optional(),
  proofUploadId: z.uuid().nullish(),
});
const reviewBody = z.strictObject({
  decision: z.enum(['approve', 'reject']),
  note: z.preprocess(emptyToNull, z.string().trim().max(1000).nullable()).optional(), // reject w/o note -> 422 in reviewTask
});

const taskId = (raw: unknown) => {
  const id = z.uuid().safeParse(String(raw));
  if (!id.success) throw new DomainError('not_found', 'Task not found');
  return id.data;
};

/** Tasks: managers/HR assign, interns collect from the open pool, work, submit; reviewers approve or reject. */
export function tasksRouter(db: DB) {
  const r = Router();

  // POST /api/tasks — one task per assignee, or one open-pool task
  r.post('/', requireAuth, requirePerm('task:assign'), asyncHandler(async (req, res) => {
    const body = createBody.parse(req.body);
    const created = await createTasks(db, {
      creatorId: req.user!.id, scope: await getScope(req),
      title: body.title, description: body.description, kind: body.kind, target: body.target,
      dueAt: body.dueAt ? new Date(body.dueAt) : null,
      assigneeIds: body.assigneeIds ?? [], teamId: body.teamId, seasonId: body.seasonId,
    });
    await audit(req, 'task.create', 'task', created[0]!.id, {
      count: created.length, kind: body.kind, title: body.title, target: body.target,
      assigneeIds: created.map((t) => t.assigneeId).filter(Boolean),
    });
    for (const t of created) {
      if (t.assigneeId) {
        await onTaskAssigned(db, { assigneeId: t.assigneeId, actorId: req.user!.id, assigneeRole: await roleOf(db, t.assigneeId), title: t.title });
      }
    }
    res.status(201).json({ tasks: created });
  }));

  // GET /api/tasks — mine=1 | open=1 | reviewing=1 | status kind assigneeId page pageSize
  r.get('/', requireAuth, asyncHandler(async (req, res) => {
    const q = listQuery.parse(req.query);
    res.json(await listTasks(db, {
      actor: req.user!, scope: await getScope(req),
      mine: q.mine, open: q.open, reviewing: q.reviewing,
      status: q.status, kind: q.kind, assigneeId: q.assigneeId, page: q.page, pageSize: q.pageSize,
    }));
  }));

  // GET /api/tasks/:id — task + events
  r.get('/:id', requireAuth, asyncHandler(async (req, res) => {
    res.json(await getTaskDetail(db, taskId(req.params.id), req.user!, await getScope(req)));
  }));

  // POST /api/tasks/:id/claim — open pool -> mine (409 if somebody was faster)
  r.post('/:id/claim', requireAuth, requirePerm('task:work'), asyncHandler(async (req, res) => {
    res.json({ task: await claimTask(db, taskId(req.params.id), req.user!) });
  }));

  // POST /api/tasks/:id/start — claimed | rejected -> in_progress
  r.post('/:id/start', requireAuth, requirePerm('task:work'), asyncHandler(async (req, res) => {
    res.json({ task: await startTask(db, taskId(req.params.id), req.user!, await getScope(req)) });
  }));

  // POST /api/tasks/:id/progress — {delta}, done stays inside 0..target
  r.post('/:id/progress', requireAuth, requirePerm('task:work'), asyncHandler(async (req, res) => {
    const { delta } = progressBody.parse(req.body);
    res.json({ task: await bumpProgress(db, taskId(req.params.id), req.user!, await getScope(req), delta) });
  }));

  // POST /api/tasks/:id/submit — in_progress -> submitted (proof note or upload)
  r.post('/:id/submit', requireAuth, requirePerm('task:work'), asyncHandler(async (req, res) => {
    const body = submitBody.parse(req.body ?? {});
    res.json({ task: await submitTask(db, taskId(req.params.id), req.user!, await getScope(req), body) });
  }));

  // POST /api/tasks/:id/release — back to the open pool
  r.post('/:id/release', requireAuth, requirePerm('task:work'), asyncHandler(async (req, res) => {
    res.json({ task: await releaseTask(db, taskId(req.params.id), req.user!, await getScope(req)) });
  }));

  // POST /api/tasks/:id/review — submitted -> approved | rejected.
  // `task:review` holders, plus creators (e.g. CMO/CRO) who only have `task:assign`: the query checks who may review THIS task.
  r.post('/:id/review', requireAuth, requireAnyPerm('task:review', 'task:assign'), asyncHandler(async (req, res) => {
    const id = taskId(req.params.id);
    const body = reviewBody.parse(req.body);
    const task = await reviewTask(db, id, req.user!, await getScope(req), body);
    await audit(req, 'task.review', 'task', id, { decision: body.decision, assigneeId: task.assigneeId });
    await notifyReviewed(db, task, body.decision);
    res.json({ task });
  }));

  return r;
}

/** The assignee's role picks the portal the notification links to (/intern/tasks, /it/tasks, ...). */
async function roleOf(db: DB, userId: string): Promise<Role> {
  const [u] = await db.select({ role: users.role }).from(users).where(eq(users.id, userId)).limit(1);
  return (u?.role ?? 'intern') as Role;
}

async function notifyReviewed(db: DB, t: Task, decision: 'approve' | 'reject') {
  if (!t.assigneeId) return;
  const a = { assigneeId: t.assigneeId, assigneeRole: await roleOf(db, t.assigneeId), title: t.title };
  if (decision === 'approve') await onTaskApproved(db, a);
  else await onTaskRejected(db, { ...a, note: t.reviewNote });
}
