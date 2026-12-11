// S28 — typed client for GET /api/dashboard/admin.
import { useQuery } from '@tanstack/react-query';
import { send } from './_send';
import type { BlockId } from '../../../shared/dashboardBlocks';

export interface DashboardBlock { id: BlockId; title: string; link: string | null; data: any; error?: string }
export const useAdminDashboard = () =>
  useQuery({ queryKey: ['dashboard', 'admin'], queryFn: () => send<{ role: string; blocks: DashboardBlock[] }>('/api/dashboard/admin'), refetchInterval: 60_000 });
