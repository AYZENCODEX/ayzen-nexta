import { Link } from 'react-router-dom';
import { useManagerDashboard } from '../../api/dashboard';
import { Card, FlagChip, ReportBadge, Stat } from '../../components/dashboard/widgets';

/** /manager — "which of my interns needs attention". Flags come from the server, nothing is computed here. */
export default function ManagerDashboardPage() {
  const q = useManagerDashboard();
  if (q.isLoading) return <p className="p-4 text-sm text-gray-500">Loading…</p>;
  if (q.error || !q.data) return <p role="alert" className="p-4 text-sm text-red-600">{q.error?.message ?? 'Could not load the dashboard.'}</p>;
  const d = q.data;
  // interns with flags first, then by name
  const rows = [...d.interns].sort((a, b) => b.flags.length - a.flags.length || a.username.localeCompare(b.username));

  return (
    <div className="space-y-4 p-4">
      <h1 className="text-xl font-semibold">My interns</h1>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Stat label="Unassigned leads" value={d.pool.unassigned} to="/manager/leads" />
        <Stat label="Assigned, not worked" value={d.pool.assignedUnworked} to="/manager/leads" />
        <Stat label="Reports to review" value={d.pending.reports} to="/manager/reports" />
        <Stat label="Sales to verify" value={d.pending.sales} to="/manager/sales" />
        <Stat label="Tasks to review" value={d.pending.tasks} to="/manager/tasks" />
      </div>

      <Card title={`Today · targets: ${d.targets.msgsPerDay} msgs/day, 1 sale per ${d.targets.daysPerSale} days, ${d.targets.salesPerMonth} sales/month`} className="overflow-x-auto p-0">
        {rows.length === 0 ? (
          <p className="p-4 text-sm text-gray-500">No interns under you yet.</p>
        ) : (
          <table className="w-full min-w-[720px] text-sm">
            <thead className="text-left text-xs text-gray-500">
              <tr>
                <th className="px-4 py-2">Intern</th><th className="px-2 py-2">Msgs today</th><th className="px-2 py-2">Report</th>
                <th className="px-2 py-2">Dot (week)</th><th className="px-2 py-2">Sales {d.targets.daysPerSale}d</th><th className="px-2 py-2">Sales month</th><th className="px-2 py-2">Flags</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((i) => (
                <tr key={i.id} className="border-t">
                  <td className="px-4 py-2 font-medium">{i.username}</td>
                  <td className="px-2 py-2 tabular-nums"><span className={i.msgsToday >= i.target ? 'text-emerald-700' : 'text-gray-900'}>{i.msgsToday}</span><span className="text-gray-400"> / {i.target}</span></td>
                  <td className="px-2 py-2"><ReportBadge status={i.reportStatus} /></td>
                  <td className="px-2 py-2 tabular-nums">{i.dotWeek > 0 ? `+${i.dotWeek}` : i.dotWeek}</td>
                  <td className="px-2 py-2 tabular-nums">{i.sales3d}</td>
                  <td className="px-2 py-2 tabular-nums">{i.salesMonth} <span className="text-gray-400">/ {d.targets.salesPerMonth}</span></td>
                  <td className="px-2 py-2"><div className="flex flex-wrap gap-1">{i.flags.length ? i.flags.map((f) => <FlagChip key={f} flag={f} days={d.targets.daysPerSale} />) : <span className="text-xs text-emerald-700">On track</span>}</div></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      <p className="text-xs text-gray-400">Numbers refresh every minute. <Link to="/manager/interns" className="underline">Manage interns</Link></p>
    </div>
  );
}
