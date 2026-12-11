// S11 — quick status buttons for a lead row: green path primary, red/terminal choices behind a menu with a reason modal.
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { GREEN_PATH, nextStatuses, type LeadStatus } from '../../../shared/dots';
import { changeMyLeadStatus, type StatusChangeResult } from '../api';
import { statusLabel } from './leadUi';
import { errMessage } from './userUi';
import { Button, Modal, Textarea, useToast } from './ui';

const REASON_CHIPS = ['Seen but ignored', 'Asked to stop', 'Wrong number', 'Looks like spam to them', 'Other'];
const isGreenNext = (to: LeadStatus) => (GREEN_PATH as readonly string[]).includes(to);

export default function LeadStatusActions({ leadId, status, onSold }: { leadId: string; status: LeadStatus; onSold?: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [menuOpen, setMenuOpen] = useState(false);
  const [redTarget, setRedTarget] = useState<LeadStatus | null>(null);

  const next = nextStatuses(status);
  const greenNext = next.filter(isGreenNext);
  const redNext = next.filter((s) => !isGreenNext(s));

  const run = useMutation({
    mutationFn: (body: { to: LeadStatus; note?: string; redReason?: string }) => changeMyLeadStatus(leadId, body),
    onSuccess: (r: StatusChangeResult) => {
      const sign = r.dotDelta > 0 ? '+' : '';
      toast(`${statusLabel(r.lead.status)} — ${sign}${r.dotDelta} dot`, r.dotDelta < 0 ? 'info' : 'success');
      if (r.lead.status === 'sold') onSold?.(); // S18: open the plan picker
      void qc.invalidateQueries({ queryKey: ['me', 'leads'] });
    },
    onError: (e) => toast(errMessage(e), 'error'),
  });

  return (
    <div className="flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
      {greenNext.map((to) => (
        <Button key={to} loading={run.isPending && run.variables?.to === to} onClick={() => run.mutate({ to })}>
          {statusLabel(to)}
        </Button>
      ))}
      {redNext.length > 0 && (
        <div className="relative">
          <Button variant="secondary" aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => setMenuOpen((o) => !o)}>
            …
          </Button>
          {menuOpen && (
            <>
              <div className="fixed inset-0 z-10" onClick={() => setMenuOpen(false)} />
              <div role="menu" className="absolute right-0 z-20 mt-1 w-48 rounded-md border border-slate-200 bg-white py-1 shadow-lg">
                {redNext.map((to) => (
                  <button key={to} type="button" role="menuitem"
                    className="block w-full px-3 py-1.5 text-left text-sm text-slate-700 hover:bg-slate-50"
                    onClick={() => { setMenuOpen(false); setRedTarget(to); }}>
                    {statusLabel(to)}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      )}
      <RedReasonModal
        to={redTarget} loading={run.isPending}
        onClose={() => setRedTarget(null)}
        onConfirm={(redReason, note) => {
          const to = redTarget!;
          run.mutate({ to, redReason, note }, { onSuccess: () => setRedTarget(null) });
        }}
      />
    </div>
  );
}

function RedReasonModal({ to, loading, onClose, onConfirm }: {
  to: LeadStatus | null; loading: boolean; onClose: () => void; onConfirm: (redReason: string, note?: string) => void;
}) {
  const [reason, setReason] = useState('');
  const [other, setOther] = useState('');
  const [note, setNote] = useState('');
  const close = () => { onClose(); setReason(''); setOther(''); setNote(''); };
  const finalReason = reason === 'Other' ? other.trim() : reason;

  return (
    <Modal open={!!to} onClose={close} title={to ? `Mark as ${statusLabel(to)}` : ''}
      footer={
        <>
          <Button variant="secondary" onClick={close}>Cancel</Button>
          <Button loading={loading} disabled={!finalReason} onClick={() => onConfirm(finalReason, note.trim() || undefined)}>
            Confirm
          </Button>
        </>
      }>
      <div className="space-y-3">
        <div>
          <p className="mb-1 text-sm font-medium text-slate-700">Reason (required)</p>
          <div className="flex flex-wrap gap-2">
            {REASON_CHIPS.map((c) => (
              <button key={c} type="button" onClick={() => setReason(c)}
                className={`rounded-full border px-3 py-1 text-xs ${reason === c
                  ? 'border-indigo-600 bg-indigo-600 text-white'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}`}>
                {c}
              </button>
            ))}
          </div>
          {reason === 'Other' && (
            <input className="mt-2 w-full rounded-md border border-slate-300 px-3 py-2 text-sm" placeholder="Describe the reason"
              value={other} onChange={(e) => setOther(e.target.value)} />
          )}
        </div>
        <Textarea label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
    </Modal>
  );
}
