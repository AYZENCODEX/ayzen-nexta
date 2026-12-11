// S24 — typed client for /api/seasons, /api/me/season. TanStack Query.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { send } from './_send';

export interface Season { id: string; name: string; startsOn: string | null; endsOn: string | null; strategyNote: string | null; isActive: boolean; createdAt: string; memberCount: number }
export interface SeasonInput { name: string; startsOn: string | null; endsOn: string | null; strategyNote: string | null; isActive: boolean }
export interface BoardTotals { interns: number; msgs: number; dotSum: number; points: number }
export interface BoardGroup { manager: { id: string; username: string } | null; interns: { id: string; username: string; msgs: number; dotSum: number; points: number }[]; totals: BoardTotals }
export interface MemberCandidate { id: string; username: string; managerUsername: string | null; seasonId: string | null; seasonName: string | null; inSeason: boolean }
export interface MySeason { id: string; name: string; startsOn: string | null; endsOn: string | null; strategyNote: string | null }

export const useSeasons = () => useQuery({ queryKey: ['seasons'], queryFn: () => send<Season[]>('/api/seasons') });
export const useSeasonBoard = (id: string | undefined) =>
  useQuery({ queryKey: ['seasons', id, 'board'], queryFn: () => send<BoardGroup[]>(`/api/seasons/${id}/board`), enabled: !!id });
export const useMemberCandidates = (id: string | undefined) =>
  useQuery({ queryKey: ['seasons', id, 'members'], queryFn: () => send<MemberCandidate[]>(`/api/seasons/${id}/members`), enabled: !!id, staleTime: 0 });
export const useMySeason = () => useQuery({ queryKey: ['me', 'season'], queryFn: () => send<MySeason | null>('/api/me/season'), staleTime: 60_000 });

export function useSaveSeason() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id?: string; input: Partial<SeasonInput> }) =>
      id ? send<Season>(`/api/seasons/${id}`, 'PATCH', input) : send<Season>('/api/seasons', 'POST', input),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['seasons'] }); qc.invalidateQueries({ queryKey: ['me', 'season'] }); },
  });
}
export function useSaveMembers(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (b: { add: string[]; remove: string[] }) => send<{ added: number; removed: number }>(`/api/seasons/${id}/members`, 'PATCH', { ...(b.add.length ? { add: b.add } : {}), ...(b.remove.length ? { remove: b.remove } : {}) }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['seasons'] }); qc.invalidateQueries({ queryKey: ['me', 'season'] }); },
  });
}
