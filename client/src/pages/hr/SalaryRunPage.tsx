import { useEffect, useState } from 'react';
import { tk, useCreateRun, useRuns } from '../../api/payroll';
import { ExportCsvButton } from '../../components/ExportCsvButton';
import { RunDetailView } from '../../components/payroll/RunDetail';

const thisMonth = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka', year: 'numeric', month: '2-digit' }).format(new Date()).slice(0, 7);

/** /hr/salary — create the month's run, adjust entries while it is a draft, send it for approval. */
export default function SalaryRunPage() {
  const runs = useRuns();
  const create = useCreateRun();
  const [period, setPeriod] = useState(thisMonth());
  const [selected, setSelected] = useState<string | null>(null);
  useEffect(() => { if (!selected && runs.data?.items[0]) setSelected(runs.data.items[0].id); }, [runs.data, selected]);

  return (
    <div className="space-y-6 p-4">
      <h1 className="text-xl font-semibold">Salary runs</h1>
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm">Month<input type="month" className="mt-1 block rounded-md border px-2 py-1" value={period} onChange={(e) => setPeriod(e.target.value)} /></label>
        <button type="button" disabled={!period || create.isPending} className="rounded-md bg-emerald-600 px-4 py-2 text-sm text-white disabled:opacity-50"
          onClick={() => create.mutate(period, { onSuccess: (d) => setSelected(d.run.id) })}>Create run</button>
        {create.error && <span role="alert" className="text-sm text-red-600">{create.error.message}</span>}
        <ExportCsvButton path="/api/export/salary.csv" params={{ period: runs.data?.items.find((r) => r.id === selected)?.period ?? period }} />
      </div>
      <div className="flex flex-wrap gap-2">
        {runs.data?.items.map((r) => (
          <button key={r.id} type="button" onClick={() => setSelected(r.id)} aria-pressed={selected === r.id}
            className={`rounded-lg border px-3 py-2 text-left text-sm ${selected === r.id ? 'border-emerald-600 bg-emerald-50' : 'bg-white'}`}>
            <div className="font-medium">{r.period}</div><div className="text-xs text-gray-500">{r.status} · {tk(r.total)}</div>
          </button>
        ))}
      </div>
      {selected ? <RunDetailView runId={selected} /> : <p className="text-sm text-gray-500">No runs yet. Pick a month and create one.</p>}
    </div>
  );
}
