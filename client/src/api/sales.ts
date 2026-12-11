// S18 — typed client for /api/me/sales and /api/sales. Uses plain fetch so it does not depend on other client helpers.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

export type SalePlan = '1m' | '6m';
export type SaleStatus = 'pending' | 'verified' | 'rejected';
export const PLAN_LABEL: Record<SalePlan, string> = { '1m': '1 month', '6m': '6 months' };
export const PLAN_POINTS: Record<SalePlan, number> = { '1m': 1, '6m': 3 }; // display only; the server decides the points

export interface Sale {
  id: string; internId: string; internUsername: string; leadId: string; leadUsername: string | null; leadPhone: string | null;
  plan: SalePlan; points: number; status: SaleStatus; note: string | null;
  verifiedBy: string | null; verifiedAt: string | null; createdAt: string;
}
export interface Page<T> { items: T[]; total: number; page: number; pageSize: number }
export interface MySalesSummary { month: string; pending: number; verified: number; rejected: number; points: number; unlogged: number }
export interface UnloggedLead { leadId: string; username: string | null; phone: string | null }
export interface OverviewRow {
  internId: string; username: string; windowSales: number; monthSales: number; pending: number; verified: number; points: number;
  expectedMonth: number; flagWindow: boolean; flagMonth: boolean;
}
export interface SalesOverview { month: string; targets: { msgsPerDay: number; daysPerSale: number; salesPerMonth: number }; interns: OverviewRow[] }

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}
async function req<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const res = await fetch(path, {
    method: init?.method ?? (init?.body !== undefined ? 'POST' : 'GET'),
    credentials: 'include',
    headers: init?.body !== undefined ? { 'content-type': 'application/json' } : undefined,
    body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data?.error?.code ?? 'error', data?.error?.message ?? res.statusText);
  return data as T;
}

const KEY = { mine: ['sales', 'mine'], summary: ['sales', 'summary'], unlogged: ['sales', 'unlogged'], queue: ['sales', 'queue'], overview: ['sales', 'overview'] };

export const useMySalesSummary = () => useQuery({ queryKey: KEY.summary, queryFn: () => req<MySalesSummary>('/api/me/sales/summary') });
export const useMySales = (status?: SaleStatus) =>
  useQuery({ queryKey: [...KEY.mine, status ?? 'all'], queryFn: () => req<Page<Sale>>(`/api/me/sales?pageSize=50${status ? `&status=${status}` : ''}`) });
export const useUnloggedSales = () => useQuery({ queryKey: KEY.unlogged, queryFn: () => req<{ items: UnloggedLead[] }>('/api/me/sales/unlogged') });
export const useSalesQueue = (status: SaleStatus = 'pending') =>
  useQuery({ queryKey: [...KEY.queue, status], queryFn: () => req<Page<Sale>>(`/api/sales?status=${status}&pageSize=50`) });
export const useSalesOverview = () => useQuery({ queryKey: KEY.overview, queryFn: () => req<SalesOverview>('/api/sales/overview') });

export function useLogSale() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { leadId: string; plan: SalePlan; note?: string }) => req<Sale>('/api/me/sales', { body: v }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['sales'] }),
  });
}
export function useVerifySale() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: string; decision: 'verified' | 'rejected'; note?: string }) =>
      req<Sale>(`/api/sales/${v.id}/verify`, { body: { decision: v.decision, ...(v.note ? { note: v.note } : {}) } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['sales'] }),
  });
}
