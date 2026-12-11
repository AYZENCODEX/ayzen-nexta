// server/lib/tree.ts — build the org tree in memory from a flat list of users (no N+1 queries).
import { INTERN_ROLES, ROLES, type Pool, type Role } from '../../shared/roles';

export type TreeRow = {
  id: string;
  username: string;
  fullName: string | null;
  role: Role;
  pool: Pool | null;
  isActive: boolean;
  reportsToId: string | null;
};

export type TreeNode = {
  id: string;
  username: string;
  fullName: string | null;
  role: Role;
  pool: Pool | null;
  isActive: boolean;
  /** Active intern-role users anywhere below this node (a manager: their direct interns). */
  internCount: number;
  children: TreeNode[];
};

const roleRank = (r: Role) => ROLES.indexOf(r);

/**
 * `rootIds` given  -> exactly those nodes are the roots (ids missing from `rows` are skipped).
 * `rootIds` omitted -> roots are every row whose parent is not in `rows` (the whole forest).
 * Rows not reachable from a root are dropped. Cycle-safe: each node is placed at most once.
 */
export function buildTree(rows: TreeRow[], rootIds?: string[]): TreeNode[] {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const kids = new Map<string, TreeRow[]>();
  for (const r of rows) {
    if (r.reportsToId && byId.has(r.reportsToId)) {
      const list = kids.get(r.reportsToId);
      if (list) list.push(r);
      else kids.set(r.reportsToId, [r]);
    }
  }
  const order = (a: TreeRow, b: TreeRow) =>
    roleRank(a.role) - roleRank(b.role) || a.username.localeCompare(b.username);

  const seen = new Set<string>();
  const make = (row: TreeRow): TreeNode => {
    seen.add(row.id);
    const children: TreeNode[] = [];
    let internCount = 0;
    for (const c of (kids.get(row.id) ?? []).sort(order)) {
      if (seen.has(c.id)) continue; // cycle guard
      const node = make(c);
      children.push(node);
      internCount += node.internCount + (INTERN_ROLES.includes(c.role) && c.isActive ? 1 : 0);
    }
    return {
      id: row.id, username: row.username, fullName: row.fullName, role: row.role, pool: row.pool,
      isActive: row.isActive, internCount, children,
    };
  };

  const roots = rootIds
    ? rootIds.map((id) => byId.get(id)).filter((r): r is TreeRow => !!r)
    : rows.filter((r) => !r.reportsToId || !byId.has(r.reportsToId));
  const out: TreeNode[] = [];
  for (const r of roots.sort(order)) if (!seen.has(r.id)) out.push(make(r));
  return out;
}

/** Flatten a forest (handy for counting/asserting). */
export function flattenTree(nodes: TreeNode[]): TreeNode[] {
  return nodes.flatMap((n) => [n, ...flattenTree(n.children)]);
}
