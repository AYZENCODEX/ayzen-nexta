// S27 — typed client for /api/pow.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { send } from './_send';

export type PowStatus = 'logged' | 'reviewed' | 'rejected';
export interface PowRow {
  id: string; userId: string; username: string; role: string; day: string; kind: string; title: string; detail: string | null;
  units: number; proofUploadId: string | null; status: PowStatus; reviewedBy: string | null; reviewNote: string | null; createdAt: string;
}
export interface PowList { items: PowRow[]; total: number; page: number; pageSize: number }
export interface PowSummaryRow { userId: string; username: string; role: string; kind: string; units: number; entries: number }
export interface PowVarianceRow { userId: string; username: string; role: string; kind: string; expected: number; actual: number; met: boolean }

export const usePowList = (q: { userId?: string; from?: string; to?: string; status?: PowStatus | ''; page?: number; pageSize?: number }, enabled = true) => {
  const p = new URLSearchParams();
  if (q.userId) p.set('userId', q.userId);
  if (q.from) p.set('from', q.from);
  if (q.to) p.set('to', q.to);
  if (q.status) p.set('status', q.status);
  p.set('page', String(q.page ?? 1));
  p.set('pageSize', String(q.pageSize ?? 20));
  return useQuery({ queryKey: ['pow', 'list', p.toString()], queryFn: () => send<PowList>(`/api/pow?${p}`), enabled });
};
export const usePowSummary = (from: string, to: string) =>
  useQuery({ queryKey: ['pow', 'summary', from, to], queryFn: () => send<{ from: string; to: string; rows: PowSummaryRow[] }>(`/api/pow/summary?from=${from}&to=${to}`) });
export const usePowVariance = (day: string) =>
  useQuery({ queryKey: ['pow', 'variance', day], queryFn: () => send<{ from: string; to: string; items: PowVarianceRow[] }>(`/api/pow/variance?day=${day}&all=1`) });

function useChange<V, R>(fn: (v: V) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => { qc.invalidateQueries({ queryKey: ['pow'] }); qc.invalidateQueries({ queryKey: ['notifications'] }); } });
}
export const useLogPow = () =>
  useChange((b: { day?: string; kind: string; title: string; detail?: string; units?: number; proofUploadId?: string }) => send<PowRow>('/api/pow', 'POST', b));
export const useReviewPow = () =>
  useChange((v: { id: string; decision: 'reviewed' | 'rejected'; note?: string }) => send<PowRow>(`/api/pow/${v.id}/review`, 'POST', { decision: v.decision, ...(v.note ? { note: v.note } : {}) }));
