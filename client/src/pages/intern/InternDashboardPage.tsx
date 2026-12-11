import { Link } from 'react-router-dom';
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis } from 'recharts';
import { useInternDashboard } from '../../api/dashboard';
import { SeasonBanner } from '../../components/SeasonBanner';
import { Bar, Card, ChainList, PipelineBars, Ring, Stat, reportText } from '../../components/dashboard/widgets';

/** /intern — "how am I doing today". */
export default function InternDashboardPage() {
  const q = useInternDashboard();
  if (q.isLoading) return <p className="p-4 text-sm text-gray-500">Loading…</p>;
  if (q.error || !q.data) return <p role="alert" className="p-4 text-sm text-red-600">{q.error?.message ?? 'Could not load the dashboard.'}</p>;
  const d = q.data;
  const reportDone = ['submitted', 'manager_approved', 'hr_reviewed'].includes(d.reportToday.status);
  const week = d.dot.week.map((w) => ({ ...w, label: w.day.slice(5) }));

  return (
    <div className="space-y-4 p-4">
      <h1 className="text-xl font-semibold">Today</h1>

      <SeasonBanner />

      <div className="grid gap-4 md:grid-cols-3">
        <Card title="Messages today" className="flex items-center gap-4">
          <Ring value={d.today.msgs} target={d.today.target} label="messages" />
          <div className="text-sm text-gray-600">
            {d.today.msgs >= d.today.target ? 'Target reached. Nice work.' : `${d.today.target - d.today.msgs} more to reach today’s target.`}
            <div className="mt-2"><Link to="/intern/users" className="text-emerald-700 underline">Open My Users</Link></div>
          </div>
        </Card>

        <Card title="Dot score">
          <div className="flex items-baseline gap-4">
            <div><div className="text-3xl font-semibold tabular-nums">{d.dot.today > 0 ? `+${d.dot.today}` : d.dot.today}</div><div className="text-xs text-gray-500">today</div></div>
            <div><div className="text-xl tabular-nums text-gray-700">{d.dot.total}</div><div className="text-xs text-gray-500">total</div></div>
          </div>
          <div className="mt-2 h-20" aria-label="Dot change over the last 7 days">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={week} margin={{ top: 4, right: 4, bottom: 0, left: 4 }}>
                <XAxis dataKey="label" tick={{ fontSize: 10 }} axisLine={false} tickLine={false} />
                <Tooltip formatter={(v) => [String(v), 'Dot change']} labelFormatter={(l) => String(l)} />
                <Area type="monotone" dataKey="delta" stroke="#059669" fill="#d1fae5" strokeWidth={2} isAnimationActive={false} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card title="Daily report">
          <div className="text-lg font-medium">{reportText(d.reportToday.status)}</div>
          <p className="mt-1 text-sm text-gray-500">{reportDone ? 'Your report for today is in.' : 'Submit before the day ends.'}</p>
          <Link to="/intern/reports" className="mt-3 inline-block rounded-md bg-emerald-600 px-3 py-1.5 text-sm text-white">
            {d.reportToday.status === 'none' ? 'Start today’s report' : d.reportToday.status === 'draft' || d.reportToday.status === 'returned' ? 'Continue report' : 'View report'}
          </Link>
        </Card>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <Card title="Pipeline"><PipelineBars counts={d.pipeline} /></Card>

        <Card title="Tasks">
          <div className="grid grid-cols-3 gap-2">
            <Stat label="Open to collect" value={d.tasks.open} to="/intern/tasks" />
            <Stat label="In progress" value={d.tasks.inProgress} to="/intern/tasks" />
            <Stat label="Due today" value={d.tasks.dueToday} to="/intern/tasks" />
          </div>
        </Card>

        <Card title="Salary progress (this month)">
          <div className="mb-2 flex items-baseline justify-between text-sm">
            <span className="tabular-nums"><span className="text-2xl font-semibold">{d.salary.points}</span> / {d.salary.target} points</span>
            <span className="text-gray-500">{d.salary.progressPct}%</span>
          </div>
          <Bar pct={d.salary.progressPct} tone={d.salary.progressPct >= 100 ? 'emerald' : 'amber'} />
          <Link to="/intern/salary" className="mt-3 inline-block text-sm text-emerald-700 underline">Details</Link>
        </Card>
      </div>

      <Card title="My chain"><ChainList chain={d.chain} /></Card>
    </div>
  );
}
