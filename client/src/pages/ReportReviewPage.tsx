// S14 — manager (/manager/reports) and HR (/hr/reports) review queues.
// Manager reviews `submitted`, HR reviews `manager_approved`; returned reports wait for the intern.
import { useEffect, useState } from 'react';
import { ExportCsvButton } from '../components/ExportCsvButton';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api, qs, type Paged, type ReviewListItem } from '../api';
import MissingReportsCard from '../components/MissingReportsCard';
import ReportReviewDrawer, { type ReviewMode } from '../components/ReportReviewDrawer';
import { REPORT_STATUS_LABEL, fmtDay, fmtTime, reportStatusTone } from '../components/reportUi';
import { errMessage } from '../components/userUi';
import { Badge, Button, Card, EmptyState, Input, Pagination, Spinner, Table, TBody, Td, Th, THead, Tr } from '../components/ui';

type TabKey = 'review' | 'returned' | 'done';
const TABS: Record<ReviewMode, { key: TabKey; label: string; status: string; empty: string }[]> = {
  manager: [
    { key: 'review', label: 'To review', status: 'submitted', empty: 'No submitted reports are waiting for you.' },
    { key: 'returned', label: 'Returned', status: 'returned', empty: 'Nothing is waiting for an intern to fix.' },
    { key: 'done', label: 'Done', status: 'manager_approved,hr_reviewed', empty: 'No approved reports yet.' },
  ],
  hr: [
    { key: 'review', label: 'To review', status: 'manager_approved', empty: 'No manager-approved reports are waiting for HR.' },
    { key: 'returned', label: 'Returned', status: 'returned', empty: 'Nothing is waiting for an intern to fix.' },
    { key: 'done', label: 'Done', status: 'hr_reviewed', empty: 'No fully reviewed reports yet.' },
  ],
};
const PAGE_SIZE = 20;

export default function ReportReviewPage({ mode }: { mode: ReviewMode }) {
  const tabs = TABS[mode];
  const [tab, setTab] = useState<TabKey>('review');
  const [day, setDay] = useState('');
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState<string | null>(null);
  useEffect(() => { setPage(1); }, [tab, day]);

  const current = tabs.find((t) => t.key === tab) ?? tabs[0]!;
  const params = { status: current.status, day, page, pageSize: PAGE_SIZE };
  const list = useQuery({
    queryKey: ['reports', 'list', mode, params],
    queryFn: () => api<Paged<ReviewListItem>>(`/reports${qs(params)}`),
    placeholderData: keepPreviousData,
  });

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-semibold">Report review</h1>
      <MissingReportsCard />

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div role="tablist" className="flex gap-1 rounded-lg bg-slate-100 p-1">
          {tabs.map((t) => (
            <button
              key={t.key} role="tab" aria-selected={tab === t.key} onClick={() => setTab(t.key)}
              className={`rounded-md px-3 py-1.5 text-sm font-medium transition ${tab === t.key ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
            >{t.label}</button>
          ))}
        </div>
        <div className="flex items-end gap-2">
          <div className="w-44"><Input label="Day" type="date" value={day} onChange={(e) => setDay(e.target.value)} /></div>
          {day && <Button variant="ghost" onClick={() => setDay('')}>All days</Button>}
          {/* the export accepts one status only, so the two-status "Done" tab exports without a status filter */}
          <ExportCsvButton path="/api/export/reports.csv"
            params={{ from: day || undefined, to: day || undefined, status: current.status.includes(',') ? undefined : current.status }} />
        </div>
      </div>

      {list.isLoading ? (
        <div className="grid place-items-center py-10"><Spinner /></div>
      ) : list.isError || !list.data ? (
        <EmptyState title="Could not load reports" hint={errMessage(list.error)} action={<Button onClick={() => list.refetch()}>Try again</Button>} />
      ) : list.data.items.length === 0 ? (
        <Card><EmptyState title={current.empty} hint={day ? 'Try “All days”.' : undefined} /></Card>
      ) : (
        <div className="space-y-3">
          <Table>
            <THead>
              <Tr><Th>Day</Th><Th>Intern</Th><Th>Manager</Th><Th>Msgs</Th><Th>Sold</Th><Th>Red</Th><Th>Status</Th><Th>Submitted</Th><Th><span className="sr-only">Open</span></Th></Tr>
            </THead>
            <TBody>
              {list.data.items.map((r) => (
                <Tr key={r.id} onClick={() => setOpenId(r.id)} className="cursor-pointer hover:bg-slate-50">
                  <Td>{fmtDay(r.day)}</Td>
                  <Td><div className="font-medium">{r.internUsername}</div>{r.internFullName && r.internFullName !== r.internUsername && <div className="text-xs text-slate-500">{r.internFullName}</div>}</Td>
                  <Td>{r.managerUsername ?? '—'}</Td>
                  <Td>{r.msgs}</Td>
                  <Td>{r.sold}</Td>
                  <Td className={r.redCount > 0 ? 'font-medium text-red-600' : ''}>{r.redCount}</Td>
                  <Td>
                    <span className="flex items-center gap-1.5">
                      <Badge tone={reportStatusTone(r.status)}>{REPORT_STATUS_LABEL[r.status]}</Badge>
                      {r.isLate && <Badge tone="yellow">Late</Badge>}
                    </span>
                  </Td>
                  <Td className="text-xs text-slate-500">{fmtTime(r.submittedAt)}</Td>
                  <Td className="text-right"><Button variant="secondary" onClick={(e) => { e.stopPropagation(); setOpenId(r.id); }}>Open</Button></Td>
                </Tr>
              ))}
            </TBody>
          </Table>
          <Pagination page={list.data.page} pageSize={list.data.pageSize} total={list.data.total} onChange={setPage} />
        </div>
      )}

      <ReportReviewDrawer reportId={openId} mode={mode} onClose={() => setOpenId(null)} />
    </div>
  );
}
