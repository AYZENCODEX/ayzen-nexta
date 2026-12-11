// server/lib/seasonBoard.ts — pure helpers for the S24 seasons board (no DB, no framework: unit-testable anywhere).

export interface BoardInternRow {
  id: string;
  username: string;
  managerId: string | null;
  managerUsername: string | null;
  msgs: number;
  dotSum: number;
  points: number;
}
export interface BoardTotals { interns: number; msgs: number; dotSum: number; points: number }
export interface BoardGroup {
  manager: { id: string; username: string } | null; // null = interns whose manager is outside the caller's view / has none
  interns: { id: string; username: string; msgs: number; dotSum: number; points: number }[];
  totals: BoardTotals;
}

const zero = (): BoardTotals => ({ interns: 0, msgs: 0, dotSum: 0, points: 0 });
export function addTotals(a: BoardTotals, b: BoardTotals): BoardTotals {
  return { interns: a.interns + b.interns, msgs: a.msgs + b.msgs, dotSum: a.dotSum + b.dotSum, points: a.points + b.points };
}
/** Grand total over groups (the UI shows it above the table; always equals the sum of the intern rows). */
export function sumGroups(groups: Pick<BoardGroup, 'totals'>[]): BoardTotals {
  return groups.reduce((acc, g) => addTotals(acc, g.totals), zero());
}

/**
 * Rows (one per member intern) -> groups by manager.
 * Groups sorted by manager username (no manager last); interns by points, dot sum, messages (all descending), then username.
 * Group totals are computed from the rows that are shown, so board totals == sum of the interns' own numbers by construction.
 */
export function groupBoard(rows: BoardInternRow[]): BoardGroup[] {
  const byManager = new Map<string, BoardGroup>();
  for (const r of rows) {
    const key = r.managerId ?? '';
    let g = byManager.get(key);
    if (!g) {
      g = { manager: r.managerId ? { id: r.managerId, username: r.managerUsername ?? '?' } : null, interns: [], totals: zero() };
      byManager.set(key, g);
    }
    g.interns.push({ id: r.id, username: r.username, msgs: r.msgs, dotSum: r.dotSum, points: r.points });
    g.totals = addTotals(g.totals, { interns: 1, msgs: r.msgs, dotSum: r.dotSum, points: r.points });
  }
  const groups = [...byManager.values()];
  for (const g of groups) {
    g.interns.sort((a, b) => b.points - a.points || b.dotSum - a.dotSum || b.msgs - a.msgs || a.username.localeCompare(b.username));
  }
  return groups.sort((a, b) => {
    if (!a.manager) return b.manager ? 1 : 0;
    if (!b.manager) return -1;
    return a.manager.username.localeCompare(b.manager.username);
  });
}

/** 'YYYY-MM-DD' strings compare correctly as text. Returns an error message or null. */
export function seasonDateError(startsOn: string | null | undefined, endsOn: string | null | undefined): string | null {
  if (startsOn && endsOn && endsOn < startsOn) return 'endsOn is before startsOn';
  return null;
}

/** Ids to add / remove: duplicates dropped, and an id in both lists is a client bug (409-style ambiguity) -> returned as `clash`. */
export function planMembers(add: string[] = [], remove: string[] = []) {
  const a = [...new Set(add)];
  const r = [...new Set(remove)];
  const clash = a.filter((x) => r.includes(x));
  return { add: a, remove: r, clash };
}
