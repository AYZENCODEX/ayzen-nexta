// S14 — "who did not report?" for one Dhaka day (manager: own interns, HR / Co-President: everyone in scope).
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { dhakaDay } from '../../../shared/time';
import { api, qs, type MissingReportRow } from '../api';
import { REPORT_STATUS_LABEL } from './reportUi';
import { errMessage } from './userUi';
import { Badge, Card, EmptyState, Input, Spinner, Table, TBody, Td, Th, THead, Tr } from './ui';

export default function MissingReportsCard() {
  const [day, setDay] = useState(dhakaDay());
  const q = useQuery({
    queryKey: ['reports', 'missing', day],
    queryFn: () => api<MissingReportRow[]>(`/reports/missing${qs({ day })}`),
  });
  const rows = q.data ?? [];
  return (
    <Card
      title={q.data ? `Missing reports (${rows.length})` : 'Missing reports'}
      actions={<div className="w-44"><Input aria-label="Day" type="date" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} /></div>}
    >
      {q.isLoading ? (
        <div className="grid place-items-center py-4"><Spinner /></div>
      ) : q.isError ? (
        <EmptyState title="Could not load the list" hint={errMessage(q.error)} />
      ) : rows.length === 0 ? (
        <p className="text-sm text-green-700">Everyone in your scope has a report in review for this day.</p>
      ) : (
        <div className="max-h-72 overflow-y-auto">
          <Table>
            <THead><Tr><Th>Intern</Th><Th>Manager</Th><Th>Report</Th></Tr></THead>
            <TBody>
              {rows.map((r) => (
                <Tr key={r.internId}>
                  <Td className="font-medium">{r.username}</Td>
                  <Td>{r.managerUsername ?? '—'}</Td>
                  <Td>{r.status ? <Badge tone={r.status === 'returned' ? 'red' : 'yellow'}>{REPORT_STATUS_LABEL[r.status]}</Badge> : <Badge tone="red">Not started</Badge>}</Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        </div>
      )}
    </Card>
  );
}
