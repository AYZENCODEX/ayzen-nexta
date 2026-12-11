import { useMemo, useRef, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LeadParseError, MAX_LEAD_ROWS, parseLeadText, type ParsedLeadRow } from '../../../shared/leadParse';
import { api, importLeadsRequest, qs, type ImportResult, type InvalidLeadRow, type LeadBatch, type Paged } from '../api';
import { errMessage } from '../components/userUi';
import {
  Badge, Button, Card, EmptyState, Input, Pagination, Spinner, Table, TBody, Td, Textarea, Th, THead, Tr, useToast,
} from '../components/ui';

const MAX_TEXT = 500_000; // server limit (characters)
const PREVIEW_ROWS = 20;
const BATCH_PAGE_SIZE = 10;

const REASONS: Record<string, string> = {
  bad_phone: 'Not a valid phone number',
  bad_username: 'Not a valid Telegram username (5–32 letters, digits or _)',
  empty: 'Nothing usable in this row',
};

type Preview = { rows: ParsedLeadRow[]; headerDetected: boolean; error: string | null };

const csvCell = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

function invalidRowsCsv(rows: InvalidLeadRow[]): string {
  const lines = rows.map((r) =>
    [String(r.index + 1), r.raw.phone ?? '', r.raw.username ?? '', r.reason].map(csvCell).join(','),
  );
  return ['row,phone,username,reason', ...lines].join('\r\n');
}

function download(filename: string, csv: string) {
  const url = URL.createObjectURL(new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

const kindOf = (r: ParsedLeadRow) => (r.phone && r.username ? 'phone + username' : r.phone ? 'phone' : 'username');

export default function LeadImportPage() {
  const toast = useToast();
  const qc = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState('');
  const [batchName, setBatchName] = useState('');
  const [source, setSource] = useState('');
  const [result, setResult] = useState<ImportResult | null>(null);
  const [page, setPage] = useState(1);

  const preview = useMemo<Preview | null>(() => {
    if (!text.trim()) return null;
    if (text.length > MAX_TEXT) return { rows: [], headerDetected: false, error: 'That text is too long (500,000 characters max)' };
    try {
      return { ...parseLeadText(text), error: null };
    } catch (e) {
      return { rows: [], headerDetected: false, error: e instanceof LeadParseError ? e.message : 'Could not read the text' };
    }
  }, [text]);

  const batches = useQuery({
    queryKey: ['leads', 'batches', page],
    queryFn: () => api<Paged<LeadBatch>>(`/leads/batches${qs({ page, pageSize: BATCH_PAGE_SIZE })}`),
    placeholderData: keepPreviousData,
  });

  const submit = useMutation({
    mutationFn: importLeadsRequest,
    onSuccess: (r) => {
      setResult(r);
      setText('');
      setBatchName('');
      setPage(1);
      void qc.invalidateQueries({ queryKey: ['leads', 'batches'] });
      toast(`Imported: ${r.added} added, ${r.duplicates} duplicates, ${r.invalid} invalid`, 'success');
    },
    onError: (e) => toast(errMessage(e), 'error'),
  });

  async function onFile(input: HTMLInputElement) {
    const f = input.files?.[0];
    input.value = '';
    if (!f) return;
    if (f.size > MAX_TEXT) return toast('File is too big (500 KB max). Split it into smaller imports.', 'error');
    setText(await f.text());
    setResult(null);
  }

  const canSubmit = !!preview && !preview.error && preview.rows.length > 0 && batchName.trim().length > 0;

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Import leads</h1>

      <Card title="Paste numbers or usernames">
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!canSubmit) return;
            submit.mutate({ batchName: batchName.trim(), source: source.trim() || undefined, text });
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <Input label="Batch name" required maxLength={80} placeholder="e.g. Dec week 1" value={batchName}
              onChange={(e) => setBatchName(e.target.value)} />
            <Input label="Source group (optional)" maxLength={80} placeholder="e.g. Telegram group name" value={source}
              onChange={(e) => setSource(e.target.value)} />
          </div>
          <Textarea label="Leads — one per line (phone, @username or t.me link). CSV is fine too." rows={10}
            className="font-mono" placeholder={'01712345678\n@alice_tg\nphone,username\n01812345678,@bob_tg'}
            value={text} onChange={(e) => { setText(e.target.value); setResult(null); }} />
          <div className="flex flex-wrap items-center gap-3">
            <input ref={fileRef} type="file" accept=".csv,.txt,text/csv,text/plain" className="hidden"
              onChange={(e) => void onFile(e.currentTarget)} />
            <Button variant="secondary" onClick={() => fileRef.current?.click()}>Choose CSV file…</Button>
            <Button type="submit" loading={submit.isPending} disabled={!canSubmit}>Import</Button>
            {text && <Button variant="ghost" onClick={() => setText('')}>Clear</Button>}
            <span className="text-xs text-slate-500">Up to {MAX_LEAD_ROWS} rows per import. Numbers are checked for Bangladesh (+880) by default.</span>
          </div>
        </form>
      </Card>

      {preview?.error && <p role="alert" className="text-sm text-red-600">{preview.error}</p>}

      {preview && !preview.error && (
        <Card
          title={`Preview — ${preview.rows.length} row${preview.rows.length === 1 ? '' : 's'} found${preview.headerDetected ? ' (header skipped)' : ''}`}
        >
          {preview.rows.length === 0 ? (
            <EmptyState title="No phone numbers or usernames found" hint="Each line needs a phone number, an @username or a t.me link." />
          ) : (
            <div className="space-y-2">
              <Table>
                <THead><Tr><Th>#</Th><Th>Phone</Th><Th>Username</Th><Th>Detected</Th></Tr></THead>
                <TBody>
                  {preview.rows.slice(0, PREVIEW_ROWS).map((r, i) => (
                    <Tr key={i}>
                      <Td className="text-slate-500">{i + 1}</Td>
                      <Td className="font-mono">{r.phone ?? '—'}</Td>
                      <Td className="font-mono">{r.username ?? '—'}</Td>
                      <Td><Badge tone={r.phone && r.username ? 'indigo' : r.phone ? 'blue' : 'green'}>{kindOf(r)}</Badge></Td>
                    </Tr>
                  ))}
                </TBody>
              </Table>
              {preview.rows.length > PREVIEW_ROWS && (
                <p className="text-xs text-slate-500">Showing the first {PREVIEW_ROWS} of {preview.rows.length}. Final checks (valid number, duplicates) happen on import.</p>
              )}
            </div>
          )}
        </Card>
      )}

      {result && (
        <Card title="Import result">
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              <Badge tone="green">Added {result.added}</Badge>
              <Badge tone="yellow">Duplicates {result.duplicates}</Badge>
              <Badge tone="red">Invalid {result.invalid}</Badge>
              <Badge tone="gray">Total rows {result.total}</Badge>
            </div>
            {result.invalidRows.length > 0 && (
              <div className="space-y-2">
                <Table>
                  <THead><Tr><Th>Row</Th><Th>Phone</Th><Th>Username</Th><Th>Why</Th></Tr></THead>
                  <TBody>
                    {result.invalidRows.slice(0, PREVIEW_ROWS).map((r) => (
                      <Tr key={r.index}>
                        <Td className="text-slate-500">{r.index + 1}</Td>
                        <Td className="font-mono">{r.raw.phone ?? '—'}</Td>
                        <Td className="font-mono">{r.raw.username ?? '—'}</Td>
                        <Td>{REASONS[r.reason] ?? r.reason}</Td>
                      </Tr>
                    ))}
                  </TBody>
                </Table>
                <Button variant="secondary" onClick={() => download('invalid-leads.csv', invalidRowsCsv(result.invalidRows))}>
                  Download invalid rows (CSV)
                </Button>
              </div>
            )}
          </div>
        </Card>
      )}

      <Card title="Previous imports">
        {batches.isLoading ? (
          <div className="grid place-items-center py-6"><Spinner /></div>
        ) : batches.isError ? (
          <EmptyState title="Could not load batches" hint={errMessage(batches.error)}
            action={<Button variant="secondary" onClick={() => void batches.refetch()}>Retry</Button>} />
        ) : batches.data!.items.length === 0 ? (
          <EmptyState title="No imports yet" hint="Your first import will show up here." />
        ) : (
          <div className={`space-y-3 ${batches.isPlaceholderData ? 'opacity-60' : ''}`}>
            <Table>
              <THead>
                <Tr><Th>Batch</Th><Th>Source</Th><Th>By</Th><Th>Added</Th><Th>Duplicates</Th><Th>Invalid</Th><Th>Date</Th></Tr>
              </THead>
              <TBody>
                {batches.data!.items.map((b) => (
                  <Tr key={b.id}>
                    <Td className="font-medium">{b.name}</Td>
                    <Td>{b.source ?? '—'}</Td>
                    <Td>{b.addedByUsername}</Td>
                    <Td>{b.added}</Td>
                    <Td>{b.duplicates}</Td>
                    <Td>{b.invalid}</Td>
                    <Td className="whitespace-nowrap text-xs">{new Date(b.createdAt).toLocaleString()}</Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
            <Pagination page={batches.data!.page} pageSize={batches.data!.pageSize} total={batches.data!.total} onChange={setPage} />
          </div>
        )}
      </Card>
    </div>
  );
}
