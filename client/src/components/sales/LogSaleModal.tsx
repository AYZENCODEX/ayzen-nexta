import { useState } from 'react';
import { PLAN_LABEL, PLAN_POINTS, useLogSale, type SalePlan } from '../../api/sales';

const PLANS: SalePlan[] = ['1m', '6m'];

/** Plan picker shown when a lead becomes `sold` (or from the "Log sale" badge). */
export function LogSaleModal({ lead, onClose, onLogged }: {
  lead: { id: string; username?: string | null; phone?: string | null };
  onClose: () => void;
  onLogged?: () => void;
}) {
  const [plan, setPlan] = useState<SalePlan | null>(null);
  const [note, setNote] = useState('');
  const log = useLogSale();
  const who = lead.username ? `@${lead.username}` : lead.phone ?? 'this user';

  const submit = () => {
    if (!plan) return;
    log.mutate({ leadId: lead.id, plan, note: note.trim() || undefined }, {
      onSuccess: () => { onLogged?.(); onClose(); },
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-label="Log sale">
      <div className="w-full max-w-md rounded-xl bg-white p-5 shadow-xl">
        <h2 className="text-lg font-semibold">Log sale — {who}</h2>
        <p className="mt-1 text-sm text-gray-600">Which plan did they buy? A manager verifies it before points count.</p>
        <div className="mt-4 grid grid-cols-2 gap-3">
          {PLANS.map((p) => (
            <button
              key={p} type="button" onClick={() => setPlan(p)} aria-pressed={plan === p}
              className={`rounded-lg border p-3 text-left ${plan === p ? 'border-emerald-600 bg-emerald-50 ring-2 ring-emerald-600' : 'hover:bg-gray-50'}`}
            >
              <div className="font-medium">{PLAN_LABEL[p]}</div>
              <div className="text-sm text-gray-600">{PLAN_POINTS[p]} pt{PLAN_POINTS[p] === 1 ? '' : 's'}</div>
            </button>
          ))}
        </div>
        <label className="mt-4 block text-sm font-medium">
          Note <span className="font-normal text-gray-500">(optional)</span>
          <textarea
            value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} rows={3}
            className="mt-1 w-full rounded-md border p-2 text-sm" placeholder="Payment method, proof reference, anything the verifier should know"
          />
        </label>
        {log.error && <p role="alert" className="mt-2 text-sm text-red-600">{log.error.message}</p>}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-md px-3 py-2 text-sm hover:bg-gray-100">Later</button>
          <button
            type="button" onClick={submit} disabled={!plan || log.isPending}
            className="rounded-md bg-emerald-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
          >
            {log.isPending ? 'Saving…' : 'Log sale'}
          </button>
        </div>
      </div>
    </div>
  );
}
