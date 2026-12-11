import { useState } from 'react';
import {
  tk, useAddEntry, useDeleteEntry, useRun, useScalePool, useStep, useUpdateEntry,
  type EntryRow, type Pool, type RunStatus,
} from '../../api/payroll';

const TONE: Record<RunStatus, string> = {
  draft: 'bg-gray-100 text-gray-700', prepared: 'bg-amber-100 text-amber-800', approved: 'bg-blue-100 text-blue-800', paid: 'bg-emerald-100 text-emerald-800',
};
const POOLS: Pool[] = ['marketing', 'community', 'support', 'it'];

function AmountCell({ e, editable }: { e: EntryRow; editable: boolean }) {
  const upd = useUpdateEntry();
  const del = useDeleteEntry();
  const [v, setV] = useState(String(Math.abs(Number(e.amount))));
  const [editing, setEditing] = useState(false);
  if (!editable) return <span className={Number(e.amount) < 0 ? 'text-red-600' : ''}>{tk(e.amount)}</span>;
  const n = Number(v);
  return (
    <span className="flex items-center gap-2">
      {editing ? (
        <>
          <input aria-label="Amount" className="w-28 rounded-md border px-2 py-1" inputMode="decimal" value={v} onChange={(x) => setV(x.target.value)} />
          <button type="button" disabled={!(n > 0) || upd.isPending} className="text-emerald-700 disabled:opacity-50"
            onClick={() => upd.mutate({ id: e.id, amount: n }, { onSuccess: () => setEditing(false) })}>Save</button>
          <button type="button" className="text-gray-500" onClick={() => { setEditing(false); setV(String(Math.abs(Number(e.amount)))); }}>Cancel</button>
        </>
      ) : (
        <>
          <span className={Number(e.amount) < 0 ? 'text-red-600' : ''}>{tk(e.amount)}</span>
          <button type="button" className="text-xs text-gray-500 underline" onClick={() => setEditing(true)}>Edit</button>
          <button type="button" className="text-xs text-red-600 underline" disabled={del.isPending}
            onClick={() => { if (window.confirm(`Delete this ${e.kind} entry for ${e.username}?`)) del.mutate(e.id); }}>Delete</button>
        </>
      )}
      {(upd.error || del.error) && <span role="alert" className="text-xs text-red-600">{(upd.error ?? del.error)!.message}</span>}
    </span>
  );
}

function AddEntryForm({ runId, users }: { runId: string; users: { id: string; username: string }[] }) {
  const add = useAddEntry(runId);
  const [userId, setUserId] = useState('');
  const [kind, setKind] = useState<'bonus' | 'deduction' | 'base'>('bonus');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const n = Number(amount);
  return (
    <div className="flex flex-wrap items-end gap-2 rounded-lg border bg-white p-3 text-sm">
      <label>Person<select className="mt-1 block rounded-md border px-2 py-1" value={userId} onChange={(e) => setUserId(e.target.value)}>
        <option value="">Choose…</option>{users.map((u) => <option key={u.id} value={u.id}>{u.username}</option>)}</select></label>
      <label>Type<select className="mt-1 block rounded-md border px-2 py-1" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
        <option value="bonus">Bonus</option><option value="deduction">Deduction</option><option value="base">Base (manual)</option></select></label>
      <label>Amount (Tk)<input className="mt-1 block w-28 rounded-md border px-2 py-1" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
      <label>Note<input className="mt-1 block w-48 rounded-md border px-2 py-1" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} /></label>
      <button type="button" disabled={!userId || !(n > 0) || add.isPending} className="rounded-md bg-emerald-600 px-3 py-2 text-white disabled:opacity-50"
        onClick={() => add.mutate({ userId, kind, amount: n, note: note.trim() || undefined }, { onSuccess: () => { setAmount(''); setNote(''); } })}>Add</button>
      {add.error && <span role="alert" className="text-xs text-red-600">{add.error.message}</span>}
    </div>
  );
}

function ScaleForm({ runId }: { runId: string }) {
  const scale = useScalePool(runId);
  const [pool, setPool] = useState<Pool>('marketing');
  const [budget, setBudget] = useState('');
  const n = Number(budget);
  return (
    <div className="flex flex-wrap items-end gap-2 rounded-lg border bg-white p-3 text-sm">
      <label>Pool<select className="mt-1 block rounded-md border px-2 py-1" value={pool} onChange={(e) => setPool(e.target.value as Pool)}>
        {POOLS.map((p) => <option key={p} value={p}>{p}</option>)}</select></label>
      <label>Budget (Tk)<input className="mt-1 block w-32 rounded-md border px-2 py-1" inputMode="decimal" value={budget} onChange={(e) => setBudget(e.target.value)} /></label>
      <button type="button" disabled={budget.trim() === '' || !(n >= 0) || scale.isPending} className="rounded-md border px-3 py-2 disabled:opacity-50"
        onClick={() => { if (window.confirm(`Scale ${pool} points pay down to fit ${tk(n)}?`)) scale.mutate({ pool, budget: n }); }}>Scale pool to budget</button>
      {scale.data && <span className="text-xs text-gray-600">{scale.data.changed ? `Scaled: ${tk(scale.data.totalBefore)} → ${tk(scale.data.totalAfter)}` : 'Already within budget.'}</span>}
      {scale.error && <span role="alert" className="text-xs text-red-600">{scale.error.message}</span>}
    </div>
  );
}

/** One payroll run: totals by pool, entries grouped by pool. Buttons come from `permissions` the server returns. */
export function RunDetailView({ runId }: { runId: string }) {
  const { data, isLoading, error } = useRun(runId);
  const step = useStep(runId);
  if (isLoading) return <p className="text-sm text-gray-500">Loading…</p>;
  if (error || !data) return <p role="alert" className="text-sm text-red-600">{error?.message ?? 'Could not load the run'}</p>;
  const { run, entries, totals } = data;
  const perm = data.permissions ?? { prepare: false, approve: false, pay: false };
  const editable = run.status === 'draft' && perm.prepare;
  const groups = new Map<string, EntryRow[]>();
  for (const e of entries) groups.set(e.pool ?? 'none', [...(groups.get(e.pool ?? 'none') ?? []), e]);
  const people = [...new Map(entries.map((e) => [e.userId, e.username])).entries()].map(([id, username]) => ({ id, username }));

  const act = (name: 'prepare' | 'approve' | 'pay', label: string) => (
    <button type="button" disabled={step.isPending} className="rounded-md bg-emerald-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
      onClick={() => { if (window.confirm(`${label} the ${run.period} payroll (${tk(totals.total)})?`)) step.mutate(name); }}>{label}</button>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h2 className="text-lg font-semibold">Payroll {run.period}</h2>
          <span className={`rounded-full px-3 py-1 text-xs font-medium ${TONE[run.status]}`}>{run.status}</span>
          <span className="text-sm text-gray-600">Total {tk(totals.total)}</span>
        </div>
        <div className="flex gap-2">
          {run.status === 'draft' && perm.prepare && act('prepare', 'Send for approval')}
          {run.status === 'prepared' && perm.approve && act('approve', 'Approve')}
          {run.status === 'approved' && perm.pay && act('pay', 'Mark paid')}
        </div>
      </div>
      {step.error && <p role="alert" className="text-sm text-red-600">{step.error.message}</p>}

      <div className="flex flex-wrap gap-3">
        {totals.byPool.map((p) => (
          <div key={p.pool} className="rounded-lg border bg-white px-4 py-2 text-sm">
            <div className="text-xs uppercase text-gray-500">{p.pool}</div><div className="font-semibold">{tk(p.total)}</div><div className="text-xs text-gray-500">{p.users} people</div>
          </div>
        ))}
      </div>

      {editable && <AddEntryForm runId={run.id} users={people} />}
      {editable && <ScaleForm runId={run.id} />}

      {[...groups].map(([pool, rows]) => (
        <section key={pool}>
          <h3 className="mb-1 text-sm font-semibold uppercase text-gray-600">{pool}</h3>
          <div className="overflow-x-auto rounded-lg border bg-white">
            <table className="w-full text-left text-sm">
              <thead className="bg-gray-50 text-xs uppercase text-gray-500"><tr><th className="px-3 py-2">Person</th><th className="px-3 py-2">Type</th><th className="px-3 py-2">Points</th><th className="px-3 py-2">Amount</th><th className="px-3 py-2">Note</th><th className="px-3 py-2">Status</th></tr></thead>
              <tbody>{rows.map((e) => (
                <tr key={e.id} className="border-t">
                  <td className="px-3 py-2 font-medium">{e.username}</td><td className="px-3 py-2 capitalize">{e.kind}</td><td className="px-3 py-2">{e.points || '—'}</td>
                  <td className="px-3 py-2"><AmountCell e={e} editable={editable} /></td><td className="px-3 py-2 text-gray-600">{e.note ?? ''}</td><td className="px-3 py-2">{e.status}</td>
                </tr>))}</tbody>
            </table>
          </div>
        </section>
      ))}
      {entries.length === 0 && <p className="text-sm text-gray-500">No entries. Nobody has pay for this month yet{editable ? ' — add a bonus or base amount above.' : '.'}</p>}
    </div>
  );
}
