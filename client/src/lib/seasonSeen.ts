// Remembers (per browser) that the season briefing was opened once. localStorage can throw / be empty: every access is guarded.
export const seasonSeenKey = (id: string) => `season-seen-${id}`;
export function hasSeenSeason(id: string): boolean {
  try { return localStorage.getItem(seasonSeenKey(id)) === '1'; } catch { return false; }
}
export function markSeasonSeen(id: string): void {
  try { localStorage.setItem(seasonSeenKey(id), '1'); } catch { /* private window: show it expanded again next time */ }
}
