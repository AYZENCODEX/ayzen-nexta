// S26 — typed client for /api/approvals.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { send } from './_send';

export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';
export type ApprovalScope = 'mine' | 'inbox' | 'all';
export interface ApprovalRow { id: string; kind: string; title: string; status: ApprovalStatus; currentStep: number; totalSteps: number; currentRole: string | null; requesterId: string; requesterUsername: string; createdAt: string }
export interface ApprovalStep { id: string; stepNo: number; role: string; decision: 'approved' | 'rejected' | null; decidedBy: string | null; note: string | null; decidedAt: string | null }
export interface ApprovalFull {
  id: string; kind: string; title: string; body: string | null; payload: Record<string, unknown>; status: ApprovalStatus; currentStep: number; createdAt: string;
  requesterId: string; requester: { id: string; username: string; role: string }; steps: ApprovalStep[];
}
export const useApprovals = (scope: ApprovalScope, page = 1) =>
  useQuery({ queryKey: ['approvals', 'list', scope, page], queryFn: () => send<{ items: ApprovalRow[]; total: number; page: number; pageSize: number }>(`/api/approvals?scope=${scope}&page=${page}`) });
export const useApproval = (id: string | null) => useQuery({ queryKey: ['approvals', 'one', id], queryFn: () => send<ApprovalFull>(`/api/approvals/${id}`), enabled: !!id });
export const useMeRole = () => useQuery({ queryKey: ['me', 'role'], queryFn: () => send<{ user: { id: string; role: string } }>('/api/auth/me'), staleTime: 300_000, select: (d) => d.user });

function useChange<V>(fn: (v: V) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => { qc.invalidateQueries({ queryKey: ['approvals'] }); qc.invalidateQueries({ queryKey: ['notifications'] }); } });
}
export const useCreateApproval = () => useChange((b: { kind: string; title: string; body?: string; payload?: Record<string, unknown> }) => send<ApprovalFull>('/api/approvals', 'POST', b));
export const useDecide = (id: string) => useChange((b: { decision: 'approved' | 'rejected'; note?: string }) => send<ApprovalFull>(`/api/approvals/${id}/decide`, 'POST', b));
export const useCancelApproval = (id: string) => useChange(() => send<ApprovalFull>(`/api/approvals/${id}/cancel`, 'POST'));
