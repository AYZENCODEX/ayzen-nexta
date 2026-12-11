import { useEffect, useState } from 'react';
import { useSeasonBoard, type BoardTotals, type Season } from '../../api/seasons';

const sum = (groups: { totals: BoardTotals }[]): BoardTotals =>
  groups.reduce((a, g) => ({ interns: a.interns + g.totals.interns, msgs: a.msgs + g.totals.msgs, dotSum: a.dotSum + g.totals.dotSum, points: a.points + g.totals.points }), { interns: 0, msgs: 0, dotSum: 0, points: 0 });

/** Board tab: pick a season, see its members grouped by manager (messages, dot sum, verified points). */
export function SeasonBoard({ seasons, initialId }: { seasons: Season[]; initialId?: string }) {
  const [id, setId] = useState(initialId ?? seasons.find((s) => s.isActive)?.id ?? seasons[0]?.id);
  useEffect(() => { if (initialId) setId(initialId); }, [initialId]);
  const q = useSeasonBoard(id);
  const season = seasons.find((s) => s.id === id);
  if (!seasons.length) return <p className="text-sm text-gray-500">Create a season first.</p>;
  const total = q.data ? sum(q.data) : null;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm">Season
          <select className="mt-1 block rounded-md border px-2 py-1 text-sm" value={id} onChange={(e) => setId(e.target.value)}>
            {seasons.map((s) => <option key={s.id} value={s.id}>{s.name}{s.isActive ? ' (active)' : ''}</option>)}
          </select>
        </label>
        {season && <p className="text-xs text-gray-500">Counted for {season.startsOn ?? 'the beginning'} → {season.endsOn ?? 'today'} (Dhaka days). Messages = first touches; points = verified sales.</p>}
      </div>
      {q.isLoading && <p className="text-sm text-gray-500">Loading…</p>}
      {q.error && <p role="alert" className="text-sm text-red-600">{q.error.message}</p>}
      {q.data && !q.data.length && <p className="text-sm text-gray-500">No members in this season (in your scope). Use “Members” to add interns.</p>}
      {total && q.data!.length > 0 && (
        <p className="rounded-md bg-gray-50 p-2 text-sm ring-1 ring-gray-200">
          <strong>{total.interns}</strong> interns · <strong>{total.msgs}</strong> messages · dot sum <strong>{total.dotSum}</strong> · <strong>{total.points}</strong> verified points
        </p>
      )}
      {q.data?.map((g) => (
        <div key={g.manager?.id ?? 'none'} className="overflow-x-auto rounded-lg border bg-white">
          <table className="w-full text-sm">
            <caption className="border-b bg-gray-50 px-3 py-2 text-left text-sm font-medium">{g.manager ? `Manager: ${g.manager.username}` : 'No manager in view'}</caption>
            <thead><tr className="text-left text-xs uppercase tracking-wide text-gray-500"><th className="px-3 py-2">Intern</th><th className="px-3 py-2 text-right">Messages</th><th className="px-3 py-2 text-right">Dot sum</th><th className="px-3 py-2 text-right">Points</th></tr></thead>
            <tbody>
              {g.interns.map((i) => (
                <tr key={i.id} className="border-t"><td className="px-3 py-2">{i.username}</td><td className="px-3 py-2 text-right tabular-nums">{i.msgs}</td><td className={`px-3 py-2 text-right tabular-nums ${i.dotSum < 0 ? 'text-red-600' : ''}`}>{i.dotSum}</td><td className="px-3 py-2 text-right tabular-nums">{i.points}</td></tr>
              ))}
            </tbody>
            <tfoot><tr className="border-t bg-gray-50 font-medium"><td className="px-3 py-2">Total ({g.totals.interns})</td><td className="px-3 py-2 text-right tabular-nums">{g.totals.msgs}</td><td className="px-3 py-2 text-right tabular-nums">{g.totals.dotSum}</td><td className="px-3 py-2 text-right tabular-nums">{g.totals.points}</td></tr></tfoot>
          </table>
        </div>
      ))}
    </div>
  );
}
