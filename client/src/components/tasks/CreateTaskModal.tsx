// Create a task: title, kind, target, due, and either specific interns (one task each) or the open pool.
import { useMemo, useState } from 'react';
import { useAuth } from '../../auth';
import { TASK_KINDS, type TaskKind } from '../../../../shared/tasks';
import { createTasksRequest, useAssignableInterns, type CreateTaskBody } from '../../api/tasks';
import { Button, Input, Modal, Select, Spinner, Textarea, useToast } from '../ui';
import { errMessage } from '../userUi';
import { useQueryClient } from '@tanstack/react-query';
import { KIND_LABEL } from './taskUi';

export default function CreateTaskModal({ open, onClose, internRole = 'intern' }: {
  open: boolean; onClose: () => void; internRole?: 'intern' | 'it_intern';
}) {
  // remount the form every time the modal opens so old input is gone
  return (
    <Modal open={open} onClose={onClose} title="New task">
      <Form onClose={onClose} internRole={internRole} />
    </Modal>
  );
}

function Form({ onClose, internRole }: { onClose: () => void; internRole: 'intern' | 'it_intern' }) {
  const { me } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const interns = useAssignableInterns(internRole);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [kind, setKind] = useState<TaskKind>('outreach');
  const [target, setTarget] = useState('10');
  const [due, setDue] = useState('');
  const [mode, setMode] = useState<'interns' | 'pool'>('interns');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [myTeamOnly, setMyTeamOnly] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const list = useMemo(() => interns.data?.items ?? [], [interns.data]);
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const allPicked = list.length > 0 && picked.size === list.length;

  const submit = async () => {
    const n = Number(target);
    if (!title.trim()) return setError('Give the task a title');
    if (!Number.isInteger(n) || n < 1) return setError('Target must be a whole number, 1 or more');
    if (mode === 'interns' && picked.size === 0) return setError('Pick at least one intern, or choose the open pool');
    const body: CreateTaskBody = { title: title.trim(), kind, target: n };
    if (description.trim()) body.description = description.trim();
    if (due) body.dueAt = new Date(due).toISOString();
    if (mode === 'interns') body.assigneeIds = [...picked];
    else if (myTeamOnly && me?.user.teamId) body.teamId = me.user.teamId;
    setBusy(true);
    setError('');
    try {
      const r = await createTasksRequest(body);
      toast(mode === 'pool' ? 'Task added to the open pool' : `${r.tasks.length} task${r.tasks.length === 1 ? '' : 's'} assigned`, 'success');
      await qc.invalidateQueries({ queryKey: ['tasks'] });
      onClose();
    } catch (e) {
      setError(errMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <Input label="Title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} autoFocus />
      <Textarea label="Description (optional)" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} />
      <div className="grid grid-cols-2 gap-3">
        <Select label="Kind" value={kind} onChange={(e) => setKind(e.target.value as TaskKind)}>
          {TASK_KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
        </Select>
        <Input label="Target" type="number" min={1} step={1} value={target} onChange={(e) => setTarget(e.target.value)} />
      </div>
      <Input label="Due (optional)" type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} />

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium text-slate-700">Assign to</legend>
        <div className="flex gap-4 text-sm">
          <label className="flex items-center gap-1.5"><input type="radio" name="assign-mode" checked={mode === 'interns'} onChange={() => setMode('interns')} /> Specific interns</label>
          <label className="flex items-center gap-1.5"><input type="radio" name="assign-mode" checked={mode === 'pool'} onChange={() => setMode('pool')} /> Open pool</label>
        </div>
        {mode === 'interns' ? (
          interns.isLoading ? <div className="py-3"><Spinner size={18} /></div>
          : interns.isError ? <p role="alert" className="text-xs text-red-600">{errMessage(interns.error)}</p>
          : list.length === 0 ? <p className="text-sm text-slate-500">No active interns in your scope. Use the open pool instead.</p>
          : (
            <div className="space-y-1.5">
              <button type="button" className="text-xs font-medium text-indigo-700 underline" onClick={() => setPicked(allPicked ? new Set() : new Set(list.map((u) => u.id)))}>
                {allPicked ? 'Clear all' : `Select all (${list.length})`}
              </button>
              <ul className="max-h-44 space-y-1 overflow-y-auto rounded-md border border-slate-200 p-2">
                {list.map((u) => (
                  <li key={u.id}>
                    <label className="flex cursor-pointer items-center gap-2 text-sm">
                      <input type="checkbox" checked={picked.has(u.id)} onChange={() => toggle(u.id)} />
                      <span className="font-medium">{u.username}</span>
                      {u.fullName && u.fullName !== u.username && <span className="text-xs text-slate-500">{u.fullName}</span>}
                    </label>
                  </li>
                ))}
              </ul>
              <p className="text-xs text-slate-500">{picked.size} selected · each intern gets their own task</p>
            </div>
          )
        ) : (
          <div className="space-y-1.5 text-sm text-slate-600">
            <p>Interns collect it themselves. The first one to press Collect gets it.</p>
            {me?.user.teamId && (
              <label className="flex items-center gap-2"><input type="checkbox" checked={myTeamOnly} onChange={(e) => setMyTeamOnly(e.target.checked)} /> Only show it to my team</label>
            )}
          </div>
        )}
      </fieldset>

      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button loading={busy} onClick={submit}>Create</Button>
      </div>
    </div>
  );
}
