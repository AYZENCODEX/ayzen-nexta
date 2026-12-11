// S17 — the three automatic daily tasks for marketing interns, and the hooks that fill them from real activity.
import { and, eq, inArray, sql } from 'drizzle-orm';
import { taskEvents, tasks, users } from '../../db/schema';
import type { DB } from '../../db/types';
import { DAILY_MSG_TARGET } from '../../shared/dots';
import { dhakaDay } from '../../shared/time';
import { getSetting } from '../lib/settings';
import { notify } from '../lib/notify';

export type Task = typeof tasks.$inferSelect;
const WORKING: ('claimed' | 'in_progress')[] = ['claimed', 'in_progress'];

export const outreachKey = (day: string) => `daily-outreach:${day}`;
export const engagementKey = (day: string) => `daily-engagement:${day}`;
export const postKey = (day: string) => `daily-post:${day}`;

/** 23:59 on `day` in Dhaka (UTC+6, no daylight saving). */
export const dueOfDay = (day: string) => new Date(`${day}T23:59:00+06:00`);

/** The daily outreach target: setting `daily_msg_target` (a positive whole number), else the built-in 30. */
export async function dailyMsgTarget(db: DB): Promise<number> {
  const v = await getSetting<unknown>(db, 'daily_msg_target', DAILY_MSG_TARGET);
  return typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 100000 ? v : DAILY_MSG_TARGET;
}

/**
 * Give every active marketing intern today's three tasks (status `claimed`, createdBy null).
 * Safe to run any number of times: `ON CONFLICT (assignee_id, auto_key) DO NOTHING`.
 */
export async function createDailyTasks(db: DB, day: string = dhakaDay()): Promise<{ interns: number; created: number }> {
  const interns = await db.select({ id: users.id }).from(users)
    .where(and(eq(users.role, 'intern'), eq(users.pool, 'marketing'), eq(users.isActive, true)));
  if (interns.length === 0) return { interns: 0, created: 0 };

  const target = await dailyMsgTarget(db);
  const dueAt = dueOfDay(day);
  const now = new Date();
  const templates = [
    { title: `Outreach: message ${target} users`, kind: 'outreach' as const, target, autoKey: outreachKey(day) },
    { title: 'Engagement: Twitter engagement on founder/SYLO posts', kind: 'engagement' as const, target: 1, autoKey: engagementKey(day) },
    { title: "Post: today's SYLO post", kind: 'post' as const, target: 1, autoKey: postKey(day) },
  ];
  const rows = interns.flatMap((u) => templates.map((t) => ({
    ...t, description: null, status: 'claimed' as const, createdBy: null, assigneeId: u.id, dueAt, claimedAt: now,
  })));

  return db.transaction(async (tx) => {
    const created = await tx.insert(tasks).values(rows)
      .onConflictDoNothing({ target: [tasks.assigneeId, tasks.autoKey] })
      .returning({ id: tasks.id });
    if (created.length) {
      await tx.insert(taskEvents).values(created.map((t) => ({
        taskId: t.id, actorId: null, fromStatus: null, toStatus: 'claimed' as const, note: 'auto: daily task',
      })));
    }
    return { interns: interns.length, created: created.length };
  });
}

/**
 * One first touch (lead moved out of `assigned`) = +1 on today's outreach task, capped at target.
 * Reaching the target approves the task by the system (note "auto: target reached") and notifies the intern.
 * No task, or one that is not claimed / in_progress, changes nothing.
 */
export async function bumpDailyOutreach(db: DB, internId: string, day: string = dhakaDay()): Promise<Task | null> {
  const result = await db.transaction(async (tx) => {
    const [t] = await tx.select().from(tasks)
      .where(and(eq(tasks.assigneeId, internId), eq(tasks.autoKey, outreachKey(day)), inArray(tasks.status, WORKING)))
      .for('update');
    if (!t) return null;
    const done = Math.min(t.done + 1, t.target);
    if (done < t.target) {
      const [row] = await tx.update(tasks).set({ done }).where(eq(tasks.id, t.id)).returning();
      return { task: row!, approved: false };
    }
    // The state machine has no in_progress -> approved move; this auto task is approved by the system either way.
    const [row] = await tx.update(tasks)
      .set({ done, status: 'approved', reviewedAt: sql`now()`, reviewNote: 'auto: target reached' })
      .where(eq(tasks.id, t.id)).returning();
    await tx.insert(taskEvents).values({
      taskId: t.id, actorId: null, fromStatus: t.status, toStatus: 'approved', note: 'auto: target reached',
    });
    return { task: row!, approved: true };
  });
  if (!result) return null;
  if (result.approved) {
    await notify(db, internId, {
      kind: 'task.approved', title: `Task approved: ${result.task.title}`, body: 'auto: target reached', link: '/intern/tasks',
    });
  }
  return result.task;
}

/**
 * A submitted daily report says engagement / post was done -> that day's task becomes `submitted`
 * (done = target) and waits in the normal review queue for the manager. Already moved tasks are left alone.
 */
export async function markReportTasksSubmitted(
  db: DB, report: { internId: string; day: string; engagementDone: boolean; postDone: boolean },
): Promise<Task[]> {
  const keys = [
    ...(report.engagementDone ? [engagementKey(report.day)] : []),
    ...(report.postDone ? [postKey(report.day)] : []),
  ];
  if (keys.length === 0) return [];
  return db.transaction(async (tx) => {
    const found = await tx.select().from(tasks)
      .where(and(eq(tasks.assigneeId, report.internId), inArray(tasks.autoKey, keys), inArray(tasks.status, WORKING)))
      .for('update');
    const moved: Task[] = [];
    for (const t of found) {
      const [row] = await tx.update(tasks)
        .set({ status: 'submitted', done: t.target, submittedAt: sql`now()`, proofNote: 'Marked done in the daily report' })
        .where(and(eq(tasks.id, t.id), eq(tasks.status, t.status))).returning();
      if (!row) continue;
      await tx.insert(taskEvents).values({
        taskId: t.id, actorId: report.internId, fromStatus: t.status, toStatus: 'submitted', note: 'auto: marked done in the daily report',
      });
      moved.push(row);
    }
    return moved;
  });
}
