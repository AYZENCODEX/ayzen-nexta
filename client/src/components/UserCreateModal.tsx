import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type Role } from '../../../shared/roles';
import { api, type Team, type UserRow } from '../api';
import TempPasswordPanel from './TempPasswordPanel';
import { Button, Input, Modal, Select, useToast } from './ui';
import { INTERN_POOLS, errMessage, roleLabel, useParentCandidates } from './userUi';

type Created = { user: UserRow; tempPassword: string };

export default function UserCreateModal({ open, onClose, roles }: { open: boolean; onClose: () => void; roles: Role[] }) {
  // remount the form each time the modal opens so old input (and any shown password) is gone
  return (
    <Modal open={open} onClose={onClose} title="Create user">
      <CreateForm onClose={onClose} roles={roles} />
    </Modal>
  );
}

function CreateForm({ onClose, roles }: { onClose: () => void; roles: Role[] }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [username, setUsername] = useState('');
  const [fullName, setFullName] = useState('');
  const [role, setRole] = useState<Role>(roles[0]!);
  const [pool, setPool] = useState('');
  const [parentId, setParentId] = useState('');
  const [teamId, setTeamId] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<Created | null>(null);

  const teams = useQuery({ queryKey: ['teams'], queryFn: () => api<Team[]>('/teams') });
  const parents = useParentCandidates(role);

  const onParent = (id: string) => {
    setParentId(id);
    const p = parents.items.find((x) => x.id === id);
    if (p?.teamId && role === 'intern') setTeamId(p.teamId); // interns usually join their manager's team
  };
  const onRole = (r: Role) => {
    setRole(r);
    setParentId('');
    setPool('');
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const body: Record<string, unknown> = { username: username.trim(), role };
      if (fullName.trim()) body.fullName = fullName.trim();
      if (pool && role !== 'it_intern') body.pool = pool;
      if (parentId) body.reportsToId = parentId;
      if (teamId) body.teamId = teamId;
      const res = await api<Created>('/users', { body });
      setCreated(res);
      toast('User created', 'success');
      void qc.invalidateQueries({ queryKey: ['users'] });
      void qc.invalidateQueries({ queryKey: ['teams'] });
      void qc.invalidateQueries({ queryKey: ['tree'] });
    } catch (err) {
      setError(errMessage(err));
    } finally {
      setBusy(false);
    }
  };

  if (created) {
    return (
      <div className="space-y-4">
        <TempPasswordPanel username={created.user.username} password={created.tempPassword} />
        <div className="flex justify-end"><Button onClick={onClose}>Done</Button></div>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      <Input label="Username" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="off"
        placeholder="a-z, 0-9, _ or . (3–30)" required />
      <Input label="Full name (optional)" value={fullName} onChange={(e) => setFullName(e.target.value)} autoComplete="off" />
      <Select label="Role" value={role} onChange={(e) => onRole(e.target.value as Role)}>
        {roles.map((r) => <option key={r} value={r}>{roleLabel(r)}</option>)}
      </Select>

      {role === 'intern' && (
        <Select label="Pool" value={pool} onChange={(e) => setPool(e.target.value)} required>
          <option value="">Select a pool…</option>
          {INTERN_POOLS.map((p) => <option key={p} value={p}>{p}</option>)}
        </Select>
      )}
      {role === 'it_intern' && <p className="text-sm text-slate-600">Pool: <b>it</b> (automatic)</p>}

      {parents.needsParent && (
        <Select label="Reports to" value={parentId} onChange={(e) => onParent(e.target.value)} required>
          <option value="">{parents.loading ? 'Loading…' : 'Select…'}</option>
          {parents.items.map((p) => (
            <option key={p.id} value={p.id}>{p.username} ({roleLabel(p.role)})</option>
          ))}
        </Select>
      )}

      <Select label="Team (optional)" value={teamId} onChange={(e) => setTeamId(e.target.value)}>
        <option value="">No team</option>
        {(teams.data ?? []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
      </Select>

      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      <div className="flex justify-end gap-2 pt-1">
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button type="submit" loading={busy}>Create</Button>
      </div>
    </form>
  );
}
