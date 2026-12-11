import { useState } from 'react';
import { useSaveSeason, type Season } from '../../api/seasons';
import { Markdown } from '../../components/Markdown';

const input = 'mt-1 block w-full rounded-md border px-2 py-1 text-sm';

/** Create (season = null) or edit one season. Strategy note is Markdown with a live preview tab. */
export function SeasonForm({ season, onDone }: { season: Season | null; onDone: () => void }) {
  const save = useSaveSeason();
  const [name, setName] = useState(season?.name ?? '');
  const [startsOn, setStartsOn] = useState(season?.startsOn ?? '');
  const [endsOn, setEndsOn] = useState(season?.endsOn ?? '');
  const [note, setNote] = useState(season?.strategyNote ?? '');
  const [isActive, setIsActive] = useState(season?.isActive ?? false);
  const [tab, setTab] = useState<'write' | 'preview'>('write');
  const [local, setLocal] = useState<string | null>(null);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setLocal(null);
    if (!name.trim()) return setLocal('Name is required.');
    if (startsOn && endsOn && endsOn < startsOn) return setLocal('The end date is before the start date.');
    save.mutate(
      { ...(season ? { id: season.id } : {}), input: { name: name.trim(), startsOn: startsOn || null, endsOn: endsOn || null, strategyNote: note.trim() ? note : null, isActive } },
      { onSuccess: onDone },
    );
  }

  return (
    <form onSubmit={submit} className="space-y-3 rounded-lg border bg-white p-4">
      <h2 className="text-base font-semibold">{season ? `Edit ${season.name}` : 'New season'}</h2>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="text-sm sm:col-span-1">Name<input className={input} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} required /></label>
        <label className="text-sm">Starts on<input type="date" className={input} value={startsOn} onChange={(e) => setStartsOn(e.target.value)} /></label>
        <label className="text-sm">Ends on<input type="date" className={input} value={endsOn} onChange={(e) => setEndsOn(e.target.value)} /></label>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} /> Active season
        <span className="text-xs text-gray-500">(only one season is active; saving makes every other season inactive)</span>
      </label>
      <div>
        <div role="tablist" className="flex gap-1 border-b">
          {(['write', 'preview'] as const).map((t) => (
            <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)}
              className={`-mb-px border-b-2 px-3 py-1.5 text-sm ${tab === t ? 'border-emerald-600 font-medium text-emerald-700' : 'border-transparent text-gray-600'}`}>{t === 'write' ? 'Strategy note (Markdown)' : 'Preview'}</button>
          ))}
        </div>
        {tab === 'write'
          ? <textarea aria-label="Strategy note" className={`${input} h-56 font-mono`} value={note} maxLength={20000} onChange={(e) => setNote(e.target.value)} placeholder={'# Season strategy\n\n- Who we talk to\n- What we say'} />
          : <div className="mt-1 min-h-[14rem] rounded-md border bg-gray-50 p-3"><Markdown text={note} empty="Nothing to preview." /></div>}
      </div>
      <div className="flex items-center gap-3">
        <button type="submit" disabled={save.isPending} className="rounded-md bg-emerald-600 px-3 py-1.5 text-sm text-white disabled:opacity-50">{season ? 'Save' : 'Create'}</button>
        <button type="button" onClick={onDone} className="rounded-md border px-3 py-1.5 text-sm hover:bg-gray-50">Cancel</button>
        {(local || save.error) && <span role="alert" className="text-sm text-red-600">{local ?? save.error?.message}</span>}
      </div>
    </form>
  );
}
