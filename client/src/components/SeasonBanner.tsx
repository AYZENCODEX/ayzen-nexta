import { useEffect, useState } from 'react';
import { useMySeason } from '../api/seasons';
import { hasSeenSeason, markSeasonSeen } from '../lib/seasonSeen';
import { Markdown } from './Markdown';

/**
 * Banner for /intern: the briefing of the intern's active season. Open the first time (per browser), collapsed afterwards;
 * remembered with localStorage key `season-seen-<id>`. Renders nothing when there is no active season for this intern.
 */
export function SeasonBanner() {
  const { data: season } = useMySeason();
  if (!season) return null;
  return <SeasonBannerBody key={season.id} season={season} />;
}

function SeasonBannerBody({ season }: { season: NonNullable<ReturnType<typeof useMySeason>['data']> }) {
  const [open, setOpen] = useState(() => !hasSeenSeason(season.id)); // first view = expanded
  useEffect(() => { markSeasonSeen(season.id); }, [season.id]);
  const dates = [season.startsOn, season.endsOn].filter(Boolean).join(' → ');
  return (
    <section aria-label="Season briefing" className="rounded-lg bg-emerald-50 p-3 ring-1 ring-emerald-200">
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="flex w-full items-center justify-between gap-2 text-left">
        <span className="text-sm font-medium text-emerald-900">
          {season.name}{dates && <span className="ml-2 font-normal text-emerald-800">{dates}</span>}
          <span className="ml-2 font-normal text-emerald-800">· season briefing</span>
        </span>
        <span aria-hidden className="text-emerald-800">{open ? '▲' : '▼'}</span>
      </button>
      {open && <div className="mt-2 border-t border-emerald-200 pt-2"><Markdown text={season.strategyNote} empty="HR has not written a briefing for this season yet." /></div>}
    </section>
  );
}
