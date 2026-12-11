// S21 — typed client for /api/dashboard. Plain fetch, no dependency on other client helpers.
import { useQuery } from '@tanstack/react-query';

export type ReportStatus = 'none' | 'draft' | 'submitted' | 'returned' | 'manager_approved' | 'hr_reviewed';
export type Flag = 'below_msgs' | 'no_sale_3d' | 'no_report';

export interface InternDashboard {
  day: string;
  today: { msgs: number; target: number };
  dot: { today: number; total: number; week: { day: string; delta: number }[] };
  pipeline: Record<string, number>;
  tasks: { open: number; inProgress: number; dueToday: number };
  reportToday: { status: ReportStatus };
  salary: { points: number; target: number; progressPct: number };
  chain: { id: string; username: string; role: string; depth: number }[];
}
export interface ManagerInternRow {
  id: string; username: string; msgsToday: number; target: number; reportStatus: ReportStatus;
  dotWeek: number; sales3d: number; salesMonth: number; flags: Flag[];
}
export interface ManagerDashboard {
  day: string;
  targets: { msgsPerDay: number; daysPerSale: number; salesPerMonth: number };
  interns: ManagerInternRow[];
  pool: { unassigned: number; assignedUnworked: number };
  pending: { reports: number; sales: number; tasks: number };
}

async function get<T>(path: string): Promise<T> {
  const res = await fetch(path, { credentials: 'include' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error?.message ?? res.statusText);
  return data as T;
}

// Refresh when the tab regains focus and once a minute: the numbers move while people work.
const live = { refetchInterval: 60_000, refetchOnWindowFocus: true } as const;
export const useInternDashboard = () => useQuery({ queryKey: ['dashboard', 'intern'], queryFn: () => get<InternDashboard>('/api/dashboard/intern'), ...live });
export const useManagerDashboard = () => useQuery({ queryKey: ['dashboard', 'manager'], queryFn: () => get<ManagerDashboard>('/api/dashboard/manager'), ...live });
