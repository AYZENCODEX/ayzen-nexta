import { useState } from 'react';
import { useMeRole } from '../api/approvals';
import { useLogPow, usePowList, type PowRow } from '../api/pow';
import { allowedKinds, expectationProgress, isPowRole } from '../../../shared/pow';
import { addDays, dhakaDay } from '../../../shared/time';

const input = 'mt-1 block w-full rounded-md border px-2 py-1 text-sm';
const QUICK = ['post', 'engagement', 'report'];
const STATUS: Record<string, string> = { logged: 'bg-amber-100 text-amber-800', reviewed: 'bg-emerald-100 text-emerald-800', rejected: 'bg-red-100 text-red-800' };

/** Quick-log buttons, today's checklist (e.g. posts 2/3 for CM) and my last 14 days. Used on /cm/pow, /it/pow and /admin/pow. */
export default function PowLogger() {
  const me = useMeRole().data;
  const today = dhakaDay();
  const list = usePowList({ userId: me?.id, from: addDays(today, -13), to: today, pageSize: 100 }, !!me);
  const log = useLogPow();
  const [kind, setKind] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [units, setUnits] = useState(1);
  const [detail, setDetail] = useState('');
  if (!me) return null;
  if (!isPowRole(me.role)) return <p className="p-4 text-sm text-gray-500">Your role does not keep a POW log.</p>;

  const kinds = allowedKinds(me.role);
  const quick = kinds.filter((k) => QUICK.includes(k));
  const big = quick.length ? quick : kinds.slice(0, 3);
  const more = kinds.filter((k) => !big.includes(k));
  const items = list.data?.items ?? [];
  const progress = expectationProgress(me.role, items.filter((r) => r.day === today));
  const byDay = new Map<string, PowRow[]>();
  for (const r of items) byDay.set(r.day, [...(byDay.get(r.day) ?? []), r]);

  const close = () => { setKind(null); setTitle(''); setUnits(1); setDetail(''); log.reset(); };
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!kind) return;
    log.mutate({ kind, title: title.trim(), units, ...(detail.trim() ? { detail: detail.trim() } : {}) }, { onSuccess: close });
  };

  return (
    <section className="space-y-4 p-4">
      <h2 className="text-lg font-semibold">My POW</h2>
      {progress.length > 0 && (
        <ul className="flex flex-wrap gap-2" aria-label="Today's checklist">
          {progress.map((p) => (
            <li key={p.kind} className={`rounded-full px-3 py-1 text-sm ${p.ok ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-800'}`}>
              {p.kind}s {p.actual}/{p.expected}{p.ok ? ' ✓' : ''}
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-3">
        {big.map((k) => (
          <button key={k} type="button" onClick={() => setKind(k)} className="min-w-32 flex-1 rounded-xl bg-emerald-600 px-4 py-5 text-base font-medium capitalize text-white hover:bg-emerald-700">+ {k}</button>
        ))}
        {more.length > 0 && (
          <select aria-label="Other kind" value="" onChange={(e) => e.target.value && setKind(e.target.value)} className="rounded-xl border px-3 py-5 text-sm">
            <option value="">Other…</option>
            {more.map((k) => <option key={k} value={k}>{k}</option>)}
          </select>
        )}
      </div>
      {kind && (
        <form onSubmit={submit} className="space-y-3 rounded-lg border bg-white p-3">
          <p className="text-sm font-medium capitalize">Log: {kind}</p>
          <label className="block text-sm">Title<input required maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} className={input} /></label>
          <label className="block text-sm">Units<input type="number" min={1} max={1000} value={units} onChange={(e) => setUnits(Math.max(1, Number(e.target.value) || 1))} className={input} /></label>
          <label className="block text-sm">Detail (optional)<textarea maxLength={5000} rows={3} value={detail} onChange={(e) => setDetail(e.target.value)} className={input} /></label>
          {log.error && <p role="alert" className="text-sm text-red-600">{log.error.message}</p>}
          <div className="flex gap-2">
            <button type="submit" disabled={log.isPending || !title.trim()} className="rounded-md bg-emerald-600 px-3 py-1.5 text-sm text-white disabled:opacity-50">Save</button>
            <button type="button" onClick={close} className="rounded-md border px-3 py-1.5 text-sm">Cancel</button>
          </div>
        </form>
      )}
      <div>
        <h3 className="mb-2 text-sm font-medium text-gray-700">Last 14 days</h3>
        {list.isLoading && <p className="text-sm text-gray-500">Loading…</p>}
        {list.error && <p role="alert" className="text-sm text-red-600">{list.error.message}</p>}
        {list.data && !items.length && <p className="text-sm text-gray-500">Nothing logged yet.</p>}
        <div className="space-y-3">
          {[...byDay.entries()].map(([d, rows]) => (
            <div key={d}>
              <p className="text-xs font-medium text-gray-500">{d}{d === today ? ' (today)' : ''}</p>
              <ul className="divide-y rounded-lg border bg-white">
                {rows.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                    <span><span className="font-medium">{r.title}</span> <span className="text-xs text-gray-500">{r.kind} × {r.units}</span>
                      {r.status === 'rejected' && r.reviewNote && <span className="block text-xs text-red-700">Rejected: {r.reviewNote}</span>}</span>
                    <span className={`rounded-full px-2 py-0.5 text-xs ${STATUS[r.status]}`}>{r.status}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
