// S25 — typed client for /api/notifications. The count is polled every 30 s (TanStack `refetchInterval`).
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { send } from './_send';

export interface Notification { id: string; kind: string; title: string; body: string | null; link: string | null; readAt: string | null; createdAt: string }
export interface NotificationPage { items: Notification[]; total: number; page: number; pageSize: number }
export const POLL_MS = 30_000;

export const useUnreadCount = () =>
  useQuery({ queryKey: ['notifications', 'count'], queryFn: () => send<{ unread: number }>('/api/notifications/count'), refetchInterval: POLL_MS, select: (d) => d.unread });
export const useNotifications = (o: { unread?: boolean; page?: number; pageSize?: number; enabled?: boolean } = {}) =>
  useQuery({
    queryKey: ['notifications', 'list', o.unread ?? false, o.page ?? 1, o.pageSize ?? 20],
    queryFn: () => send<NotificationPage>(`/api/notifications?pageSize=${o.pageSize ?? 20}&page=${o.page ?? 1}${o.unread ? '&unread=true' : ''}`),
    enabled: o.enabled ?? true, refetchInterval: POLL_MS,
  });

export function useMarkRead() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (id: string) => send<void>(`/api/notifications/${id}/read`, 'POST'), onSettled: () => qc.invalidateQueries({ queryKey: ['notifications'] }) });
}
export function useMarkAllRead() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: () => send<void>('/api/notifications/read-all', 'POST'), onSettled: () => qc.invalidateQueries({ queryKey: ['notifications'] }) });
}
