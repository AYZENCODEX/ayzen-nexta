import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useApproval, useApprovals, useCancelApproval, useCreateApproval, useDecide, useMeRole, type ApprovalFull, type ApprovalScope, type ApprovalStatus } from '../../api/approvals';
import { APPROVAL_CHAINS, APPROVAL_KINDS } from '../../../../shared/approvals';
import { can } from '../../../../shared/permissions';
import type { Role } from '../../../../shared/roles';
import { timeAgo } from '../../lib/timeAgo';

const input = 'mt-1 block w-full rounded-md border px-2 py-1 text-sm';
const role = (r: string | null) => (r ? r.replace('_', '-') : '—');
const BADGE: Record<ApprovalStatus, string> = { pending: 'bg-amber-100 text-amber-800', approved: 'bg-emerald-100 text-emerald-800', rejected: 'bg-red-100 text-red-800', cancelled: 'bg-gray-100 text-gray-700' };
const Badge = ({ s }: { s: ApprovalStatus }) => <span className={`rounded-full px-2 py-0.5 text-xs ${BADGE[s]}`}>{s}</span>;

/** /admin/approvals — Inbox (waiting for my role) · Mine · All (approval:read_all). Row click opens the detail drawer (also via ?open=<id> from a notification). */
export default function ApprovalsPage() {
  const me = useMeRole();
  const myRole = me.data?.role as Role | undefined;
  const tabs: [ApprovalScope, string][] = [['inbox', 'Inbox'], ['mine', 'Mine'], ...(myRole && can(myRole, 'approval:read_all') ? [['all', 'All'] as [ApprovalScope, string]] : [])];
  const [scope, setScope] = useState<ApprovalScope>('inbox');
  const [page, setPage] = useState(1);
  const [params, setParams] = useSearchParams();
  const [open, setOpen] = useState<string | null>(params.get('open'));
  const [creating, setCreating] = useState(false);
  const q = useApprovals(scope, page);
  const pages = q.data ? Math.max(1, Math.ceil(q.data.total / q.data.pageSize)) : 1;
  const close = () => { setOpen(null); if (params.has('open')) { params.delete('open'); setParams(params, { replace: true }); } };

  return (
    <div className="space-y-4 p-4">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">Approvals</h1>
        {myRole && can(myRole, 'approval:create') && <button type="button" onClick={() => setCreating(true)} className="rounded-md bg-emerald-600 px-3 py-1.5 text-sm text-white">New request</button>}
      </div>
      <div role="tablist" className="flex gap-1 border-b">
        {tabs.map(([id, label]) => (
          <button key={id} role="tab" aria-selected={scope === id} onClick={() => { setScope(id); setPage(1); }}
            className={`-mb-px border-b-2 px-3 py-2 text-sm ${scope === id ? 'border-emerald-600 font-medium text-emerald-700' : 'border-transparent text-gray-600 hover:text-gray-900'}`}>{label}</button>
        ))}
      </div>
      {q.isLoading && <p className="text-sm text-gray-500">Loading…</p>}
      {q.error && <p role="alert" className="text-sm text-red-600">{q.error.message}</p>}
      {q.data && !q.data.items.length && <p className="text-sm text-gray-500">{scope === 'inbox' ? 'Nothing is waiting for you.' : 'No approvals.'}</p>}
      <ul className="divide-y rounded-lg border bg-white">
        {q.data?.items.map((a) => (
          <li key={a.id}>
            <button type="button" onClick={() => setOpen(a.id)} className="flex w-full flex-wrap items-center justify-between gap-2 px-3 py-3 text-left hover:bg-gray-50">
              <span><span className="text-sm font-medium">{a.title}</span><span className="block text-xs text-gray-500">{a.kind} · by {a.requesterUsername} · {timeAgo(a.createdAt)}</span></span>
              <span className="flex items-center gap-2 text-xs text-gray-600">{a.status === 'pending' && <span>step {a.currentStep}/{a.totalSteps} · {role(a.currentRole)}</span>}<Badge s={a.status} /></span>
            </button>
          </li>
        ))}
      </ul>
      {q.data && q.data.total > q.data.pageSize && (
        <div className="flex items-center justify-between text-sm">
          <button type="button" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="rounded-md border px-3 py-1 disabled:opacity-50">Previous</button>
          <span className="text-gray-600">Page {page} of {pages}</span>
          <button type="button" disabled={page >= pages} onClick={() => setPage((p) => p + 1)} className="rounded-md border px-3 py-1 disabled:opacity-50">Next</button>
        </div>
      )}
      {open && <Drawer id={open} meId={me.data?.id} myRole={myRole} onClose={close} />}
      {creating && <NewRequest onClose={() => setCreating(false)} />}
    </div>
  );
}

function Shell({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/40" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label={title} className="h-full w-full max-w-md overflow-y-auto bg-white p-4 shadow-xl">
        <div className="mb-3 flex items-start justify-between gap-2"><h2 className="text-base font-semibold">{title}</h2><button type="button" aria-label="Close" onClick={onClose} className="rounded px-2 text-gray-500 hover:bg-gray-100">✕</button></div>
        {children}
      </div>
    </div>
  );
}

function Drawer({ id, meId, myRole, onClose }: { id: string; meId?: string | undefined; myRole?: Role | undefined; onClose: () => void }) {
  const q = useApproval(id);
  const decide = useDecide(id);
  const cancel = useCancelApproval(id);
  const [note, setNote] = useState('');
  const [local, setLocal] = useState<string | null>(null);
  const a: ApprovalFull | undefined = q.data;
  const step = a?.steps.find((s) => s.stepNo === a.currentStep);
  const canDecide = !!a && a.status === 'pending' && !!myRole && step?.role === myRole && a.requesterId !== meId;
  const mine = !!a && a.requesterId === meId;
  const err = local ?? decide.error?.message ?? cancel.error?.message;

  return (
    <Shell title={a?.title ?? 'Approval'} onClose={onClose}>
      {q.isLoading && <p className="text-sm text-gray-500">Loading…</p>}
      {q.error && <p role="alert" className="text-sm text-red-600">{q.error.message}</p>}
      {a && (
        <div className="space-y-4">
          <p className="text-sm text-gray-600">{a.kind} · by {a.requester.username} · <Badge s={a.status} /></p>
          {a.body && <p className="whitespace-pre-wrap text-sm">{a.body}</p>}
          {typeof a.payload.budget === 'number' && <p className="text-sm">Budget: <strong>{a.payload.budget.toLocaleString('en-US')}</strong></p>}
          <ol className="space-y-2 border-l-2 pl-4" aria-label="Steps">
            {a.steps.map((s) => (
              <li key={s.id} className="text-sm">
                <span className="font-medium">{s.stepNo}. {role(s.role)}</span>{' '}
                {s.decision ? <span className={s.decision === 'approved' ? 'text-emerald-700' : 'text-red-700'}>{s.decision}{s.decidedAt ? ` · ${timeAgo(s.decidedAt)}` : ''}</span>
                  : a.status === 'pending' && s.stepNo === a.currentStep ? <span className="text-amber-700">waiting</span> : <span className="text-gray-400">{a.status === 'pending' ? 'later' : 'not reached'}</span>}
                {s.note && <span className="block text-xs text-gray-600">“{s.note}”</span>}
              </li>
            ))}
          </ol>
          {canDecide && (
            <div className="space-y-2 border-t pt-3">
              <label className="text-sm">Note <span className="text-xs text-gray-500">(required to reject)</span><textarea className={`${input} h-20`} value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} /></label>
              <div className="flex gap-2">
                <button type="button" disabled={decide.isPending} onClick={() => { setLocal(null); decide.mutate({ decision: 'approved', ...(note.trim() ? { note } : {}) }, { onSuccess: () => setNote('') }); }} className="rounded-md bg-emerald-600 px-3 py-1.5 text-sm text-white disabled:opacity-50">Approve</button>
                <button type="button" disabled={decide.isPending} onClick={() => { if (!note.trim()) return setLocal('Write a note to reject.'); setLocal(null); decide.mutate({ decision: 'rejected', note }, { onSuccess: () => setNote('') }); }} className="rounded-md border border-red-300 px-3 py-1.5 text-sm text-red-700 disabled:opacity-50">Reject</button>
              </div>
            </div>
          )}
          {mine && a.status === 'pending' && <button type="button" disabled={cancel.isPending} onClick={() => cancel.mutate(undefined)} className="rounded-md border px-3 py-1.5 text-sm hover:bg-gray-50 disabled:opacity-50">Cancel request</button>}
          {err && <p role="alert" className="text-sm text-red-600">{err}</p>}
        </div>
      )}
    </Shell>
  );
}

function NewRequest({ onClose }: { onClose: () => void }) {
  const create = useCreateApproval();
  const [kind, setKind] = useState<string>('campaign');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [budget, setBudget] = useState('');
  const [local, setLocal] = useState<string | null>(null);
  const chain = APPROVAL_CHAINS[kind as keyof typeof APPROVAL_CHAINS] ?? [];

  function submit(e: React.FormEvent) {
    e.preventDefault(); setLocal(null);
    if (!title.trim()) return setLocal('Title is required.');
    if (budget.trim() && (!Number.isFinite(Number(budget)) || Number(budget) < 0)) return setLocal('Budget must be a positive number.');
    create.mutate({ kind, title: title.trim(), ...(body.trim() ? { body } : {}), ...(budget.trim() ? { payload: { budget: Number(budget) } } : {}) }, { onSuccess: onClose });
  }
  return (
    <Shell title="New request" onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <label className="block text-sm">Kind
          <select className={input} value={kind} onChange={(e) => setKind(e.target.value)}>{APPROVAL_KINDS.map((k) => <option key={k} value={k}>{k}</option>)}</select>
        </label>
        <p className="text-xs text-gray-500">Goes to: {chain.map(role).join(' → ')}</p>
        <label className="block text-sm">Title<input className={input} value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} required /></label>
        <label className="block text-sm">Details<textarea className={`${input} h-28`} value={body} maxLength={10000} onChange={(e) => setBody(e.target.value)} /></label>
        <label className="block text-sm">Budget (optional)<input className={input} inputMode="decimal" value={budget} onChange={(e) => setBudget(e.target.value)} /></label>
        <div className="flex items-center gap-3">
          <button type="submit" disabled={create.isPending} className="rounded-md bg-emerald-600 px-3 py-1.5 text-sm text-white disabled:opacity-50">Send</button>
          <button type="button" onClick={onClose} className="rounded-md border px-3 py-1.5 text-sm hover:bg-gray-50">Cancel</button>
        </div>
        {(local || create.error) && <p role="alert" className="text-sm text-red-600">{local ?? create.error?.message}</p>}
      </form>
    </Shell>
  );
}
