import { useEffect, useState, type ReactNode } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { can } from '../../../shared/permissions';
import { CREATABLE_ROLES, POOLS, ROLES, type Pool, type Role } from '../../../shared/roles';
import { canBeFired } from '../../../shared/votes';
import { api, qs, type Paged, type Team, type UserRow } from '../api';
import { useAuth } from '../auth';
import ProfileDrawer from './ProfileDrawer';
import UserCreateModal from './UserCreateModal';
import FireActions from './governance/FireActions';
import UserEditDrawer from './UserEditDrawer';
import {
  Badge, Button, Card, EmptyState, Input, Pagination, Select, Spinner, Table, TBody, Td, Th, THead, Tr,
} from './ui';
import { canManageRole, errMessage, roleLabel, roleTone } from './userUi';

const PAGE_SIZE = 20;

function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : 'never');

/**
 * People list with filters. Reused by /admin/users, /hr/people, /manager/interns, /it/interns.
 * `fixed` locks a filter (and hides its control). Create/edit show only for roles with user:create / user:update.
 */
export default function UsersTable({ title = 'People', fixed = {}, headerExtra }: {
  title?: string;
  fixed?: { role?: Role; pool?: Pool };
  headerExtra?: ReactNode;
}) {
  const { me } = useAuth();
  const [role, setRole] = useState<Role | ''>('');
  const [pool, setPool] = useState<Pool | ''>('');
  const [teamId, setTeamId] = useState('');
  const [active, setActive] = useState<'' | 'yes' | 'no'>('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<UserRow | null>(null);
  const [viewing, setViewing] = useState<UserRow | null>(null);
  const q = useDebounced(search.trim());

  const filter = <T,>(set: (v: T) => void) => (v: T) => { set(v); setPage(1); };
  useEffect(() => { setPage(1); }, [q]);

  const params = {
    role: fixed.role ?? role, pool: fixed.pool ?? pool, teamId,
    active: active === '' ? undefined : active === 'yes', q, page, pageSize: PAGE_SIZE,
  };
  const users = useQuery({
    queryKey: ['users', 'list', params],
    queryFn: () => api<Paged<UserRow>>(`/users${qs(params)}`),
    placeholderData: keepPreviousData,
  });
  const teams = useQuery({ queryKey: ['teams'], queryFn: () => api<Team[]>('/teams') });

  if (!me) return null;
  const myRole = me.user.role;
  const canEditAny = can(myRole, 'user:update');
  const canProfile = can(myRole, 'profile:read');
  const canFire = can(myRole, 'fire:intern'); // S30: President only
  const createRoles = can(myRole, 'user:create')
    ? CREATABLE_ROLES[myRole].filter((r) => (!fixed.role || r === fixed.role) && (r !== 'ceo' || myRole === 'ceo'))
    : [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h1 className="text-xl font-semibold">{title}</h1>
          {headerExtra}
        </div>
        {createRoles.length > 0 && <Button onClick={() => setCreating(true)}>+ Create user</Button>}
      </div>

      <Card>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <Input label="Search" placeholder="username or name" value={search} onChange={(e) => setSearch(e.target.value)} />
          {!fixed.role && (
            <Select label="Role" value={role} onChange={(e) => filter(setRole)(e.target.value as Role | '')}>
              <option value="">All roles</option>
              {ROLES.map((r) => <option key={r} value={r}>{roleLabel(r)}</option>)}
            </Select>
          )}
          {!fixed.pool && (
            <Select label="Pool" value={pool} onChange={(e) => filter(setPool)(e.target.value as Pool | '')}>
              <option value="">All pools</option>
              {POOLS.map((p) => <option key={p} value={p}>{p}</option>)}
            </Select>
          )}
          <Select label="Team" value={teamId} onChange={(e) => filter(setTeamId)(e.target.value)}>
            <option value="">All teams</option>
            {(teams.data ?? []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </Select>
          <Select label="Status" value={active} onChange={(e) => filter(setActive)(e.target.value as '' | 'yes' | 'no')}>
            <option value="">Active + inactive</option>
            <option value="yes">Active</option>
            <option value="no">Inactive</option>
          </Select>
        </div>
      </Card>

      {users.isLoading ? (
        <div className="grid place-items-center py-10"><Spinner /></div>
      ) : users.isError ? (
        <EmptyState title="Could not load people" hint={errMessage(users.error)}
          action={<Button variant="secondary" onClick={() => void users.refetch()}>Retry</Button>} />
      ) : users.data!.items.length === 0 ? (
        <EmptyState title="No one matches" hint="Try clearing a filter." />
      ) : (
        <div className={`space-y-3 ${users.isPlaceholderData ? 'opacity-60' : ''}`}>
          <Table>
            <THead>
              <Tr>
                <Th>User</Th><Th>Role</Th><Th>Pool</Th><Th>Team</Th><Th>Reports to</Th><Th>Status</Th><Th>Last login</Th>
                {(canEditAny || canProfile || canFire) && <Th><span className="sr-only">Actions</span></Th>}
              </Tr>
            </THead>
            <TBody>
              {users.data!.items.map((u) => (
                <Tr key={u.id} className={u.isActive ? '' : 'text-slate-400'}>
                  <Td>
                    <div className="font-medium">{u.username}</div>
                    {u.fullName && u.fullName !== u.username && <div className="text-xs text-slate-500">{u.fullName}</div>}
                  </Td>
                  <Td><Badge tone={roleTone(u.role)}>{roleLabel(u.role)}</Badge></Td>
                  <Td>{u.pool ?? '—'}</Td>
                  <Td>{u.teamName ?? '—'}</Td>
                  <Td>{u.reportsToUsername ?? '—'}</Td>
                  <Td><Badge tone={u.isActive ? 'green' : 'gray'}>{u.isActive ? 'Active' : 'Inactive'}</Badge></Td>
                  <Td className="whitespace-nowrap text-xs">{when(u.lastLoginAt)}</Td>
                  {(canEditAny || canProfile || canFire) && (
                    <Td className="whitespace-nowrap text-right">
                      {canProfile && <Button variant="ghost" onClick={() => setViewing(u)}>Profile</Button>}
                      {canEditAny && u.id !== me.user.id && canManageRole(myRole, u.role) && (
                        <Button variant="ghost" onClick={() => setEditing(u)}>Edit</Button>
                      )}
                      {canFire && u.isActive && canBeFired(u.role) && <FireActions userId={u.id} username={u.username} />}
                    </Td>
                  )}
                </Tr>
              ))}
            </TBody>
          </Table>
          <Pagination page={users.data!.page} pageSize={users.data!.pageSize} total={users.data!.total} onChange={setPage} />
        </div>
      )}

      {createRoles.length > 0 && creating && (
        <UserCreateModal open={creating} onClose={() => setCreating(false)} roles={createRoles} />
      )}
      <UserEditDrawer user={editing} onClose={() => setEditing(null)} />
      <ProfileDrawer user={viewing} onClose={() => setViewing(null)} />
    </div>
  );
}
