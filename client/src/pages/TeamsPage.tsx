import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { can } from '../../../shared/permissions';
import { TEAM_KINDS, api, type Team, type TeamKind } from '../api';
import { useAuth } from '../auth';
import {
  Badge, Button, Card, EmptyState, Input, Modal, Select, Spinner, Table, TBody, Td, Th, THead, Tr, useToast,
} from '../components/ui';
import { errMessage } from '../components/userUi';

/** /admin/teams — list, create, rename / change kind, delete (blocked while the team has members). */
export default function TeamsPage() {
  const { me } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['teams'], queryFn: () => api<Team[]>('/teams') });
  const [form, setForm] = useState<{ team: Team | null } | null>(null); // null = closed; team null = create
  const [deleting, setDeleting] = useState<Team | null>(null);
  const [busy, setBusy] = useState(false);
  if (!me) return null;
  const canManage = can(me.user.role, 'team:manage');
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['teams'] });
    void qc.invalidateQueries({ queryKey: ['users'] });
  };

  const remove = async () => {
    if (!deleting) return;
    setBusy(true);
    try {
      await api(`/teams/${deleting.id}`, { method: 'DELETE' });
      toast('Team deleted', 'success');
      refresh();
      setDeleting(null);
    } catch (err) {
      toast(errMessage(err), 'error');
      setDeleting(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">Teams</h1>
        {canManage && <Button onClick={() => setForm({ team: null })}>+ New team</Button>}
      </div>

      {q.isLoading ? (
        <div className="grid place-items-center py-10"><Spinner /></div>
      ) : q.isError ? (
        <EmptyState title="Could not load teams" hint={errMessage(q.error)}
          action={<Button variant="secondary" onClick={() => void q.refetch()}>Retry</Button>} />
      ) : q.data!.length === 0 ? (
        <EmptyState title="No teams yet" hint={canManage ? 'Create the first one.' : undefined} />
      ) : (
        <Table>
          <THead>
            <Tr><Th>Name</Th><Th>Kind</Th><Th>Members</Th>{canManage && <Th><span className="sr-only">Actions</span></Th>}</Tr>
          </THead>
          <TBody>
            {q.data!.map((t) => (
              <Tr key={t.id}>
                <Td className="font-medium">{t.name}</Td>
                <Td><Badge tone="indigo">{t.kind}</Badge></Td>
                <Td>{t.memberCount}</Td>
                {canManage && (
                  <Td className="space-x-1 text-right">
                    <Button variant="ghost" onClick={() => setForm({ team: t })}>Edit</Button>
                    <Button variant="ghost" onClick={() => setDeleting(t)}>Delete</Button>
                  </Td>
                )}
              </Tr>
            ))}
          </TBody>
        </Table>
      )}

      {form && (
        <Modal open onClose={() => setForm(null)} title={form.team ? `Edit ${form.team.name}` : 'New team'}>
          <TeamForm team={form.team} onClose={() => setForm(null)} onSaved={refresh} />
        </Modal>
      )}

      <Modal
        open={!!deleting} onClose={() => setDeleting(null)} title="Delete team"
        footer={<>
          <Button variant="secondary" onClick={() => setDeleting(null)}>Cancel</Button>
          <Button variant="danger" loading={busy} onClick={remove}>Delete</Button>
        </>}
      >
        <p className="text-sm text-slate-700">
          Delete <b>{deleting?.name}</b>? This only works when the team has no members.
        </p>
      </Modal>
    </div>
  );
}

function TeamForm({ team, onClose, onSaved }: { team: Team | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [name, setName] = useState(team?.name ?? '');
  const [kind, setKind] = useState<TeamKind>(team?.kind ?? 'sales');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      if (team) await api(`/teams/${team.id}`, { method: 'PATCH', body: { name: name.trim(), kind } });
      else await api('/teams', { body: { name: name.trim(), kind } });
      toast(team ? 'Team updated' : 'Team created', 'success');
      onSaved();
      onClose();
    } catch (err) {
      setError(errMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-3">
      <Input label="Name" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} required />
      <Select label="Kind" value={kind} onChange={(e) => setKind(e.target.value as TeamKind)}>
        {TEAM_KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
      </Select>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      <div className="flex justify-end gap-2 pt-1">
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button type="submit" loading={busy}>{team ? 'Save' : 'Create'}</Button>
      </div>
    </form>
  );
}
