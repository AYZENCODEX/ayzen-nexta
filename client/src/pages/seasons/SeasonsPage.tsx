import { useState } from 'react';
import { useSaveSeason, useSeasons, type Season } from '../../api/seasons';
import { Markdown } from '../../components/Markdown';
import { SeasonBoard } from './SeasonBoard';
import { SeasonForm } from './SeasonForm';
import { SeasonMembersDialog } from './SeasonMembersDialog';

/**
 * /hr/seasons and /admin/seasons (same page, register it for both): Seasons list + create/edit (strategy note with preview),
 * Members dialog, Board tab. The server decides who may write (`season:manage`); a 403 shows as the error message.
 */
export default function SeasonsPage() {
  const q = useSeasons();
  const activate = useSaveSeason();
  const [tab, setTab] = useState<'seasons' | 'board'>('seasons');
  const [editing, setEditing] = useState<Season | 'new' | null>(null);
  const [members, setMembers] = useState<Season | null>(null);
  const [boardFor, setBoardFor] = useState<string | undefined>();
  const [openNote, setOpenNote] = useState<string | null>(null);

  if (q.isLoading) return <p className="p-4 text-sm text-gray-500">Loading…</p>;
  if (q.error || !q.data) return <p role="alert" className="p-4 text-sm text-red-600">{q.error?.message ?? 'Could not load.'}</p>;
  const seasons = q.data;

  return (
    <div className="space-y-4 p-4">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">Seasons</h1>
        {tab === 'seasons' && !editing && <button type="button" onClick={() => setEditing('new')} className="rounded-md bg-emerald-600 px-3 py-1.5 text-sm text-white">New season</button>}
      </div>
      <div role="tablist" className="flex gap-1 border-b">
        {([['seasons', 'Seasons'], ['board', 'Board']] as const).map(([id, label]) => (
          <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm ${tab === id ? 'border-emerald-600 font-medium text-emerald-700' : 'border-transparent text-gray-600 hover:text-gray-900'}`}>{label}</button>
        ))}
      </div>

      {tab === 'board' && <SeasonBoard seasons={seasons} {...(boardFor ? { initialId: boardFor } : {})} />}

      {tab === 'seasons' && (
        <>
          {editing && <SeasonForm key={editing === 'new' ? 'new' : editing.id} season={editing === 'new' ? null : editing} onDone={() => setEditing(null)} />}
          {activate.error && <p role="alert" className="text-sm text-red-600">{activate.error.message}</p>}
          {!seasons.length && !editing && <p className="text-sm text-gray-500">No seasons yet. Create the first one.</p>}
          <ul className="space-y-3">
            {seasons.map((s) => (
              <li key={s.id} className="rounded-lg border bg-white p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-medium">{s.name}</span>
                    {s.isActive && <span className="ml-2 rounded-full bg-emerald-100 px-2 py-0.5 text-xs text-emerald-800">Active</span>}
                    <p className="text-xs text-gray-500">{s.startsOn ?? '—'} → {s.endsOn ?? '—'} · {s.memberCount} member{s.memberCount === 1 ? '' : 's'}</p>
                  </div>
                  <div className="flex flex-wrap gap-2 text-sm">
                    <button type="button" className="rounded-md border px-2 py-1 hover:bg-gray-50" onClick={() => setEditing(s)}>Edit</button>
                    <button type="button" className="rounded-md border px-2 py-1 hover:bg-gray-50" onClick={() => setMembers(s)}>Members</button>
                    <button type="button" className="rounded-md border px-2 py-1 hover:bg-gray-50" onClick={() => { setBoardFor(s.id); setTab('board'); }}>Board</button>
                    {!s.isActive && <button type="button" disabled={activate.isPending} className="rounded-md border px-2 py-1 hover:bg-gray-50 disabled:opacity-50" onClick={() => activate.mutate({ id: s.id, input: { isActive: true } })}>Make active</button>}
                    {s.isActive && <button type="button" disabled={activate.isPending} className="rounded-md border px-2 py-1 hover:bg-gray-50 disabled:opacity-50" onClick={() => activate.mutate({ id: s.id, input: { isActive: false } })}>Deactivate</button>}
                  </div>
                </div>
                {s.strategyNote && (
                  <div className="mt-2">
                    <button type="button" aria-expanded={openNote === s.id} className="text-xs text-emerald-700 underline" onClick={() => setOpenNote(openNote === s.id ? null : s.id)}>{openNote === s.id ? 'Hide briefing' : 'Show briefing'}</button>
                    {openNote === s.id && <div className="mt-2 rounded-md bg-gray-50 p-3"><Markdown text={s.strategyNote} /></div>}
                  </div>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {members && <SeasonMembersDialog season={members} onClose={() => setMembers(null)} />}
    </div>
  );
}
