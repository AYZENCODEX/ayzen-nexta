// S16 — /intern/tasks: collect tasks from the open pool, work on my tasks, submit proof.
import { useState } from 'react';
import { keepPreviousData, useQuery, type UseQueryResult } from '@tanstack/react-query';
import { dhakaMonth } from '../../../shared/time';
import { listAllTasks, listTasks, type Task } from '../api/tasks';
import TaskCard from '../components/tasks/TaskCard';
import TaskDrawer from '../components/tasks/TaskDrawer';
import { COLUMNS, columnOf, monthProgress } from '../components/tasks/taskUi';
import { useTaskActions } from '../components/tasks/useTaskActions';
import { errMessage } from '../components/userUi';
import { Button, Card, EmptyState, Pagination, Spinner } from '../components/ui';

type Tab = 'pool' | 'mine';

export default function InternTasksPage() {
  const [tab, setTab] = useState<Tab>('mine');
  const [openId, setOpenId] = useState<string | null>(null);
  const mine = useQuery({ queryKey: ['tasks', 'mine'], queryFn: () => listAllTasks({ mine: true }) });

  const stat = monthProgress(mine.data ?? [], dhakaMonth());

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="text-xl font-semibold">Task progress</h1>
        <p className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm shadow-sm" aria-live="polite">
          Task progress <b className="tabular-nums">{stat.approved}/{stat.total}</b> approved this month
        </p>
      </div>

      <div role="tablist" className="flex w-fit gap-1 rounded-lg bg-slate-100 p-1">
        {([['mine', 'My tasks'], ['pool', 'Open pool']] as const).map(([key, label]) => (
          <button
            key={key} role="tab" aria-selected={tab === key} onClick={() => setTab(key)}
            className={`rounded-md px-3 py-1.5 text-sm font-medium transition ${tab === key ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
          >{label}</button>
        ))}
      </div>

      {tab === 'pool' ? <OpenPool onOpen={setOpenId} /> : <MyBoard query={mine} onOpen={setOpenId} />}
      <TaskDrawer taskId={openId} onClose={() => setOpenId(null)} />
    </div>
  );
}

function OpenPool({ onOpen }: { onOpen: (id: string) => void }) {
  const [page, setPage] = useState(1);
  const { claim } = useTaskActions();
  const pool = useQuery({
    queryKey: ['tasks', 'pool', page],
    queryFn: () => listTasks({ open: true, page, pageSize: 12 }),
    placeholderData: keepPreviousData,
  });

  if (pool.isLoading) return <div className="grid place-items-center py-10"><Spinner /></div>;
  if (pool.isError || !pool.data) {
    return <EmptyState title="Could not load the open pool" hint={errMessage(pool.error)} action={<Button onClick={() => pool.refetch()}>Try again</Button>} />;
  }
  if (pool.data.items.length === 0) {
    return <Card><EmptyState title="The open pool is empty" hint="New tasks from your manager show up here. Check back soon." /></Card>;
  }
  return (
    <div className="space-y-3">
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {pool.data.items.map((t) => (
          <li key={t.id}>
            <TaskCard
              task={t} showStatus={false} onOpen={() => onOpen(t.id)}
              action={
                <Button
                  className="w-full" loading={claim.isPending && claim.variables === t.id}
                  disabled={claim.isPending} onClick={() => claim.mutate(t.id)}
                >Collect</Button>
              }
            />
          </li>
        ))}
      </ul>
      <Pagination page={pool.data.page} pageSize={pool.data.pageSize} total={pool.data.total} onChange={setPage} />
    </div>
  );
}

function MyBoard({ query, onOpen }: { query: UseQueryResult<Task[]>; onOpen: (id: string) => void }) {
  if (query.isLoading) return <div className="grid place-items-center py-10"><Spinner /></div>;
  if (query.isError || !query.data) {
    return <EmptyState title="Could not load your tasks" hint={errMessage(query.error)} action={<Button onClick={() => query.refetch()}>Try again</Button>} />;
  }
  if (query.data.length === 0) {
    return <Card><EmptyState title="You have no tasks yet" hint="Collect one from the Open pool tab, or wait for your manager to assign one." /></Card>;
  }
  return (
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
      {COLUMNS.map((c) => {
        const items = query.data.filter((t) => columnOf(t.status) === c.key);
        return (
          <section key={c.key} aria-label={c.label} className="space-y-3 rounded-lg bg-slate-100 p-3">
            <h2 className="flex items-center justify-between text-sm font-semibold text-slate-700">
              {c.label}<span className="rounded-full bg-white px-2 text-xs text-slate-600">{items.length}</span>
            </h2>
            {items.length === 0
              ? <p className="py-4 text-center text-xs text-slate-400">Nothing here</p>
              : items.map((t) => <TaskCard key={t.id} task={t} onOpen={() => onOpen(t.id)} />)}
          </section>
        );
      })}
    </div>
  );
}
