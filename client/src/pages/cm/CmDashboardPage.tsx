import { Link } from 'react-router-dom';
import { useCmDashboard, type HealthReportRow } from '../../api/team';
import { Card, ReportBadge } from '../../components/dashboard/widgets';
import { SENTIMENT_LABEL } from '../../../../shared/community';
import { timeAgo } from '../../lib/timeAgo';

const BADGE: Record<string, string> = { pending: 'bg-amber-100 text-amber-800', approved: 'bg-emerald-100 text-emerald-800', rejected: 'bg-red-100 text-red-800', cancelled: 'bg-gray-100 text-gray-700' };
export const HealthBadge = ({ s }: { s: HealthReportRow['status'] }) => <span className={`rounded-full px-2 py-0.5 text-xs ${BADGE[s]}`}>{s}</span>;

/** /cm — today's posts, engagement tasks, my CS / community interns, community health + approval status, bad-review reports. */
export default function CmDashboardPage() {
  const q = useCmDashboard();
  if (q.isLoading) return <p className="p-4 text-sm text-gray-500">Loading…</p>;
  if (q.error || !q.data) return <p role="alert" className="p-4 text-sm text-red-600">{q.error?.message ?? 'Could not load the dashboard.'}</p>;
  const d = q.data;
  const ok = d.postsToday.done >= d.postsToday.expected;
  const last = d.healthReports[0];
  return (
    <div className="space-y-4 p-4">
      <h1 className="text-xl font-semibold">Community</h1>
      <div className="grid gap-4 md:grid-cols-3">
        <Card title="Posts today">
          <p className={`inline-block rounded-full px-3 py-1 text-lg font-semibold ${ok ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-800'}`}>posts {d.postsToday.done}/{d.postsToday.expected}{ok ? ' ✓' : ''}</p>
          <Link to="/cm/pow" className="mt-3 block text-sm text-emerald-700 hover:underline">Log a post →</Link>
        </Card>
        <Card title="Engagement tasks today">
          <p className="text-3xl font-semibold">{d.teamTasks.engagementToday.total}</p>
          <p className="text-sm text-gray-500">{d.teamTasks.engagementToday.submitted} submitted · {d.teamTasks.engagementToday.approved} approved</p>
        </Card>
        <Card title="Community health">
          {last ? <p className="text-sm"><HealthBadge s={last.status} /> <span className="ml-1">{last.day} · {last.sentiment ? SENTIMENT_LABEL[last.sentiment] : '—'} · {last.badReviews ?? 0} bad reviews</span></p> : <p className="text-sm text-gray-500">No report filed yet.</p>}
          <p className="mt-1 text-xs text-gray-500">{d.approvals.pending ?? 0} waiting for the Co-President</p>
          <Link to="/cm/health" className="mt-3 block text-sm text-emerald-700 hover:underline">File / see reports →</Link>
        </Card>
      </div>

      <Card title="CS / community interns" className="overflow-x-auto p-0">
        {d.csInterns.length === 0 ? <p className="p-4 text-sm text-gray-500">No CS or community interns under you yet.</p> : (
          <table className="w-full min-w-[480px] text-sm">
            <thead className="text-left text-xs text-gray-500"><tr><th className="px-4 py-2">Intern</th><th className="px-2 py-2">Pool</th><th className="px-2 py-2">Tasks open</th><th className="px-2 py-2">To review</th><th className="px-2 py-2">Report today</th></tr></thead>
            <tbody>{d.csInterns.map((i) => (
              <tr key={i.id} className="border-t"><td className="px-4 py-2 font-medium">{i.username}</td><td className="px-2 py-2">{i.pool}</td><td className="px-2 py-2">{i.tasksOpen}</td><td className="px-2 py-2">{i.tasksSubmitted}</td><td className="px-2 py-2"><ReportBadge status={i.reportStatus} /></td></tr>
            ))}</tbody>
          </table>
        )}
      </Card>

      <Card title="Bad-review reports">
        {d.badReviewReports.length === 0 ? <p className="text-sm text-gray-500">No report with bad reviews.</p> : (
          <ul className="divide-y text-sm">{d.badReviewReports.map((h) => (
            <li key={h.approvalId} className="flex flex-wrap items-start justify-between gap-2 py-2">
              <span><strong>{h.badReviews}</strong> bad reviews · {h.day}{h.notes && <span className="block text-xs text-gray-600">{h.notes}</span>}</span>
              <span className="text-xs text-gray-500"><HealthBadge s={h.status} /> {timeAgo(h.createdAt)}</span>
            </li>
          ))}</ul>
        )}
      </Card>
    </div>
  );
}
