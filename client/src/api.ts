import { QueryClient, useQuery } from '@tanstack/react-query';
import type { LeadStatus } from '../../shared/dots';
import type { Completeness } from '../../shared/profile';
import type { Pool, Portal, Role } from '../../shared/roles';

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) {
    super(message);
  }
}

export const queryClient = new QueryClient({
  defaultOptions: { queries: { refetchOnWindowFocus: false, retry: false } },
});

export const ME_KEY = ['me'] as const;

export async function api<T = unknown>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: opts.method ?? (opts.body !== undefined ? 'POST' : 'GET'),
      credentials: 'include',
      headers: opts.body !== undefined ? { 'content-type': 'application/json' } : undefined,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'network', 'Cannot reach the server');
  }
  if (res.status === 204) return undefined as T;
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const e = (data as { error?: { code?: string; message?: string; details?: unknown } } | null)?.error;
    const err = new ApiError(res.status, e?.code ?? 'http_error', e?.message ?? `Request failed (${res.status})`, e?.details);
    // session died while using the app -> drop the cached user so guards send us to /login
    if (res.status === 401 && !path.startsWith('/auth/')) queryClient.setQueryData(ME_KEY, null);
    if (err.code === 'password_change_required') void queryClient.invalidateQueries({ queryKey: ME_KEY });
    throw err;
  }
  return data as T;
}

export type User = {
  id: string; username: string; role: Role; pool: Pool | null; teamId: string | null; mustChangePassword: boolean;
};
export type Me = { user: User; portal: Portal };

/** Current session, or null when logged out. */
export function useMe() {
  return useQuery<Me | null>({
    queryKey: ME_KEY,
    queryFn: async () => {
      try {
        return await api<Me>('/auth/me');
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return null;
        throw e;
      }
    },
    staleTime: 60_000,
  });
}

export const loginRequest = (username: string, password: string) =>
  api<Me>('/auth/login', { body: { username, password } });
export const logoutRequest = () => api('/auth/logout', { method: 'POST' });
export const changePasswordRequest = (currentPassword: string, newPassword: string) =>
  api('/auth/change-password', { body: { currentPassword, newPassword } });

export type Health = { ok: boolean; db: boolean };
export const getHealth = () => api<Health>('/health');

// ---------- S05/S06: people, teams, hierarchy ----------
export type Paged<T> = { items: T[]; total: number; page: number; pageSize: number };

export type UserRow = {
  id: string; username: string; fullName: string | null; role: Role; pool: Pool | null;
  teamId: string | null; teamName: string | null; seasonId: string | null;
  reportsToId: string | null; reportsToUsername: string | null;
  isActive: boolean; lastLoginAt: string | null;
};

export type TeamKind = 'sales' | 'cs' | 'community' | 'it';
export const TEAM_KINDS: readonly TeamKind[] = ['sales', 'cs', 'community', 'it'];
export type Team = { id: string; name: string; kind: TeamKind; memberCount: number };

export type TreeNode = {
  id: string; username: string; fullName: string | null; role: Role; pool: Pool | null;
  isActive: boolean; internCount: number; children: TreeNode[];
};
export type ChainItem = { id: string; username: string; role: Role; depth: number };

/** `?a=1&b=2` — skips undefined / null / ''. */
export function qs(params: Record<string, string | number | boolean | null | undefined>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') sp.set(k, String(v));
  const s = sp.toString();
  return s ? `?${s}` : '';
}

/** The caller's own tree (admin group: every root). */
export function useTree() {
  return useQuery({ queryKey: ['tree'], queryFn: () => api<{ roots: TreeNode[] }>('/hierarchy/tree') });
}

// ---------- S07: profile / KYC ----------
export type Profile = {
  userId: string;
  fullName: string | null; phone: string | null; area: string | null; occupation: string | null;
  educationLevel: string | null; institution: string | null; institutionKind: string | null;
  dateOfBirth: string | null;
  guardianName: string | null; guardianPhone: string | null; guardianConsent: boolean;
  joinedOn: string | null; updatedAt: string | null;
};
/** Full KYC view (owner / direct manager / HR / admin group). */
export type ProfileView = {
  userId: string; role: Role; profile: Profile; completeness: Completeness; isMinor: boolean; chain: ChainItem[];
};
/** Everyone else only gets this. */
export type ProfileShortView = { fullName: string | null; role: Role };
export const isFullProfileView = (v: ProfileView | ProfileShortView): v is ProfileView => 'profile' in v;

export const useMyProfile = () => useQuery({ queryKey: ['profile', 'me'], queryFn: () => api<ProfileView>('/profile/me') });
export const useProfileOf = (userId: string | null) =>
  useQuery({
    queryKey: ['profile', userId],
    queryFn: () => api<ProfileView | ProfileShortView>(`/profile/${userId}`),
    enabled: !!userId,
  });

// ---------- S08: lead import ----------
export type LeadBatch = {
  id: string; name: string; source: string | null; addedBy: string; addedByUsername: string;
  total: number; added: number; duplicates: number; invalid: number; createdAt: string;
};
export type InvalidLeadRow = {
  index: number; raw: { phone?: string | null; username?: string | null }; reason: string;
};
export type ImportResult = {
  batchId: string; total: number; added: number; duplicates: number; invalid: number; invalidRows: InvalidLeadRow[];
};
export const importLeadsRequest = (body: { batchName: string; source?: string; text: string }) =>
  api<ImportResult>('/leads/import', { body });

// ---------- S09: lead pool ----------
export type LeadRow = {
  id: string; phone: string | null; username: string | null; source: string | null; batchId: string | null;
  status: LeadStatus; dot: number; assignedTo: string | null; assignedToUsername: string | null;
  lastActivityAt: string | null; createdAt: string;
};
export type SkipReason = 'not_found' | 'worked' | 'already_assigned' | 'not_assigned';
export type SkippedLead = { id: string; reason: SkipReason; status?: LeadStatus };
export type AssignResult = { assigned: number; skipped: SkippedLead[] };
export type UnassignResult = { unassigned: number; skipped: SkippedLead[] };
export type InternLoad = {
  internId: string; username: string; isActive: boolean; assigned: number; unworked: number; messagedToday: number;
};
export type PoolStats = {
  unassigned: number; assignedUnworked: number; byStatus: Record<LeadStatus, number>;
  messagedToday: number; perIntern: InternLoad[];
};
export type AutoAssignRow = { internId: string; username: string; given: number };

// ---------- S10: intern "My Users" ----------
export type MyLead = {
  id: string; phone: string | null; username: string | null; source: string | null;
  batchId: string | null; batchName: string | null; status: LeadStatus; dot: number;
  lastActivityAt: string | null; assignedAt: string | null; groupKey: string;
};
export type MyLeadGroup = { key: string; label: string; count: number };
export type MyLeadsPage = Paged<MyLead> & { groups: MyLeadGroup[] };
export type MyLeadsSummary = {
  today: { msgs: number; target: number }; dotScore: number;
  pipeline: Record<LeadStatus, number>; totalLeads: number;
};
export type ClaimedLead = {
  id: string; phone: string | null; username: string | null; source: string | null; status: LeadStatus;
};

// ---------- S11: status flow ----------
export type StatusChangeResult = { lead: { id: string; status: LeadStatus; dot: number }; dotDelta: number };
export const changeMyLeadStatus = (leadId: string, body: { to: LeadStatus; note?: string; redReason?: string }) =>
  api<StatusChangeResult>(`/me/leads/${leadId}/status`, { body });

export type LeadActivity = {
  fromStatus: LeadStatus | null; toStatus: LeadStatus; dotDelta: number;
  redReason: string | null; note: string | null; createdAt: string;
};
export const useMyLeadActivities = (leadId: string | null) =>
  useQuery({
    queryKey: ['me', 'leads', 'activities', leadId],
    queryFn: () => api<LeadActivity[]>(`/me/leads/${leadId}/activities`),
    enabled: !!leadId,
  });

// ---------- S13/S14: daily reports ----------
export type ReportStatus = 'draft' | 'submitted' | 'returned' | 'manager_approved' | 'hr_reviewed';
export type DailyReport = {
  id: string; internId: string; day: string;
  msgs: number; replies: number; interested: number; convinced: number; sold: number; redCount: number;
  chatProof: string[]; redDotReasons: string | null; engagementDone: boolean; postDone: boolean; note: string | null;
  status: ReportStatus; submittedAt: string | null;
  managerId: string | null; managerNote: string | null; managerAt: string | null;
  hrId: string | null; hrNote: string | null; hrAt: string | null;
  createdAt: string;
};
export type RedActivity = { leadId: string; username: string | null; to: LeadStatus; reason: string | null; at: string };
/** GET /me/reports/today and GET /me/reports/:id */
export type MyReportView = { report: DailyReport; redActivities: RedActivity[]; target: number };
export type ReportHistoryRow = { id: string; day: string; status: ReportStatus; msgs: number; sold: number; isLate: boolean };
export type ReportPatch = {
  chatProof?: string[]; redDotReasons?: string | null; engagementDone?: boolean; postDone?: boolean; note?: string | null;
};

export type ReviewListItem = {
  id: string; day: string; status: ReportStatus;
  internId: string; internUsername: string; internFullName: string | null; managerUsername: string | null;
  msgs: number; replies: number; interested: number; convinced: number; sold: number; redCount: number;
  isLate: boolean; submittedAt: string | null; managerAt: string | null; hrAt: string | null;
};
export type ReviewDetail = {
  report: DailyReport;
  intern: { id: string; username: string; fullName: string | null; role: Role; pool: Pool | null; managerUsername: string | null };
  proofs: { id: string; url: string; mime: string; size: number }[];
  isLate: boolean;
};
export type DayActivity = {
  leadId: string; username: string | null; fromStatus: LeadStatus | null; toStatus: LeadStatus;
  dotDelta: number; redReason: string | null; note: string | null; createdAt: string;
};
export type MissingReportRow = { internId: string; username: string; managerUsername: string | null; status: ReportStatus | null };
export type ReviewDecision = 'approve' | 'return';
export const reviewReportRequest = (step: 'manager' | 'hr', reportId: string, body: { decision: ReviewDecision; note?: string }) =>
  api<{ report: DailyReport }>(`/reports/${reportId}/${step}-review`, { body });
