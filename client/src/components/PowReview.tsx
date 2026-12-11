import { useState } from 'react';
import { usePowList, usePowSummary, usePowVariance, useReviewPow, type PowStatus } from '../api/pow';
import { addDays, dhakaDay } from '../../../shared/time';
import { can } from '../../../shared/permissions';
import type { Role } from '../../../shared/roles';
import { canBeFired } from '../../../shared/votes';
import { useMeRole } from '../api/approvals';
import FireActions from './governance/FireActions';

const input = 'rounded-md border px-2 py-1 text-sm';
const STATUS: Record<string, string> = { logged: 'bg-amber-100 text-amber-800', reviewed: 'bg-emerald-100 text-emerald-800', rejected: 'bg-red-100 text-red-800' };

/** Reviewer view (pow:review): variance chips for today, summary per user and kind, review list. Used on /admin/pow and /it/pow. */
export default function PowReview() {
  const today = dhakaDay();
  const meRole = useMeRole().data?.role as Role | undefined;
  const canFire = !!meRole && can(meRole, 'fire:intern'); // S30: Alert / Fire (interns only; the server refuses anything else)
  const [from, setFrom] = useState(addDays(today, -6));
  const [to, setTo] = useState(today);
  const [status, setStatus] = useState<PowStatus | ''>('logged');
  const [page, setPage] = useState(1);
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const variance = usePowVariance(today);
  const summary = usePowSummary(from, to);
  const list = usePowList({ from, to, status, page });
  const review = useReviewPow();

  const kinds = [...new Set(summary.data?.rows.map((r) => r.kind) ?? [])].sort();
  const users = [...new Map((summary.data?.rows ?? []).map((r) => [r.userId, r])).values()];
  const units = (uid: string, k: string) => summary.data?.rows.find((r) => r.userId === uid && r.kind === k)?.units ?? 0;
  const pages = list.data ? Math.max(1, Math.ceil(list.data.total / list.data.pageSize)) : 1;
  const done = () => { setRejecting(null); setNote(''); review.reset(); };

  return (
    <section className="space-y-5 p-4">
      <h2 className="text-lg font-semibold">POW review</h2>

      <div>
        <h3 className="mb-2 text-sm font-medium text-gray-700">Today vs expectation</h3>
        {variance.error && <p role="alert" className="text-sm text-red-600">{variance.error.message}</p>}
        {variance.data && !variance.data.items.length && <p className="text-sm text-gray-500">No expectations to track.</p>}
        <ul className="flex flex-wrap gap-2">
          {variance.data?.items.map((v) => (
            <li key={`${v.userId}-${v.kind}`} data-testid="variance-chip" className={`rounded-full px-3 py-1 text-sm ${v.met ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-800'}`}>
              {v.username} · {v.kind}s {v.actual}/{v.expected}
              {canFire && !v.met && canBeFired(v.role as Role) && <span className="ml-2"><FireActions userId={v.userId} username={v.username} /></span>}
            </li>
          ))}
        </ul>
      </div>

      <div className="flex flex-wrap items-end gap-3 text-sm">
        <label>From<input type="date" value={from} max={to} onChange={(e) => { setFrom(e.target.value); setPage(1); }} className={`${input} ml-2`} /></label>
        <label>To<input type="date" value={to} min={from} max={today} onChange={(e) => { setTo(e.target.value); setPage(1); }} className={`${input} ml-2`} /></label>
      </div>

      <div className="overflow-x-auto">
        <h3 className="mb-2 text-sm font-medium text-gray-700">Summary (units, rejected excluded)</h3>
        {summary.error && <p role="alert" className="text-sm text-red-600">{summary.error.message}</p>}
        {summary.data && !users.length && <p className="text-sm text-gray-500">No POW in this period.</p>}
        {users.length > 0 && (
          <table className="min-w-full rounded-lg border bg-white text-sm">
            <thead><tr className="border-b text-left"><th className="px-3 py-2">User</th>{kinds.map((k) => <th key={k} className="px-3 py-2 capitalize">{k}</th>)}</tr></thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.userId} className="border-b last:border-0">
                  <td className="px-3 py-2">{u.username} <span className="text-xs text-gray-500">{u.role.replace('_', '-')}</span></td>
                  {kinds.map((k) => <td key={k} className="px-3 py-2 tabular-nums">{units(u.userId, k) || '—'}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div>
        <div className="mb-2 flex items-center gap-3">
          <h3 className="text-sm font-medium text-gray-700">Entries</h3>
          <select aria-label="Status" value={status} onChange={(e) => { setStatus(e.target.value as PowStatus | ''); setPage(1); }} className={input}>
            <option value="logged">Waiting for review</option><option value="reviewed">Reviewed</option><option value="rejected">Rejected</option><option value="">All</option>
          </select>
        </div>
        {list.isLoading && <p className="text-sm text-gray-500">Loading…</p>}
        {list.error && <p role="alert" className="text-sm text-red-600">{list.error.message}</p>}
        {list.data && !list.data.items.length && <p className="text-sm text-gray-500">Nothing here.</p>}
        <ul className="divide-y rounded-lg border bg-white">
          {list.data?.items.map((r) => (
            <li key={r.id} className="space-y-2 px-3 py-3 text-sm">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <span>
                  <span className="font-medium">{r.title}</span>
                  <span className="block text-xs text-gray-500">{r.username} · {r.role.replace('_', '-')} · {r.day} · {r.kind} × {r.units}</span>
                  {r.detail && <span className="block text-xs text-gray-700">{r.detail}</span>}
                  {r.reviewNote && <span className="block text-xs text-gray-600">Note: {r.reviewNote}</span>}
                </span>
                <span className={`rounded-full px-2 py-0.5 text-xs ${STATUS[r.status]}`}>{r.status}</span>
              </div>
              {r.status === 'logged' && (rejecting === r.id ? (
                <div className="flex flex-wrap items-center gap-2">
                  <input autoFocus aria-label="Rejection note" placeholder="Why? (required)" value={note} onChange={(e) => setNote(e.target.value)} className={`${input} flex-1`} />
                  <button type="button" disabled={!note.trim() || review.isPending} onClick={() => review.mutate({ id: r.id, decision: 'rejected', note: note.trim() }, { onSuccess: done })} className="rounded-md bg-red-600 px-3 py-1 text-white disabled:opacity-50">Reject</button>
                  <button type="button" onClick={done} className="rounded-md border px-3 py-1">Cancel</button>
                </div>
              ) : (
                <div className="flex gap-2">
                  <button type="button" disabled={review.isPending} onClick={() => review.mutate({ id: r.id, decision: 'reviewed' })} className="rounded-md bg-emerald-600 px-3 py-1 text-white disabled:opacity-50">Reviewed</button>
                  <button type="button" onClick={() => { setRejecting(r.id); setNote(''); }} className="rounded-md border border-red-300 px-3 py-1 text-red-700">Reject…</button>
                </div>
              ))}
            </li>
          ))}
        </ul>
        {review.error && <p role="alert" className="mt-2 text-sm text-red-600">{review.error.message}</p>}
        {list.data && list.data.total > list.data.pageSize && (
          <div className="mt-3 flex items-center justify-between text-sm">
            <button type="button" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="rounded-md border px-3 py-1 disabled:opacity-50">Previous</button>
            <span className="text-gray-600">Page {page} of {pages}</span>
            <button type="button" disabled={page >= pages} onClick={() => setPage((p) => p + 1)} className="rounded-md border px-3 py-1 disabled:opacity-50">Next</button>
          </div>
        )}
      </div>
    </section>
  );
}
