import type { ReactNode } from 'react';
import type { Task } from '../../api/tasks';
import { Badge } from '../ui';
import ProgressBar from './ProgressBar';
import StatusBadge from './StatusBadge';
import { KIND_LABEL, fmtDue, isOverdue } from './taskUi';

/** One task as a card: kind, due date (red when overdue), done/target bar. `action` is an optional button (e.g. Collect). */
export default function TaskCard({ task, onOpen, action, showStatus = true }: {
  task: Task; onOpen: () => void; action?: ReactNode; showStatus?: boolean;
}) {
  const overdue = isOverdue(task);
  return (
    <article
      className={`rounded-lg border bg-white p-3 shadow-sm transition hover:shadow ${overdue ? 'border-red-300' : 'border-slate-200'}`}
    >
      <button type="button" onClick={onOpen} className="block w-full space-y-2 text-left" aria-label={`Open task ${task.title}`}>
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge tone="gray">{KIND_LABEL[task.kind]}</Badge>
          {showStatus && <StatusBadge status={task.status} />}
          {overdue && <Badge tone="red">Overdue</Badge>}
        </div>
        <h3 className="break-words text-sm font-semibold text-slate-900">{task.title}</h3>
        <p className={`text-xs ${overdue ? 'font-medium text-red-600' : 'text-slate-500'}`}>Due: {fmtDue(task.dueAt)}</p>
        <ProgressBar done={task.done} target={task.target} tone={task.status === 'approved' ? 'green' : overdue ? 'red' : 'indigo'} />
      </button>
      {task.status === 'rejected' && task.reviewNote && (
        <p className="mt-2 rounded bg-red-50 px-2 py-1 text-xs text-red-700">Rejected: {task.reviewNote}</p>
      )}
      {action && <div className="mt-3">{action}</div>}
    </article>
  );
}
