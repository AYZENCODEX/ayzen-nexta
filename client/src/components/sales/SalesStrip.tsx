import { useMySalesSummary } from '../../api/sales';

/** "My sales" strip for /intern/users: pending · verified · points (this month). */
export function SalesStrip() {
  const { data } = useMySalesSummary();
  if (!data) return null;
  const cell = (label: string, value: number, tone = 'text-gray-900') => (
    <div className="rounded-lg border bg-white px-4 py-2">
      <div className="text-xs uppercase tracking-wide text-gray-500">{label}</div>
      <div className={`text-xl font-semibold ${tone}`}>{value}</div>
    </div>
  );
  return (
    <section aria-label="My sales" className="flex flex-wrap items-center gap-3">
      <h3 className="mr-2 text-sm font-medium text-gray-700">My sales · {data.month}</h3>
      {cell('Pending', data.pending, data.pending ? 'text-amber-600' : undefined)}
      {cell('Verified', data.verified, 'text-emerald-700')}
      {cell('Points', data.points, 'text-emerald-700')}
      {data.unlogged > 0 && <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-medium text-amber-800">{data.unlogged} sold lead{data.unlogged === 1 ? '' : 's'} to log</span>}
    </section>
  );
}
