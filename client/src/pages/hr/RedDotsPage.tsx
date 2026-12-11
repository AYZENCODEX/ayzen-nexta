import { useMemo, useState } from 'react';
import { useCaseReviews, useCreateReview, usePeopleHealth, useRedDots } from '../../api/cases';
import { Bar, Card } from '../../components/dashboard/widgets';

const dhakaToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date());
const shift = (d: string, n: number) => { const [y, m, x] = d.split('-').map(Number) as [number, number, number]; return new Date(Date.UTC(y, m - 1, x + n)).toISOString().slice(0, 10); };
const input = 'mt-1 block w-full rounded-md border px-2 py-1 text-sm';

/** /hr/red-dots — why are we losing leads + the cause review form. */
export default function RedDotsPage() {
  const [to, setTo] = useState(dhakaToday());
  const [from, setFrom] = useState(shift(dhakaToday(), -29));
  const [managerId, setManagerId] = useState('');
  const [internId, setInternId] = useState('');
  const red = useRedDots({ from, to, managerId, internId });
  const people = usePeopleHealth();
  const reviews = useCaseReviews('red');
  const create = useCreateReview();
  const [form, setForm] = useState({ periodFrom: from, periodTo: to, summary: '', cause: '', action: '' });
  const [saved, setSaved] = useState(false);

  const managers = useMemo(() => [...new Map((people.data ?? []).filter((p) => p.managerId).map((p) => [p.managerId!, p.managerUsername ?? ''])).entries()], [people.data]);
  const interns = (people.data ?? []).filter((p) => !managerId || p.managerId === managerId);
  const max = Math.max(1, ...(red.data?.byReason.map((r) => r.count) ?? [1]));
  const ready = form.summary.trim() && form.cause.trim() && form.action.trim() && form.periodFrom && form.periodTo && form.periodFrom <= form.periodTo;

  return (
    <div className="space-y-4 p-4">
      <h1 className="text-xl font-semibold">Red dots — why are we losing leads?</h1>

      <Card>
        <div className="grid gap-3 sm:grid-cols-4">
          <label className="text-sm">From<input type="date" className={input} value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></label>
          <label className="text-sm">To<input type="date" className={input} value={to} min={from} onChange={(e) => setTo(e.target.value)} /></label>
          <label className="text-sm">Manager
            <select className={input} value={managerId} onChange={(e) => { setManagerId(e.target.value); setInternId(''); }}>
              <option value="">All</option>{managers.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select></label>
          <label className="text-sm">Intern
            <select className={input} value={internId} onChange={(e) => setInternId(e.target.value)}>
              <option value="">All</option>{interns.map((p) => <option key={p.internId} value={p.internId}>{p.username}</option>)}
            </select></label>
        </div>
      </Card>

      {red.error && <p role="alert" className="text-sm text-red-600">{red.error.message}</p>}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title={`Top reasons (${red.data?.total ?? 0} red dots)`} className="lg:col-span-2">
          {red.data?.byReason.length ? (
            <ul className="space-y-2">
              {red.data.byReason.map((r) => (
                <li key={r.reason}><div className="flex justify-between text-sm"><span className="capitalize">{r.reason}</span><span className="tabular-nums text-gray-600">{r.count}</span></div><Bar pct={(r.count / max) * 100} tone="red" /></li>
              ))}
            </ul>
          ) : <p className="text-sm text-gray-500">No red dots with a reason in this period.</p>}
        </Card>
        <Card title="By intern">
          <ul className="space-y-1 text-sm">{red.data?.byIntern.map((p) => <li key={p.internId} className="flex justify-between"><span>{p.username}</span><span className="tabular-nums text-gray-600">{p.count}</span></li>)}</ul>
        </Card>
      </div>

      <Card title="Red leads (newest 200)" className="overflow-x-auto p-0">
        <table className="w-full min-w-[640px] text-sm">
          <thead className="text-left text-xs text-gray-500"><tr><th className="px-4 py-2">When</th><th className="px-2 py-2">Intern</th><th className="px-2 py-2">Lead</th><th className="px-2 py-2">Status</th><th className="px-2 py-2">Intern’s reason</th></tr></thead>
          <tbody>{red.data?.items.map((i) => (
            <tr key={i.id} className="border-t">
              <td className="px-4 py-2 whitespace-nowrap text-gray-600">{new Date(i.createdAt).toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', dateStyle: 'short', timeStyle: 'short' })}</td>
              <td className="px-2 py-2">{i.username}<div className="text-xs text-gray-400">{i.managerUsername}</div></td>
              <td className="px-2 py-2">{i.leadUsername ? `@${i.leadUsername}` : i.leadPhone}</td>
              <td className="px-2 py-2">{i.toStatus.replace('_', ' ')}</td><td className="px-2 py-2">{i.reason}</td>
            </tr>))}</tbody>
        </table>
      </Card>

      <Card title="Submit cause review">
        <form className="grid gap-3 md:grid-cols-2" onSubmit={(e) => {
          e.preventDefault(); setSaved(false);
          create.mutate({ kind: 'red', periodFrom: form.periodFrom, periodTo: form.periodTo, ...(internId ? { internId } : {}), summary: form.summary.trim(), details: { cause: form.cause.trim(), action: form.action.trim() } },
            { onSuccess: () => { setSaved(true); setForm((f) => ({ ...f, summary: '', cause: '', action: '' })); } });
        }}>
          <label className="text-sm">Period from<input type="date" className={input} value={form.periodFrom} onChange={(e) => setForm({ ...form, periodFrom: e.target.value })} /></label>
          <label className="text-sm">Period to<input type="date" className={input} value={form.periodTo} onChange={(e) => setForm({ ...form, periodTo: e.target.value })} /></label>
          <label className="text-sm md:col-span-2">Summary<input className={input} maxLength={1000} value={form.summary} onChange={(e) => setForm({ ...form, summary: e.target.value })} /></label>
          <label className="text-sm">Cause<textarea className={input} rows={3} maxLength={2000} value={form.cause} onChange={(e) => setForm({ ...form, cause: e.target.value })} /></label>
          <label className="text-sm">Action<textarea className={input} rows={3} maxLength={2000} value={form.action} onChange={(e) => setForm({ ...form, action: e.target.value })} /></label>
          <div className="md:col-span-2 flex items-center gap-3">
            <button type="submit" disabled={!ready || create.isPending} className="rounded-md bg-emerald-600 px-4 py-2 text-sm text-white disabled:opacity-50">Submit cause review</button>
            {internId && <span className="text-xs text-gray-500">About the intern selected above.</span>}
            {saved && <span role="status" className="text-sm text-emerald-700">Saved.</span>}
            {create.error && <span role="alert" className="text-sm text-red-600">{create.error.message}</span>}
          </div>
        </form>
      </Card>

      <Card title="Past reviews">
        {reviews.data?.items.length ? (
          <ul className="space-y-3">{reviews.data.items.map((r) => (
            <li key={r.id} className="rounded-lg border p-3 text-sm">
              <div className="flex flex-wrap justify-between gap-2"><span className="font-medium">{r.summary}</span><span className="text-xs text-gray-500">{r.reviewer} · {new Date(r.createdAt).toLocaleDateString('en-GB', { timeZone: 'Asia/Dhaka' })}</span></div>
              <div className="text-xs text-gray-500">{r.periodFrom} → {r.periodTo}{r.intern ? ` · ${r.intern}` : ''}</div>
              <p className="mt-1"><span className="text-gray-500">Cause:</span> {String(r.details.cause ?? '')}</p>
              <p><span className="text-gray-500">Action:</span> {String(r.details.action ?? '')}</p>
            </li>))}</ul>
        ) : <p className="text-sm text-gray-500">No reviews yet.</p>}
      </Card>
    </div>
  );
}
