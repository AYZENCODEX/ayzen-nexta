import { useState } from 'react';
import { useCaseReviews, useCreateReview, useGreenCases, type GreenCase } from '../../api/cases';
import { Card } from '../../components/dashboard/widgets';

const dhakaToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date());
const shift = (d: string, n: number) => { const [y, m, x] = d.split('-').map(Number) as [number, number, number]; return new Date(Date.UTC(y, m - 1, x + n)).toISOString().slice(0, 10); };
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', dateStyle: 'short', timeStyle: 'short' }) : '—');
const input = 'mt-1 block w-full rounded-md border px-2 py-1 text-sm';

function ReviewForm({ c }: { c: GreenCase }) {
  const create = useCreateReview();
  const [f, setF] = useState({ summary: '', approach: '', messagesSent: String(c.messageCount), whatTheyBought: '' });
  const [saved, setSaved] = useState(false);
  const ready = f.summary.trim() && f.approach.trim() && f.whatTheyBought.trim() && f.messagesSent.trim();
  return (
    <form className="mt-3 grid gap-2 sm:grid-cols-2" onSubmit={(e) => {
      e.preventDefault(); setSaved(false);
      const n = Number(f.messagesSent);
      create.mutate({ kind: 'green', leadId: c.lead.id, summary: f.summary.trim(), details: { approach: f.approach.trim(), messagesSent: Number.isInteger(n) && n >= 0 ? n : f.messagesSent.trim(), whatTheyBought: f.whatTheyBought.trim() } },
        { onSuccess: () => setSaved(true) });
    }}>
      <label className="text-sm sm:col-span-2">Summary<input className={input} maxLength={1000} value={f.summary} onChange={(e) => setF({ ...f, summary: e.target.value })} /></label>
      <label className="text-sm">How did it happen (approach)<textarea className={input} rows={3} maxLength={2000} value={f.approach} onChange={(e) => setF({ ...f, approach: e.target.value })} /></label>
      <div className="space-y-2">
        <label className="block text-sm">Messages sent<input className={input} value={f.messagesSent} onChange={(e) => setF({ ...f, messagesSent: e.target.value })} /></label>
        <label className="block text-sm">What they bought<input className={input} maxLength={500} value={f.whatTheyBought} onChange={(e) => setF({ ...f, whatTheyBought: e.target.value })} /></label>
      </div>
      <div className="sm:col-span-2 flex items-center gap-3">
        <button type="submit" disabled={!ready || create.isPending} className="rounded-md bg-emerald-600 px-3 py-1.5 text-sm text-white disabled:opacity-50">Save green review</button>
        {saved && <span role="status" className="text-sm text-emerald-700">Saved.</span>}
        {create.error && <span role="alert" className="text-sm text-red-600">{create.error.message}</span>}
      </div>
    </form>
  );
}

/** /admin/green-cases — sold leads with their timeline + "how did it happen" review. */
export default function GreenCasesPage() {
  const [to, setTo] = useState(dhakaToday());
  const [from, setFrom] = useState(shift(dhakaToday(), -29));
  const cases = useGreenCases({ from, to });
  const reviews = useCaseReviews('green');
  const [open, setOpen] = useState<string | null>(null);

  return (
    <div className="space-y-4 p-4">
      <h1 className="text-xl font-semibold">Green cases — how did we win?</h1>
      <Card>
        <div className="grid max-w-md gap-3 sm:grid-cols-2">
          <label className="text-sm">From<input type="date" className={input} value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></label>
          <label className="text-sm">To<input type="date" className={input} value={to} min={from} onChange={(e) => setTo(e.target.value)} /></label>
        </div>
      </Card>
      {cases.error && <p role="alert" className="text-sm text-red-600">{cases.error.message}</p>}
      {cases.data?.length === 0 && <p className="text-sm text-gray-500">No sold leads in this period.</p>}
      <div className="space-y-3">
        {cases.data?.map((c) => (
          <Card key={c.lead.id}>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div><span className="font-medium">{c.intern.username}</span> <span className="text-gray-500">sold to {c.lead.username ? `@${c.lead.username}` : c.lead.phone}</span></div>
              <div className="text-xs text-gray-500">Sold {when(c.soldAt)}</div>
            </div>
            <dl className="mt-2 grid grid-cols-3 gap-2 text-sm">
              <div><dt className="text-xs text-gray-500">First message</dt><dd>{when(c.firstMessageAt)}</dd></div>
              <div><dt className="text-xs text-gray-500">Days to sell</dt><dd className="tabular-nums">{c.daysToSell}</dd></div>
              <div><dt className="text-xs text-gray-500">Logged steps</dt><dd className="tabular-nums">{c.messageCount}</dd></div>
            </dl>
            <button type="button" className="mt-2 text-sm text-emerald-700 underline" aria-expanded={open === c.lead.id} onClick={() => setOpen(open === c.lead.id ? null : c.lead.id)}>
              {open === c.lead.id ? 'Hide timeline and review' : 'Show timeline and review'}
            </button>
            {open === c.lead.id && (
              <div className="mt-2">
                <ol className="space-y-1 border-l pl-3 text-sm">
                  {c.timeline.map((t, i) => (
                    <li key={i}><span className="text-xs text-gray-400">{when(t.at)}</span> · {(t.from ?? 'start').replace('_', ' ')} → <b>{t.to.replace('_', ' ')}</b>{t.note && <span className="text-gray-600"> — “{t.note}”</span>}</li>
                  ))}
                </ol>
                <ReviewForm c={c} />
              </div>
            )}
          </Card>
        ))}
      </div>
      <Card title="Past green reviews">
        {reviews.data?.items.length ? (
          <ul className="space-y-3">{reviews.data.items.map((r) => (
            <li key={r.id} className="rounded-lg border p-3 text-sm">
              <div className="flex flex-wrap justify-between gap-2"><span className="font-medium">{r.summary}</span><span className="text-xs text-gray-500">{r.reviewer} · {r.intern}</span></div>
              <p className="mt-1"><span className="text-gray-500">Approach:</span> {String(r.details.approach ?? '')}</p>
              <p><span className="text-gray-500">Messages:</span> {String(r.details.messagesSent ?? '')} · <span className="text-gray-500">Bought:</span> {String(r.details.whatTheyBought ?? '')}</p>
            </li>))}</ul>
        ) : <p className="text-sm text-gray-500">No reviews yet.</p>}
      </Card>
    </div>
  );
}
