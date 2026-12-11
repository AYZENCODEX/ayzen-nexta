// Pure helpers for the task screens (no React, no imports from the app) so they can be unit-tested.
import type { TaskKind, TaskStatus } from '../../../../shared/tasks';

export type Tone = 'gray' | 'green' | 'red' | 'yellow' | 'blue' | 'indigo';

export const STATUS_LABEL: Record<TaskStatus, string> = {
  open: 'Open', claimed: 'Claimed', in_progress: 'In progress', submitted: 'Submitted', approved: 'Approved', rejected: 'Rejected',
};
export function statusTone(s: TaskStatus): Tone {
  if (s === 'approved') return 'green';
  if (s === 'rejected') return 'red';
  if (s === 'submitted') return 'yellow';
  if (s === 'in_progress') return 'indigo';
  if (s === 'claimed') return 'blue';
  return 'gray';
}
export const KIND_LABEL: Record<TaskKind, string> = {
  outreach: 'Outreach', engagement: 'Engagement', post: 'Post', campaign: 'Campaign', custom: 'Custom',
};

type Dated = { status: TaskStatus; dueAt: string | null };
/** Past its due time and still on the intern's plate (submitted / approved tasks are never overdue). */
const OVERDUE_FROM: readonly TaskStatus[] = ['open', 'claimed', 'in_progress', 'rejected'];
export const isOverdue = (t: Dated, now: number = Date.now()): boolean =>
  !!t.dueAt && OVERDUE_FROM.includes(t.status) && new Date(t.dueAt).getTime() < now;

export const percent = (done: number, target: number) => (target > 0 ? Math.min(100, Math.max(0, Math.round((done / target) * 100))) : 0);

export const fmtDue = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'No due date';

/** 'YYYY-MM' of an instant in Asia/Dhaka (same rule as shared/time.dhakaMonth, kept local so this file stays import-free). */
export const dhakaMonthOf = (iso: string | Date): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka', year: 'numeric', month: '2-digit' }).format(new Date(iso)).slice(0, 7);

type Counted = { status: TaskStatus; createdAt: string };
/** "Task progress 7/10": approved ÷ all tasks created in this Dhaka month. */
export function monthProgress(tasks: Counted[], month: string): { approved: number; total: number } {
  const inMonth = tasks.filter((t) => dhakaMonthOf(t.createdAt) === month);
  return { approved: inMonth.filter((t) => t.status === 'approved').length, total: inMonth.length };
}

type Summable = Dated & Counted & { assigneeId: string | null; assigneeUsername: string | null };
export type InternSummary = {
  internId: string; username: string; approved: number; total: number; pct: number; overdue: number; submitted: number;
};
/** Per intern: approved share of this month's tasks, and every overdue task (any month). Open-pool tasks are skipped. */
export function summarizeByIntern(tasks: Summable[], month: string, now: number = Date.now()): InternSummary[] {
  const map = new Map<string, InternSummary>();
  for (const t of tasks) {
    if (!t.assigneeId) continue;
    const row = map.get(t.assigneeId) ?? {
      internId: t.assigneeId, username: t.assigneeUsername ?? t.assigneeId, approved: 0, total: 0, pct: 0, overdue: 0, submitted: 0,
    };
    if (dhakaMonthOf(t.createdAt) === month) {
      row.total++;
      if (t.status === 'approved') row.approved++;
    }
    if (t.status === 'submitted') row.submitted++;
    if (isOverdue(t, now)) row.overdue++;
    map.set(t.assigneeId, row);
  }
  return [...map.values()]
    .map((r) => ({ ...r, pct: r.total ? Math.round((r.approved / r.total) * 100) : 0 }))
    .sort((a, b) => b.overdue - a.overdue || a.username.localeCompare(b.username));
}

/** Board column for an intern's own task. A rejected task needs rework, so it sits with "In progress". */
export type BoardColumn = 'claimed' | 'in_progress' | 'submitted' | 'done';
export const COLUMNS: { key: BoardColumn; label: string }[] = [
  { key: 'claimed', label: 'Claimed' }, { key: 'in_progress', label: 'In progress' },
  { key: 'submitted', label: 'Submitted' }, { key: 'done', label: 'Done' },
];
export function columnOf(s: TaskStatus): BoardColumn | null {
  if (s === 'claimed') return 'claimed';
  if (s === 'in_progress' || s === 'rejected') return 'in_progress';
  if (s === 'submitted') return 'submitted';
  if (s === 'approved') return 'done';
  return null; // open: never on a personal board
}
