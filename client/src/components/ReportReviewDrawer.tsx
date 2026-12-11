// S14 — reviewer's detail panel: numbers, proofs, reasons, that day's lead activity, Approve / Return.
import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, reviewReportRequest, type DayActivity, type ReportStatus, type ReviewDecision, type ReviewDetail } from '../api';
import ProofThumb from './ProofThumb';
import ReportNumbers from './ReportNumbers';
import { statusLabel, statusTone } from './leadUi';
import { REPORT_STATUS_LABEL, fmtDay, fmtTime, reportStatusTone } from './reportUi';
import { errMessage } from './userUi';
import { Badge, Button, EmptyState, Spinner, Textarea, useToast } from './ui';

export type ReviewMode = 'manager' | 'hr';

/** The step this reviewer may act on: managers take `submitted`, HR takes `manager_approved`. */
export const reviewableStatus = (mode: ReviewMode): ReportStatus => (mode === 'manager' ? 'submitted' : 'manager_approved');

export default function ReportReviewDrawer({ reportId, mode, onClose }: { reportId: string | null; mode: ReviewMode; onClose: () => void }) {
  useEffect(() => {
    if (!reportId) return;
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', h);
    return () => document.removeEventListener('keydown', h);
  }, [reportId, onClose]);
  if (!reportId) return null;
  return (
    <div className="fixed inset-0 z-50">
      <div className="absolute inset-0 bg-slate-900/50" onClick={onClose} />
      <aside
        role="dialog" aria-modal="true" aria-label="Report review"
        className="absolute right-0 top-0 h-full w-full max-w-xl overflow-y-auto bg-white shadow-xl"
      >
        <Body key={reportId} reportId={reportId} mode={mode} onClose={onClose} />
      </aside>
    </div>
  );
}

function Body({ reportId, mode, onClose }: { reportId: string; mode: ReviewMode; onClose: () => void }) {
  const detail = useQuery({ queryKey: ['reports', 'detail', reportId], queryFn: () => api<ReviewDetail>(`/reports/${reportId}`) });
  const acts = useQuery({ queryKey: ['reports', 'activities', reportId], queryFn: () => api<DayActivity[]>(`/reports/${reportId}/activities`) });

  return (
    <div className="space-y-5 p-4">
      <div className="flex justify-end">
        <button aria-label="Close" onClick={onClose} className="text-slate-500 hover:text-slate-800">✕</button>
      </div>
      {detail.isLoading ? (
        <div className="grid place-items-center py-10"><Spinner /></div>
      ) : detail.isError || !detail.data ? (
        <EmptyState title="Could not load this report" hint={errMessage(detail.error)} />
      ) : (
        <Detail d={detail.data} mode={mode} acts={acts} onClose={onClose} />
      )}
    </div>
  );
}

function Detail({ d, mode, acts, onClose }: {
  d: ReviewDetail; mode: ReviewMode; acts: { isLoading: boolean; isError: boolean; error: unknown; data?: DayActivity[] }; onClose: () => void;
}) {
  const { report, intern, proofs } = d;
  const canAct = report.status === reviewableStatus(mode);
  return (
    <>
      <header className="space-y-1">
        <h2 className="text-lg font-semibold">{intern.username}{intern.fullName && intern.fullName !== intern.username ? ` · ${intern.fullName}` : ''}</h2>
        <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
          <span>{fmtDay(report.day)}</span>
          <Badge tone={reportStatusTone(report.status)}>{REPORT_STATUS_LABEL[report.status]}</Badge>
          {d.isLate && <Badge tone="yellow">Late</Badge>}
          <span>Manager: {intern.managerUsername ?? '—'}</span>
          {intern.pool && <Badge>{intern.pool}</Badge>}
        </div>
        <p className="text-xs text-slate-500">Submitted {fmtTime(report.submittedAt)}</p>
      </header>

      <ReportNumbers report={report} className="grid-cols-2 sm:grid-cols-3" />

      <section className="space-y-2">
        <h3 className="text-sm font-semibold text-slate-800">Chat proof ({proofs.length})</h3>
        {proofs.length === 0
          ? <p className="text-sm text-slate-500">{report.msgs > 0 ? 'No screenshots attached.' : 'None needed (no messages sent).'}</p>
          : <ul className="grid grid-cols-3 gap-3">{proofs.map((p) => <ProofThumb key={p.id} id={p.id} mime={p.mime} />)}</ul>}
      </section>

      <section className="space-y-3 text-sm">
        <div>
          <h3 className="font-semibold text-slate-800">Red-dot reasons{report.redCount > 0 ? ` (${report.redCount} red)` : ''}</h3>
          <p className="mt-1 whitespace-pre-wrap text-slate-600">{report.redDotReasons || '—'}</p>
        </div>
        <div className="text-slate-600">Twitter engagement {report.engagementDone ? '✓' : '✗'} · Daily post {report.postDone ? '✓' : '✗'}</div>
        {report.note && <div><h3 className="font-semibold text-slate-800">Intern note</h3><p className="mt-1 whitespace-pre-wrap text-slate-600">{report.note}</p></div>}
        {report.managerAt && (
          <div className="rounded-md bg-slate-50 p-3">
            <h3 className="font-semibold text-slate-800">Manager decision · {fmtTime(report.managerAt)}</h3>
            <p className="mt-1 whitespace-pre-wrap text-slate-600">{report.managerNote || 'No note.'}</p>
          </div>
        )}
        {report.hrAt && (
          <div className="rounded-md bg-slate-50 p-3">
            <h3 className="font-semibold text-slate-800">HR decision · {fmtTime(report.hrAt)}</h3>
            <p className="mt-1 whitespace-pre-wrap text-slate-600">{report.hrNote || 'No note.'}</p>
          </div>
        )}
      </section>

      <section className="space-y-2">
        <h3 className="text-sm font-semibold text-slate-800">Lead activity that day{acts.data ? ` (${acts.data.length})` : ''}</h3>
        {acts.isLoading ? <Spinner size={18} />
          : acts.isError ? <p className="text-sm text-red-600">{errMessage(acts.error)}</p>
          : !acts.data || acts.data.length === 0 ? <p className="text-sm text-slate-500">No activity recorded.</p>
          : (
            <ol className="max-h-80 space-y-2 overflow-y-auto">
              {acts.data.map((a, i) => (
                <li key={i} className="rounded-md border border-slate-100 p-2 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex flex-wrap items-center gap-1.5">
                      <span className="break-all font-medium">{a.username ?? 'lead'}</span>
                      {a.fromStatus && <span className="text-slate-500">{statusLabel(a.fromStatus)} →</span>}
                      <Badge tone={statusTone(a.toStatus)}>{statusLabel(a.toStatus)}</Badge>
                    </span>
                    <span className="whitespace-nowrap text-xs text-slate-400">{new Date(a.createdAt).toLocaleTimeString()}</span>
                  </div>
                  {a.redReason && <p className="mt-1 text-xs text-red-700">Reason: {a.redReason}</p>}
                  {a.note && <p className="mt-1 text-xs text-slate-600">{a.note}</p>}
                </li>
              ))}
            </ol>
          )}
      </section>

      {canAct
        ? <ReviewForm reportId={report.id} mode={mode} onDone={onClose} />
        : <p className="rounded-md bg-slate-50 px-3 py-2 text-sm text-slate-600">{notActionable(mode, report.status)}</p>}
    </>
  );
}

function notActionable(mode: ReviewMode, s: ReportStatus): string {
  if (s === 'returned') return 'Returned to the intern — waiting for a corrected report.';
  if (mode === 'hr' && s === 'submitted') return 'Waiting for the manager review first.';
  if (s === 'submitted') return 'Waiting for the manager review.';
  if (s === 'manager_approved') return 'Manager approved — waiting for HR.';
  return 'This report has been fully reviewed.';
}

function ReviewForm({ reportId, mode, onDone }: { reportId: string; mode: ReviewMode; onDone: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const mut = useMutation({
    mutationFn: (decision: ReviewDecision) => reviewReportRequest(mode, reportId, { decision, note: note.trim() || undefined }),
    onSuccess: (_r, decision) => {
      toast(decision === 'approve' ? 'Report approved' : 'Report returned to the intern', 'success');
      void qc.invalidateQueries({ queryKey: ['reports'] });
      onDone();
    },
    onError: (e) => {
      toast(errMessage(e), 'error');
      void qc.invalidateQueries({ queryKey: ['reports'] }); // a 409 means someone else already moved it
    },
  });
  const decide = (decision: ReviewDecision) => {
    if (decision === 'return' && !note.trim()) { setError('Write a note so the intern knows what to fix'); return; }
    setError('');
    mut.mutate(decision);
  };
  return (
    <section className="space-y-3 border-t border-slate-100 pt-4">
      <Textarea
        label={mode === 'manager' ? 'Manager note (required when returning)' : 'HR note (required when returning)'}
        rows={3} value={note} onChange={(e) => setNote(e.target.value)} error={error} maxLength={1000}
      />
      <div className="flex justify-end gap-2">
        <Button variant="danger" disabled={mut.isPending} onClick={() => decide('return')}>Return</Button>
        <Button loading={mut.isPending} onClick={() => decide('approve')}>Approve</Button>
      </div>
    </section>
  );
}
