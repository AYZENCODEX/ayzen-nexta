// S23 — typed client for /api/analytics/*, /api/settings and /api/salary/rules. Plain fetch + TanStack Query.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

export type FunnelStage = 'messaged' | 'replied' | 'interested' | 'convinced' | 'sold';
export interface FunnelStep { stage: FunnelStage; reached: number; pctOfPrev: number | null; pctOfFirst: number | null }
export interface Funnel { from: string; to: string; stages: FunnelStep[] }
export interface LeaderRow {
  rank: number; internId: string; username: string; managerUsername: string | null; teamName: string | null; isActive: boolean;
  dotSum: number; messages: number; sales: number; points: number;
}
export interface Revenue {
  month: string; sales: { '1m': number; '6m': number }; users: number; revenueUsd: number; revenueAtDiscountUsd: number; arpuUsd: number;
  target: { mrrUsd: number; arpuUsd: number; monthlyUsersTarget: number };
  progress: { revenuePct: number | null; usersPct: number | null; arpuPct: number | null };
}
export interface SettingItem {
  key: string; group: 'general' | 'targets' | 'prices'; label: string; hint: string;
  value: unknown; default: unknown; isDefault: boolean; updatedAt: string | null; updatedBy: string | null;
}
export interface SettingsResponse { canEdit: boolean; items: SettingItem[] }

export async function api<T>(path: string, method: 'GET' | 'PUT' | 'POST' = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method, credentials: 'include',
    headers: body !== undefined ? { 'content-type': 'application/json' } : undefined, body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error?.message ?? res.statusText);
  return data as T;
}
export const qs = (o: Record<string, string | undefined>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v) p.set(k, v);
  const s = p.toString();
  return s ? `?${s}` : '';
};

export const useFunnel = (f: { from?: string; to?: string; teamId?: string }) =>
  useQuery({ queryKey: ['analytics', 'funnel', f], queryFn: () => api<Funnel>(`/api/analytics/funnel${qs(f)}`) });
export const useLeaderboard = (f: { from?: string; to?: string; teamId?: string }) =>
  useQuery({ queryKey: ['analytics', 'leaderboard', f], queryFn: () => api<{ from: string; to: string; rows: LeaderRow[] }>(`/api/analytics/leaderboard${qs(f)}`) });
export const useRevenue = (month?: string) =>
  useQuery({ queryKey: ['analytics', 'revenue', month ?? 'current'], queryFn: () => api<Revenue>(`/api/analytics/revenue${qs({ month })}`) });

export const useSettings = () => useQuery({ queryKey: ['settings'], queryFn: () => api<SettingsResponse>('/api/settings') });
export function useSaveSetting() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ key, value }: { key: string; value: unknown }) => api<SettingItem>(`/api/settings/${encodeURIComponent(key)}`, 'PUT', { value }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['settings'] }); qc.invalidateQueries({ queryKey: ['analytics'] }); },
  });
}

// ---- salary rules (S19 API: GET /api/salary/rules, PUT /api/salary/rules/:pool) ----
export interface SalaryRuleBody { targetPoints: number; pointValue: number; baseAmount: number; poolBudget?: number }
export const useSalaryRules = () => useQuery({ queryKey: ['salary', 'rules'], queryFn: () => api<unknown>('/api/salary/rules') });
export function useSaveSalaryRule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ pool, rule }: { pool: string; rule: SalaryRuleBody }) => api<unknown>(`/api/salary/rules/${encodeURIComponent(pool)}`, 'PUT', rule),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['salary'] }),
  });
}
