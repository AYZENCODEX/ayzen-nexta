// S30 — typed client for /api/people/:id/alert|fire and /api/votes.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { send } from './_send';
import type { VoteChoice, VoteStatus } from '../../../shared/votes';

export interface VoteItem {
  id: string; status: VoteStatus; reason: string; closesAt: string | null; createdAt: string;
  subjectUserId: string; subjectUsername: string; subjectRole: string; startedBy: string; startedByUsername: string; ceoApprovedBy: string | null;
  ballots: number; myBallot: VoteChoice | null;
}
export interface VoteMe { canCreate: boolean; canApprove: boolean; canClose: boolean; weight: number }
export interface VoteList { items: VoteItem[]; total: number; page: number; pageSize: number; me: VoteMe }
export interface VoteDetail extends Omit<VoteItem, 'ballots'> {
  tally: { fire: number; keep: number; ballots: number } | null;
  ballots: { username: string; choice: VoteChoice; weight: string; createdAt: string }[] | null;
}
export interface WeightRow { userId: string; username: string; role: string; isActive: boolean; weight: number }
export interface Candidate { id: string; username: string; role: string }

const refresh = (qc: ReturnType<typeof useQueryClient>) => { qc.invalidateQueries({ queryKey: ['votes'] }); qc.invalidateQueries({ queryKey: ['notifications'] }); };

export const useVotes = () => useQuery({ queryKey: ['votes', 'list'], queryFn: () => send<VoteList>('/api/votes?pageSize=50'), refetchInterval: 60_000 });
export const useVote = (id: string | null) => useQuery({ queryKey: ['votes', 'one', id], queryFn: () => send<VoteDetail>(`/api/votes/${id}`), enabled: !!id });
export const useWeights = (enabled: boolean) => useQuery({ queryKey: ['votes', 'weights'], queryFn: () => send<{ items: WeightRow[] }>('/api/votes/weights'), enabled });
export const useCandidates = (enabled: boolean) => useQuery({ queryKey: ['votes', 'candidates'], queryFn: () => send<{ items: Candidate[] }>('/api/votes/candidates'), enabled });

export function useVoteActions() {
  const qc = useQueryClient();
  const opts = { onSuccess: () => refresh(qc) };
  return {
    create: useMutation({ mutationFn: (b: { subjectUserId: string; reason: string }) => send<{ id: string; status: string }>('/api/votes', 'POST', b), ...opts }),
    approve: useMutation({ mutationFn: (v: { id: string; durationHours: number }) => send(`/api/votes/${v.id}/ceo-approve`, 'POST', { durationHours: v.durationHours }), ...opts }),
    ballot: useMutation({ mutationFn: (v: { id: string; choice: VoteChoice }) => send(`/api/votes/${v.id}/ballot`, 'POST', { choice: v.choice }), ...opts }),
    close: useMutation({ mutationFn: (id: string) => send(`/api/votes/${id}/close`, 'POST', {}), ...opts }),
    saveWeights: useMutation({ mutationFn: (weights: { username: string; weight: number }[]) => send<{ items: WeightRow[] }>('/api/votes/weights', 'PUT', { weights }), ...opts }),
  };
}

export const useAlertPerson = () => useMutation({ mutationFn: (v: { id: string; message: string }) => send<{ userId: string; username: string }>(`/api/people/${v.id}/alert`, 'POST', { message: v.message }) });
export function useFirePerson() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: string; reason: string }) => send<{ username: string; leadsReleased: number; tasksReleased: number }>(`/api/people/${v.id}/fire`, 'POST', { reason: v.reason }),
    onSuccess: () => { qc.invalidateQueries(); }, // people lists, POW variance, dashboards all change
  });
}
