import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { Flag, ReportStatus } from '../../api/dashboard';

export function Card({ title, children, className = '' }: { title?: string; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-xl border bg-white p-4 ${className}`}>
      {title && <h2 className="mb-3 text-sm font-medium text-gray-500">{title}</h2>}
      {children}
    </section>
  );
}

/** Round progress ring, e.g. 18/30. The number is always printed, colour is only a hint. */
export function Ring({ value, target, label }: { value: number; target: number; label?: string }) {
  const r = 52, c = 2 * Math.PI * r;
  const pct = target > 0 ? Math.min(1, value / target) : 0;
  const done = value >= target;
  return (
    <div className="relative h-32 w-32" role="img" aria-label={`${value} of ${target}${label ? ` ${label}` : ''}`}>
      <svg viewBox="0 0 120 120" className="h-full w-full -rotate-90">
        <circle cx="60" cy="60" r={r} fill="none" strokeWidth="10" className="stroke-gray-200" />
        <circle cx="60" cy="60" r={r} fill="none" strokeWidth="10" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - pct)}
          className={done ? 'stroke-emerald-500' : 'stroke-amber-500'} />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-2xl font-semibold tabular-nums">{value}<span className="text-gray-400">/{target}</span></span>
        {label && <span className="text-xs text-gray-500">{label}</span>}
      </div>
    </div>
  );
}

export function Bar({ pct, tone = 'emerald' }: { pct: number; tone?: 'emerald' | 'amber' | 'red' | 'gray' }) {
  const fill = { emerald: 'bg-emerald-500', amber: 'bg-amber-500', red: 'bg-red-500', gray: 'bg-gray-400' }[tone];
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-gray-100" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}>
      <div className={`h-full ${fill}`} style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
    </div>
  );
}

export function Stat({ label, value, to, hint }: { label: string; value: number | string; to?: string; hint?: string }) {
  const body = (
    <div className="rounded-lg border bg-white p-3">
      <div className="text-2xl font-semibold tabular-nums">{value}</div>
      <div className="text-xs text-gray-500">{label}</div>
      {hint && <div className="mt-1 text-xs text-gray-400">{hint}</div>}
    </div>
  );
  return to ? <Link to={to} className="block hover:ring-2 hover:ring-emerald-200 rounded-lg">{body}</Link> : body;
}

const FLAG_TEXT: Record<Flag, string> = { below_msgs: 'Below msg target', no_sale_3d: 'No recent sale', no_report: 'No report' };
export function FlagChip({ flag, days }: { flag: Flag; days?: number }) {
  const text = flag === 'no_sale_3d' && days ? `No sale in ${days}d` : FLAG_TEXT[flag];
  return <span className="rounded-full bg-red-50 px-2 py-0.5 text-xs text-red-700 ring-1 ring-red-200">{text}</span>;
}

const REPORT_TEXT: Record<ReportStatus, string> = {
  none: 'Not started', draft: 'Draft', submitted: 'Submitted', returned: 'Returned',
  manager_approved: 'Manager approved', hr_reviewed: 'HR reviewed',
};
export function ReportBadge({ status }: { status: ReportStatus }) {
  const good = status === 'submitted' || status === 'manager_approved' || status === 'hr_reviewed';
  return <span className={`rounded-full px-2 py-0.5 text-xs ${good ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>{REPORT_TEXT[status]}</span>;
}
export const reportText = (s: ReportStatus) => REPORT_TEXT[s];

/** Tiny pipeline mini-bars: green path left to right, reds after. */
const PIPE: { key: string; label: string; tone: string }[] = [
  { key: 'assigned', label: 'Assigned', tone: 'bg-gray-400' }, { key: 'messaged', label: 'Messaged', tone: 'bg-sky-500' },
  { key: 'replied', label: 'Replied', tone: 'bg-sky-600' }, { key: 'interested', label: 'Interested', tone: 'bg-emerald-400' },
  { key: 'convinced', label: 'Convinced', tone: 'bg-emerald-500' }, { key: 'sold', label: 'Sold', tone: 'bg-emerald-700' },
  { key: 'no_seen', label: 'No seen', tone: 'bg-red-300' }, { key: 'no_reply', label: 'No reply', tone: 'bg-red-400' },
  { key: 'not_interested', label: 'Not interested', tone: 'bg-red-500' }, { key: 'spam', label: 'Spam', tone: 'bg-red-700' },
];
export function PipelineBars({ counts }: { counts: Record<string, number> }) {
  const max = Math.max(1, ...PIPE.map((p) => counts[p.key] ?? 0));
  return (
    <ul className="space-y-1.5">
      {PIPE.map((p) => (
        <li key={p.key} className="flex items-center gap-2 text-xs">
          <span className="w-24 shrink-0 text-gray-600">{p.label}</span>
          <span className="h-2 flex-1 overflow-hidden rounded-full bg-gray-100"><span className={`block h-full ${p.tone}`} style={{ width: `${((counts[p.key] ?? 0) / max) * 100}%` }} /></span>
          <span className="w-8 text-right tabular-nums">{counts[p.key] ?? 0}</span>
        </li>
      ))}
    </ul>
  );
}

/** Small read-only "my chain" list built from the dashboard payload (self at the top, then upward). */
export function ChainList({ chain }: { chain: { id: string; username: string; role: string }[] }) {
  return (
    <ol className="space-y-1 text-sm">
      {chain.map((c, i) => (
        <li key={c.id} className="flex items-center gap-2">
          <span className={`h-2 w-2 rounded-full ${i === 0 ? 'bg-emerald-500' : 'bg-gray-300'}`} />
          <span className={i === 0 ? 'font-medium' : ''}>{c.username}</span>
          <span className="text-xs text-gray-400">{c.role.replace('_', '-')}{i === 0 ? ' (you)' : ''}</span>
        </li>
      ))}
    </ol>
  );
}
