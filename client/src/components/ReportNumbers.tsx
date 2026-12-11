// S14 — the six read-only number cards of a daily report (intern form and reviewer drawer).
import type { DailyReport } from '../api';

type Nums = Pick<DailyReport, 'msgs' | 'replies' | 'interested' | 'convinced' | 'sold' | 'redCount'>;

function NumberCard({ label, value, tone = 'text-slate-900' }: { label: string; value: string | number; tone?: string }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2">
      <div className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</div>
      <div className={`mt-1 text-2xl font-semibold ${tone}`}>{value}</div>
    </div>
  );
}

export default function ReportNumbers({ report, target, className = 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-6' }: {
  report: Nums; target?: number; className?: string;
}) {
  return (
    <div className={`grid gap-3 ${className}`}>
      <NumberCard label="Messages" value={target ? `${report.msgs} / ${target}` : report.msgs} />
      <NumberCard label="Replies" value={report.replies} />
      <NumberCard label="Interested" value={report.interested} />
      <NumberCard label="Convinced" value={report.convinced} />
      <NumberCard label="Sold" value={report.sold} tone="text-green-700" />
      <NumberCard label="Red" value={report.redCount} tone={report.redCount > 0 ? 'text-red-600' : 'text-slate-900'} />
    </div>
  );
}
