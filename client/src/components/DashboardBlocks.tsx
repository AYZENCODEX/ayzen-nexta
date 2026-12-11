// S28 — dashboard block registry { [blockId]: Component }. S29 adds its own ids to BLOCK_COMPONENTS and reuses BlockCard / Stat / BlockGrid.
import type { ComponentType, ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { DashboardBlock } from '../api/dashboardAdmin';
import { timeAgo } from '../lib/timeAgo';

export const Stat = ({ value, label, tone }: { value: ReactNode; label?: string; tone?: 'red' | 'green' | 'amber' }) => (
  <p className="flex items-baseline gap-2">
    <span className={`text-3xl font-semibold tabular-nums ${tone === 'red' ? 'text-red-600' : tone === 'green' ? 'text-emerald-600' : tone === 'amber' ? 'text-amber-600' : ''}`}>{value}</span>
    {label && <span className="text-sm text-gray-600">{label}</span>}
  </p>
);
const Empty = ({ children = 'Nothing to show.' }: { children?: ReactNode }) => <p className="text-sm text-gray-500">{children}</p>;
const role = (r: string | null) => (r ? r.replace('_', '-') : '—');
const money = (v: string | number) => Number(v).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Renders whatever S23 returned (revenue / funnel) without assuming its shape: arrays of objects as a table, objects as rows. */
export function GenericData({ value }: { value: unknown }) {
  if (value == null) return <Empty />;
  if (Array.isArray(value)) {
    if (!value.length) return <Empty />;
    if (typeof value[0] !== 'object' || value[0] === null) return <p className="text-sm">{value.join(', ')}</p>;
    const cols = Object.keys(value[0] as object).filter((k) => typeof (value[0] as Record<string, unknown>)[k] !== 'object');
    return (
      <table className="w-full text-sm"><thead><tr className="text-left text-xs text-gray-500">{cols.map((c) => <th key={c} className="pr-3">{c}</th>)}</tr></thead>
        <tbody>{(value as Record<string, unknown>[]).map((row, i) => <tr key={i}>{cols.map((c) => <td key={c} className="pr-3 tabular-nums">{String(row[c] ?? '—')}</td>)}</tr>)}</tbody></table>
    );
  }
  if (typeof value === 'object') {
    return (
      <dl className="space-y-1 text-sm">
        {Object.entries(value as Record<string, unknown>).map(([k, v]) => (
          <div key={k} className="flex justify-between gap-3"><dt className="text-gray-600">{k}</dt><dd className="text-right tabular-nums">{typeof v === 'object' && v !== null ? <GenericData value={v} /> : String(v ?? '—')}</dd></div>
        ))}
      </dl>
    );
  }
  return <p className="text-sm">{String(value)}</p>;
}

type P = { data: any };
type ApprovalItem = { id: string; title: string; kind: string; status: string; currentRole: string | null; requesterUsername: string; createdAt: string };
const ApprovalList = ({ data, what }: P & { what: string }) => (
  <div className="space-y-2">
    <Stat value={data.total} label={what} tone={data.total ? 'amber' : undefined} />
    <ul className="divide-y text-sm">
      {(data.items as ApprovalItem[]).map((a) => (
        <li key={a.id} className="py-1.5"><Link to={`/admin/approvals?open=${a.id}`} className="font-medium hover:underline">{a.title}</Link>
          <span className="block text-xs text-gray-500">{a.kind} · {a.requesterUsername} · {a.status === 'pending' ? `waiting for ${role(a.currentRole)}` : a.status} · {timeAgo(a.createdAt)}</span></li>
      ))}
    </ul>
  </div>
);
type RunRow = { id: string; period: string; status: string; total: string; entries: number };
const RunList = ({ runs }: { runs: RunRow[] }) => runs.length ? (
  <ul className="divide-y text-sm">{runs.map((r) => <li key={r.id} className="flex justify-between py-1.5"><span>{r.period} <span className="text-xs text-gray-500">{r.status} · {r.entries} entries</span></span><span className="tabular-nums">{money(r.total)}</span></li>)}</ul>
) : <Empty />;
const Names = ({ items }: { items: { username: string }[] }) => items.length ? <p className="text-xs text-gray-600">{items.map((i) => i.username).join(', ')}</p> : null;

export const BLOCK_COMPONENTS: Record<string, ComponentType<P>> = {
  revenue: ({ data }) => <div><p className="mb-1 text-xs text-gray-500">{data.month}</p><GenericData value={data.revenue} /></div>,
  sales_vs_target: ({ data }) => <div><p className="mb-1 text-xs text-gray-500">{data.month}</p><GenericData value={data.revenue} /></div>,
  funnel: ({ data }) => <div><p className="mb-1 text-xs text-gray-500">{data.from} → {data.to}</p><GenericData value={data.funnel} /></div>,
  approvals_waiting: ({ data }) => <ApprovalList data={data} what="pending in total" />,
  approvals_inbox: ({ data }) => <ApprovalList data={data} what="waiting for you" />,
  my_requests: ({ data }) => <ApprovalList data={data} what="requests by you" />,
  pow_variance_count: ({ data }) => <Stat value={data.count} label="below expectation" tone={data.count ? 'red' : 'green'} />,
  pow_variance_list: ({ data }) => (
    <div className="space-y-2"><Stat value={data.count} label="below expectation" tone={data.count ? 'red' : 'green'} />
      <ul className="flex flex-wrap gap-2">{(data.items as { userId: string; username: string; kind: string; actual: number; expected: number }[]).map((v) => <li key={`${v.userId}${v.kind}`} className="rounded-full bg-red-100 px-3 py-1 text-xs text-red-800">{v.username} · {v.kind}s {v.actual}/{v.expected}</li>)}</ul></div>
  ),
  social_pow: ({ data }) => (
    <div className="space-y-1"><Stat value={data.posts} label="posts" /><Stat value={data.engagement} label="engagement" />
      {!data.perUser.length && <Empty>No social POW yet.</Empty>}</div>
  ),
  report_compliance: ({ data }) => (
    <div><Stat value={data.pct == null ? '—' : `${data.pct}%`} label={`${data.submitted}/${data.expected} reports · ${data.day}`} tone={data.pct == null ? undefined : data.pct >= 90 ? 'green' : data.pct >= 70 ? 'amber' : 'red'} /></div>
  ),
  missing_reports: ({ data }) => <div className="space-y-1"><Stat value={data.count} label={`missing · ${data.day}`} tone={data.count ? 'red' : 'green'} /><Names items={data.items} /></div>,
  reports_final_review: ({ data }) => <div><Stat value={data.count} label="waiting for HR / final review" tone={data.count ? 'amber' : 'green'} />{data.oldestDay && <p className="text-xs text-gray-500">oldest: {data.oldestDay}</p>}</div>,
  review_queue: ({ data }) => (
    <dl className="space-y-1 text-sm">
      <div className="flex justify-between"><dt>Reports waiting for manager</dt><dd className="tabular-nums">{data.reportsAwaitingManager}</dd></div>
      <div className="flex justify-between"><dt>Reports waiting for HR</dt><dd className="tabular-nums">{data.reportsAwaitingHr}</dd></div>
      <div className="flex justify-between"><dt>Tasks waiting for review</dt><dd className="tabular-nums">{data.tasksAwaitingReview}</dd></div>
    </dl>
  ),
  pending_sales: ({ data }) => <Stat value={data.count} label={`pending · ${data.points} points`} tone={data.count ? 'amber' : 'green'} />,
  red_dot_reasons: ({ data }) => data.items.length ? (
    <ul className="divide-y text-sm">{(data.items as { reason: string; count: number }[]).map((r) => <li key={r.reason} className="flex justify-between py-1.5"><span>{r.reason}</span><span className="tabular-nums">{r.count}</span></li>)}</ul>
  ) : <Empty>No red dots with a reason.</Empty>,
  green_cases: ({ data }) => <Stat value={data.toReview} label={`to review · ${data.soldTotal} sold`} tone={data.toReview ? 'amber' : 'green'} />,
  payroll_status: ({ data }) => data.run ? <div><Stat value={data.run.status} label={data.run.period} /><p className="text-sm tabular-nums">{money(data.run.total)}</p></div> : <Empty>No payroll run yet.</Empty>,
  payroll_to_approve: ({ data }) => data.runs.length ? <RunList runs={data.runs} /> : <Empty>Nothing to approve.</Empty>,
  payroll_runs: ({ data }) => (
    <div className="space-y-2"><div className="flex flex-wrap gap-2 text-xs">{Object.entries(data.byStatus as Record<string, number>).map(([s, n]) => <span key={s} className="rounded-full bg-gray-100 px-2 py-0.5">{s} {n}</span>)}</div><RunList runs={data.runs} /></div>
  ),
  unpaid_total: ({ data }) => <div className="space-y-2"><Stat value={money(data.total)} label="to pay" tone={Number(data.total) ? 'amber' : 'green'} /><RunList runs={data.runs} /></div>,
  season_hires: ({ data }) => data.season ? <Stat value={data.hires} label={`hires in ${data.season.name}`} /> : <Empty>No active season.</Empty>,
  season_board: ({ data }) => data.season ? <div><p className="text-sm font-medium">{data.season.name}</p><p className="text-xs text-gray-500">{data.season.startsOn ?? '?'} → {data.season.endsOn ?? '?'}</p></div> : <Empty>No active season.</Empty>,
  overview: ({ data }) => (
    <dl className="space-y-1 text-sm">
      <div className="flex justify-between"><dt>Active users</dt><dd className="tabular-nums">{data.users.total} ({data.users.interns} interns)</dd></div>
      <div className="flex justify-between"><dt>Tasks open / in progress / submitted</dt><dd className="tabular-nums">{data.tasks.open} / {data.tasks.inProgress} / {data.tasks.submitted}</dd></div>
      <div className="flex justify-between"><dt>Reports in today</dt><dd className="tabular-nums">{data.reportsToday}</dd></div>
    </dl>
  ),
};

/** One card: title, body from the registry, "Open" link when the block has a detail page. */
export function BlockCard({ block }: { block: DashboardBlock }) {
  const Body = BLOCK_COMPONENTS[block.id];
  return (
    <article className="flex flex-col gap-3 rounded-lg border bg-white p-4" data-block={block.id}>
      <header className="flex items-start justify-between gap-2">
        <h3 className="text-sm font-medium text-gray-700">{block.title}</h3>
        {block.link && <Link to={block.link} className="shrink-0 text-xs text-emerald-700 hover:underline">Open</Link>}
      </header>
      {block.error ? <p role="alert" className="text-sm text-red-600">{block.error}</p> : !Body ? <Empty>Unknown block.</Empty> : <Body data={block.data} />}
    </article>
  );
}
export const BlockGrid = ({ blocks }: { blocks: DashboardBlock[] }) => (
  <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{blocks.map((b) => <BlockCard key={b.id} block={b} />)}</div>
);
