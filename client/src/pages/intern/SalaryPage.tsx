import { tk, useMySalary, type Rule } from '../../api/salary';

function RuleExplainer({ rule }: { rule: Rule }) {
  const base = Number(rule.baseAmount);
  const val = Number(rule.pointValue);
  return (
    <section className="rounded-lg border bg-white p-4 text-sm text-gray-700">
      <h2 className="mb-2 font-semibold text-gray-900">How it&rsquo;s calculated</h2>
      <ul className="list-disc space-y-1 pl-5">
        <li>Only sales a manager has <b>verified</b> earn points: 1 month = 1 point, 6 months = 3 points.</li>
        <li>Every verified point pays <b>{tk(val)}</b>.</li>
        <li>The base of <b>{tk(base)}</b> is paid only when you reach <b>{rule.targetPoints} points</b> in the month.</li>
        <li>Months follow Bangladesh time (Asia/Dhaka), counted from the day a sale is verified.</li>
        <li>This is an estimate. The final amount is set by the monthly payroll run.</li>
      </ul>
    </section>
  );
}

const STATUS_TONE = { pending: 'bg-amber-100 text-amber-800', approved: 'bg-blue-100 text-blue-800', paid: 'bg-emerald-100 text-emerald-800' } as const;

/** /intern/salary — this month's progress + estimate, the rule in plain words, and the salary history. */
export default function SalaryPage() {
  const { data, isLoading, error } = useMySalary();
  if (isLoading) return <p className="p-4 text-sm text-gray-500">Loading…</p>;
  if (error || !data) return <p role="alert" className="p-4 text-sm text-red-600">{error?.message ?? 'Could not load salary'}</p>;
  const { result: r, rule } = data;
  return (
    <div className="space-y-6 p-4">
      <h1 className="text-xl font-semibold">Salary</h1>

      <section className="rounded-lg border bg-white p-4" aria-label="This month">
        <div className="flex items-center justify-between">
          <h2 className="font-semibold">This month · {data.period}</h2>
          <span className={`rounded-full px-3 py-1 text-xs font-medium ${r.requirementMet ? 'bg-emerald-100 text-emerald-800' : 'bg-gray-100 text-gray-700'}`}>
            {r.requirementMet ? 'Requirement met' : 'Requirement not yet met'}
          </span>
        </div>
        <div className="mt-3">
          <div className="mb-1 flex justify-between text-sm"><span>{r.points} / {r.targetPoints} points</span><span>{r.progressPct}%</span></div>
          <div className="h-3 overflow-hidden rounded-full bg-gray-200" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={r.progressPct}>
            <div className={`h-full ${r.requirementMet ? 'bg-emerald-600' : 'bg-amber-500'}`} style={{ width: `${r.progressPct}%` }} />
          </div>
        </div>
        <dl className="mt-4 grid grid-cols-3 gap-3 text-sm">
          <div><dt className="text-gray-500">Base</dt><dd className="text-lg font-semibold">{tk(r.base)}</dd></div>
          <div><dt className="text-gray-500">Points pay</dt><dd className="text-lg font-semibold">{tk(r.pointsPay)}</dd></div>
          <div><dt className="text-gray-500">Estimated total</dt><dd className="text-lg font-semibold text-emerald-700">{tk(r.total)}</dd></div>
        </dl>
      </section>

      <RuleExplainer rule={rule} />

      <section aria-label="History">
        <h2 className="mb-2 font-semibold">History</h2>
        <div className="overflow-x-auto rounded-lg border bg-white">
          <table className="w-full text-left text-sm">
            <thead className="bg-gray-50 text-xs uppercase text-gray-500"><tr>
              <th className="px-3 py-2">Period</th><th className="px-3 py-2">Type</th><th className="px-3 py-2">Points</th><th className="px-3 py-2">Amount</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">Paid</th>
            </tr></thead>
            <tbody>
              {data.history.map((h) => (
                <tr key={h.id} className="border-t">
                  <td className="px-3 py-2">{h.period}</td>
                  <td className="px-3 py-2 capitalize">{h.kind}</td>
                  <td className="px-3 py-2">{h.points}</td>
                  <td className="px-3 py-2">{tk(h.amount)}</td>
                  <td className="px-3 py-2"><span className={`rounded-full px-2 py-0.5 text-xs ${STATUS_TONE[h.status]}`}>{h.status}</span></td>
                  <td className="px-3 py-2 text-gray-500">{h.paidAt ? new Date(h.paidAt).toLocaleDateString() : '—'}</td>
                </tr>
              ))}
              {data.history.length === 0 && <tr><td colSpan={6} className="px-3 py-4 text-gray-500">No salary entries yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
