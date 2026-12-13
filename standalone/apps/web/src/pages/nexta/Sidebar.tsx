import { useEffect, useMemo, useState } from "react";
import {
  BarChart3,
  BadgeCheck,
  Bell,
  CalendarClock,
  ChevronsLeft,
  ChevronsRight,
  Circle,
  Contact,
  FileText,
  Gauge,
  GitBranch,
  GraduationCap,
  Hand,
  History,
  IdCard,
  LayoutDashboard,
  ListChecks,
  Menu,
  Network,
  Radio,
  Ruler,
  Search,
  Settings,
  Stamp,
  Target,
  Users,
  UsersRound,
  Wallet,
  X,
  type LucideIcon,
} from "lucide-react";
import {
  activeGroupId,
  groupNav,
  matchNavEntry,
  readCollapsedGroups,
  readRail,
  writeCollapsedGroups,
  writeRail,
  ICON_BY_HREF,
} from "./nav";
import type { NavEntry } from "./views";

const ICONS: Record<string, LucideIcon> = {
  LayoutDashboard,
  Users,
  Network,
  ListChecks,
  FileText,
  Target,
  BadgeCheck,
  Stamp,
  Wallet,
  BarChart3,
  Settings,
  UsersRound,
  Contact,
  GraduationCap,
  Gauge,
  CalendarClock,
  Bell,
  IdCard,
  Hand,
  Radio,
  History,
  Ruler,
  GitBranch,
  Circle,
};

function Icon({ name, size = 15 }: { name: string; size?: number }) {
  const Cmp = ICONS[name] ?? Circle;
  return <Cmp size={size} strokeWidth={1.6} aria-hidden="true" />;
}

type Props = {
  nav: readonly NavEntry[];
  path: string;
  onNavigate: (to: string) => void;
  who: string;
  sub: string;
  unread: number;
};

/**
 * The Nexta sidebar: seven fixed clusters, each collapsible on its own, plus a
 * whole-rail collapse that keeps the icons. Both states persist per browser so
 * the shell comes back the way the person left it.
 *
 * It is presentational on purpose: `nav` is already filtered by perm upstream
 * and every href it shows is a route the page can render, so collapsing a group
 * hides links without ever changing what is reachable.
 */
export function NextaSidebar({ nav, path, onNavigate, who, sub, unread }: Props) {
  const groups = useMemo(() => groupNav(nav), [nav]);
  const active = activeGroupId(nav, path);
  const activeHref = matchNavEntry(nav, path)?.href ?? null;
  // mobile: below 1200px the sidebar is an off-canvas drawer, never a
  // permanent overlay eating the content area.
  const [drawer, setDrawer] = useState(false);
  const [rail, setRail] = useState<boolean>(() => readRail());
  const [collapsed, setCollapsed] = useState<Set<string>>(() => readCollapsedGroups());
  const [query, setQuery] = useState("");

  useEffect(() => {
    writeRail(rail);
  }, [rail]);

  // Opening a route that lives inside a folded group should unfold it, otherwise
  // the active item is invisible the moment someone lands from a link or bell.
  useEffect(() => {
    if (!active || !collapsed.has(active)) return;
    setCollapsed((prev) => {
      const next = new Set(prev);
      next.delete(active);
      writeCollapsedGroups(next);
      return next;
    });
  }, [active, collapsed]);

  function toggleGroup(id: string): void {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      writeCollapsedGroups(next);
      return next;
    });
  }

  const q = query.trim().toLowerCase();
  const shown = q
    ? groups
        .map((g) => ({ ...g, items: g.items.filter((i) => i.label.toLowerCase().includes(q)) }))
        .filter((g) => g.items.length > 0)
    : groups;

  return (
    <>
    <button
      className="nx-menu-btn"
      onClick={() => setDrawer((v) => !v)}
      aria-label={drawer ? "Close navigation" : "Open navigation"}
      aria-expanded={drawer}
      title="Navigation"
    >
      {drawer ? <X size={16} /> : <Menu size={16} />}
    </button>
    {drawer ? <div className="nx-scrim" onClick={() => setDrawer(false)} aria-hidden="true" /> : null}
    <aside className="nx-side" data-rail={rail ? "true" : "false"} data-open={drawer ? "true" : "false"}>
      <div className="nx-brand">
        <div className="nx-mark">NX</div>
        <div className="nx-brand-text">
          <small>Ayzen · module 10</small>
          <strong>Nexta</strong>
        </div>
        <button
          className="nx-rail-toggle"
          onClick={() => setRail((v) => !v)}
          title={rail ? "Expand sidebar" : "Collapse to rail"}
          aria-label={rail ? "Expand sidebar" : "Collapse sidebar"}
        >
          {rail ? <ChevronsRight size={15} /> : <ChevronsLeft size={15} />}
        </button>
      </div>

      {!rail ? (
        <label className="nx-nav-search">
          <Search size={13} strokeWidth={1.7} aria-hidden="true" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to…"
            aria-label="Filter navigation"
            spellCheck={false}
          />
          <kbd>⌘K</kbd>
        </label>
      ) : null}

      <nav className="nx-nav" aria-label="Nexta">
        {shown.map((group) => {
          const isCollapsed = !q && collapsed.has(group.id) && !rail;
          const hasActive = group.items.some((i) => i.href === activeHref);
          return (
            <section className="nx-group" key={group.id} data-collapsed={isCollapsed ? "true" : "false"}>
              <button
                className="nx-group-head"
                onClick={() => toggleGroup(group.id)}
                aria-expanded={!isCollapsed}
                title={group.label}
                data-active={hasActive ? "true" : undefined}
              >
                <span className="nx-group-icon">
                  <Icon name={group.icon} size={14} />
                </span>
                <span className="nx-group-label">{group.label}</span>
                <span className="nx-group-count">{group.items.length}</span>
                <ChevronsRight className="nx-group-chev" size={13} aria-hidden="true" />
              </button>

              <div className="nx-group-body">
                {group.items.map((item) => {
                  const isActive = item.href === activeHref;
                  return (
                    <a
                      key={item.href}
                      className="nx-nav-item"
                      data-active={isActive ? "true" : undefined}
                      href={item.href}
                      title={item.label}
                      aria-current={isActive ? "page" : undefined}
                      onClick={(e) => {
                        // keep the app in the SPA: the route, not the browser, changes
                        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
                        e.preventDefault();
                        setDrawer(false);
                        onNavigate(item.href);
                      }}
                    >
                      <span className="nx-nav-ico">
                        <Icon name={ICON_BY_HREF[item.href] ?? "Circle"} />
                      </span>
                      <span className="nx-nav-text">{item.label}</span>
                      {item.href === "/nexta/inbox" && unread > 0 ? <span className="nx-nav-badge">{unread}</span> : null}
                    </a>
                  );
                })}
              </div>
            </section>
          );
        })}
        {shown.length === 0 ? <div className="nx-nav-none">no match</div> : null}
      </nav>

      <div className="nx-side-foot">
        <span className="nx-side-avatar">{who.slice(0, 2).toUpperCase()}</span>
        <span className="nx-side-who">
          <b>{who}</b>
          <i>{sub}</i>
        </span>
      </div>
    </aside>
    </>
  );
}
