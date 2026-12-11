// S16 — /manager/tasks, /hr/tasks, /it/tasks: create tasks, review queue, team task table, per-intern summary.
import { useEffect, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { TASK_KINDS, TASK_STATUSES, type TaskKind, type TaskStatus } from '../../../shared/tasks';
import { dhakaMonth } from '../../../shared/time';
import { listAllTasks, listTasks } from '../api/tasks';
import CreateTaskModal from '../components/tasks/CreateTaskModal';
import ProgressBar from '../components/tasks/ProgressBar';
import ReviewActions from '../components/tasks/ReviewActions';
import StatusBadge from '../components/tasks/StatusBadge';
import TaskDrawer from '../components/tasks/TaskDrawer';
import { KIND_LABEL, STATUS_LABEL, fmtDue, isOverdue, summarizeByIntern } from '../components/tasks/taskUi';
import { errMessage } from '../components/userUi';
import { Badge, Button, Card, EmptyState, Pagination, Select, Spinner, Table, TBody, Td, Th, THead, Tr } from '../components/ui';

const PAGE_SIZE = 20;

export default function TaskBoardPage({ internRole = 'intern' }: { internRole?: 'intern' | 'it_intern' }) {
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">Tasks</h1>
        <Button onClick={() => setCreating(true)}>New task</Button>
      </div>
      <ReviewQueue onOpen={setOpenId} />
      <InternSummary />
      <TeamTasks onOpen={setOpenId} />
      <CreateTaskModal open={creating} onClose={() => setCreating(false)} internRole={internRole} />
      <TaskDrawer taskId={openId} onClose={() => setOpenId(null)} />
    </div>
  );
}

function ReviewQueue({ onOpen }: { onOpen: (id: string) => void }) {
  const q = useQuery({ queryKey: ['tasks', 'reviewing'], queryFn: () => listTasks({ reviewing: true, pageSize: 50 }) });
  return (
    <Card title={`Review queue${q.data ? ` (${q.data.total})` : ''}`}>
      {q.isLoading ? <div className="grid place-items-center py-6"><Spinner /></div>
        : q.isError || !q.data ? <EmptyState title="Could not load the review queue" hint={errMessage(q.error)} action={<Button onClick={() => q.refetch()}>Try again</Button>} />
        : q.data.items.length === 0 ? <EmptyState title="Nothing to review" hint="Submitted tasks from your interns appear here." />
        : (
          <Table>
            <THead><Tr><Th>Task</Th><Th>Intern</Th><Th>Done</Th><Th>Proof</Th><Th>Submitted</Th><Th><span className="sr-only">Actions</span></Th></Tr></THead>
            <TBody>
              {q.data.items.map((t) => (
                <Tr key={t.id} className="cursor-pointer align-top hover:bg-slate-50" onClick={() => onOpen(t.id)}>
                  <Td><div className="font-medium">{t.title}</div><div className="text-xs text-slate-500">{KIND_LABEL[t.kind]}</div></Td>
                  <Td>{t.assigneeUsername ?? '—'}</Td>
                  <Td className="tabular-nums">{t.done}/{t.target}</Td>
                  <Td className="max-w-xs text-xs text-slate-600">
                    <span className="line-clamp-2">{t.proofNote ?? (t.proofUploadId ? 'File attached' : '—')}</span>
                  </Td>
                  <Td className="whitespace-nowrap text-xs text-slate-500">{t.submittedAt ? new Date(t.submittedAt).toLocaleString() : '—'}</Td>
                  <Td onClick={(e) => e.stopPropagation()}><ReviewActions task={t} /></Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        )}
    </Card>
  );
}

/** Approved share of this month's tasks and the overdue count, per intern (computed from the scoped task list). */
function InternSummary() {
  const q = useQuery({ queryKey: ['tasks', 'all'], queryFn: () => listAllTasks({}) });
  const rows = q.data ? summarizeByIntern(q.data, dhakaMonth()) : [];
  return (
    <Card title="Intern progress">
      {q.isLoading ? <div className="grid place-items-center py-6"><Spinner /></div>
        : q.isError ? <EmptyState title="Could not load the summary" hint={errMessage(q.error)} />
        : rows.length === 0 ? <EmptyState title="No assigned tasks yet" hint="Create a task and assign it to an intern." />
        : (
          <Table>
            <THead><Tr><Th>Intern</Th><Th>Approved this month</Th><Th>Waiting for review</Th><Th>Overdue</Th></Tr></THead>
            <TBody>
              {rows.map((r) => (
                <Tr key={r.internId}>
                  <Td className="font-medium">{r.username}</Td>
                  <Td>
                    <div className="flex items-center gap-2">
                      <span className="w-24 tabular-nums">{r.approved}/{r.total} · {r.pct}%</span>
                      <div className="h-1.5 w-24 overflow-hidden rounded-full bg-slate-200"><div className="h-full bg-green-500" style={{ width: `${r.pct}%` }} /></div>
                    </div>
                  </Td>
                  <Td>{r.submitted}</Td>
                  <Td className={r.overdue > 0 ? 'font-medium text-red-600' : ''}>{r.overdue}</Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        )}
    </Card>
  );
}

function TeamTasks({ onOpen }: { onOpen: (id: string) => void }) {
  const [status, setStatus] = useState<TaskStatus | ''>('');
  const [kind, setKind] = useState<TaskKind | ''>('');
  const [page, setPage] = useState(1);
  useEffect(() => { setPage(1); }, [status, kind]);
  const params = { status, kind, page, pageSize: PAGE_SIZE };
  const q = useQuery({ queryKey: ['tasks', 'team', params], queryFn: () => listTasks(params), placeholderData: keepPreviousData });

  return (
    <Card
      title="Team tasks"
      actions={
        <div className="flex items-center gap-2">
          <Select aria-label="Filter by status" value={status} onChange={(e) => setStatus(e.target.value as TaskStatus | '')}>
            <option value="">All statuses</option>
            {TASK_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
          </Select>
          <Select aria-label="Filter by kind" value={kind} onChange={(e) => setKind(e.target.value as TaskKind | '')}>
            <option value="">All kinds</option>
            {TASK_KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
          </Select>
        </div>
      }
    >
      {q.isLoading ? <div className="grid place-items-center py-6"><Spinner /></div>
        : q.isError || !q.data ? <EmptyState title="Could not load tasks" hint={errMessage(q.error)} action={<Button onClick={() => q.refetch()}>Try again</Button>} />
        : q.data.items.length === 0 ? <EmptyState title="No tasks found" hint={status || kind ? 'Try clearing the filters.' : 'Use “New task” to create the first one.'} />
        : (
          <div className="space-y-3">
            <Table>
              <THead><Tr><Th>Task</Th><Th>Assignee</Th><Th>Status</Th><Th className="w-48">Done</Th><Th>Due</Th></Tr></THead>
              <TBody>
                {q.data.items.map((t) => {
                  const overdue = isOverdue(t);
                  return (
                    <Tr key={t.id} className="cursor-pointer hover:bg-slate-50" onClick={() => onOpen(t.id)}>
                      <Td><div className="font-medium">{t.title}</div><div className="text-xs text-slate-500">{KIND_LABEL[t.kind]}</div></Td>
                      <Td>{t.assigneeUsername ?? <Badge tone="gray">Open pool</Badge>}</Td>
                      <Td><StatusBadge status={t.status} /></Td>
                      <Td><ProgressBar done={t.done} target={t.target} tone={t.status === 'approved' ? 'green' : overdue ? 'red' : 'indigo'} /></Td>
                      <Td className={`whitespace-nowrap text-xs ${overdue ? 'font-medium text-red-600' : 'text-slate-500'}`}>
                        {fmtDue(t.dueAt)}{overdue && ' · overdue'}
                      </Td>
                    </Tr>
                  );
                })}
              </TBody>
            </Table>
            <Pagination page={q.data.page} pageSize={q.data.pageSize} total={q.data.total} onChange={setPage} />
          </div>
        )}
    </Card>
  );
}
