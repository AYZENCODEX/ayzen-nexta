// S22 — typed client for /api/hr/*, /api/green-cases, /api/case-reviews. Plain fetch.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

export type HealthFlag = 'missing_reports' | 'no_activity' | 'negative_dot';
export interface HealthRow {
  internId: string; username: string; managerId: string | null; managerUsername: string | null;
  missingReports7d: number; expectedReports7d: number; submittedReports7d: number;
  noActivityDays: number; dotWeek: number; msgs7d: number; sold7d: number; flags: HealthFlag[];
}
export interface Overview {
  compliance: { expected: number; submitted: number; pct: number };
  managers: { managerId: string | null; username: string; interns: number; msgs7d: number; sold7d: number; dotWeek: number; compliancePct: number; flagged: number }[];
}
export interface RedDots {
  byReason: { reason: string; count: number }[];
  byIntern: { internId: string; username: string; count: number }[];
  items: { id: string; leadId: string; internId: string; username: string; managerUsername: string | null; toStatus: string; reason: string; createdAt: string; leadPhone: string | null; leadUsername: string | null }[];
  total: number;
}
export interface GreenCase {
  lead: { id: string; phone: string | null; username: string | null }; intern: { id: string; username: string };
  firstMessageAt: string | null; soldAt: string; daysToSell: number; messageCount: number;
  timeline: { at: string; from: string | null; to: string; note: string | null; dotDelta: number }[];
}
export interface CaseReview {
  id: string; kind: 'red' | 'green'; reviewer: string; intern: string | null; leadId: string | null;
  periodFrom: string | null; periodTo: string | null; summary: string; details: Record<string, unknown>; createdAt: string;
}
export type NewReview =
  | { kind: 'red'; periodFrom: string; periodTo: string; internId?: string; summary: string; details: { cause: string; action: string } }
  | { kind: 'green'; leadId: string; summary: string; details: { approach: string; messagesSent: number | string; whatTheyBought: string } };

async function req<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method: body !== undefined ? 'POST' : 'GET', credentials: 'include',
    headers: body !== undefined ? { 'content-type': 'application/json' } : undefined, body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error?.message ?? res.statusText);
  return data as T;
}
const qs = (o: Record<string, string | undefined>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v) p.set(k, v);
  const s = p.toString();
  return s ? `?${s}` : '';
};

export const usePeopleHealth = () => useQuery({ queryKey: ['cases', 'health'], queryFn: () => req<HealthRow[]>('/api/hr/people-health'), refetchOnWindowFocus: true });
export const useOverview = () => useQuery({ queryKey: ['cases', 'overview'], queryFn: () => req<Overview>('/api/hr/overview'), refetchOnWindowFocus: true });
export const useRedDots = (f: { from?: string; to?: string; managerId?: string; internId?: string }) =>
  useQuery({ queryKey: ['cases', 'red', f], queryFn: () => req<RedDots>(`/api/hr/red-dots${qs(f)}`) });
export const useGreenCases = (f: { from?: string; to?: string }) =>
  useQuery({ queryKey: ['cases', 'green', f], queryFn: () => req<GreenCase[]>(`/api/green-cases${qs(f)}`) });
export const useCaseReviews = (kind: 'red' | 'green') =>
  useQuery({ queryKey: ['cases', 'reviews', kind], queryFn: () => req<{ items: CaseReview[]; total: number }>(`/api/case-reviews${qs({ kind, pageSize: '50' })}`) });
export function useCreateReview() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (b: NewReview) => req<{ id: string }>('/api/case-reviews', b), onSuccess: () => qc.invalidateQueries({ queryKey: ['cases', 'reviews'] }) });
}
