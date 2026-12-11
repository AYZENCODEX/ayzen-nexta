import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CREATABLE_ROLES, type Role } from '../../../shared/roles';
import { api, type Team, type UserRow } from '../api';
import { useAuth } from '../auth';
import TempPasswordPanel from './TempPasswordPanel';
import { Badge, Button, Drawer, Select, useToast } from './ui';
import { INTERN_POOLS, errMessage, roleLabel, useParentCandidates } from './userUi';

export default function UserEditDrawer({ user, onClose }: { user: UserRow | null; onClose: () => void }) {
  return (
    <Drawer open={!!user} onClose={onClose} side="right" title="Edit user">
      {user && <EditForm key={user.id} user={user} onClose={onClose} />}
    </Drawer>
  );
}

function EditForm({ user, onClose }: { user: UserRow; onClose: () => void }) {
  const { me } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [role, setRole] = useState<Role>(user.role);
  const [pool, setPool] = useState(user.pool ?? '');
  const [parentId, setParentId] = useState(''); // '' = keep the current parent
  const [teamId, setTeamId] = useState(user.teamId ?? '');
  const [active, setActive] = useState(user.isActive);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [temp, setTemp] = useState<string | null>(null);

  const teams = useQuery({ queryKey: ['teams'], queryFn: () => api<Team[]>('/teams') });
  const parents = useParentCandidates(role);
  const roleChoices = Array.from(new Set<Role>([user.role, ...(me ? CREATABLE_ROLES[me.user.role] : [])]))
    .filter((r) => r !== 'ceo' || me?.user.role === 'ceo' || user.role === 'ceo');

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['users'] });
    void qc.invalidateQueries({ queryKey: ['teams'] });
    void qc.invalidateQueries({ queryKey: ['tree'] });
  };

  const save = async () => {
    setError('');
    const body: Record<string, unknown> = {};
    if (role !== user.role) body.role = role;
    if (pool !== (user.pool ?? '')) body.pool = pool || null;
    if (parentId && parentId !== user.reportsToId) body.reportsToId = parentId;
    if (teamId !== (user.teamId ?? '')) body.teamId = teamId || null;
    if (active !== user.isActive) body.isActive = active;
    if (!Object.keys(body).length) return toast('No changes to save', 'info');
    setBusy(true);
    try {
      await api(`/users/${user.id}`, { method: 'PATCH', body });
      toast('Saved', 'success');
      refresh();
      onClose();
    } catch (err) {
      setError(errMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const reset = async () => {
    setError('');
    setResetting(true);
    try {
      const res = await api<{ tempPassword: string }>(`/users/${user.id}/reset-password`, { method: 'POST' });
      setTemp(res.tempPassword);
      setConfirmReset(false);
      toast('Password reset — sessions closed', 'success');
      refresh();
    } catch (err) {
      setError(errMessage(err));
    } finally {
      setResetting(false);
    }
  };

  return (
    <div className="space-y-4 p-4">
      <header className="space-y-1">
        <h2 className="text-lg font-semibold break-all">{user.username}</h2>
        {user.fullName && <p className="text-sm text-slate-600">{user.fullName}</p>}
        <div className="flex gap-2"><Badge tone={user.isActive ? 'green' : 'gray'}>{user.isActive ? 'Active' : 'Inactive'}</Badge></div>
      </header>

      <Select label="Role" value={role} onChange={(e) => { setRole(e.target.value as Role); setParentId(''); }}>
        {roleChoices.map((r) => <option key={r} value={r}>{roleLabel(r)}</option>)}
      </Select>

      {role === 'intern' && (
        <Select label="Pool" value={pool} onChange={(e) => setPool(e.target.value)}>
          <option value="">Select a pool…</option>
          {INTERN_POOLS.map((p) => <option key={p} value={p}>{p}</option>)}
        </Select>
      )}
      {role === 'it_intern' && <p className="text-sm text-slate-600">Pool: <b>it</b> (automatic)</p>}

      {parents.needsParent && (
        <Select label="Reports to" value={parentId} onChange={(e) => setParentId(e.target.value)}>
          <option value="">Keep: {user.reportsToUsername ?? 'nobody'}</option>
          {parents.items.filter((p) => p.id !== user.id && p.id !== user.reportsToId).map((p) => (
            <option key={p.id} value={p.id}>{p.username} ({roleLabel(p.role)})</option>
          ))}
        </Select>
      )}

      <Select label="Team" value={teamId} onChange={(e) => setTeamId(e.target.value)}>
        <option value="">No team</option>
        {(teams.data ?? []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
      </Select>

      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" checked={active} onChange={(e) => setActive(e.target.checked)} />
        <span>
          <span className="font-medium text-slate-700">Active</span>
          {user.isActive && !active && <span className="block text-xs text-amber-700">Saving will log them out immediately.</span>}
        </span>
      </label>

      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      <div className="flex gap-2">
        <Button onClick={save} loading={busy} className="flex-1">Save</Button>
        <Button variant="secondary" onClick={onClose}>Close</Button>
      </div>

      <hr className="border-slate-200" />
      <section className="space-y-2">
        <h3 className="text-sm font-semibold text-slate-800">Password</h3>
        {temp ? (
          <TempPasswordPanel username={user.username} password={temp} />
        ) : confirmReset ? (
          <div className="space-y-2">
            <p className="text-sm text-slate-600">This logs {user.username} out everywhere and issues a new temporary password.</p>
            <div className="flex gap-2">
              <Button variant="danger" loading={resetting} onClick={reset}>Yes, reset</Button>
              <Button variant="secondary" onClick={() => setConfirmReset(false)}>Cancel</Button>
            </div>
          </div>
        ) : (
          <Button variant="secondary" onClick={() => setConfirmReset(true)}>Reset password</Button>
        )}
      </section>
    </div>
  );
}
