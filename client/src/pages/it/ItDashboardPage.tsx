import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useCreateFromTemplate, useItDashboard } from '../../api/team';
import { Card, ReportBadge } from '../../components/dashboard/widgets';
import { IT_TEMPLATES, type ItTemplateId } from '../../../../shared/community';
import { kindLabel } from '../../../../shared/pow';

/** /it — IT interns table, review queue, one-click task templates, POW of the IT staff. */
export default function ItDashboardPage() {
  const q = useItDashboard();
  const make = useCreateFromTemplate();
  const [msg, setMsg] = useState<string | null>(null);
  if (q.isLoading) return <p className="p-4 text-sm text-gray-500">Loading…</p>;
  if (q.error || !q.data) return <p role="alert" className="p-4 text-sm text-red-600">{q.error?.message ?? 'Could not load the dashboard.'}</p>;
  const d = q.data;
  const kinds = [...new Set(d.pow.items.flatMap((i) => Object.keys(i.byKind)))].sort();
  const run = (t: ItTemplateId, title: string) => { setMsg(null); make.mutate(t, { onSuccess: (r) => setMsg(`${title}: created ${r.created}, already existed ${r.skipped}.`) }); };

  return (
    <div className="space-y-4 p-4">
      <h1 className="text-xl font-semibold">IT team</h1>

      <Card title="Create a task for all my IT interns (one per intern, due in 7 days)">
        <div className="flex flex-wrap gap-2">{IT_TEMPLATES.map((t) => (
          <button key={t.id} type="button" disabled={make.isPending || d.interns.length === 0} title={t.description} onClick={() => run(t.id, t.title)} className="rounded-md border px-3 py-1.5 text-sm hover:bg-gray-50 disabled:opacity-50">{t.title}</button>
        ))}</div>
        {msg && <p role="status" className="mt-2 text-sm text-emerald-700">{msg}</p>}
        {make.error && <p role="alert" className="mt-2 text-sm text-red-600">{make.error.message}</p>}
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Task approval queue">
          {d.reviewQueue.tasks.length === 0 ? <p className="text-sm text-gray-500">No task is waiting.</p> : (
            <ul className="divide-y text-sm">{d.reviewQueue.tasks.map((t) => <li key={t.id} className="flex justify-between gap-2 py-1.5"><span className="truncate">{t.title}</span><span className="shrink-0 text-gray-600">{t.assignee}</span></li>)}</ul>
          )}
          <Link to="/it/tasks" className="mt-3 inline-block text-sm text-emerald-700 hover:underline">Review in Tasks →</Link>
        </Card>
        <Card title="Reports to review">
          {d.reviewQueue.reports.length === 0 ? <p className="text-sm text-gray-500">No report is waiting.</p> : (
            <ul className="divide-y text-sm">{d.reviewQueue.reports.map((r) => <li key={r.id} className="flex justify-between gap-2 py-1.5"><span>{r.internUsername}</span><span className="text-gray-600">{r.day}</span></li>)}</ul>
          )}
          <Link to="/it/reports" className="mt-3 inline-block text-sm text-emerald-700 hover:underline">Open reports →</Link>
        </Card>
      </div>

      <Card title="IT interns" className="overflow-x-auto p-0">
        {d.interns.length === 0 ? <p className="p-4 text-sm text-gray-500">No IT interns under you yet.</p> : (
          <table className="w-full min-w-[480px] text-sm">
            <thead className="text-left text-xs text-gray-500"><tr><th className="px-4 py-2">Intern</th><th className="px-2 py-2">Tasks open</th><th className="px-2 py-2">To review</th><th className="px-2 py-2">Report today</th></tr></thead>
            <tbody>{d.interns.map((i) => (
              <tr key={i.id} className="border-t"><td className="px-4 py-2 font-medium">{i.username}</td><td className="px-2 py-2">{i.tasksOpen}</td><td className="px-2 py-2">{i.tasksSubmitted}</td><td className="px-2 py-2"><ReportBadge status={i.reportStatus} /></td></tr>
            ))}</tbody>
          </table>
        )}
      </Card>

      <Card title={`POW of the IT staff · ${d.pow.from} → ${d.pow.to}`} className="overflow-x-auto p-0">
        {d.pow.items.length === 0 ? <p className="p-4 text-sm text-gray-500">Nothing logged.</p> : (
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-gray-500"><tr><th className="px-4 py-2">User</th>{kinds.map((k) => <th key={k} className="px-2 py-2 text-right">{kindLabel(k)}</th>)}<th className="px-2 py-2 text-right">Total</th></tr></thead>
            <tbody>{d.pow.items.map((r) => (
              <tr key={r.userId} className="border-t"><td className="px-4 py-2">{r.username}</td>{kinds.map((k) => <td key={k} className="px-2 py-2 text-right">{(r.byKind as Record<string, number>)[k] ?? '—'}</td>)}<td className="px-2 py-2 text-right font-medium">{r.total}</td></tr>
            ))}</tbody>
          </table>
        )}
        <p className="px-4 pb-3 text-xs text-gray-500"><Link to="/it/pow" className="text-emerald-700 hover:underline">Log my POW →</Link></p>
      </Card>
    </div>
  );
}
