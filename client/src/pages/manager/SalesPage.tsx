import { useState } from 'react';
import { PLAN_LABEL, useSalesOverview, useSalesQueue, useVerifySale, type Sale } from '../../api/sales';

function QueueRow({ sale }: { sale: Sale }) {
  const verify = useVerifySale();
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState('');
  return (
    <tr className="border-t align-top">
      <td className="px-3 py-2 font-medium">{sale.internUsername}</td>
      <td className="px-3 py-2">{sale.leadUsername ? `@${sale.leadUsername}` : sale.leadPhone}</td>
      <td className="px-3 py-2">{PLAN_LABEL[sale.plan]} · {sale.points} pt{sale.points === 1 ? '' : 's'}</td>
      <td className="px-3 py-2 text-sm text-gray-600">{sale.note ?? '—'}</td>
      <td className="px-3 py-2 text-sm text-gray-500">{new Date(sale.createdAt).toLocaleString()}</td>
      <td className="px-3 py-2">
        {rejecting ? (
          <div className="flex flex-col gap-2">
            <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={500} placeholder="Why is it rejected? (required)" className="w-56 rounded-md border p-2 text-sm" />
            <div className="flex gap-2">
              <button type="button" disabled={!note.trim() || verify.isPending} onClick={() => verify.mutate({ id: sale.id, decision: 'rejected', note })} className="rounded-md bg-red-600 px-3 py-1 text-sm text-white disabled:opacity-50">Reject</button>
              <button type="button" onClick={() => setRejecting(false)} className="rounded-md px-3 py-1 text-sm hover:bg-gray-100">Cancel</button>
            </div>
          </div>
        ) : (
          <div className="flex gap-2">
            <button type="button" disabled={verify.isPending} onClick={() => verify.mutate({ id: sale.id, decision: 'verified' })} className="rounded-md bg-emerald-600 px-3 py-1 text-sm text-white disabled:opacity-50">Verify</button>
            <button type="button" onClick={() => setRejecting(true)} className="rounded-md border px-3 py-1 text-sm">Reject…</button>
          </div>
        )}
        {verify.error && <p role="alert" className="mt-1 text-xs text-red-600">{verify.error.message}</p>}
      </td>
    </tr>
  );
}

/** /manager/sales — Pending queue (Verify / Reject with note) + per-intern table with red flags. */
export default function SalesPage() {
  const queue = useSalesQueue('pending');
  const overview = useSalesOverview();
  const t = overview.data?.targets;
  return (
    <div className="space-y-8 p-4">
      <section>
        <h1 className="text-xl font-semibold">Sales to verify {queue.data ? `(${queue.data.total})` : ''}</h1>
        {queue.isLoading && <p className="mt-2 text-sm text-gray-500">Loading…</p>}
        {queue.error && <p role="alert" className="mt-2 text-sm text-red-600">{queue.error.message}</p>}
        {queue.data && queue.data.items.length === 0 && <p className="mt-2 text-sm text-gray-500">Nothing waiting. 🎉</p>}
        {queue.data && queue.data.items.length > 0 && (
          <div className="mt-3 overflow-x-auto rounded-lg border bg-white">
            <table className="w-full text-left text-sm">
              <thead className="bg-gray-50 text-xs uppercase text-gray-500"><tr>
                <th className="px-3 py-2">Intern</th><th className="px-3 py-2">User</th><th className="px-3 py-2">Plan</th><th className="px-3 py-2">Note</th><th className="px-3 py-2">Logged</th><th className="px-3 py-2">Decision</th>
              </tr></thead>
              <tbody>{queue.data.items.map((s) => <QueueRow key={s.id} sale={s} />)}</tbody>
            </table>
          </div>
        )}
      </section>

      <section>
        <h2 className="text-lg font-semibold">Interns · {overview.data?.month}</h2>
        {t && <p className="text-sm text-gray-500">Target: 1 sale per {t.daysPerSale} days, {t.salesPerMonth} per month.</p>}
        {overview.error && <p role="alert" className="mt-2 text-sm text-red-600">{overview.error.message}</p>}
        {overview.data && (
          <div className="mt-3 overflow-x-auto rounded-lg border bg-white">
            <table className="w-full text-left text-sm">
              <thead className="bg-gray-50 text-xs uppercase text-gray-500"><tr>
                <th className="px-3 py-2">Intern</th><th className="px-3 py-2">Last {t?.daysPerSale ?? 3} days</th><th className="px-3 py-2">This month</th><th className="px-3 py-2">Pending</th><th className="px-3 py-2">Verified</th><th className="px-3 py-2">Points</th>
              </tr></thead>
              <tbody>
                {overview.data.interns.map((i) => (
                  <tr key={i.internId} className="border-t">
                    <td className="px-3 py-2 font-medium">{i.username}</td>
                    <td className={`px-3 py-2 ${i.flagWindow ? 'font-semibold text-red-600' : ''}`}>{i.flagWindow ? '🚩 ' : ''}{i.windowSales}</td>
                    <td className={`px-3 py-2 ${i.flagMonth ? 'font-semibold text-red-600' : ''}`} title={`Expected so far: ${i.expectedMonth}`}>{i.flagMonth ? '🚩 ' : ''}{i.monthSales} / {t?.salesPerMonth}</td>
                    <td className="px-3 py-2">{i.pending}</td>
                    <td className="px-3 py-2">{i.verified}</td>
                    <td className="px-3 py-2 font-semibold">{i.points}</td>
                  </tr>
                ))}
                {overview.data.interns.length === 0 && <tr><td colSpan={6} className="px-3 py-4 text-gray-500">No interns in your scope.</td></tr>}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
