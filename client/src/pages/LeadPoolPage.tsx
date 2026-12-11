import { useEffect, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { can } from '../../../shared/permissions';
import { LEAD_STATUSES, type LeadStatus } from '../../../shared/dots';
import {
  api, qs, type AssignResult, type AutoAssignRow, type LeadBatch, type LeadRow, type Paged, type PoolStats,
  type SkippedLead, type UnassignResult,
} from '../api';
import { useAuth } from '../auth';
import { ExportCsvButton } from '../components/ExportCsvButton';
import { statusLabel, statusTone } from '../components/leadUi';
import { errMessage } from '../components/userUi';
import {
  Badge, Button, Card, EmptyState, Input, Modal, Pagination, Select, Spinner, Table, TBody, Td, Th, THead, Tr, useToast,
} from '../components/ui';

const PAGE_SIZE = 25;
const MAX_SELECT = 200; // server limit per request

function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

const SKIP_TEXT: Record<SkippedLead['reason'], string> = {
  not_found: 'not found',
  worked: 'already worked',
  already_assigned: 'already with that intern',
  not_assigned: 'not assigned',
};
function skipText(skipped: SkippedLead[]): string {
  const n = new Map<string, number>();
  for (const s of skipped) n.set(SKIP_TEXT[s.reason], (n.get(SKIP_TEXT[s.reason]) ?? 0) + 1);
  return [...n].map(([k, v]) => `${v} ${k}`).join(', ');
}

function Stat({ label, value, hint }: { label: string; value: number | string; hint?: string }) {
  return (
    <Card>
      <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</p>
      <p className="mt-1 text-2xl font-semibold text-slate-900">{value}</p>
      {hint && <p className="text-xs text-slate-500">{hint}</p>}
    </Card>
  );
}

export default function LeadPoolPage() {
  const { me } = useAuth();
  const toast = useToast();
  const qc = useQueryClient();

  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<LeadStatus | ''>('');
  const [source, setSource] = useState('');
  const [batchId, setBatchId] = useState('');
  const [assignee, setAssignee] = useState(''); // '' = anyone, 'none' = unassigned, else intern id
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [assignOpen, setAssignOpen] = useState(false);
  const [autoOpen, setAutoOpen] = useState(false);
  const q = useDebounced(search.trim());

  const resetSel = () => setSelected(new Set());
  const filter = <T,>(set: (v: T) => void) => (v: T) => { set(v); setPage(1); resetSel(); };
  useEffect(() => { setPage(1); resetSel(); }, [q]);

  const params = {
    status, source, batchId, q,
    unassigned: assignee === 'none' ? true : undefined,
    assignedTo: assignee && assignee !== 'none' ? assignee : undefined,
    page, pageSize: PAGE_SIZE,
  };
  const list = useQuery({
    queryKey: ['leads', 'list', params],
    queryFn: () => api<Paged<LeadRow>>(`/leads${qs(params)}`),
    placeholderData: keepPreviousData,
  });
  const stats = useQuery({ queryKey: ['leads', 'stats'], queryFn: () => api<PoolStats>('/leads/stats') });
  const batches = useQuery({
    queryKey: ['leads', 'batches', 'options'],
    queryFn: () => api<Paged<LeadBatch>>(`/leads/batches${qs({ pageSize: 100 })}`),
  });

  const refresh = () => void qc.invalidateQueries({ queryKey: ['leads'] });

  const unassign = useMutation({
    mutationFn: (leadIds: string[]) => api<UnassignResult>('/leads/unassign', { body: { leadIds } }),
    onSuccess: (r) => {
      const extra = skipText(r.skipped);
      toast(`Unassigned ${r.unassigned}${extra ? ` · skipped: ${extra}` : ''}`, r.unassigned > 0 ? 'success' : 'info');
      resetSel();
      refresh();
    },
    onError: (e) => toast(errMessage(e), 'error'),
  });

  if (!me) return null;
  const canAssign = can(me.user.role, 'lead:assign');
  const interns = (stats.data?.perIntern ?? []).filter((i) => i.isActive);
  const sources = [...new Set((batches.data?.items ?? []).map((b) => b.source).filter((s): s is string => !!s))].sort();
  const rows = list.data?.items ?? [];
  const pageAllSelected = rows.length > 0 && rows.every((r) => selected.has(r.id));

  const toggle = (id: string) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id);
    else if (next.size >= MAX_SELECT) toast(`You can select up to ${MAX_SELECT} leads at a time`, 'info');
    else next.add(id);
    return next;
  });
  const togglePage = () => setSelected((prev) => {
    const next = new Set(prev);
    if (pageAllSelected) rows.forEach((r) => next.delete(r.id));
    else for (const r of rows) if (next.size < MAX_SELECT) next.add(r.id);
    return next;
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">Lead pool</h1>
        <div className="flex flex-wrap items-center gap-2">
          <ExportCsvButton path="/api/export/leads.csv"
            params={{ status, batchId: batchId || undefined, internId: assignee && assignee !== 'none' ? assignee : undefined }} />
          {canAssign && <Button onClick={() => setAutoOpen(true)} disabled={interns.length === 0}>Auto-assign…</Button>}
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Unassigned" value={stats.data?.unassigned ?? '—'} hint="in the pool" />
        <Stat label="Assigned, not worked" value={stats.data?.assignedUnworked ?? '—'} hint="waiting for a first message" />
        <Stat label="Messaged today" value={stats.data?.messagedToday ?? '—'} hint="first messages sent today" />
        <Stat label="Sold" value={stats.data?.byStatus.sold ?? '—'} />
      </div>

      {stats.data && stats.data.perIntern.length > 0 && (
        <Card title="Who is working how much">
          <Table>
            <THead><Tr><Th>Intern</Th><Th>Assigned</Th><Th>Not worked</Th><Th>Messaged today</Th></Tr></THead>
            <TBody>
              {stats.data.perIntern.map((i) => (
                <Tr key={i.internId} className={i.isActive ? '' : 'text-slate-400'}>
                  <Td className="font-medium">{i.username}{!i.isActive && ' (inactive)'}</Td>
                  <Td>{i.assigned}</Td><Td>{i.unworked}</Td><Td>{i.messagedToday}</Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        </Card>
      )}

      <Card>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <Input label="Search" placeholder="phone or username" value={search} onChange={(e) => setSearch(e.target.value)} />
          <Select label="Status" value={status} onChange={(e) => filter(setStatus)(e.target.value as LeadStatus | '')}>
            <option value="">All statuses</option>
            {LEAD_STATUSES.map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}
          </Select>
          <Select label="Source" value={source} onChange={(e) => filter(setSource)(e.target.value)}>
            <option value="">All sources</option>
            {sources.map((s) => <option key={s} value={s}>{s}</option>)}
          </Select>
          <Select label="Batch" value={batchId} onChange={(e) => filter(setBatchId)(e.target.value)}>
            <option value="">All batches</option>
            {(batches.data?.items ?? []).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </Select>
          <Select label="Assigned to" value={assignee} onChange={(e) => filter(setAssignee)(e.target.value)}>
            <option value="">Anyone</option>
            <option value="none">Unassigned</option>
            {(stats.data?.perIntern ?? []).map((i) => <option key={i.internId} value={i.internId}>{i.username}</option>)}
          </Select>
        </div>
      </Card>

      {canAssign && selected.size > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-indigo-200 bg-indigo-50 px-4 py-2 text-sm">
          <span className="font-medium text-indigo-900">{selected.size} selected</span>
          <Button onClick={() => setAssignOpen(true)} disabled={interns.length === 0}>Assign to…</Button>
          <Button variant="secondary" loading={unassign.isPending} onClick={() => unassign.mutate([...selected])}>Unassign</Button>
          <Button variant="ghost" onClick={resetSel}>Clear</Button>
        </div>
      )}

      {list.isLoading ? (
        <div className="grid place-items-center py-10"><Spinner /></div>
      ) : list.isError ? (
        <EmptyState title="Could not load leads" hint={errMessage(list.error)}
          action={<Button variant="secondary" onClick={() => void list.refetch()}>Retry</Button>} />
      ) : rows.length === 0 ? (
        <EmptyState title="No leads match" hint="Try clearing a filter, or import leads first." />
      ) : (
        <div className={`space-y-3 ${list.isPlaceholderData ? 'opacity-60' : ''}`}>
          <Table>
            <THead>
              <Tr>
                {canAssign && (
                  <Th className="w-8">
                    <input type="checkbox" aria-label="Select all on this page" checked={pageAllSelected} onChange={togglePage} />
                  </Th>
                )}
                <Th>Phone</Th><Th>Username</Th><Th>Source</Th><Th>Status</Th><Th>Dot</Th><Th>Assigned to</Th><Th>Last activity</Th>
              </Tr>
            </THead>
            <TBody>
              {rows.map((l) => (
                <Tr key={l.id} className={selected.has(l.id) ? 'bg-indigo-50' : ''}>
                  {canAssign && (
                    <Td>
                      <input type="checkbox" aria-label={`Select ${l.phone ?? l.username ?? l.id}`}
                        checked={selected.has(l.id)} onChange={() => toggle(l.id)} />
                    </Td>
                  )}
                  <Td className="font-mono">{l.phone ?? '—'}</Td>
                  <Td className="font-mono">{l.username ?? '—'}</Td>
                  <Td>{l.source ?? '—'}</Td>
                  <Td><Badge tone={statusTone(l.status)}>{statusLabel(l.status)}</Badge></Td>
                  <Td>{l.dot}</Td>
                  <Td>{l.assignedToUsername ?? '—'}</Td>
                  <Td className="whitespace-nowrap text-xs">{l.lastActivityAt ? new Date(l.lastActivityAt).toLocaleString() : '—'}</Td>
                </Tr>
              ))}
            </TBody>
          </Table>
          <Pagination page={list.data!.page} pageSize={list.data!.pageSize} total={list.data!.total} onChange={setPage} />
        </div>
      )}

      <Modal open={assignOpen} onClose={() => setAssignOpen(false)} title={`Assign ${selected.size} lead${selected.size === 1 ? '' : 's'}`}>
        <AssignForm
          ids={[...selected]} interns={interns}
          onClose={() => setAssignOpen(false)}
          onDone={() => { resetSel(); refresh(); }}
        />
      </Modal>
      <Modal open={autoOpen} onClose={() => setAutoOpen(false)} title="Auto-assign">
        <AutoForm
          interns={interns} batches={batches.data?.items ?? []} sources={sources}
          onClose={() => setAutoOpen(false)} onDone={refresh}
        />
      </Modal>
    </div>
  );
}

type InternOpt = { internId: string; username: string; unworked: number };

function AssignForm({ ids, interns, onClose, onDone }: {
  ids: string[]; interns: InternOpt[]; onClose: () => void; onDone: () => void;
}) {
  const toast = useToast();
  const [internId, setInternId] = useState('');
  const run = useMutation({
    mutationFn: () => api<AssignResult>('/leads/assign', { body: { leadIds: ids, internId } }),
    onSuccess: (r) => {
      const extra = skipText(r.skipped);
      toast(`Assigned ${r.assigned}${extra ? ` · skipped: ${extra}` : ''}`, r.assigned > 0 ? 'success' : 'info');
      onDone();
      onClose();
    },
    onError: (e) => toast(errMessage(e), 'error'),
  });
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (internId) run.mutate(); }}>
      <Select label="Intern" value={internId} onChange={(e) => setInternId(e.target.value)} required>
        <option value="">Choose an intern…</option>
        {interns.map((i) => <option key={i.internId} value={i.internId}>{i.username} ({i.unworked} not worked)</option>)}
      </Select>
      <p className="text-xs text-slate-500">Leads that were already worked (messaged, sold, dnc…) are skipped and reported.</p>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button type="submit" loading={run.isPending} disabled={!internId}>Assign</Button>
      </div>
    </form>
  );
}

function AutoForm({ interns, batches, sources, onClose, onDone }: {
  interns: InternOpt[]; batches: LeadBatch[]; sources: string[]; onClose: () => void; onDone: () => void;
}) {
  const toast = useToast();
  const [perIntern, setPerIntern] = useState('20');
  const [batchId, setBatchId] = useState('');
  const [source, setSource] = useState('');
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(interns.map((i) => i.internId)));
  const [result, setResult] = useState<AutoAssignRow[] | null>(null);

  const n = Number(perIntern);
  const valid = Number.isInteger(n) && n >= 1 && n <= 60 && chosen.size > 0;
  const run = useMutation({
    mutationFn: () => api<AutoAssignRow[]>('/leads/auto-assign', {
      body: {
        perIntern: n,
        batchId: batchId || undefined,
        source: source || undefined,
        internIds: interns.filter((i) => chosen.has(i.internId)).map((i) => i.internId),
      },
    }),
    onSuccess: (r) => {
      setResult(r);
      onDone();
      const total = r.reduce((a, x) => a + x.given, 0);
      toast(total > 0 ? `Gave out ${total} lead${total === 1 ? '' : 's'}` : 'Nobody needed more leads', total > 0 ? 'success' : 'info');
    },
    onError: (e) => toast(errMessage(e), 'error'),
  });

  if (result) {
    const total = result.reduce((a, x) => a + x.given, 0);
    return (
      <div className="space-y-4">
        <Table>
          <THead><Tr><Th>Intern</Th><Th>Given</Th></Tr></THead>
          <TBody>
            {result.map((r) => <Tr key={r.internId}><Td className="font-medium">{r.username}</Td><Td>{r.given}</Td></Tr>)}
          </TBody>
        </Table>
        <p className="text-xs text-slate-500">
          {total} lead{total === 1 ? '' : 's'} given. Interns already holding {n} unworked leads get nothing, and if the pool ran dry some got fewer than asked.
        </p>
        <div className="flex justify-end"><Button onClick={onClose}>Done</Button></div>
      </div>
    );
  }

  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (valid) run.mutate(); }}>
      <Input label="Give each intern up to (leads not yet worked)" type="number" min={1} max={60} step={1}
        value={perIntern} onChange={(e) => setPerIntern(e.target.value)} required
        error={perIntern !== '' && !(Number.isInteger(n) && n >= 1 && n <= 60) ? 'Whole number from 1 to 60' : undefined} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Select label="Batch (optional)" value={batchId} onChange={(e) => setBatchId(e.target.value)}>
          <option value="">Any batch</option>
          {batches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </Select>
        <Select label="Source (optional)" value={source} onChange={(e) => setSource(e.target.value)}>
          <option value="">Any source</option>
          {sources.map((s) => <option key={s} value={s}>{s}</option>)}
        </Select>
      </div>
      <fieldset className="space-y-1">
        <legend className="text-sm font-medium text-slate-700">Interns</legend>
        {interns.map((i) => (
          <label key={i.internId} className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={chosen.has(i.internId)} onChange={() => setChosen((prev) => {
              const next = new Set(prev);
              if (next.has(i.internId)) next.delete(i.internId); else next.add(i.internId);
              return next;
            })} />
            {i.username} <span className="text-xs text-slate-500">({i.unworked} not worked)</span>
          </label>
        ))}
      </fieldset>
      <p className="text-xs text-slate-500">
        Tops each intern up to the number above, one lead at a time round robin. Interns already at that number get nothing.
      </p>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button type="submit" loading={run.isPending} disabled={!valid}>Give leads</Button>
      </div>
    </form>
  );
}
