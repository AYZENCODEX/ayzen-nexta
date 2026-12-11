import { useState } from 'react';
import { useFileHealth, useHealthReports } from '../../api/team';
import { Card } from '../../components/dashboard/widgets';
import { SENTIMENT_LABEL } from '../../../../shared/community';
import { timeAgo } from '../../lib/timeAgo';
import { HealthBadge } from './CmDashboardPage';

const input = 'mt-1 block w-full rounded-md border px-2 py-1 text-sm';

/** /cm/health — the community health form (POW report + Co-President approval) and its history. */
export default function CommunityHealthPage() {
  const list = useHealthReports();
  const file = useFileHealth();
  const [sentiment, setSentiment] = useState(0);
  const [bad, setBad] = useState('0');
  const [notes, setNotes] = useState('');
  const [local, setLocal] = useState<string | null>(null);

  function submit(e: React.FormEvent) {
    e.preventDefault(); setLocal(null);
    const n = Number(bad);
    if (!sentiment) return setLocal('Pick a sentiment from 1 to 5.');
    if (!Number.isInteger(n) || n < 0) return setLocal('Bad reviews must be a whole number, 0 or more.');
    file.mutate({ sentiment, badReviews: n, ...(notes.trim() ? { notes: notes.trim() } : {}) }, { onSuccess: () => { setSentiment(0); setBad('0'); setNotes(''); } });
  }
  return (
    <div className="space-y-4 p-4">
      <h1 className="text-xl font-semibold">Community health</h1>
      <Card title="New report (the Co-President approves it)">
        <form onSubmit={submit} className="max-w-lg space-y-3">
          <fieldset><legend className="text-sm">Sentiment</legend>
            <div className="mt-1 flex flex-wrap gap-2">{[1, 2, 3, 4, 5].map((s) => (
              <label key={s} className={`cursor-pointer rounded-md border px-3 py-1.5 text-sm ${sentiment === s ? 'border-emerald-600 bg-emerald-50 font-medium' : ''}`}>
                <input type="radio" name="sentiment" className="sr-only" checked={sentiment === s} onChange={() => setSentiment(s)} />{s} · {SENTIMENT_LABEL[s]}
              </label>
            ))}</div>
          </fieldset>
          <label className="block text-sm">Bad reviews<input className={input} type="number" min={0} value={bad} onChange={(e) => setBad(e.target.value)} /></label>
          <label className="block text-sm">Notes <span className="text-xs text-gray-500">(optional)</span><textarea className={`${input} h-24`} maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
          {(local ?? file.error?.message) && <p role="alert" className="text-sm text-red-600">{local ?? file.error?.message}</p>}
          {file.isSuccess && <p className="text-sm text-emerald-700">Sent. It now waits for the Co-President.</p>}
          <button type="submit" disabled={file.isPending} className="rounded-md bg-emerald-600 px-3 py-1.5 text-sm text-white disabled:opacity-50">Send report</button>
        </form>
      </Card>

      <Card title="My reports" className="p-0">
        {list.isLoading && <p className="p-4 text-sm text-gray-500">Loading…</p>}
        {list.error && <p role="alert" className="p-4 text-sm text-red-600">{list.error.message}</p>}
        {list.data && !list.data.items.length && <p className="p-4 text-sm text-gray-500">Nothing filed yet.</p>}
        <ul className="divide-y">{list.data?.items.map((h) => (
          <li key={h.approvalId} className="space-y-1 px-4 py-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium">{h.day} · {h.sentiment ? `${h.sentiment} ${SENTIMENT_LABEL[h.sentiment]}` : '—'} · {h.badReviews ?? 0} bad reviews</span>
              <span className="text-xs text-gray-500"><HealthBadge s={h.status} /> {timeAgo(h.createdAt)}</span>
            </div>
            {h.notes && <p className="whitespace-pre-wrap text-xs text-gray-600">{h.notes}</p>}
            {h.decisionNote && <p className="text-xs text-gray-600">Co-President: “{h.decisionNote}”</p>}
          </li>
        ))}</ul>
      </Card>
    </div>
  );
}
