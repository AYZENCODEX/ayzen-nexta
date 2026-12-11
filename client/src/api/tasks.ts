// S16 — typed client for /api/tasks (S15 endpoints). All task fetching lives here.
import { useQuery } from '@tanstack/react-query';
import type { TaskKind, TaskStatus } from '../../../shared/tasks';
import { api, qs, type Paged, type UserRow } from '../api';

export type Task = {
  id: string; title: string; description: string | null; kind: TaskKind; status: TaskStatus;
  createdBy: string | null; assigneeId: string | null; teamId: string | null; seasonId: string | null;
  target: number; done: number; dueAt: string | null; claimedAt: string | null; submittedAt: string | null;
  proofUploadId: string | null; proofNote: string | null;
  reviewedBy: string | null; reviewedAt: string | null; reviewNote: string | null;
  autoKey: string | null; createdAt: string;
  assigneeUsername: string | null; createdByUsername: string | null;
};
export type TaskEvent = {
  id: string; taskId: string; actorId: string | null; actorUsername: string | null;
  fromStatus: TaskStatus | null; toStatus: TaskStatus; note: string | null; createdAt: string;
};
export type TaskDetail = { task: Task; events: TaskEvent[] };

export type TaskListParams = {
  mine?: boolean; open?: boolean; reviewing?: boolean;
  status?: TaskStatus | ''; kind?: TaskKind | ''; assigneeId?: string; page?: number; pageSize?: number;
};
const flag = (v?: boolean) => (v ? 1 : undefined);
const listPath = (p: TaskListParams) =>
  `/tasks${qs({ mine: flag(p.mine), open: flag(p.open), reviewing: flag(p.reviewing), status: p.status, kind: p.kind, assigneeId: p.assigneeId, page: p.page, pageSize: p.pageSize })}`;

export const listTasks = (p: TaskListParams) => api<Paged<Task>>(listPath(p));

/** Every page of a list (100 per page, at most 20 pages), for boards and summaries that need all rows. */
export async function listAllTasks(p: Omit<TaskListParams, 'page' | 'pageSize'>): Promise<Task[]> {
  const out: Task[] = [];
  for (let page = 1; page <= 20; page++) {
    const r = await listTasks({ ...p, page, pageSize: 100 });
    out.push(...r.items);
    if (out.length >= r.total || r.items.length === 0) break;
  }
  return out;
}

export type CreateTaskBody = {
  title: string; description?: string; kind: TaskKind; target: number; dueAt?: string;
  assigneeIds?: string[]; teamId?: string;
};
export const createTasksRequest = (body: CreateTaskBody) => api<{ tasks: Task[] }>('/tasks', { body });
export const claimTaskRequest = (id: string) => api<{ task: Task }>(`/tasks/${id}/claim`, { method: 'POST' });
export const startTaskRequest = (id: string) => api<{ task: Task }>(`/tasks/${id}/start`, { method: 'POST' });
export const progressTaskRequest = (id: string, delta: number) => api<{ task: Task }>(`/tasks/${id}/progress`, { body: { delta } });
export const submitTaskRequest = (id: string, body: { proofNote?: string; proofUploadId?: string }) =>
  api<{ task: Task }>(`/tasks/${id}/submit`, { body });
export const releaseTaskRequest = (id: string) => api<{ task: Task }>(`/tasks/${id}/release`, { method: 'POST' });
export const reviewTaskRequest = (id: string, body: { decision: 'approve' | 'reject'; note?: string }) =>
  api<{ task: Task }>(`/tasks/${id}/review`, { body });

export const useTaskDetail = (id: string | null) =>
  useQuery({ queryKey: ['tasks', 'detail', id], queryFn: () => api<TaskDetail>(`/tasks/${id}`), enabled: !!id });

/** Active interns the caller can assign to (the users API is already scoped). */
export const useAssignableInterns = (role: 'intern' | 'it_intern', enabled = true) =>
  useQuery({
    queryKey: ['users', 'assignable', role],
    queryFn: () => api<Paged<UserRow>>(`/users${qs({ role, active: true, pageSize: 100 })}`),
    enabled,
  });
