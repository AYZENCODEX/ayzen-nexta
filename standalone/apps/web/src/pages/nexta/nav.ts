import type { NavEntry } from "./views";

/**
 * Sidebar information architecture.
 *
 * The API (GET /api/nexta/me) and NAV in @ayzen/nexta-core decide *what* a
 * person may see; this file only decides *how that same list is grouped* in the
 * sidebar. It never adds an entry the server did not send and never drops one:
 * an href that no group claims lands in the trailing group, so a nav entry added
 * upstream shows up (last group) instead of silently disappearing.
 *
 * Perms stay where they were: every entry keeps the server's perm untouched and
 * `visibleNav` still filters unknown hrefs before we get here.
 */

/** Lucide icon per route, by href. Used for the rail and for group headers. */
export const ICON_BY_HREF: Record<string, string> = {
  "/nexta": "LayoutDashboard",
  "/nexta/inbox": "Bell",
  "/nexta/profile": "IdCard",
  "/nexta/people": "Users",
  "/nexta/hierarchy": "Network",
  "/nexta/team": "UsersRound",
  "/nexta/directory": "Contact",
  "/nexta/interns": "GraduationCap",
  "/nexta/leads": "Target",
  "/nexta/my-leads": "Hand",
  "/nexta/lead-sources": "Radio",
  "/nexta/tasks": "ListChecks",
  "/nexta/workload": "Gauge",
  "/nexta/deadlines": "CalendarClock",
  "/nexta/reports": "FileText",
  "/nexta/pow": "BadgeCheck",
  "/nexta/pow-history": "History",
  "/nexta/pow-standards": "Ruler",
  "/nexta/approvals": "Stamp",
  "/nexta/decisions": "GitBranch",
  "/nexta/salary": "Wallet",
  "/nexta/analytics": "BarChart3",
  "/nexta/settings": "Settings",
};

export type NavGroupId = "workspace" | "people" | "pipeline" | "delivery" | "proof" | "governance" | "intelligence" | "other";

export type NavGroupSpec = {
  id: NavGroupId;
  label: string;
  /** Short label for the rail flyout / collapsed state. */
  short: string;
  icon: string;
  hrefs: readonly string[];
};

/**
 * Order here is the order in the sidebar. Seven deliberate clusters; a person
 * with a narrow role sees three or four of them and the empty ones vanish.
 */
export const NAV_GROUPS: readonly NavGroupSpec[] = [
  {
    id: "workspace",
    label: "Workspace",
    short: "Home",
    icon: "LayoutDashboard",
    hrefs: ["/nexta", "/nexta/inbox", "/nexta/profile"],
  },
  {
    id: "people",
    label: "People",
    short: "People",
    icon: "Users",
    hrefs: ["/nexta/people", "/nexta/hierarchy", "/nexta/team", "/nexta/directory", "/nexta/interns"],
  },
  {
    id: "pipeline",
    label: "Pipeline",
    short: "Pipeline",
    icon: "Target",
    hrefs: ["/nexta/leads", "/nexta/my-leads", "/nexta/lead-sources"],
  },
  {
    id: "delivery",
    label: "Delivery",
    short: "Delivery",
    icon: "ListChecks",
    hrefs: ["/nexta/tasks", "/nexta/workload", "/nexta/deadlines", "/nexta/reports"],
  },
  {
    id: "proof",
    label: "Proof of work",
    short: "Proof",
    icon: "BadgeCheck",
    hrefs: ["/nexta/pow", "/nexta/pow-history", "/nexta/pow-standards"],
  },
  {
    id: "governance",
    label: "Governance",
    short: "Govern",
    icon: "Stamp",
    hrefs: ["/nexta/approvals", "/nexta/decisions", "/nexta/salary"],
  },
  {
    id: "intelligence",
    label: "Intelligence",
    short: "Insight",
    icon: "BarChart3",
    hrefs: ["/nexta/analytics", "/nexta/settings"],
  },
];

export const OTHER_GROUP: NavGroupSpec = {
  id: "other",
  label: "More",
  short: "More",
  icon: "Circle",
  hrefs: [],
};

export type NavGroup = {
  id: NavGroupId;
  label: string;
  short: string;
  icon: string;
  items: NavEntry[];
};

const GROUP_BY_HREF: Record<string, NavGroupId> = (() => {
  const map: Record<string, NavGroupId> = {};
  for (const group of NAV_GROUPS) for (const href of group.hrefs) map[href] = group.id;
  return map;
})();

export function groupIdForHref(href: string): NavGroupId {
  return GROUP_BY_HREF[href] ?? "other";
}

/**
 * Group the already-filtered nav. Order inside a group follows the server's
 * order (role-specific priority is the API's call), group order follows
 * NAV_GROUPS, and empty groups are omitted so nobody stares at an empty shelf.
 */
export function groupNav(nav: readonly NavEntry[]): NavGroup[] {
  const buckets = new Map<NavGroupId, NavEntry[]>();
  for (const item of nav) {
    const id = groupIdForHref(item.href);
    const list = buckets.get(id) ?? [];
    list.push(item);
    buckets.set(id, list);
  }
  const out: NavGroup[] = [];
  for (const spec of NAV_GROUPS) {
    const items = buckets.get(spec.id);
    if (items && items.length) out.push({ id: spec.id, label: spec.label, short: spec.short, icon: spec.icon, items });
  }
  const other = buckets.get("other");
  if (other && other.length) out.push({ ...OTHER_GROUP, items: other });
  return out;
}

/**
 * The nav entry that owns a path. Longest href wins, so /nexta/tasks/12 is the
 * Tasks entry and not the Overview entry that also prefixes it.
 */
export function matchNavEntry<T extends { href: string }>(nav: readonly T[], path: string): T | undefined {
  let best: T | undefined;
  for (const item of nav) {
    if (path === item.href || path.startsWith(`${item.href}/`)) {
      if (!best || item.href.length > best.href.length) best = item;
    }
  }
  return best;
}

/** Which group holds the current route, so the sidebar can open it. */
export function activeGroupId(nav: readonly NavEntry[], path: string): NavGroupId | null {
  const hit = matchNavEntry(nav, path);
  return hit ? groupIdForHref(hit.href) : null;
}

export const RAIL_KEY = "nexta.sidebar.rail";
export const GROUPS_KEY = "nexta.sidebar.groups";

/** localStorage with a safe fallback: the demo/harness and SSR have no window. */
function readStore(key: string): string | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStore(key: string, value: string): void {
  try {
    if (typeof window !== "undefined") window.localStorage.setItem(key, value);
  } catch {
    /* private mode: collapse state just does not persist */
  }
}

export function readRail(): boolean {
  return readStore(RAIL_KEY) === "1";
}

export function writeRail(rail: boolean): void {
  writeStore(RAIL_KEY, rail ? "1" : "0");
}

/** Collapsed groups by id. Absent means open — a first run shows everything. */
export function readCollapsedGroups(): Set<string> {
  const raw = readStore(GROUPS_KEY);
  if (!raw) return new Set();
  try {
    const parsed = JSON.parse(raw) as unknown;
    return new Set(Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : []);
  } catch {
    return new Set();
  }
}

export function writeCollapsedGroups(collapsed: ReadonlySet<string>): void {
  writeStore(GROUPS_KEY, JSON.stringify([...collapsed]));
}
