import { Link } from 'react-router-dom';
import { useOverview, usePeopleHealth, type HealthFlag } from '../../api/cases';
import { Bar, Card, Stat } from '../../components/dashboard/widgets';

const FLAG_TEXT: Record<HealthFlag, string> = { missing_reports: 'Missing reports', no_activity: 'No activity', negative_dot: 'Negative dot week' };

/** /hr — people health, manager cards, compliance. */
export default function HrDashboardPage() {
  const health = usePeopleHealth();
  const overview = useOverview();
  if (health.isLoading || overview.isLoading) return <p className="p-4 text-sm text-gray-500">Loading…</p>;
  if (health.error || overview.error || !health.data || !overview.data) return <p role="alert" className="p-4 text-sm text-red-600">{(health.error ?? overview.error)?.message ?? 'Could not load.'}</p>;
  const o = overview.data;
  const rows = [...health.data].sort((a, b) => b.flags.length - a.flags.length || a.username.localeCompare(b.username));

  return (
    <div className="space-y-4 p-4">
      <h1 className="text-xl font-semibold">People health</h1>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card title="Report compliance (last 7 days)" className="sm:col-span-2">
          <div className="mb-2 flex items-baseline justify-between"><span className="text-3xl font-semibold tabular-nums">{o.compliance.pct}%</span><span className="text-xs text-gray-500">{o.compliance.submitted} of {o.compliance.expected} reports</span></div>
          <Bar pct={o.compliance.pct} tone={o.compliance.pct >= 90 ? 'emerald' : o.compliance.pct >= 70 ? 'amber' : 'red'} />
        </Card>
        <Stat label="Reports to review" value="Open" to="/hr/reports" />
        <Stat label="Red-dot causes" value="Open" to="/hr/red-dots" />
      </div>

      <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
        {o.managers.map((m) => (
          <Card key={m.managerId ?? 'none'} title={m.username}>
            <dl className="grid grid-cols-2 gap-y-1 text-sm">
              <dt className="text-gray-500">Interns</dt><dd className="text-right tabular-nums">{m.interns}</dd>
              <dt className="text-gray-500">Msgs (7d)</dt><dd className="text-right tabular-nums">{m.msgs7d}</dd>
              <dt className="text-gray-500">Sold (7d)</dt><dd className="text-right tabular-nums">{m.sold7d}</dd>
              <dt className="text-gray-500">Dot (7d)</dt><dd className="text-right tabular-nums">{m.dotWeek}</dd>
              <dt className="text-gray-500">Compliance</dt><dd className="text-right tabular-nums">{m.compliancePct}%</dd>
              <dt className="text-gray-500">Needs attention</dt><dd className={`text-right tabular-nums ${m.flagged ? 'text-red-600' : ''}`}>{m.flagged}</dd>
            </dl>
          </Card>
        ))}
      </div>

      <Card title="Interns" className="overflow-x-auto p-0">
        <table className="w-full min-w-[720px] text-sm">
          <thead className="text-left text-xs text-gray-500"><tr>
            <th className="px-4 py-2">Intern</th><th className="px-2 py-2">Manager</th><th className="px-2 py-2">Missing reports (7d)</th>
            <th className="px-2 py-2">Days without activity</th><th className="px-2 py-2">Dot (week)</th><th className="px-2 py-2">Flags</th>
          </tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.internId} className="border-t">
                <td className="px-4 py-2 font-medium">{r.username}</td>
                <td className="px-2 py-2 text-gray-600">{r.managerUsername ?? '—'}</td>
                <td className="px-2 py-2 tabular-nums">{r.missingReports7d} <span className="text-gray-400">/ {r.expectedReports7d}</span></td>
                <td className="px-2 py-2 tabular-nums">{r.noActivityDays}</td>
                <td className="px-2 py-2 tabular-nums">{r.dotWeek > 0 ? `+${r.dotWeek}` : r.dotWeek}</td>
                <td className="px-2 py-2"><div className="flex flex-wrap gap-1">{r.flags.length ? r.flags.map((f) => <span key={f} className="rounded-full bg-red-50 px-2 py-0.5 text-xs text-red-700 ring-1 ring-red-200">{FLAG_TEXT[f]}</span>) : <span className="text-xs text-emerald-700">OK</span>}</div></td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 && <p className="p-4 text-sm text-gray-500">No active interns.</p>}
      </Card>
      <p className="text-xs text-gray-400">Reports window: the 7 full days before today. <Link to="/hr/hierarchy" className="underline">Hierarchy</Link></p>
    </div>
  );
}
