import { useState } from 'react';
import { useCandidates, useVote, useVoteActions, useVotes, useWeights, type VoteItem, type WeightRow } from '../../api/governance';
import { Card } from '../../components/dashboard/widgets';
import { DEFAULT_VOTE_HOURS } from '../../../../shared/votes';
import { timeAgo } from '../../lib/timeAgo';

const BADGE: Record<string, string> = {
  awaiting_ceo: 'bg-amber-100 text-amber-800', open: 'bg-sky-100 text-sky-800',
  closed_fire: 'bg-red-100 text-red-800', closed_keep: 'bg-emerald-100 text-emerald-800', tied: 'bg-gray-200 text-gray-800',
};
const LABEL: Record<string, string> = { awaiting_ceo: 'waiting for CEO', open: 'open', closed_fire: 'result: remove', closed_keep: 'result: keep', tied: 'tied — human decision' };
const Status = ({ s }: { s: string }) => <span className={`rounded-full px-2 py-0.5 text-xs ${BADGE[s]}`}>{LABEL[s]}</span>;
const Err = ({ e }: { e: Error | null }) => (e ? <p role="alert" className="text-xs text-red-600">{e.message}</p> : null);

function VoteCard({ v, canApprove, canClose, weight }: { v: VoteItem; canApprove: boolean; canClose: boolean; weight: number }) {
  const [open, setOpen] = useState(false);
  const [hours, setHours] = useState(DEFAULT_VOTE_HOURS);
  const detail = useVote(open ? v.id : null);
  const a = useVoteActions();
  const live = v.status === 'open';
  return (
    <li className="space-y-2 py-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-medium">{v.subjectUsername} <span className="text-xs text-gray-500">({v.subjectRole})</span> <Status s={v.status} /></p>
          <p className="text-sm text-gray-700">{v.reason}</p>
          <p className="text-xs text-gray-500">started by {v.startedByUsername} · {timeAgo(v.createdAt)} · {v.ballots} ballot{v.ballots === 1 ? '' : 's'}{live && v.closesAt ? ` · closes ${new Date(v.closesAt).toLocaleString()}` : ''}</p>
        </div>
        <button type="button" className="text-xs text-emerald-700 hover:underline" onClick={() => setOpen((o) => !o)}>{open ? 'Hide' : 'Details'}</button>
      </div>

      {v.status === 'awaiting_ceo' && canApprove && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <label className="text-xs text-gray-600">Voting window (hours)
            <input type="number" min={1} max={720} value={hours} onChange={(e) => setHours(Number(e.target.value))} className="ml-1 w-20 rounded border px-1 py-0.5" />
          </label>
          <button type="button" disabled={a.approve.isPending || !Number.isInteger(hours) || hours < 1} onClick={() => a.approve.mutate({ id: v.id, durationHours: hours })} className="rounded bg-emerald-600 px-3 py-1 text-xs text-white disabled:opacity-50">Approve and open the vote</button>
        </div>
      )}
      {v.status === 'awaiting_ceo' && !canApprove && <p className="text-xs text-gray-500">Nothing can be voted until the CEO gives permission.</p>}

      {live && weight > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {v.myBallot ? <span className="text-xs text-gray-600">You voted <strong>{v.myBallot}</strong> (weight {weight}).</span> : (
            <>
              <span className="text-xs text-gray-600">Your weight: {weight}</span>
              <button type="button" disabled={a.ballot.isPending} onClick={() => a.ballot.mutate({ id: v.id, choice: 'fire' })} className="rounded border border-red-300 px-3 py-1 text-xs text-red-700 disabled:opacity-50">Remove</button>
              <button type="button" disabled={a.ballot.isPending} onClick={() => a.ballot.mutate({ id: v.id, choice: 'keep' })} className="rounded border border-emerald-300 px-3 py-1 text-xs text-emerald-700 disabled:opacity-50">Keep</button>
            </>
          )}
        </div>
      )}
      {live && canClose && (
        <button type="button" disabled={a.close.isPending} onClick={() => { if (window.confirm(`Close the vote about ${v.subjectUsername} and count the weights now?`)) a.close.mutate(v.id); }} className="rounded bg-gray-800 px-3 py-1 text-xs text-white disabled:opacity-50">Close and count</button>
      )}
      <Err e={a.approve.error ?? a.ballot.error ?? a.close.error} />

      {open && detail.data && (
        <div className="rounded bg-gray-50 p-2 text-xs">
          {detail.data.tally ? <p className="mb-1"><strong>Remove {detail.data.tally.fire}</strong> · <strong>Keep {detail.data.tally.keep}</strong> · {detail.data.tally.ballots} ballots</p> : <p className="text-gray-500">The count is shown when the vote is closed.</p>}
          {detail.data.ballots?.map((b) => <p key={b.username}>{b.username}: {b.choice} ({b.weight})</p>)}
          {detail.data.status === 'closed_fire' && <p className="mt-1 text-red-700">The result is recorded only. Deactivating the person is a separate, manual step.</p>}
        </div>
      )}
    </li>
  );
}

function CreateVote() {
  const cands = useCandidates(true);
  const a = useVoteActions();
  const [subject, setSubject] = useState('');
  const [reason, setReason] = useState('');
  return (
    <Card title="Start a vote (needs the CEO's permission)">
      <div className="flex flex-wrap items-end gap-2 text-sm">
        <label className="text-xs text-gray-600">Person
          <select value={subject} onChange={(e) => setSubject(e.target.value)} className="mt-0.5 block rounded border px-2 py-1">
            <option value="">Select…</option>
            {cands.data?.items.map((c) => <option key={c.id} value={c.id}>{c.username} ({c.role})</option>)}
          </select>
        </label>
        <label className="grow text-xs text-gray-600">Reason
          <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={2000} className="mt-0.5 block w-full rounded border px-2 py-1" />
        </label>
        <button type="button" disabled={!subject || reason.trim().length < 3 || a.create.isPending}
          onClick={() => a.create.mutate({ subjectUserId: subject, reason: reason.trim() }, { onSuccess: () => { setSubject(''); setReason(''); } })}
          className="rounded bg-emerald-600 px-3 py-1 text-xs text-white disabled:opacity-50">Send to CEO</button>
      </div>
      <Err e={a.create.error} />
    </Card>
  );
}

function WeightsEditor() {
  const q = useWeights(true);
  const a = useVoteActions();
  const [rows, setRows] = useState<{ username: string; weight: string }[] | null>(null);
  const cur = rows ?? q.data?.items.map((i: WeightRow) => ({ username: i.username, weight: String(i.weight) })) ?? [];
  const set = (next: { username: string; weight: string }[]) => setRows(next);
  const valid = cur.every((r) => r.username.trim() && Number(r.weight) >= 0.01);
  return (
    <Card title="Voting weights (edited by hand; token balances are not read)">
      {q.isLoading ? <p className="text-sm text-gray-500">Loading…</p> : (
        <div className="space-y-2 text-sm">
          {cur.length === 0 && <p className="text-xs text-gray-500">Nobody can vote yet. Add people with a weight.</p>}
          {cur.map((r, i) => (
            <div key={i} className="flex items-center gap-2">
              <input aria-label="Username" value={r.username} onChange={(e) => set(cur.map((x, j) => (j === i ? { ...x, username: e.target.value } : x)))} placeholder="username" className="w-40 rounded border px-2 py-1" />
              <input aria-label="Weight" type="number" min={0.01} step="any" value={r.weight} onChange={(e) => set(cur.map((x, j) => (j === i ? { ...x, weight: e.target.value } : x)))} className="w-28 rounded border px-2 py-1" />
              <button type="button" className="text-xs text-red-600 hover:underline" onClick={() => set(cur.filter((_, j) => j !== i))}>Remove</button>
            </div>
          ))}
          <div className="flex gap-2">
            <button type="button" className="rounded border px-3 py-1 text-xs" onClick={() => set([...cur, { username: '', weight: '1' }])}>Add person</button>
            <button type="button" disabled={!valid || a.saveWeights.isPending} className="rounded bg-emerald-600 px-3 py-1 text-xs text-white disabled:opacity-50"
              onClick={() => a.saveWeights.mutate(cur.map((r) => ({ username: r.username.trim().toLowerCase(), weight: Number(r.weight) })), { onSuccess: () => setRows(null) })}>Save weights</button>
          </div>
          <Err e={a.saveWeights.error} />
        </div>
      )}
    </Card>
  );
}

/** /admin/votes — President starts, CEO approves + sets weights, weight holders vote, CEO / President close. */
export default function VotesPage() {
  const q = useVotes();
  if (q.isLoading) return <p className="p-4 text-sm text-gray-500">Loading…</p>;
  if (q.error || !q.data) return <p role="alert" className="p-4 text-sm text-red-600">{q.error?.message ?? 'Votes are not available for your role.'}</p>;
  const { items, me } = q.data;
  return (
    <div className="space-y-4 p-4">
      <h1 className="text-xl font-semibold">Votes</h1>
      <p className="text-sm text-gray-600">Removing a senior role needs a vote, and a vote only opens after the CEO approves it. Interns are removed directly by the President.</p>
      {me.canCreate && <CreateVote />}
      {me.canApprove && <WeightsEditor />}
      <Card title="Votes" className="p-4">
        {items.length === 0 ? <p className="text-sm text-gray-500">No votes yet.</p> : (
          <ul className="divide-y">{items.map((v) => <VoteCard key={v.id} v={v} canApprove={me.canApprove} canClose={me.canClose} weight={me.weight} />)}</ul>
        )}
      </Card>
    </div>
  );
}
