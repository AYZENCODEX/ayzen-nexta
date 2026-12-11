// S19 — typed client for /api/me/salary and /api/salary. Plain fetch, no dependency on other client helpers.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

export type Pool = 'marketing' | 'community' | 'support' | 'it';
export interface Rule { pool: Pool | null; targetPoints: number; pointValue: string; baseAmount: string; poolBudget: string | null }
export interface SalaryResult { points: number; targetPoints: number; requirementMet: boolean; progressPct: number; base: number; pointsPay: number; total: number }
export interface HistoryRow { id: string; period: string; kind: 'base' | 'points' | 'bonus' | 'deduction'; points: number; amount: string; status: 'pending' | 'approved' | 'paid'; note: string | null; paidAt: string | null }
export interface MySalary { period: string; rule: Rule; points: number; result: SalaryResult; history: HistoryRow[] }
export interface RuleItem { pool: 'default' | Pool; isOverride: boolean; rule: Rule }
export interface RuleInput { targetPoints: number; pointValue: number; baseAmount: number; poolBudget: number | null }

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
async function req<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const res = await fetch(path, {
    method: init?.method ?? 'GET', credentials: 'include',
    headers: init?.body !== undefined ? { 'content-type': 'application/json' } : undefined,
    body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data?.error?.message ?? res.statusText);
  return data as T;
}

export const useMySalary = (period?: string) =>
  useQuery({ queryKey: ['salary', 'me', period ?? 'current'], queryFn: () => req<MySalary>(`/api/me/salary${period ? `?period=${period}` : ''}`) });
export const useSalaryRules = () => useQuery({ queryKey: ['salary', 'rules'], queryFn: () => req<{ items: RuleItem[] }>('/api/salary/rules') });
export function useSaveRule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { pool: 'default' | Pool; rule: RuleInput }) => req(`/api/salary/rules/${v.pool}`, { method: 'PUT', body: v.rule }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['salary'] }),
  });
}

export const tk = (v: string | number) => `Tk ${Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
