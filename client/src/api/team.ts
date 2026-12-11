// S29 — typed client for /api/dashboard/cm, /cm/health, /it, /it/tasks.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { send } from './_send';
import type { ReportStatus } from './dashboard';
import type { PowSummaryRow } from './pow';
import type { ItTemplateId } from '../../../shared/community';

export interface HealthReportRow {
  approvalId: string; status: 'pending' | 'approved' | 'rejected' | 'cancelled'; createdAt: string; powId: string | null; day: string | null;
  decisionNote: string | null; sentiment?: number; badReviews?: number; notes?: string;
}
export interface CmDashboard {
  day: string;
  postsToday: { done: number; expected: number };
  teamTasks: { byStatus: Record<string, number>; engagementToday: { total: number; submitted: number; approved: number } };
  csInterns: { id: string; username: string; pool: string | null; tasksOpen: number; tasksSubmitted: number; reportStatus: ReportStatus }[];
  healthReports: HealthReportRow[];
  badReviewReports: HealthReportRow[];
  approvals: Record<string, number>;
}
export interface ItDashboard {
  day: string;
  interns: { id: string; username: string; tasksOpen: number; tasksSubmitted: number; reportStatus: ReportStatus }[];
  reviewQueue: { tasks: { id: string; title: string; kind: string; assignee: string; submittedAt: string | null }[]; reports: { id: string; day: string; internUsername: string }[] };
  pow: { from: string; to: string; items: PowSummaryRow[] };
}

export const useCmDashboard = () => useQuery({ queryKey: ['team', 'cm'], queryFn: () => send<CmDashboard>('/api/dashboard/cm'), refetchInterval: 60_000 });
export const useItDashboard = () => useQuery({ queryKey: ['team', 'it'], queryFn: () => send<ItDashboard>('/api/dashboard/it'), refetchInterval: 60_000 });
export const useHealthReports = () => useQuery({ queryKey: ['team', 'health'], queryFn: () => send<{ items: HealthReportRow[] }>('/api/dashboard/cm/health') });

export function useFileHealth() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (b: { sentiment: number; badReviews: number; notes?: string }) => send<{ powId: string; approvalId: string; status: string }>('/api/dashboard/cm/health', 'POST', b),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['team'] }); qc.invalidateQueries({ queryKey: ['pow'] }); qc.invalidateQueries({ queryKey: ['notifications'] }); },
  });
}
export function useCreateFromTemplate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (template: ItTemplateId) => send<{ template: string; created: number; skipped: number }>('/api/dashboard/it/tasks', 'POST', { template }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['team'] }),
  });
}
