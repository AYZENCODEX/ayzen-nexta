import { useEffect, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RED_STATUSES, type LeadStatus } from '../../../shared/dots';
import {
  api, qs, type ClaimedLead, type MyLead, type MyLeadsPage, type MyLeadsSummary,
} from '../api';
import { statusLabel, statusTone } from '../components/leadUi';
import { errMessage } from '../components/userUi';
import LeadActivityDrawer from '../components/LeadActivityDrawer';
import LeadStatusActions from '../components/LeadStatusActions';
import { LogSaleBadge, useUnloggedLeadIds } from '../components/sales/LogSaleBadge';
import { LogSaleModal } from '../components/sales/LogSaleModal';
import { SalesStrip } from '../components/sales/SalesStrip';
import {
  Badge, Button, Card, EmptyState, Input, Modal, Pagination, Select, Spinner, Table, TBody, Td, Th, THead, Tr, useToast,
} from '../components/ui';

const PAGE_SIZE = 100;
const MAX_PICK = 50;

type Tab = '' | LeadStatus | 'red';
type GroupBy = 'batch' | 'source' | 'none';

const GREEN_NOW: readonly LeadStatus[] = ['messaged', 'replied', 'interested', 'convinced', 'sold'];

function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

const sum = (p: Record<LeadStatus, number>, list: readonly LeadStatus[]) => list.reduce((a, s) => a + p[s], 0);

export default function MyUsersPage() {
  const toast = useToast();
  const qc = useQueryClient();
  const [tab, setTab] = useState<Tab>('');
  const [group, setGroup] = useState<GroupBy>('batch');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [pickOpen, setPickOpen] = useState(false);
  const [openLead, setOpenLead] = useState<MyLead | null>(null);
  const [saleFor, setSaleFor] = useState<MyLead | null>(null); // S18: lead whose sale is being logged
  const unlogged = useUnloggedLeadIds();
  const q = useDebounced(search.trim());
  useEffect(() => { setPage(1); }, [q, tab, group]);

  const summary = useQuery({
    queryKey: ['me', 'leads', 'summary'],
    queryFn: () => api<MyLeadsSummary>('/me/leads/summary'),
  });
  const params = { status: tab, group, q, page, pageSize: PAGE_SIZE };
  const list = useQuery({
    queryKey: ['me', 'leads', 'list', params],
    queryFn: () => api<MyLeadsPage>(`/me/leads${qs(params)}`),
    placeholderData: keepPreviousData,
  });

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast('Copied', 'success');
    } catch {
      toast('Could not copy — select the number and copy it by hand', 'error');
    }
  };
  const openTelegram = (username: string) =>
    window.open(`https://t.me/${encodeURIComponent(username)}`, '_blank', 'noopener,noreferrer');
  const toggleGroup = (key: string) => setCollapsed((prev) => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });

  const s = summary.data;
  const pipe = s?.pipeline;
  const msgs = s?.today.msgs ?? 0;
  const target = s?.today.target ?? 30;
  const pct = Math.min(100, Math.round((msgs / Math.max(1, target)) * 100));

  const redCount = pipe ? sum(pipe, RED_STATUSES) : 0;
  const greenCount = pipe ? sum(pipe, GREEN_NOW) : 0;
  const unworked = pipe?.assigned ?? 0;
  const barTotal = greenCount + redCount + unworked;

  const tabs: { key: Tab; label: string; count: number | null }[] = [
    { key: '', label: 'All', count: s?.totalLeads ?? null },
    { key: 'assigned', label: 'Assigned', count: pipe?.assigned ?? null },
    { key: 'messaged', label: 'Messaged', count: pipe?.messaged ?? null },
    { key: 'replied', label: 'Replied', count: pipe?.replied ?? null },
    { key: 'interested', label: 'Interested', count: pipe?.interested ?? null },
    { key: 'convinced', label: 'Convinced', count: pipe?.convinced ?? null },
    { key: 'sold', label: 'Sold', count: pipe?.sold ?? null },
    { key: 'red', label: 'Red', count: pipe ? redCount : null },
  ];

  const items = list.data?.items ?? [];
  const groupInfo = new Map((list.data?.groups ?? []).map((g) => [g.key, g]));
  const grouped: { key: string; rows: MyLead[] }[] = [];
  if (group === 'none') grouped.push({ key: '_all', rows: items });
  else for (const it of items) {
    const last = grouped[grouped.length - 1];
    if (last && last.key === it.groupKey) last.rows.push(it);
    else grouped.push({ key: it.groupKey, rows: [it] });
  }

  const renderRow = (l: MyLead) => (
    <Tr key={l.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setOpenLead(l)}>
      <Td>
        {l.username ? (
          <button type="button" onClick={(e) => { e.stopPropagation(); openTelegram(l.username!); }}
            className="font-mono text-indigo-700 hover:underline" title="Open in Telegram">
            @{l.username}
          </button>
        ) : <span className="text-slate-400">—</span>}
      </Td>
      <Td>
        {l.phone ? (
          <span className="inline-flex items-center gap-2">
            <span className="font-mono">{l.phone}</span>
            <Button variant="ghost" aria-label={`Copy ${l.phone}`} onClick={(e) => { e.stopPropagation(); void copy(l.phone!); }}>Copy</Button>
          </span>
        ) : <span className="text-slate-400">—</span>}
      </Td>
      <Td>
        <span className="inline-flex items-center gap-2">
          <Badge tone={statusTone(l.status)}>{statusLabel(l.status)}</Badge>
          {l.status === 'sold' && <LogSaleBadge leadId={l.id} unlogged={unlogged} onClick={() => setSaleFor(l)} />}
        </span>
      </Td>
      <Td>{l.dot}</Td>
      <Td className="whitespace-nowrap text-xs">{l.lastActivityAt ? new Date(l.lastActivityAt).toLocaleString() : '—'}</Td>
      <Td><LeadStatusActions leadId={l.id} status={l.status} onSold={() => setSaleFor(l)} /></Td>
    </Tr>
  );
  const head = (
    <THead><Tr><Th>Username</Th><Th>Phone</Th><Th>Status</Th><Th>Dot</Th><Th>Last activity</Th><Th>Actions</Th></Tr></THead>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">My Users</h1>
        <Button onClick={() => setPickOpen(true)}>Pick users</Button>
      </div>

      <SalesStrip />

      <Card>
        <div className="grid gap-4 sm:grid-cols-[1fr_auto] sm:items-center">
          <div>
            <div className="flex items-baseline justify-between">
              <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Messages today</p>
              <p className="text-2xl font-semibold text-slate-900" aria-label={`${msgs} of ${target} messages today`}>
                {msgs} / {target}
              </p>
            </div>
            <div className="mt-2 h-3 overflow-hidden rounded-full bg-slate-100" role="progressbar"
              aria-valuemin={0} aria-valuemax={target} aria-valuenow={Math.min(msgs, target)}>
              <div className={`h-full ${msgs >= target ? 'bg-green-500' : 'bg-indigo-500'}`} style={{ width: `${pct}%` }} />
            </div>
          </div>
          <div className="text-right">
            <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Dot score</p>
            <p className={`text-2xl font-semibold ${(s?.dotScore ?? 0) < 0 ? 'text-red-600' : 'text-slate-900'}`}>{s?.dotScore ?? '—'}</p>
          </div>
        </div>

        {barTotal > 0 && (
          <div className="mt-4 space-y-1">
            <div className="flex h-2.5 overflow-hidden rounded-full bg-slate-100" aria-label="Green, red and not yet messaged users">
              <div className="bg-green-500" style={{ width: `${(greenCount / barTotal) * 100}%` }} />
              <div className="bg-slate-300" style={{ width: `${(unworked / barTotal) * 100}%` }} />
              <div className="bg-red-500" style={{ width: `${(redCount / barTotal) * 100}%` }} />
            </div>
            <p className="text-xs text-slate-500">
              <span className="text-green-700">{greenCount} green</span> · {unworked} not messaged yet · <span className="text-red-700">{redCount} red</span>
            </p>
          </div>
        )}
      </Card>

      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Pipeline stage">
        {tabs.map((t) => (
          <button key={t.key || 'all'} type="button" role="tab" aria-selected={tab === t.key} onClick={() => setTab(t.key)}
            className={`rounded-full border px-3 py-1 text-sm transition ${tab === t.key
              ? 'border-indigo-600 bg-indigo-600 text-white'
              : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}`}>
            {t.label}{t.count !== null && <span className="ml-1.5 opacity-80">{t.count}</span>}
          </button>
        ))}
      </div>

      <Card>
        <div className="grid gap-3 sm:grid-cols-2">
          <Input label="Search" placeholder="username or phone" value={search} onChange={(e) => setSearch(e.target.value)} />
          <Select label="Group by" value={group} onChange={(e) => setGroup(e.target.value as GroupBy)}>
            <option value="batch">Batch</option>
            <option value="source">Source</option>
            <option value="none">No grouping</option>
          </Select>
        </div>
      </Card>

      {list.isLoading || summary.isLoading ? (
        <div className="grid place-items-center py-10"><Spinner /></div>
      ) : list.isError ? (
        <EmptyState title="Could not load your users" hint={errMessage(list.error)}
          action={<Button variant="secondary" onClick={() => void list.refetch()}>Retry</Button>} />
      ) : items.length === 0 ? (
        s && s.totalLeads === 0 ? (
          <EmptyState title="You have no users yet" hint="Pick some users to start messaging them."
            action={<Button onClick={() => setPickOpen(true)}>Pick users</Button>} />
        ) : (
          <EmptyState title="Nothing here" hint="No users match this tab or search." />
        )
      ) : (
        <div className={`space-y-3 ${list.isPlaceholderData ? 'opacity-60' : ''}`}>
          {group === 'none' ? (
            <Table>{head}<TBody>{items.map(renderRow)}</TBody></Table>
          ) : (
            grouped.map((g) => {
              const info = groupInfo.get(g.key);
              const isOpen = !collapsed.has(g.key);
              return (
                <section key={g.key} className="space-y-2">
                  <button type="button" onClick={() => toggleGroup(g.key)} aria-expanded={isOpen}
                    className="flex w-full items-center justify-between rounded-md bg-slate-100 px-3 py-2 text-left text-sm font-semibold text-slate-800 hover:bg-slate-200">
                    <span>{isOpen ? '▾' : '▸'} {info?.label ?? g.key}</span>
                    <Badge tone="gray">{info?.count ?? g.rows.length}</Badge>
                  </button>
                  {isOpen && <Table>{head}<TBody>{g.rows.map(renderRow)}</TBody></Table>}
                </section>
              );
            })
          )}
          <Pagination page={list.data!.page} pageSize={list.data!.pageSize} total={list.data!.total} onChange={setPage} />
        </div>
      )}

      <Modal open={pickOpen} onClose={() => setPickOpen(false)} title="Pick users">
        <PickForm
          unworked={unworked}
          onClose={() => setPickOpen(false)}
          onDone={() => { void qc.invalidateQueries({ queryKey: ['me', 'leads'] }); }}
        />
      </Modal>

      <LeadActivityDrawer
        leadId={openLead?.id ?? null}
        label={openLead?.username ? `@${openLead.username}` : openLead?.phone ?? ''}
        onClose={() => setOpenLead(null)}
      />

      {saleFor && <LogSaleModal lead={saleFor} onClose={() => setSaleFor(null)} />}
    </div>
  );
}

function PickForm({ unworked, onClose, onDone }: { unworked: number; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [count, setCount] = useState('30');
  const n = Number(count);
  const valid = Number.isInteger(n) && n >= 1 && n <= MAX_PICK;
  const run = useMutation({
    mutationFn: () => api<{ claimed: ClaimedLead[] }>('/me/leads/claim', { body: { count: n } }),
    onSuccess: (r) => {
      const got = r.claimed.length;
      if (got === 0) toast('No free users left in the pool right now', 'info');
      else toast(got < n ? `Picked ${got} — that is all that was left` : `Picked ${got} users`, 'success');
      onDone();
      onClose();
    },
    onError: (e) => toast(errMessage(e), 'error'),
  });
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (valid) run.mutate(); }}>
      <Input label={`How many users? (1–${MAX_PICK})`} type="number" min={1} max={MAX_PICK} step={1} required
        value={count} onChange={(e) => setCount(e.target.value)}
        error={count !== '' && !valid ? `Whole number from 1 to ${MAX_PICK}` : undefined} />
      <p className="text-xs text-slate-500">
        You can hold up to 60 users you have not messaged yet. Right now you hold {unworked}. Message some first if you need room.
      </p>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button type="submit" loading={run.isPending} disabled={!valid}>Pick</Button>
      </div>
    </form>
  );
}
