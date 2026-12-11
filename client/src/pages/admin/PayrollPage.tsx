import { useState } from 'react';
import { tk, useRuns } from '../../api/payroll';
import { ExportCsvButton } from '../../components/ExportCsvButton';
import { RunDetailView } from '../../components/payroll/RunDetail';

/** /admin/payroll — run list + detail. Approve / Mark paid appear only for the roles that hold the permission (the API decides). */
export default function PayrollPage() {
  const runs = useRuns();
  const [selected, setSelected] = useState<string | null>(null);
  return (
    <div className="space-y-6 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">Payroll</h1>
        <ExportCsvButton path="/api/export/salary.csv" params={{ period: runs.data?.items.find((r) => r.id === selected)?.period }} label="Export salary CSV" />
      </div>
      {runs.error && <p role="alert" className="text-sm text-red-600">{runs.error.message}</p>}
      <div className="overflow-x-auto rounded-lg border bg-white">
        <table className="w-full text-left text-sm">
          <thead className="bg-gray-50 text-xs uppercase text-gray-500"><tr><th className="px-3 py-2">Period</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">Entries</th><th className="px-3 py-2">Total</th><th className="px-3 py-2" /></tr></thead>
          <tbody>
            {runs.data?.items.map((r) => (
              <tr key={r.id} className={`border-t ${selected === r.id ? 'bg-emerald-50' : ''}`}>
                <td className="px-3 py-2 font-medium">{r.period}</td><td className="px-3 py-2">{r.status}</td><td className="px-3 py-2">{r.entries}</td><td className="px-3 py-2">{tk(r.total)}</td>
                <td className="px-3 py-2"><button type="button" className="text-emerald-700 underline" onClick={() => setSelected(r.id)}>Open</button></td>
              </tr>
            ))}
            {runs.data?.items.length === 0 && <tr><td colSpan={5} className="px-3 py-4 text-gray-500">No payroll runs yet.</td></tr>}
          </tbody>
        </table>
      </div>
      {selected && <RunDetailView runId={selected} />}
    </div>
  );
}
