import { useState } from 'react';
import { useFunnel, useLeaderboard, useRevenue, type FunnelStage } from '../../api/analytics';
import { Bar, Card } from '../../components/dashboard/widgets';

const dhakaToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date());
const shift = (d: string, n: number) => { const [y, m, x] = d.split('-').map(Number) as [number, number, number]; return new Date(Date.UTC(y, m - 1, x + n)).toISOString().slice(0, 10); };
const usd = (n: number) => `$${n.toFixed(2)}`;
const input = 'mt-1 block w-full rounded-md border px-2 py-1 text-sm';
const STAGE_LABEL: Record<FunnelStage, string> = { messaged: 'Messaged', replied: 'Replied', interested: 'Interested', convinced: 'Convinced', sold: 'Sold' };
const tone = (pct: number | null) => (pct === null ? 'amber' : pct >= 100 ? 'emerald' : pct >= 60 ? 'amber' : 'red') as 'emerald' | 'amber' | 'red';

/** /admin/analytics — funnel (with % between stages), leaderboard, revenue vs target. */
export default function AnalyticsPage() {
  const [to, setTo] = useState(dhakaToday());
  const [from, setFrom] = useState(shift(dhakaToday(), -29));
  const [month, setMonth] = useState(dhakaToday().slice(0, 7));
  const funnel = useFunnel({ from, to });
  const board = useLeaderboard({ from, to });
  const rev = useRevenue(month);

  return (
    <div className="space-y-4 p-4">
      <h1 className="text-xl font-semibold">Analytics</h1>

      <Card>
        <div className="grid max-w-md gap-3 sm:grid-cols-2">
          <label className="text-sm">From<input type="date" className={input} value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} /></label>
          <label className="text-sm">To<input type="date" className={input} value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} /></label>
        </div>
        <p className="mt-2 text-xs text-gray-500">Funnel and leaderboard use this period (Dhaka days, at most one year). Revenue has its own month.</p>
      </Card>

      <Card title="Funnel — leads that reached each stage">
        {funnel.isLoading && <p className="text-sm text-gray-500">Loading…</p>}
        {funnel.error && <p role="alert" className="text-sm text-red-600">{funnel.error.message}</p>}
        {funnel.data && (
          <ol className="space-y-1">
            {funnel.data.stages.map((s, i) => (
              <li key={s.stage}>
                {i > 0 && <div className="py-1 pl-2 text-xs text-gray-500">↓ {s.pctOfPrev === null ? '—' : `${s.pctOfPrev}%`} of {STAGE_LABEL[funnel.data!.stages[i - 1]!.stage].toLowerCase()}</div>}
                <div className="flex items-center gap-3">
                  <span className="w-24 shrink-0 text-sm">{STAGE_LABEL[s.stage]}</span>
                  <div className="flex-1"><Bar pct={i === 0 ? (s.reached ? 100 : 0) : (s.pctOfFirst ?? 0)} tone="emerald" /></div>
                  <span className="w-28 shrink-0 text-right text-sm tabular-nums">{s.reached}{i > 0 && s.pctOfFirst !== null && <span className="text-gray-400"> · {s.pctOfFirst}%</span>}</span>
                </div>
              </li>
            ))}
          </ol>
        )}
        <p className="mt-3 text-xs text-gray-400">A lead counts once per stage. A lead that jumped ahead (e.g. straight to “convinced”) also counts for the stages before it.</p>
      </Card>

      <Card title="Leaderboard" className="overflow-x-auto p-0">
        <table className="w-full min-w-[720px] text-sm">
          <thead className="text-left text-xs text-gray-500"><tr>
            <th className="px-4 py-2">#</th><th className="px-2 py-2">Intern</th><th className="px-2 py-2">Manager</th>
            <th className="px-2 py-2 text-right">Points</th><th className="px-2 py-2 text-right">Verified sales</th><th className="px-2 py-2 text-right">Dot</th><th className="px-4 py-2 text-right">Messages</th>
          </tr></thead>
          <tbody>
            {board.data?.rows.map((r) => (
              <tr key={r.internId} className="border-t">
                <td className="px-4 py-2 tabular-nums text-gray-500">{r.rank}</td>
                <td className="px-2 py-2 font-medium">{r.username}{!r.isActive && <span className="ml-2 text-xs text-gray-400">inactive</span>}</td>
                <td className="px-2 py-2 text-gray-600">{r.managerUsername ?? '—'}</td>
                <td className="px-2 py-2 text-right tabular-nums">{r.points}</td>
                <td className="px-2 py-2 text-right tabular-nums">{r.sales}</td>
                <td className={`px-2 py-2 text-right tabular-nums ${r.dotSum < 0 ? 'text-red-600' : ''}`}>{r.dotSum > 0 ? `+${r.dotSum}` : r.dotSum}</td>
                <td className="px-4 py-2 text-right tabular-nums">{r.messages}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {board.isLoading && <p className="p-4 text-sm text-gray-500">Loading…</p>}
        {board.error && <p role="alert" className="p-4 text-sm text-red-600">{board.error.message}</p>}
        {board.data?.rows.length === 0 && <p className="p-4 text-sm text-gray-500">No interns in this period.</p>}
        <p className="px-4 pb-3 text-xs text-gray-400">Dot = net dot change in the period. Messages = first touches. Sales and points = verified sales only.</p>
      </Card>

      <Card title="Revenue vs target">
        <label className="mb-3 block max-w-[10rem] text-sm">Month<input type="month" className={input} value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} /></label>
        {rev.isLoading && <p className="text-sm text-gray-500">Loading…</p>}
        {rev.error && <p role="alert" className="text-sm text-red-600">{rev.error.message}</p>}
        {rev.data && (
          <div className="space-y-4">
            <div>
              <div className="mb-1 flex items-baseline justify-between"><span className="text-3xl font-semibold tabular-nums">{usd(rev.data.revenueUsd)}</span><span className="text-xs text-gray-500">target {usd(rev.data.target.mrrUsd)}{rev.data.progress.revenuePct !== null && ` · ${rev.data.progress.revenuePct}%`}</span></div>
              <Bar pct={Math.min(100, rev.data.progress.revenuePct ?? 0)} tone={tone(rev.data.progress.revenuePct)} />
            </div>
            <div>
              <div className="mb-1 flex items-baseline justify-between"><span className="text-sm">Paying users: <b className="tabular-nums">{rev.data.users}</b> <span className="text-gray-500">({rev.data.sales['1m']} × 1 month, {rev.data.sales['6m']} × 6 months)</span></span><span className="text-xs text-gray-500">target {rev.data.target.monthlyUsersTarget}{rev.data.progress.usersPct !== null && ` · ${rev.data.progress.usersPct}%`}</span></div>
              <Bar pct={Math.min(100, rev.data.progress.usersPct ?? 0)} tone={tone(rev.data.progress.usersPct)} />
            </div>
            <dl className="grid max-w-md grid-cols-2 gap-y-1 text-sm">
              <dt className="text-gray-500">ARPU</dt><dd className="text-right tabular-nums">{usd(rev.data.arpuUsd)} <span className="text-gray-400">/ target {usd(rev.data.target.arpuUsd)}</span></dd>
              <dt className="text-gray-500">If all 6-month sales were discounted</dt><dd className="text-right tabular-nums">{usd(rev.data.revenueAtDiscountUsd)}</dd>
            </dl>
            <p className="text-xs text-gray-400">Verified sales of the month × plan prices from Settings → Prices. A sale does not record whether the 6-month discount was given, so the revenue is at list price; the real figure is between the two amounts shown.</p>
          </div>
        )}
      </Card>
    </div>
  );
}
