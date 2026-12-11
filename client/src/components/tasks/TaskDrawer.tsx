// Task detail panel. The assignee works here (progress, start, submit proof, release); a reviewer approves or rejects.
import { useEffect, useState } from 'react';
import { can } from '../../../../shared/permissions';
import { useAuth } from '../../auth';
import { useTaskDetail, type Task, type TaskEvent } from '../../api/tasks';
import FileDrop from '../FileDrop';
import { useUpload } from '../useUpload';
import { errMessage } from '../userUi';
import { Badge, Button, EmptyState, Spinner, Textarea, useToast } from '../ui';
import ProgressBar from './ProgressBar';
import ReviewActions from './ReviewActions';
import StatusBadge from './StatusBadge';
import { KIND_LABEL, STATUS_LABEL, fmtDue, isOverdue } from './taskUi';
import { useTaskActions } from './useTaskActions';

export default function TaskDrawer({ taskId, onClose }: { taskId: string | null; onClose: () => void }) {
  useEffect(() => {
    if (!taskId) return;
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', h);
    return () => document.removeEventListener('keydown', h);
  }, [taskId, onClose]);
  if (!taskId) return null;
  return (
    <div className="fixed inset-0 z-50">
      <div className="absolute inset-0 bg-slate-900/50" onClick={onClose} />
      <aside role="dialog" aria-modal="true" aria-label="Task" className="absolute right-0 top-0 h-full w-full max-w-xl overflow-y-auto bg-white shadow-xl">
        <Body key={taskId} taskId={taskId} onClose={onClose} />
      </aside>
    </div>
  );
}

function Body({ taskId, onClose }: { taskId: string; onClose: () => void }) {
  const detail = useTaskDetail(taskId);
  return (
    <div className="space-y-5 p-4">
      <div className="flex justify-end">
        <button aria-label="Close" onClick={onClose} className="text-slate-500 hover:text-slate-800">✕</button>
      </div>
      {detail.isLoading ? (
        <div className="grid place-items-center py-10"><Spinner /></div>
      ) : detail.isError || !detail.data ? (
        <EmptyState title="Could not load this task" hint={errMessage(detail.error)} />
      ) : (
        <Content task={detail.data.task} events={detail.data.events} />
      )}
    </div>
  );
}

function Content({ task, events }: { task: Task; events: TaskEvent[] }) {
  const { me } = useAuth();
  const isAssignee = !!me && task.assigneeId === me.user.id;
  const canReview = !!me && task.status === 'submitted' && !isAssignee && (task.createdBy === me.user.id || can(me.user.role, 'task:review'));
  const overdue = isOverdue(task);
  const working = isAssignee && (task.status === 'claimed' || task.status === 'in_progress');

  return (
    <>
      <header className="space-y-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge tone="gray">{KIND_LABEL[task.kind]}</Badge>
          <StatusBadge status={task.status} />
          {overdue && <Badge tone="red">Overdue</Badge>}
        </div>
        <h2 className="break-words text-lg font-semibold">{task.title}</h2>
        {task.description && <p className="whitespace-pre-wrap text-sm text-slate-700">{task.description}</p>}
        <dl className="grid grid-cols-2 gap-2 text-xs text-slate-500">
          <div><dt className="font-medium text-slate-600">Assignee</dt><dd>{task.assigneeUsername ?? 'Open pool'}</dd></div>
          <div><dt className="font-medium text-slate-600">Created by</dt><dd>{task.createdByUsername ?? 'System'}</dd></div>
          <div><dt className="font-medium text-slate-600">Due</dt><dd className={overdue ? 'font-medium text-red-600' : ''}>{fmtDue(task.dueAt)}</dd></div>
          <div><dt className="font-medium text-slate-600">Created</dt><dd>{new Date(task.createdAt).toLocaleDateString()}</dd></div>
        </dl>
      </header>

      <section aria-label="Progress" className="space-y-2">
        <h3 className="text-sm font-semibold">Progress</h3>
        <ProgressBar done={task.done} target={task.target} tone={task.status === 'approved' ? 'green' : overdue ? 'red' : 'indigo'} />
        {working && <ProgressButtons task={task} />}
      </section>

      {task.status === 'rejected' && task.reviewNote && (
        <p role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-700"><b>Rejected:</b> {task.reviewNote}</p>
      )}

      {isAssignee && task.status === 'rejected' && <StartAgain task={task} />}
      {working && <SubmitForm task={task} />}
      {working && <ReleaseButton task={task} />}

      {(task.proofNote || task.proofUploadId) && task.status !== 'claimed' && task.status !== 'in_progress' && <ProofBlock task={task} />}
      {task.status === 'approved' && task.reviewNote && <p className="rounded-md bg-green-50 p-3 text-sm text-green-800"><b>Reviewer note:</b> {task.reviewNote}</p>}

      {canReview && (
        <section aria-label="Review" className="space-y-2 rounded-md border border-slate-200 p-3">
          <h3 className="text-sm font-semibold">Review</h3>
          <ReviewActions task={task} />
        </section>
      )}

      <Timeline events={events} />
    </>
  );
}

function ProgressButtons({ task }: { task: Task }) {
  const { progress } = useTaskActions();
  const bump = (delta: number) => progress.mutate({ id: task.id, delta });
  return (
    <div className="flex items-center gap-2">
      <Button variant="secondary" aria-label="Decrease progress" disabled={task.done <= 0} onClick={() => bump(-1)}>−</Button>
      <Button variant="secondary" aria-label="Increase progress" disabled={task.done >= task.target} onClick={() => bump(1)}>+</Button>
      <span className="text-xs text-slate-500">{task.target - task.done} to go</span>
    </div>
  );
}

function StartAgain({ task }: { task: Task }) {
  const { start } = useTaskActions();
  return (
    <section className="space-y-2">
      <p className="text-sm text-slate-600">Fix what the reviewer asked for, then start the task again.</p>
      <Button loading={start.isPending} onClick={() => start.mutate(task.id)}>Start again</Button>
    </section>
  );
}

/** Proof note and/or one uploaded file. A task that is only claimed is started first, then submitted. */
function SubmitForm({ task }: { task: Task }) {
  const toast = useToast();
  const { start, submit } = useTaskActions();
  const upload = useUpload('task_proof', { max: 1 });
  const [note, setNote] = useState('');
  const [error, setError] = useState('');

  const send = async () => {
    const proofNote = note.trim();
    const proofUploadId = upload.ids[0];
    if (!proofNote && !proofUploadId) { setError('Add a proof note or upload a proof file'); return; }
    setError('');
    try {
      if (task.status === 'claimed') await start.mutateAsync(task.id);
      await submit.mutateAsync({ id: task.id, proofNote: proofNote || undefined, proofUploadId });
      upload.clear();
      setNote('');
    } catch (e) {
      setError(errMessage(e));
    }
  };

  const busy = start.isPending || submit.isPending;
  return (
    <section aria-label="Submit proof" className="space-y-3 rounded-md border border-slate-200 p-3">
      <h3 className="text-sm font-semibold">Submit for review</h3>
      {task.status === 'claimed' && (
        <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
          <span>Not started yet. Submitting will start it for you.</span>
          <Button variant="secondary" loading={start.isPending} disabled={busy} onClick={() => start.mutate(task.id, { onSuccess: () => toast('Task started', 'success') })}>Start</Button>
        </div>
      )}
      <Textarea label="Proof note" value={note} onChange={(e) => { setNote(e.target.value); setError(''); }} maxLength={2000} placeholder="What did you do? Links, counts, anything the reviewer should know" />
      <FileDrop upload={upload} label="Drop a screenshot or PDF as proof" disabled={busy} />
      {error && <p role="alert" className="text-xs text-red-600">{error}</p>}
      <Button loading={busy} disabled={upload.uploading} onClick={send}>
        {upload.uploading ? 'Uploading…' : 'Submit'}
      </Button>
    </section>
  );
}

function ReleaseButton({ task }: { task: Task }) {
  const { release } = useTaskActions();
  const [sure, setSure] = useState(false);
  if (!sure) return <Button variant="ghost" onClick={() => setSure(true)}>Release this task</Button>;
  return (
    <div className="space-y-2 rounded-md bg-yellow-50 p-3 text-sm text-yellow-900">
      <p>It goes back to the open pool and your progress ({task.done}/{task.target}) resets to 0.</p>
      <div className="flex gap-2">
        <Button variant="danger" loading={release.isPending} onClick={() => release.mutate(task.id)}>Yes, release</Button>
        <Button variant="secondary" onClick={() => setSure(false)}>Keep it</Button>
      </div>
    </div>
  );
}

function ProofBlock({ task }: { task: Task }) {
  return (
    <section aria-label="Proof" className="space-y-2">
      <h3 className="text-sm font-semibold">Proof</h3>
      {task.proofNote && <p className="whitespace-pre-wrap rounded-md bg-slate-50 p-3 text-sm text-slate-700">{task.proofNote}</p>}
      {task.proofUploadId && (
        <a href={`/api/uploads/${task.proofUploadId}`} target="_blank" rel="noreferrer" className="block w-40 overflow-hidden rounded-md border border-slate-200">
          <img src={`/api/uploads/${task.proofUploadId}`} alt="Task proof" className="h-28 w-full object-cover"
            onError={(e) => { e.currentTarget.style.display = 'none'; }} />
          <span className="block bg-slate-50 px-2 py-1 text-center text-xs text-indigo-700 underline">Open proof file</span>
        </a>
      )}
    </section>
  );
}

function Timeline({ events }: { events: TaskEvent[] }) {
  return (
    <section aria-label="History" className="space-y-2">
      <h3 className="text-sm font-semibold">History</h3>
      {events.length === 0 ? (
        <p className="text-sm text-slate-500">No history yet.</p>
      ) : (
        <ol className="space-y-2">
          {[...events].reverse().map((e) => (
            <li key={e.id} className="rounded-md border border-slate-100 p-2.5 text-sm">
              <div className="flex flex-wrap items-center gap-1.5">
                {e.fromStatus && <span className="text-xs text-slate-500">{STATUS_LABEL[e.fromStatus]} →</span>}
                <StatusBadge status={e.toStatus} />
                <span className="text-xs text-slate-500">by {e.actorUsername ?? 'system'}</span>
              </div>
              {e.note && <p className="mt-1 text-xs text-slate-600">{e.note}</p>}
              <p className="mt-1 text-xs text-slate-400">{new Date(e.createdAt).toLocaleString()}</p>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
