// S14 — intern: today's report form (numbers are live, read-only) + history of past reports.
import { useState } from 'react';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { dhakaDay, dhakaMonth } from '../../../shared/time';
import {
  ApiError, api, qs, type DailyReport, type MyReportView, type ReportHistoryRow, type ReportPatch,
} from '../api';
import FileDrop from '../components/FileDrop';
import ProofThumb from '../components/ProofThumb';
import ReportNumbers from '../components/ReportNumbers';
import { useUpload } from '../components/useUpload';
import {
  REPORT_STATUS_LABEL, fmtDay, fmtTime, isEditableReport, redReasonsDraft, reportStatusTone, returnNote,
} from '../components/reportUi';
import { errMessage } from '../components/userUi';
import {
  Badge, Button, Card, EmptyState, Input, Spinner, Table, TBody, Td, Textarea, Th, THead, Tr, useToast,
} from '../components/ui';

const MAX_PROOFS = 20;
const VIEW_KEY = ['me', 'reports', 'view'] as const;

export default function InternReportsPage() {
  const [selected, setSelected] = useState<string | null>(null); // null = today's report
  const view = useQuery({
    queryKey: [...VIEW_KEY, selected ?? 'today'],
    queryFn: () => api<MyReportView>(selected ? `/me/reports/${selected}` : '/me/reports/today'),
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-semibold">Daily report</h1>
        {selected && <Button variant="secondary" onClick={() => setSelected(null)}>← Back to today</Button>}
      </div>

      {view.isLoading ? (
        <div className="grid place-items-center py-10"><Spinner /></div>
      ) : view.isError || !view.data ? (
        <EmptyState title="Could not load the report" hint={errMessage(view.error)} action={<Button onClick={() => view.refetch()}>Try again</Button>} />
      ) : (
        <ReportForm key={view.data.report.id} view={view.data} onRefresh={() => void view.refetch()} refreshing={view.isFetching} />
      )}

      <History selectedId={selected} onOpen={setSelected} />
    </div>
  );
}

// ---------------------------------------------------------------- form

function StatusBanner({ report }: { report: DailyReport }) {
  const ret = returnNote(report);
  if (ret) {
    return (
      <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
        <div className="font-medium">Returned by {ret.by} — please fix and submit again</div>
        <p className="mt-1 whitespace-pre-wrap">{ret.note}</p>
      </div>
    );
  }
  if (report.status === 'submitted') return <div className="rounded-md bg-indigo-50 px-4 py-3 text-sm text-indigo-800">Submitted {fmtTime(report.submittedAt)} — waiting for your manager.</div>;
  if (report.status === 'manager_approved') return <div className="rounded-md bg-blue-50 px-4 py-3 text-sm text-blue-800">Your manager approved this report — waiting for HR.</div>;
  if (report.status === 'hr_reviewed') return <div className="rounded-md bg-green-50 px-4 py-3 text-sm text-green-800">Reviewed by HR. Nothing more to do.</div>;
  return null;
}

function ReportForm({ view, onRefresh, refreshing }: { view: MyReportView; onRefresh: () => void; refreshing: boolean }) {
  const { report, redActivities, target } = view;
  const toast = useToast();
  const qc = useQueryClient();
  const editable = isEditableReport(report.status);

  const [kept, setKept] = useState<string[]>(report.chatProof); // proofs already saved on the report
  const up = useUpload('chat_proof', { max: Math.max(0, MAX_PROOFS - kept.length) });
  const [reasons, setReasons] = useState<string | null>(null); // null = untouched -> saved text, else the red-dot draft
  const [engagement, setEngagement] = useState(report.engagementDone);
  const [post, setPost] = useState(report.postDone);
  const [note, setNote] = useState(report.note ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});

  const reasonsValue = reasons ?? report.redDotReasons ?? redReasonsDraft(redActivities);

  const save = async () => {
    const body: ReportPatch = {
      chatProof: [...kept, ...up.ids],
      redDotReasons: reasonsValue.trim() || null,
      engagementDone: engagement,
      postDone: post,
      note: note.trim() || null,
    };
    const res = await api<{ report: DailyReport }>(`/me/reports/${report.id}`, { method: 'PUT', body });
    setKept(res.report.chatProof);
    up.clear();
    return res.report;
  };

  const onError = (e: unknown) => {
    if (e instanceof ApiError && e.status === 422 && e.details && typeof e.details === 'object') {
      setErrors(e.details as Record<string, string>);
    }
    toast(errMessage(e), 'error');
  };
  const refreshAll = () => qc.invalidateQueries({ queryKey: ['me', 'reports'] });

  const saveMut = useMutation({
    mutationFn: save,
    onMutate: () => setErrors({}),
    onSuccess: () => { toast('Draft saved', 'success'); void refreshAll(); },
    onError,
  });
  const submitMut = useMutation({
    mutationFn: async () => {
      await save();
      return api<{ report: DailyReport; isLate: boolean }>(`/me/reports/${report.id}/submit`, { method: 'POST', body: {} });
    },
    onMutate: () => setErrors({}),
    onSuccess: (r) => { toast(r.isLate ? 'Report submitted (late)' : 'Report submitted', 'success'); void refreshAll(); },
    onError: (e) => { onError(e); void refreshAll(); },
  });
  const busy = saveMut.isPending || submitMut.isPending;
  const blocked = busy || up.uploading || up.hasError;

  return (
    <div className="space-y-4">
      <Card
        title={`Report for ${fmtDay(report.day)}`}
        actions={<span className="flex items-center gap-2"><Badge tone={reportStatusTone(report.status)}>{REPORT_STATUS_LABEL[report.status]}</Badge>
          {editable && <Button variant="ghost" loading={refreshing} onClick={onRefresh}>Refresh numbers</Button>}</span>}
      >
        <div className="space-y-4">
          <StatusBanner report={report} />
          <ReportNumbers report={report} target={target} />
          <p className="text-xs text-slate-500">These numbers come from your real activity in My Users — you cannot edit them.</p>
        </div>
      </Card>

      <Card title="Chat proof">
        <div className="space-y-3">
          {kept.length > 0 && (
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
              {kept.map((pid) => (
                <ProofThumb key={pid} id={pid} onRemove={editable ? () => setKept((xs) => xs.filter((x) => x !== pid)) : undefined} />
              ))}
            </ul>
          )}
          {editable ? <FileDrop upload={up} disabled={busy} /> : kept.length === 0 && <p className="text-sm text-slate-500">No screenshots attached.</p>}
          {errors.chatProof && <p role="alert" className="text-sm text-red-600">{errors.chatProof}</p>}
        </div>
      </Card>

      <Card title="Red dots, checklist and note">
        <div className="space-y-4">
          {editable ? (
            <>
              <Textarea
                label={report.redCount > 0 ? `Why were ${report.redCount} user(s) red today? (required)` : 'Red-dot reasons'}
                rows={5} value={reasonsValue} onChange={(e) => setReasons(e.target.value)} error={errors.redDotReasons}
                placeholder="Filled from your red moves today — edit it so a reviewer understands each one."
              />
              <div className="flex flex-wrap gap-6 text-sm">
                <label className="flex items-center gap-2"><input type="checkbox" checked={engagement} onChange={(e) => setEngagement(e.target.checked)} />Twitter engagement done</label>
                <label className="flex items-center gap-2"><input type="checkbox" checked={post} onChange={(e) => setPost(e.target.checked)} />Daily post done</label>
              </div>
              <Textarea label="Note (optional)" rows={3} value={note} onChange={(e) => setNote(e.target.value)} error={errors.note} />
            </>
          ) : (
            <dl className="space-y-3 text-sm">
              <div><dt className="font-medium text-slate-700">Red-dot reasons</dt><dd className="whitespace-pre-wrap text-slate-600">{report.redDotReasons || '—'}</dd></div>
              <div><dt className="font-medium text-slate-700">Checklist</dt><dd className="text-slate-600">Twitter engagement {report.engagementDone ? '✓' : '✗'} · Daily post {report.postDone ? '✓' : '✗'}</dd></div>
              <div><dt className="font-medium text-slate-700">Note</dt><dd className="whitespace-pre-wrap text-slate-600">{report.note || '—'}</dd></div>
              {report.managerNote && <div><dt className="font-medium text-slate-700">Manager note</dt><dd className="whitespace-pre-wrap text-slate-600">{report.managerNote}</dd></div>}
              {report.hrNote && <div><dt className="font-medium text-slate-700">HR note</dt><dd className="whitespace-pre-wrap text-slate-600">{report.hrNote}</dd></div>}
            </dl>
          )}
        </div>
      </Card>

      {editable && (
        <div className="flex flex-wrap items-center justify-end gap-2">
          {up.uploading && <span className="text-sm text-slate-500">Waiting for uploads to finish…</span>}
          {up.hasError && <span role="alert" className="text-sm text-red-600">Retry or remove the failed upload first.</span>}
          <Button variant="secondary" loading={saveMut.isPending} disabled={blocked} onClick={() => saveMut.mutate()}>Save draft</Button>
          <Button loading={submitMut.isPending} disabled={blocked} onClick={() => submitMut.mutate()}>
            {report.status === 'returned' ? 'Submit again' : 'Submit'}
          </Button>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- history

function History({ selectedId, onOpen }: { selectedId: string | null; onOpen: (id: string | null) => void }) {
  const [month, setMonth] = useState(dhakaMonth());
  const list = useQuery({
    queryKey: ['me', 'reports', 'history', month],
    queryFn: () => api<ReportHistoryRow[]>(`/me/reports${qs({ month })}`),
  });
  const rows = list.data ?? [];

  // the reviewer's note lives on the report itself; only returned rows need it (usually 0-2 of them)
  const returned = rows.filter((r) => r.status === 'returned');
  const details = useQueries({
    queries: returned.map((r) => ({
      queryKey: [...VIEW_KEY, r.id],
      queryFn: () => api<MyReportView>(`/me/reports/${r.id}`),
    })),
  });
  const noteOf = (id: string) => {
    const d = details[returned.findIndex((r) => r.id === id)]?.data;
    return d ? returnNote(d.report) : null;
  };

  const today = dhakaDay();
  return (
    <Card
      title="History"
      actions={<div className="w-40"><Input aria-label="Month" type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} /></div>}
    >
      {list.isLoading ? (
        <div className="grid place-items-center py-6"><Spinner /></div>
      ) : list.isError ? (
        <EmptyState title="Could not load history" hint={errMessage(list.error)} />
      ) : rows.length === 0 ? (
        <EmptyState title="No reports this month" hint="Your daily reports will show up here." />
      ) : (
        <Table>
          <THead><Tr><Th>Day</Th><Th>Status</Th><Th>Messages</Th><Th>Sold</Th><Th>Reviewer note</Th><Th><span className="sr-only">Open</span></Th></Tr></THead>
          <TBody>
            {rows.map((r) => {
              const n = noteOf(r.id);
              const isOpen = r.day === today ? selectedId === null : selectedId === r.id;
              return (
                <Tr key={r.id} className={isOpen ? 'bg-indigo-50/50' : undefined}>
                  <Td>{fmtDay(r.day)}{r.day === today && <span className="ml-1 text-xs text-slate-500">(today)</span>}</Td>
                  <Td>
                    <span className="flex items-center gap-1.5">
                      <Badge tone={reportStatusTone(r.status)}>{REPORT_STATUS_LABEL[r.status]}</Badge>
                      {r.isLate && <Badge tone="yellow">Late</Badge>}
                    </span>
                  </Td>
                  <Td>{r.msgs}</Td>
                  <Td>{r.sold}</Td>
                  <Td className="max-w-xs text-xs">
                    {r.status !== 'returned' ? '—' : n ? <span className="text-red-700"><b>{n.by}:</b> {n.note}</span> : <span className="text-slate-400">Loading…</span>}
                  </Td>
                  <Td className="text-right">
                    <Button variant={r.status === 'returned' ? 'primary' : 'secondary'} onClick={() => onOpen(r.day === today ? null : r.id)} disabled={isOpen}>
                      {r.status === 'returned' ? 'Fix' : r.status === 'draft' ? 'Edit' : 'View'}
                    </Button>
                  </Td>
                </Tr>
              );
            })}
          </TBody>
        </Table>
      )}
    </Card>
  );
}
