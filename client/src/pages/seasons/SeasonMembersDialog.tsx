import { useEffect, useMemo, useState } from 'react';
import { useMemberCandidates, useSaveMembers, type Season } from '../../api/seasons';

/** Add / remove interns of one season. Lists only interns the server says the caller may assign; saves the difference as {add, remove}. */
export function SeasonMembersDialog({ season, onClose }: { season: Season; onClose: () => void }) {
  const q = useMemberCandidates(season.id);
  const save = useSaveMembers(season.id);
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const [filter, setFilter] = useState('');
  useEffect(() => { if (q.data && picked === null) setPicked(new Set(q.data.filter((c) => c.inSeason).map((c) => c.id))); }, [q.data, picked]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const groups = useMemo(() => {
    const f = filter.trim().toLowerCase();
    const by = new Map<string, NonNullable<typeof q.data>>();
    for (const c of q.data ?? []) {
      if (f && !c.username.toLowerCase().includes(f)) continue;
      const k = c.managerUsername ?? '(no manager)';
      by.set(k, [...(by.get(k) ?? []), c]);
    }
    return [...by.entries()];
  }, [q.data, filter]);

  const initial = useMemo(() => new Set((q.data ?? []).filter((c) => c.inSeason).map((c) => c.id)), [q.data]);
  const add = picked ? [...picked].filter((x) => !initial.has(x)) : [];
  const remove = picked ? [...initial].filter((x) => !picked.has(x)) : [];
  const toggle = (id: string) => setPicked((p) => { const n = new Set(p ?? []); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-labelledby="members-title" className="flex max-h-[85vh] w-full max-w-lg flex-col rounded-lg bg-white shadow-xl">
        <div className="border-b p-4">
          <h2 id="members-title" className="text-base font-semibold">Members of {season.name}</h2>
          <p className="mt-1 text-xs text-gray-500">An intern is in one season at a time: adding someone here moves them out of their current season.</p>
          <input aria-label="Filter interns" placeholder="Filter by username" value={filter} onChange={(e) => setFilter(e.target.value)} className="mt-3 block w-full rounded-md border px-2 py-1 text-sm" />
        </div>
        <div className="flex-1 overflow-y-auto p-4">
          {q.isLoading && <p className="text-sm text-gray-500">Loading…</p>}
          {q.error && <p role="alert" className="text-sm text-red-600">{q.error.message}</p>}
          {q.data && !q.data.length && <p className="text-sm text-gray-500">No interns in your scope.</p>}
          {groups.map(([manager, list]) => (
            <fieldset key={manager} className="mb-3">
              <legend className="mb-1 text-xs font-medium uppercase tracking-wide text-gray-500">{manager}</legend>
              {list.map((c) => (
                <label key={c.id} className="flex items-center gap-2 py-1 text-sm">
                  <input type="checkbox" checked={picked?.has(c.id) ?? false} onChange={() => toggle(c.id)} />
                  <span>{c.username}</span>
                  {c.seasonId && !c.inSeason && <span className="text-xs text-amber-700">now in {c.seasonName}</span>}
                </label>
              ))}
            </fieldset>
          ))}
        </div>
        <div className="flex items-center justify-between gap-3 border-t p-4">
          <span className="text-xs text-gray-500">{add.length} to add · {remove.length} to remove</span>
          <span className="flex items-center gap-2">
            {save.error && <span role="alert" className="text-sm text-red-600">{save.error.message}</span>}
            <button type="button" onClick={onClose} className="rounded-md border px-3 py-1.5 text-sm hover:bg-gray-50">Cancel</button>
            <button type="button" disabled={save.isPending || (!add.length && !remove.length)} onClick={() => save.mutate({ add, remove }, { onSuccess: onClose })}
              className="rounded-md bg-emerald-600 px-3 py-1.5 text-sm text-white disabled:opacity-50">Save</button>
          </span>
        </div>
      </div>
    </div>
  );
}
