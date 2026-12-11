// Small helpers shared by the people UI (table, create modal, edit drawer).
import { useQueries } from '@tanstack/react-query';
import { CREATABLE_ROLES, PARENT_ROLES, type Pool, type Role } from '../../../shared/roles';
import { ApiError, api, qs, type Paged, type UserRow } from '../api';

export const roleLabel = (r: string) => r.replace(/_/g, ' ');

/** Pools a plain intern may have; an it_intern is always `it`. */
export const INTERN_POOLS: readonly Pool[] = ['marketing', 'community', 'support'];

/** Mirror of the server rule (UI only hides buttons; the server decides): you manage the roles you may create; only a CEO manages a CEO. */
export const canManageRole = (actor: Role, target: Role) =>
  CREATABLE_ROLES[actor].includes(target) && (target !== 'ceo' || actor === 'ceo');

type Tone = 'gray' | 'green' | 'red' | 'yellow' | 'blue' | 'indigo';
export function roleTone(role: Role): Tone {
  if (role === 'hr') return 'blue';
  if (role === 'manager') return 'green';
  if (role === 'intern' || role === 'it_intern') return 'gray';
  if (role === 'cm') return 'yellow';
  if (role === 'cio' || role === 'ht') return 'blue';
  return 'indigo'; // admin group
}

export function errMessage(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.code === 'bad_request' && Array.isArray(e.details) && e.details.length) {
      const i = e.details[0] as { message?: string; path?: unknown[] };
      const where = i.path?.length ? `${i.path.join('.')}: ` : '';
      return `${where}${i.message ?? e.message}`;
    }
    return e.message;
  }
  return 'Something went wrong';
}

/** Active people who may be the parent of `role` and are visible to the caller. */
export function useParentCandidates(role: Role | undefined) {
  const parentRoles = role ? PARENT_ROLES[role] : [];
  const results = useQueries({
    queries: parentRoles.map((r) => ({
      queryKey: ['users', 'parents', r],
      queryFn: () => api<Paged<UserRow>>(`/users${qs({ role: r, active: true, pageSize: 100 })}`),
    })),
  });
  return {
    items: results.flatMap((r) => r.data?.items ?? []),
    loading: results.some((r) => r.isLoading),
    needsParent: parentRoles.length > 0,
  };
}
