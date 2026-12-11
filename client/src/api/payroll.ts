// S20 — typed client for /api/payroll. Plain fetch, no dependency on other client helpers.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

export type RunStatus = 'draft' | 'prepared' | 'approved' | 'paid';
export type Pool = 'marketing' | 'community' | 'support' | 'it';
export interface RunRow { id: string; period: string; status: RunStatus; entries: number; total: string; preparedAt: string | null; approvedAt: string | null; paidAt: string | null }
export interface EntryRow { id: string; userId: string; username: string; pool: Pool | null; role: string; kind: 'base' | 'points' | 'bonus' | 'deduction'; points: number; amount: string; status: 'pending' | 'approved' | 'paid'; note: string | null; paidAt: string | null }
export interface RunDetail {
  run: { id: string; period: string; status: RunStatus; preparedAt: string | null; approvedAt: string | null; paidAt: string | null };
  entries: EntryRow[];
  totals: { total: string; byPool: { pool: Pool | 'none'; users: number; entries: number; total: string }[] };
  permissions?: { prepare: boolean; approve: boolean; pay: boolean };
}

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
async function req<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const res = await fetch(path, {
    method: init?.method ?? (init?.body !== undefined ? 'POST' : 'GET'), credentials: 'include',
    headers: init?.body !== undefined ? { 'content-type': 'application/json' } : undefined,
    body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data?.error?.message ?? res.statusText);
  return data as T;
}

export const tk = (v: string | number) => `Tk ${Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const useRuns = () => useQuery({ queryKey: ['payroll', 'runs'], queryFn: () => req<{ items: RunRow[]; total: number }>('/api/payroll/runs?pageSize=50') });
export const useRun = (id: string | null) =>
  useQuery({ queryKey: ['payroll', 'run', id], enabled: !!id, queryFn: () => req<RunDetail>(`/api/payroll/runs/${id}`) });

function useInvalidating<V, R>(fn: (v: V) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => qc.invalidateQueries({ queryKey: ['payroll'] }) });
}
export const useCreateRun = () => useInvalidating((period: string) => req<RunDetail>('/api/payroll/runs', { body: { period } }));
export const useAddEntry = (runId: string) =>
  useInvalidating((v: { userId: string; kind: 'bonus' | 'deduction' | 'base'; amount: number; note?: string }) => req(`/api/payroll/runs/${runId}/entries`, { body: v }));
export const useUpdateEntry = () => useInvalidating((v: { id: string; amount?: number; note?: string | null }) => req(`/api/payroll/entries/${v.id}`, { method: 'PATCH', body: { amount: v.amount, note: v.note } }));
export const useDeleteEntry = () => useInvalidating((id: string) => req(`/api/payroll/entries/${id}`, { method: 'DELETE' }));
export const useScalePool = (runId: string) =>
  useInvalidating((v: { pool: Pool; budget: number }) => req<{ changed: number; totalBefore: string; totalAfter: string }>(`/api/payroll/runs/${runId}/scale`, { body: v }));
export const useStep = (runId: string) => useInvalidating((name: 'prepare' | 'approve' | 'pay') => req<RunDetail>(`/api/payroll/runs/${runId}/${name}`, { body: {} }));
