import { NAV } from "@ayzen/nexta-core";

/**
 * Nexta route registry.
 *
 * The single source of truth for which /nexta/* paths have a real view is this
 * table plus NAV in @ayzen/nexta-core (the same list the API returns from
 * /api/nexta/me). Keeping them aligned means the sidebar can never point at a
 * path the page does not render: `visibleNav` drops anything unknown, so a
 * backend nav entry that lands before its view does is skipped instead of
 * becoming a dead link.
 */

export type NavEntry = { href: string; label: string; perm: string | null };

export type NextaViewKey =
  | "overview"
  | "people"
  | "hierarchy"
  | "leads"
  | "tasks"
  | "reports"
  | "pow"
  | "approvals"
  | "salary"
  | "analytics"
  | "settings"
  | "team"
  | "directory"
  | "interns"
  | "workload"
  | "deadlines"
  | "inbox"
  | "profile"
  | "my-leads"
  | "lead-sources"
  | "pow-history"
  | "pow-standards"
  | "decisions";

/**
 * The second wave: role views over the same module API. Each href is a real
 * screen in ./panels.tsx and a nav entry in NAV, gated by a perm the API already
 * enforces — not a renamed copy of a sibling view.
 */
export const KEY_BY_HREF: Record<string, NextaViewKey> = {
  "/nexta": "overview",
  "/nexta/people": "people",
  "/nexta/hierarchy": "hierarchy",
  "/nexta/leads": "leads",
  "/nexta/tasks": "tasks",
  "/nexta/reports": "reports",
  "/nexta/pow": "pow",
  "/nexta/approvals": "approvals",
  "/nexta/salary": "salary",
  "/nexta/analytics": "analytics",
  "/nexta/settings": "settings",
  "/nexta/team": "team",
  "/nexta/directory": "directory",
  "/nexta/interns": "interns",
  "/nexta/workload": "workload",
  "/nexta/deadlines": "deadlines",
  "/nexta/inbox": "inbox",
  "/nexta/profile": "profile",
  "/nexta/my-leads": "my-leads",
  "/nexta/lead-sources": "lead-sources",
  "/nexta/pow-history": "pow-history",
  "/nexta/pow-standards": "pow-standards",
  "/nexta/decisions": "decisions",
};

/** hrefs that were bookmarked before the merge but now point at another view. */
export const NEXTA_ALIASES: Record<string, string> = {
  "/nexta/pipeline": "/nexta/leads",
  "/nexta/dashboard": "/nexta",
};

export const NEXTA_BASE = "/nexta";

/** Trim the query/hash, drop a trailing slash and follow the legacy aliases. */
export function canonicalPath(location: string): string {
  const raw = (location || NEXTA_BASE).split("?")[0]!.split("#")[0]!;
  const trimmed = raw.length > 1 ? raw.replace(/\/+$/, "") : raw;
  const path = trimmed.startsWith(NEXTA_BASE) ? trimmed : NEXTA_BASE;
  return NEXTA_ALIASES[path] ?? path;
}

/**
 * Which view a location renders. Anything under /nexta that has no view of its
 * own (a stale deep link, a typo) falls back to the overview so the shell always
 * shows something real.
 */
export function viewKeyFor(location: string): NextaViewKey {
  const path = canonicalPath(location);
  if (path === NEXTA_BASE) return "overview";
  const segment = `${NEXTA_BASE}/${path.slice(NEXTA_BASE.length + 1).split("/")[0]}`;
  return KEY_BY_HREF[segment] ?? "overview";
}

export function hrefForView(key: NextaViewKey): string {
  const found = Object.keys(KEY_BY_HREF).find((href) => KEY_BY_HREF[href] === key);
  return found ?? NEXTA_BASE;
}

/** Does this sidebar href lead anywhere the page can render? */
export function isRoutableView(href: string): boolean {
  return Boolean(KEY_BY_HREF[canonicalPath(href)]);
}

/**
 * The nav the sidebar shows: server nav when the API sent one, otherwise NAV
 * from the core package, in both cases reduced to routable, de-duplicated
 * entries. Order is preserved.
 */
export function visibleNav(nav: readonly NavEntry[]): NavEntry[] {
  const seen = new Set<string>();
  const out: NavEntry[] = [];
  for (const item of nav) {
    const href = canonicalPath(item.href);
    if (seen.has(href) || !KEY_BY_HREF[href]) continue;
    seen.add(href);
    out.push({ href, label: item.label, perm: item.perm ?? null });
  }
  return out;
}

/** Same list the API's /nexta/me returns, used before that call lands. */
export const FALLBACK_NAV: NavEntry[] = visibleNav(NAV as readonly NavEntry[]);
