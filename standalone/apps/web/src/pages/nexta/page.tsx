import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useLocation } from "wouter";
import {
  APPROVAL_KINDS,
  DOT,
  GREEN_PATH,
  LEAD_STATUSES,
  POOLS,
  ROLES,
  SALE_PLANS,
  TASK_KINDS,
  TASK_STATUSES,
  allowedKinds,
  can,
  canAny,
  canTaskTransition,
  creatableRoles,
  dhakaDay,
  dhakaMonth,
  nextStatuses,
  type ApprovalKind,
  type LeadStatus,
  type Role,
  type SalePlan,
  type TaskStatus,
} from "@ayzen/nexta-core";
import { FALLBACK_NAV, canonicalPath, viewKeyFor, visibleNav, type NextaViewKey } from "./views";
import { groupNav, matchNavEntry } from "./nav";
import { NextaSidebar } from "./Sidebar";
import { ViewBoundary } from "./Boundary";
import { Search } from "lucide-react";
import { bdt, initialsOf, label, send, useApi, type ApiState } from "./api";
import {
  DecisionsView,
  DeadlinesView,
  DirectoryView,
  InboxView,
  InternsView,
  LeadSourcesView,
  MyLeadsView,
  PowHistoryView,
  PowStandardsView,
  ProfileView,
  TeamView,
  WorkloadView,
} from "./panels";
import "./nexta.css";

/**
 * Nexta — module #10 of the AYZEN monolith (people ops).
 *
 * One page component serves every /nexta/* route: the sidebar is the module
 * nav (GET /api/nexta/me), the panel on the right is chosen from the pathname
 * through the registry in ./views.ts. Every view reads the module's own API
 * (/api/nexta/*) and every refusal (role, stage, approval order, task
 * transition) comes back from the server, which reads @ayzen/nexta-core — the
 * SPA only mirrors the same rules to decide which control to *show*, it never
 * decides what is allowed.
 */

type NavEntry = { href: string; label: string; perm: string | null };

export type Me = {
  workspace: { id: number; name: string; module: string; order: number };
  person: { id: number; name: string; role: string; pool: string | null } | null;
  role: Role;
  portal: string | null;
  landing: string;
  nav: NavEntry[];
  limits: { maxInternsPerManager: number; dailyMsgTarget: number; defaultTargetPoints: number };
};

export type Person = {
  id: number;
  name: string;
  role: string;
  pool: string | null;
  status: string;
  managerId: number | null;
  email: string | null;
  phone: string | null;
  joinedDay: string | null;
};

export type Lead = {
  id: number;
  name: string;
  company: string | null;
  phone: string | null;
  source: string | null;
  status: string;
  plan: string | null;
  ownerId: number;
  day: string;
  note: string | null;
};

type Pipeline = { total: number; dots: number; sold: number; byStatus: Record<string, number>; conversionPct: number };

export type Task = {
  id: number;
  title: string;
  brief: string | null;
  kind: string;
  status: string;
  target: number;
  done: number;
  assigneeId: number | null;
  reviewerId: number | null;
  dueDay: string | null;
};

export type PowLog = {
  id: number;
  personId: number;
  kind: string;
  units: number;
  note: string | null;
  link: string | null;
  status: string;
  day: string;
};

export type PowProgress = { person: { id: number; name: string; role: string }; items: Array<{ kind: string; expected: number; actual: number; ok: boolean }> };

export type Approval = {
  id: number;
  kind: string;
  title: string;
  summary: string | null;
  status: string;
  currentStep: number;
  chain: string[];
  requesterId: number;
};

type SalaryRow = {
  person: { id: number; name: string; role: string };
  rule: { targetPoints: number; pointValue: number; baseAmount: number };
  salary: { points: number; targetPoints: number; requirementMet: boolean; progressPct: number; base: number; pointsPay: number; total: number };
};

export type TreeNode = { id: number; name: string; role: string; pool: string | null; status: string; children: TreeNode[] };

type Analytics = { people: number; leads: number; sold: number; daily: Array<{ day: string; leads: number; sold: number }> };

type Settings = {
  defaultTargetPoints: number;
  dailyMsgTarget: number;
  maxInternsPerManager: number;
  timezone: string;
  powReviewRequired: boolean;
} | null;

/**
 * The fetch hook, the mutator and the three formatters live in ./api.ts so the
 * role views in ./panels.tsx read the module API through exactly this code.
 */
export default function NextaPage() {
  const [location, setLocation] = useLocation();
  const path = canonicalPath(location);
  const viewKey = viewKeyFor(location);
  const { data: me, error: meError, loading: meLoading, reload: reloadMe } = useApi<Me>("/api/nexta/me");
  const nav = useMemo(() => visibleNav(me?.nav?.length ? me.nav : FALLBACK_NAV), [me]);
  const current = matchNavEntry(nav, path) ?? nav[0];
  const role = (me?.role ?? "ceo") as Role;
  const groups = useMemo(() => groupNav(nav), [nav]);
  const shelf = groups.find((g) => g.items.some((i) => i.href === current?.href));
  const feed = useApi<{ notifications: Notification[]; unread: number }>("/api/nexta/notifications");
  const who = me?.person?.name ?? (me ? label(me.role) : "Nexta");
  const sub = me?.person ? `${label(me.person.role)}${me.portal ? ` · ${me.portal}` : ""}` : me ? label(me.role) : "loading";

  return (
    <div className="nx">
      <NextaSidebar
        nav={nav}
        path={path}
        onNavigate={setLocation}
        who={me?.person?.name ?? initialsOf(who)}
        sub={sub}
        unread={feed.data?.unread ?? 0}
      />

      <div className="nx-main">
        <header className="nx-top">
          <h1>{current?.label ?? "Nexta"}</h1>
          <span className="nx-crumb">
            <b>{me?.workspace?.name ?? "nexta"}</b>
            {shelf ? ` / ${shelf.label.toLowerCase()}` : " / nexta"}
          </span>
          <div className="nx-top-right">
            <label className="nx-top-search">
              <Search size={13} strokeWidth={1.7} aria-hidden="true" />
              <span>Search people, leads, tasks</span>
              <kbd>⌘K</kbd>
            </label>
            <NotificationsBell feed={feed} onNavigate={setLocation} />
            <span className="nx-chip">{meLoading && !me ? "loading" : label(role)}</span>
            <span className="nx-avatar">{initialsOf(me?.person?.name ?? "NX")}</span>
          </div>
        </header>

        <div className="nx-body">
          {meError ? (
            <div className="nx-err">
              could not load Nexta: {meError}{" "}
              <button className="nx-btn" data-variant="ghost" style={{ marginLeft: 8 }} onClick={reloadMe}>
                retry
              </button>
            </div>
          ) : null}
          {meLoading && !me ? (
            <div className="nx-load">loading module…</div>
          ) : (
            <ViewBoundary key={viewKey} what={current?.label ?? viewKey} onReset={reloadMe}>
              <View view={viewKey} me={me} role={role} onNavigate={setLocation} />
            </ViewBoundary>
          )}
        </div>
      </div>
    </div>
  );
}

type Notification = {
  id: number;
  kind: string;
  title: string;
  body: string | null;
  href: string | null;
  readAt: string | null;
  createdAt: string;
};

/**
 * The module inbox. Everything that needs a named person's attention (an
 * approval that moved, a proof-of-work review, a task handed over) lands here
 * from GET /api/nexta/notifications; the badge is the same payload's `unread`
 * count, so there is no second source of truth to drift.
 */
function NotificationsBell({
  feed,
  onNavigate,
}: {
  // owned by the shell so the sidebar badge and the bell share one payload
  feed: ApiState<{ notifications: Notification[]; unread: number }>;
  onNavigate: (to: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const rows = feed.data?.notifications ?? [];
  const unread = feed.data?.unread ?? 0;

  async function markRead(id: number): Promise<void> {
    try {
      await send(`/api/nexta/notifications/${id}/read`, {});
      feed.reload();
    } catch {
      /* leaving the row unread is the honest failure */
    }
  }

  async function markAll(): Promise<void> {
    try {
      await send("/api/nexta/notifications/read-all", {});
      feed.reload();
    } catch {
      /* same */
    }
  }

  return (
    <div style={{ position: "relative" }}>
      <button
        className="nx-chip"
        data-tone={unread ? "warn" : undefined}
        onClick={() => setOpen((v) => !v)}
        aria-label={`notifications${unread ? `, ${unread} unread` : ""}`}
      >
        inbox{unread ? ` · ${unread}` : ""}
      </button>
      {open ? (
        <div
          className="nx-card"
          style={{ position: "absolute", right: 0, top: 34, width: 320, zIndex: 40, textAlign: "left" }}
        >
          <h2 style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span>Inbox</span>
            {unread ? (
              <button className="nx-btn" data-variant="ghost" onClick={() => void markAll()}>
                mark all read
              </button>
            ) : null}
          </h2>
          <LoadError what="inbox" error={feed.error} retry={feed.reload} />
          {feed.loading && !feed.data ? <div className="nx-sub">loading…</div> : null}
          {!feed.loading && rows.length === 0 ? <div className="nx-sub">nothing yet</div> : null}
          {rows.map((n) => (
            <div
              key={n.id}
              className="nx-sub"
              data-unread={n.readAt ? undefined : "true"}
              style={{ padding: "8px 0", borderTop: "1px solid rgba(0,0,0,0.08)", opacity: n.readAt ? 0.6 : 1 }}
            >
              <div style={{ fontWeight: n.readAt ? 400 : 600 }}>{n.title}</div>
              {n.body ? <div>{n.body}</div> : null}
              <div style={{ display: "flex", gap: 8, marginTop: 4 }}>
                {n.href ? (
                  <button
                    className="nx-btn"
                    data-variant="ghost"
                    onClick={() => {
                      if (n.href) onNavigate(n.href);
                      setOpen(false);
                    }}
                  >
                    open
                  </button>
                ) : null}
                {n.readAt ? null : (
                  <button className="nx-btn" data-variant="ghost" onClick={() => void markRead(n.id)}>
                    mark read
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function View({ view, me, role, onNavigate }: { view: NextaViewKey; me: Me | null; role: Role; onNavigate: (to: string) => void }) {
  switch (view) {
    case "people":
      return <PeopleView me={me} role={role} />;
    case "hierarchy":
      return <HierarchyView />;
    case "leads":
      return <LeadsView role={role} />;
    case "tasks":
      return <TasksView me={me} />;
    case "reports":
      return <ReportsView />;
    case "pow":
      return <PowView me={me} />;
    case "approvals":
      return <ApprovalsView me={me} />;
    case "salary":
      return <SalaryView me={me} />;
    case "analytics":
      return <AnalyticsView />;
    case "settings":
      return <SettingsView limits={me?.limits} role={role} />;
    case "team":
      return <TeamView me={me} />;
    case "directory":
      return <DirectoryView />;
    case "interns":
      return <InternsView me={me} />;
    case "workload":
      return <WorkloadView />;
    case "deadlines":
      return <DeadlinesView />;
    case "inbox":
      return <InboxView onNavigate={onNavigate} />;
    case "profile":
      return <ProfileView me={me} />;
    case "my-leads":
      return <MyLeadsView me={me} />;
    case "lead-sources":
      return <LeadSourcesView />;
    case "pow-history":
      return <PowHistoryView />;
    case "pow-standards":
      return <PowStandardsView />;
    case "decisions":
      return <DecisionsView />;
    default:
      return <OverviewView me={me} onNavigate={onNavigate} />;
  }
}

function LoadError({ what, error, retry }: { what: string; error: string | null; retry: () => void }) {
  if (!error) return null;
  return (
    <div className="nx-err">
      could not load {what}: {error}{" "}
      <button className="nx-btn" data-variant="ghost" style={{ marginLeft: 8 }} onClick={retry}>
        retry
      </button>
    </div>
  );
}

function Kpi({ label: l, value, unit, foot }: { label: string; value: string | number; unit?: string; foot?: ReactNode }) {
  return (
    <div className="nx-card">
      <h2>{l}</h2>
      <div className="nx-kpi">
        {value}
        {unit ? <small>{unit}</small> : null}
      </div>
      {foot ? (
        <div className="nx-sub" style={{ marginTop: 6 }}>
          {foot}
        </div>
      ) : null}
    </div>
  );
}

function Loading({ what }: { what: string }) {
  return <div className="nx-load">loading {what}…</div>;
}

// ── overview ────────────────────────────────────────────────────────────────

function OverviewView({ me, onNavigate }: { me: Me | null; onNavigate: (to: string) => void }) {
  const analytics = useApi<Analytics>("/api/nexta/analytics");
  const approvals = useApi<{ approvals: Approval[]; pending: number }>("/api/nexta/approvals");
  const data = analytics.data;
  const conversion = data && data.leads ? Math.round((data.sold / data.leads) * 100) : 0;
  const days = data?.daily ?? [];
  const peak = Math.max(1, ...days.map((d) => d.leads));

  return (
    <>
      <LoadError what="analytics" error={analytics.error} retry={analytics.reload} />
      <LoadError what="the approval queue" error={approvals.error} retry={approvals.reload} />
      <div className="nx-grid" data-cols="4">
        <Kpi label="People" value={analytics.loading && !data ? "…" : (data?.people ?? "—")} foot={`${me?.limits.maxInternsPerManager ?? 5} interns max per manager`} />
        <Kpi label="Leads logged" value={analytics.loading && !data ? "…" : (data?.leads ?? "—")} foot={days[0] ? `today ${days[0].leads} · ${days[0].sold} sold` : "no leads yet"} />
        <Kpi label="Sold" value={analytics.loading && !data ? "…" : (data?.sold ?? "—")} foot={<span className="nx-up">{conversion}% conversion</span>} />
        <Kpi label="Approvals waiting" value={approvals.loading && !approvals.data ? "…" : (approvals.data?.pending ?? "—")} foot="multi-step chains, ordered" />
      </div>

      <div className="nx-grid" data-cols="2">
        <div className="nx-card">
          <header>
            <h2>Last 14 days</h2>
            <span className="nx-sub">leads / sold</span>
          </header>
          {analytics.loading && !data ? (
            <Loading what="the daily rollup" />
          ) : days.length === 0 ? (
            <div className="nx-empty">nothing logged yet — the pipeline writes here the moment a lead is added</div>
          ) : (
            <table className="nx-table">
              <thead>
                <tr>
                  <th>day</th>
                  <th>leads</th>
                  <th>sold</th>
                  <th>volume</th>
                </tr>
              </thead>
              <tbody>
                {days.map((d) => (
                  <tr key={d.day}>
                    <td>{d.day}</td>
                    <td>{d.leads}</td>
                    <td>{d.sold}</td>
                    <td style={{ width: "45%" }}>
                      <div className="nx-bar">
                        <i style={{ width: `${Math.round((d.leads / peak) * 100)}%` }} />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="nx-card">
          <header>
            <h2>Approval queue</h2>
            <span className="nx-sub">{approvals.data?.pending ?? 0} pending</span>
          </header>
          {approvals.loading && !approvals.data ? (
            <Loading what="approvals" />
          ) : (approvals.data?.approvals ?? []).filter((a) => a.status === "pending").length === 0 ? (
            <div className="nx-empty">nothing waiting on a signature</div>
          ) : (
            (approvals.data?.approvals ?? [])
              .filter((a) => a.status === "pending")
              .slice(0, 6)
              .map((a) => (
                <div key={a.id} className="nx-approval" style={{ marginBottom: 8 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                    <strong style={{ fontSize: 13 }}>{a.title}</strong>
                    <span className="nx-chip" data-tone="warn">
                      step {a.currentStep}/{a.chain.length}
                    </span>
                  </div>
                  <div className="nx-sub">{label(a.kind)}</div>
                </div>
              ))
          )}
          <div className="nx-actions">
            <button className="nx-btn" data-variant="ghost" onClick={() => onNavigate("/nexta/approvals")}>
              open approvals
            </button>
          </div>
        </div>
      </div>
    </>
  );
}

// ── people ──────────────────────────────────────────────────────────────────

function PeopleView({ me, role }: { me: Me | null; role: Role }) {
  const people = useApi<{ people: Person[]; count: number }>("/api/nexta/people");
  const [form, setForm] = useState({ name: "", email: "", role: "intern", pool: "marketing", managerId: "" });
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  const manageable = creatableRoles(role);
  const canCreate = manageable.length > 0 || role === "ceo";
  const roles = manageable.length ? manageable : ROLES;
  const managers = (people.data?.people ?? []).filter((p) => !["intern", "it_intern"].includes(p.role));

  useEffect(() => {
    if (!roles.includes(form.role as Role) && roles.length) setForm((f) => ({ ...f, role: roles[0] as string }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roles.join(",")]);

  async function create() {
    setBusy(true);
    setFormError(null);
    setOk(null);
    try {
      await send("/api/nexta/people", {
        name: form.name,
        email: form.email || undefined,
        role: form.role,
        pool: form.pool,
        managerId: form.managerId ? Number(form.managerId) : undefined,
      });
      setForm({ name: "", email: "", role: form.role, pool: form.pool, managerId: "" });
      setOk("person added");
      people.reload();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : "could not add");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <LoadError what="the directory" error={people.error} retry={people.reload} />
      <div className="nx-grid" data-cols="2">
        <div className="nx-card">
          <header>
            <h2>Add a person</h2>
            <span className="nx-sub">{canCreate ? `as ${label(role)} you may create: ${roles.map(label).join(", ")}` : "your role cannot create people"}</span>
          </header>
          {canCreate ? (
            <>
              <div className="nx-form">
                <label className="nx-field">
                  name
                  <input className="nx-input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Rafiul Hasan" />
                </label>
                <label className="nx-field">
                  email
                  <input className="nx-input" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="rafiul@ayzen.tech" />
                </label>
                <label className="nx-field">
                  role
                  <select className="nx-select" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
                    {roles.map((r) => (
                      <option key={r} value={r}>
                        {label(r)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="nx-field">
                  pool
                  <select className="nx-select" value={form.pool} onChange={(e) => setForm({ ...form, pool: e.target.value })}>
                    {POOLS.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="nx-field">
                  manager (optional)
                  <select className="nx-select" value={form.managerId} onChange={(e) => setForm({ ...form, managerId: e.target.value })}>
                    <option value="">— none —</option>
                    {managers.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} · {label(m.role)}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="nx-actions">
                <button className="nx-btn" disabled={busy || form.name.trim().length < 2} onClick={create}>
                  {busy ? "adding…" : "add person"}
                </button>
              </div>
            </>
          ) : (
            <div className="nx-empty">ask hr or an admin to add people, or open the hierarchy to see who is here</div>
          )}
          {formError ? (
            <div className="nx-err" style={{ marginTop: 10 }}>
              {formError}
            </div>
          ) : null}
          {ok ? (
            <div className="nx-sub" style={{ marginTop: 10, color: "var(--nx-accent)" }}>
              {ok}
            </div>
          ) : null}
        </div>

        <div className="nx-card">
          <header>
            <h2>Limits</h2>
            <span className="nx-sub">from /api/nexta/me</span>
          </header>
          <table className="nx-table">
            <tbody>
              <tr>
                <td>interns per manager</td>
                <td>{me?.limits.maxInternsPerManager ?? "—"}</td>
              </tr>
              <tr>
                <td>daily message target</td>
                <td>{me?.limits.dailyMsgTarget ?? "—"}</td>
              </tr>
              <tr>
                <td>default task points</td>
                <td>{me?.limits.defaultTargetPoints ?? "—"}</td>
              </tr>
              <tr>
                <td>your portal</td>
                <td>{me?.portal ?? "—"}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div className="nx-card">
        <header>
          <h2>Directory</h2>
          <span className="nx-sub">{people.data?.count ?? 0} people</span>
        </header>
        {people.loading && !people.data ? (
          <Loading what="people" />
        ) : (
          <table className="nx-table">
            <thead>
              <tr>
                <th>name</th>
                <th>role</th>
                <th>pool</th>
                <th>manager</th>
                <th>status</th>
                <th>joined</th>
              </tr>
            </thead>
            <tbody>
              {(people.data?.people ?? []).map((p) => (
                <tr key={p.id}>
                  <td>{p.name}</td>
                  <td>{label(p.role)}</td>
                  <td>{p.pool ?? "—"}</td>
                  <td>{p.managerId ? ((people.data?.people ?? []).find((m) => m.id === p.managerId)?.name ?? `#${p.managerId}`) : "—"}</td>
                  <td>{p.status}</td>
                  <td>{p.joinedDay ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {!people.loading && !people.data?.people?.length ? <div className="nx-empty">nobody here yet</div> : null}
      </div>
    </>
  );
}

// ── hierarchy ───────────────────────────────────────────────────────────────

function HierarchyView() {
  const { data, error, loading, reload } = useApi<{ roots: TreeNode[]; depth: number; total: number }>("/api/nexta/hierarchy");
  const [open, setOpen] = useState<Record<number, boolean>>({});

  function row(node: TreeNode, depth: number): ReactNode[] {
    const expanded = depth < 2 || open[node.id];
    return [
      <div key={node.id} className="nx-tree-row" style={{ paddingLeft: 8 + depth * 22 }}>
        {node.children.length ? (
          <button
            className="nx-btn"
            data-variant="ghost"
            style={{ padding: "0 6px", fontSize: 11 }}
            onClick={() => setOpen((o) => ({ ...o, [node.id]: !o[node.id] }))}
            aria-label={expanded ? "collapse" : "expand"}
          >
            {expanded ? "−" : "+"}
          </button>
        ) : (
          <span style={{ width: 20 }} />
        )}
        <strong>{node.name}</strong>
        <span className="nx-role">{label(node.role)}</span>
        {node.pool ? <span className="nx-chip">{node.pool}</span> : null}
        <span className="nx-sub" style={{ marginLeft: "auto" }}>
          {node.children.length ? `${node.children.length} direct` : node.status}
        </span>
      </div>,
      ...(expanded && node.children.length ? node.children.flatMap((c) => row(c, depth + 1)) : []),
    ];
  }

  return (
    <>
      <LoadError what="the hierarchy" error={error} retry={reload} />
      <div className="nx-grid" data-cols="3">
        <Kpi label="People" value={data?.total ?? "—"} />
        <Kpi label="Roots" value={data?.roots.length ?? "—"} foot="people with no manager on record" />
        <Kpi label="Depth" value={data?.depth ?? "—"} foot="levels below the top node" />
      </div>
      <div className="nx-card">
        <header>
          <h2>Reporting tree</h2>
          <span className="nx-sub">manager links from /api/nexta/hierarchy</span>
        </header>
        {loading && !data ? (
          <Loading what="the tree" />
        ) : data && data.roots.length ? (
          <div className="nx-tree">{data.roots.flatMap((r) => row(r, 0))}</div>
        ) : (
          <div className="nx-empty">no one in the tree yet — add people and set their manager</div>
        )}
      </div>
    </>
  );
}

// ── leads ───────────────────────────────────────────────────────────────────

function LeadsView({ role }: { role: Role }) {
  const [day, setDay] = useState("");
  const [ownerId, setOwnerId] = useState("");
  const query = useMemo(() => {
    const q = new URLSearchParams();
    if (day) q.set("day", day);
    if (ownerId) q.set("ownerId", ownerId);
    const s = q.toString();
    return `/api/nexta/leads${s ? `?${s}` : ""}`;
  }, [day, ownerId]);
  const leads = useApi<{ leads: Lead[]; pipeline: Pipeline }>(query);
  const people = useApi<{ people: Person[] }>("/api/nexta/people");
  const [form, setForm] = useState({ name: "", company: "", phone: "", ownerId: "", source: "" });
  const [plans, setPlans] = useState<Record<number, SalePlan>>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const names = useMemo(() => new Map((people.data?.people ?? []).map((p) => [p.id, p.name])), [people.data]);
  const canCreate = canAny(role, ["lead:import", "lead:assign"]);

  async function add() {
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      await send("/api/nexta/leads", {
        name: form.name,
        company: form.company || undefined,
        phone: form.phone || undefined,
        source: form.source || undefined,
        ownerId: form.ownerId ? Number(form.ownerId) : undefined,
      });
      setForm({ name: "", company: "", phone: "", ownerId: "", source: "" });
      setMsg("lead logged");
      leads.reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "could not log the lead");
    } finally {
      setBusy(false);
    }
  }

  async function move(lead: Lead, status: string, plan?: SalePlan) {
    setErr(null);
    setMsg(null);
    try {
      await send(`/api/nexta/leads/${lead.id}/status`, { status, plan });
      setMsg(`${lead.name} → ${label(status)}`);
      leads.reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "move refused");
    }
  }

  const p = leads.data?.pipeline;

  return (
    <>
      <LoadError what="leads" error={leads.error} retry={leads.reload} />
      <div className="nx-grid" data-cols="4">
        <Kpi label="Leads" value={p?.total ?? "…"} />
        <Kpi label="Dots" value={p?.dots ?? "…"} foot="net score of the stage you reached" />
        <Kpi label="Sold" value={p?.sold ?? "…"} />
        <Kpi label="Conversion" value={`${p?.conversionPct ?? 0}%`} />
      </div>

      <div className="nx-card">
        <header>
          <h2>Stage board</h2>
          <span className="nx-sub">a lead never skips a stage</span>
        </header>
        <div className="nx-stages">
          {GREEN_PATH.map((s) => (
            <div className="nx-stage" key={s}>
              <span className="nx-role">{label(s)}</span>
              <b>{p?.byStatus[s] ?? 0}</b>
              <span className="nx-sub">{DOT[s] > 0 ? `+${DOT[s]}` : DOT[s]} dot</span>
            </div>
          ))}
        </div>
        <div className="nx-stages" style={{ marginTop: 10 }}>
          {LEAD_STATUSES.filter((s) => !GREEN_PATH.includes(s)).map((s) => (
            <div className="nx-stage" key={s} style={{ borderStyle: "dashed" }}>
              <span className="nx-role">{label(s)}</span>
              <b>{p?.byStatus[s] ?? 0}</b>
              <span className="nx-sub">{DOT[s]} dot</span>
            </div>
          ))}
        </div>
      </div>

      <div className="nx-card">
        <header>
          <h2>Filter</h2>
          <span className="nx-sub">both filters are server-side query params</span>
        </header>
        <div className="nx-form">
          <label className="nx-field">
            day
            <input className="nx-input" type="date" value={day} onChange={(e) => setDay(e.target.value)} />
          </label>
          <label className="nx-field">
            owner
            <select className="nx-select" value={ownerId} onChange={(e) => setOwnerId(e.target.value)}>
              <option value="">everyone</option>
              {(people.data?.people ?? []).map((per) => (
                <option key={per.id} value={per.id}>
                  {per.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="nx-actions">
          <button
            className="nx-btn"
            data-variant="ghost"
            onClick={() => {
              setDay("");
              setOwnerId("");
            }}
          >
            clear
          </button>
        </div>
      </div>

      <div className="nx-card">
        <header>
          <h2>New lead</h2>
          <span className="nx-sub">{canCreate ? "the owner defaults to you" : "your role cannot log leads"}</span>
        </header>
        {canCreate ? (
          <>
            <div className="nx-form">
              <label className="nx-field">
                name
                <input className="nx-input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              </label>
              <label className="nx-field">
                company
                <input className="nx-input" value={form.company} onChange={(e) => setForm({ ...form, company: e.target.value })} />
              </label>
              <label className="nx-field">
                phone
                <input className="nx-input" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
              </label>
              <label className="nx-field">
                owner
                <select className="nx-select" value={form.ownerId} onChange={(e) => setForm({ ...form, ownerId: e.target.value })}>
                  <option value="">me</option>
                  {(people.data?.people ?? []).map((per) => (
                    <option key={per.id} value={per.id}>
                      {per.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="nx-actions">
              <button className="nx-btn" disabled={busy || form.name.trim().length < 1} onClick={add}>
                {busy ? "logging…" : "log lead"}
              </button>
            </div>
          </>
        ) : (
          <div className="nx-empty">only a manager, hr or the president can add leads to the pool</div>
        )}
        {err ? (
          <div className="nx-err" style={{ marginTop: 10 }}>
            {err}
          </div>
        ) : null}
        {msg ? (
          <div className="nx-sub" style={{ marginTop: 10, color: "var(--nx-accent)" }}>
            {msg}
          </div>
        ) : null}
      </div>

      <div className="nx-card">
        <header>
          <h2>Pipeline</h2>
          <span className="nx-sub">{leads.data?.leads.length ?? 0} shown</span>
        </header>
        {leads.loading && !leads.data ? (
          <Loading what="the pipeline" />
        ) : (
          <table className="nx-table">
            <thead>
              <tr>
                <th>lead</th>
                <th>owner</th>
                <th>stage</th>
                <th>plan</th>
                <th>day</th>
                <th>move to</th>
              </tr>
            </thead>
            <tbody>
              {(leads.data?.leads ?? []).map((l) => {
                const options = nextStatuses(l.status as LeadStatus);
                const plan = plans[l.id] ?? (l.plan === "6m" ? "6m" : "1m");
                return (
                  <tr key={l.id}>
                    <td>
                      {l.name}
                      {l.company ? <span className="nx-sub"> · {l.company}</span> : null}
                    </td>
                    <td>{names.get(l.ownerId) ?? `#${l.ownerId}`}</td>
                    <td>{label(l.status)}</td>
                    <td>
                      {options.includes("sold") ? (
                        <select className="nx-select" value={plan} onChange={(e) => setPlans({ ...plans, [l.id]: e.target.value as SalePlan })}>
                          {SALE_PLANS.map((sp) => (
                            <option key={sp} value={sp}>
                              {sp}
                            </option>
                          ))}
                        </select>
                      ) : (
                        (l.plan ?? "—")
                      )}
                    </td>
                    <td>{l.day}</td>
                    <td>
                      {options.length ? (
                        <select
                          className="nx-select"
                          value=""
                          onChange={(e) => {
                            const next = e.target.value;
                            if (next) void move(l, next, next === "sold" ? plan : undefined);
                          }}
                        >
                          <option value="">move…</option>
                          {options.map((s) => (
                            <option key={s} value={s}>
                              {label(s)}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="nx-sub">closed</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {!leads.loading && !leads.data?.leads.length ? <div className="nx-empty">no leads for this filter</div> : null}
      </div>
    </>
  );
}

// ── tasks ───────────────────────────────────────────────────────────────────

function TasksView({ me }: { me: Me | null }) {
  const [status, setStatus] = useState("");
  const query = status ? `/api/nexta/tasks?status=${status}` : "/api/nexta/tasks";
  const tasks = useApi<{ tasks: Task[]; open: number }>(query);
  const people = useApi<{ people: Person[] }>("/api/nexta/people");
  const [form, setForm] = useState({ title: "", brief: "", kind: "custom", target: "1", assigneeId: "", dueDay: "" });
  const [drafts, setDrafts] = useState<Record<number, number>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const myId = me?.person?.id ?? null;
  const names = useMemo(() => new Map((people.data?.people ?? []).map((p) => [p.id, p.name])), [people.data]);
  const canAssign = me ? can(me.role, "task:assign") : false;

  async function create() {
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      await send("/api/nexta/tasks", {
        title: form.title,
        brief: form.brief || undefined,
        kind: form.kind,
        target: Number(form.target) || 1,
        assigneeId: form.assigneeId ? Number(form.assigneeId) : undefined,
        dueDay: form.dueDay || undefined,
      });
      setForm({ title: "", brief: "", kind: "custom", target: "1", assigneeId: "", dueDay: "" });
      setMsg("task created");
      tasks.reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "could not create the task");
    } finally {
      setBusy(false);
    }
  }

  async function move(task: Task, next: TaskStatus, done?: number) {
    setErr(null);
    setMsg(null);
    try {
      await send(`/api/nexta/tasks/${task.id}/move`, done === undefined ? { status: next } : { status: next, done });
      setMsg(`${task.title} → ${label(next)}`);
      tasks.reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "move refused");
    }
  }

  function actorKindFor(task: Task): "assignee" | "reviewer" | "system" {
    if (myId && task.reviewerId === myId) return "reviewer";
    if (myId && task.assigneeId === myId) return "assignee";
    return "system";
  }

  return (
    <>
      <LoadError what="tasks" error={tasks.error} retry={tasks.reload} />
      <div className="nx-grid" data-cols="3">
        <Kpi label="Open" value={tasks.data?.open ?? "…"} foot="everything not approved or rejected" />
        <Kpi label="Shown" value={tasks.data?.tasks.length ?? "…"} foot={status ? `filtered: ${label(status)}` : "every status"} />
        <Kpi
          label="Waiting on me"
          value={
            (tasks.data?.tasks ?? []).filter(
              (t) =>
                (t.reviewerId === myId && t.status === "submitted") || (t.assigneeId === myId && ["claimed", "in_progress", "rejected"].includes(t.status)),
            ).length || 0
          }
          foot="review or work items assigned to you"
        />
      </div>

      <div className="nx-card">
        <header>
          <h2>{canAssign ? "Assign a task" : "New task"}</h2>
          <span className="nx-sub">{canAssign ? "you become the reviewer" : "your role cannot assign tasks"}</span>
        </header>
        {canAssign ? (
          <>
            <div className="nx-form">
              <label className="nx-field">
                title
                <input className="nx-input" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="30 cold DMs to dental clinics" />
              </label>
              <label className="nx-field">
                kind
                <select className="nx-select" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>
                  {TASK_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {label(k)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="nx-field">
                target
                <input className="nx-input" type="number" min={1} value={form.target} onChange={(e) => setForm({ ...form, target: e.target.value })} />
              </label>
              <label className="nx-field">
                assignee (optional)
                <select className="nx-select" value={form.assigneeId} onChange={(e) => setForm({ ...form, assigneeId: e.target.value })}>
                  <option value="">open pool</option>
                  {(people.data?.people ?? []).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="nx-field">
                due day
                <input className="nx-input" type="date" value={form.dueDay} onChange={(e) => setForm({ ...form, dueDay: e.target.value })} />
              </label>
              <label className="nx-field">
                brief
                <input className="nx-input" value={form.brief} onChange={(e) => setForm({ ...form, brief: e.target.value })} placeholder="context, links, what done looks like" />
              </label>
            </div>
            <div className="nx-actions">
              <button className="nx-btn" disabled={busy || form.title.trim().length < 2} onClick={create}>
                {busy ? "creating…" : "create task"}
              </button>
            </div>
          </>
        ) : (
          <div className="nx-empty">claim an open task below, or wait for a reviewer to assign one</div>
        )}
        {err ? (
          <div className="nx-err" style={{ marginTop: 10 }}>
            {err}
          </div>
        ) : null}
        {msg ? (
          <div className="nx-sub" style={{ marginTop: 10, color: "var(--nx-accent)" }}>
            {msg}
          </div>
        ) : null}
      </div>

      <div className="nx-card">
        <header>
          <h2>Board</h2>
          <span className="nx-sub">moves are checked in @ayzen/nexta-core on the server</span>
        </header>
        <div className="nx-form" style={{ marginBottom: 12 }}>
          <label className="nx-field">
            status
            <select className="nx-select" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">every status</option>
              {TASK_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {label(s)}
                </option>
              ))}
            </select>
          </label>
        </div>
        {tasks.loading && !tasks.data ? (
          <Loading what="the task board" />
        ) : (
          <table className="nx-table">
            <thead>
              <tr>
                <th>task</th>
                <th>kind</th>
                <th>status</th>
                <th>progress</th>
                <th>assignee</th>
                <th>due</th>
                <th>action</th>
              </tr>
            </thead>
            <tbody>
              {(tasks.data?.tasks ?? []).map((t) => {
                const kind = actorKindFor(t);
                const allowed = TASK_STATUSES.filter((s) => canTaskTransition(t.status as TaskStatus, s, kind));
                const draft = drafts[t.id] ?? t.done;
                const editable = kind === "assignee" && ["claimed", "in_progress"].includes(t.status);
                return (
                  <tr key={t.id}>
                    <td>
                      {t.title}
                      {t.brief ? <span className="nx-sub"> · {t.brief}</span> : null}
                    </td>
                    <td>{label(t.kind)}</td>
                    <td>{label(t.status)}</td>
                    <td style={{ minWidth: 130 }}>
                      <div className="nx-bar" style={{ marginBottom: 4 }}>
                        <i style={{ width: `${Math.round((t.done / Math.max(1, t.target)) * 100)}%` }} />
                      </div>
                      <span className="nx-sub">
                        {t.done}/{t.target}
                      </span>
                    </td>
                    <td>{t.assigneeId ? (names.get(t.assigneeId) ?? `#${t.assigneeId}`) : "pool"}</td>
                    <td>{t.dueDay ?? "—"}</td>
                    <td>
                      {allowed.length ? (
                        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                          {editable ? (
                            <input
                              className="nx-input"
                              type="number"
                              min={0}
                              max={t.target}
                              style={{ width: 64 }}
                              value={draft}
                              onChange={(e) => setDrafts({ ...drafts, [t.id]: Number(e.target.value) })}
                            />
                          ) : null}
                          {allowed.map((s) => (
                            <button key={s} className="nx-btn" data-variant={s === "rejected" ? "danger" : "ghost"} onClick={() => void move(t, s, editable ? draft : undefined)}>
                              {label(s)}
                            </button>
                          ))}
                        </div>
                      ) : (
                        <span className="nx-sub">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {!tasks.loading && !tasks.data?.tasks.length ? <div className="nx-empty">no tasks for this filter</div> : null}
      </div>
    </>
  );
}

// ── proof of work ───────────────────────────────────────────────────────────

function PowView({ me }: { me: Me | null }) {
  const [day, setDay] = useState(dhakaDay());
  const [personId, setPersonId] = useState("");
  const query = useMemo(() => {
    const q = new URLSearchParams({ day });
    if (personId) q.set("personId", personId);
    return `/api/nexta/pow?${q.toString()}`;
  }, [day, personId]);
  const pow = useApi<{ day: string; logs: PowLog[]; progress: PowProgress[] }>(query);
  const people = useApi<{ people: Person[] }>("/api/nexta/people");
  const [form, setForm] = useState({ personId: "", kind: "", units: "1", note: "", link: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [reviewErr, setReviewErr] = useState<string | null>(null);

  const names = useMemo(() => new Map((people.data?.people ?? []).map((p) => [p.id, p.name])), [people.data]);
  const kinds = useMemo(() => {
    const selected = (people.data?.people ?? []).find((p) => String(p.id) === form.personId);
    if (selected) return allowedKinds(selected.role);
    const mine = me?.person ?? null;
    return mine ? allowedKinds(mine.role) : [];
  }, [people.data, form.personId, me]);

  useEffect(() => {
    if (kinds.length && !kinds.includes(form.kind as never)) setForm((f) => ({ ...f, kind: kinds[0] as string }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kinds.join(",")]);

  async function log() {
    setBusy(true);
    setErr(null);
    setMsg(null);
    const target = form.personId || String(me?.person?.id ?? "");
    if (!target) {
      setErr("no person record on your account yet");
      setBusy(false);
      return;
    }
    try {
      await send("/api/nexta/pow", {
        personId: Number(target),
        kind: form.kind,
        units: Number(form.units) || 1,
        note: form.note || undefined,
        link: form.link || undefined,
        day,
      });
      setForm({ ...form, note: "", link: "", units: "1" });
      setMsg("logged — it counts toward the expectation once a reviewer accepts it");
      pow.reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "could not log");
    } finally {
      setBusy(false);
    }
  }

  async function review(log: PowLog, decision: "reviewed" | "rejected") {
    setReviewErr(null);
    try {
      await send(`/api/nexta/pow/${log.id}/review`, { decision });
      pow.reload();
    } catch (e) {
      setReviewErr(e instanceof Error ? e.message : "review refused");
    }
  }

  return (
    <>
      <LoadError what="proof of work" error={pow.error} retry={pow.reload} />
      <LoadError what="people" error={people.error} retry={people.reload} />
      <div className="nx-grid" data-cols="3">
        <Kpi label="Day" value={pow.data?.day ?? day} foot="Dhaka business day" />
        <Kpi label="Logs" value={pow.data?.logs.length ?? "…"} />
        <Kpi label="Awaiting review" value={(pow.data?.logs ?? []).filter((l) => l.status === "logged").length || 0} foot="logged, not yet accepted" />
      </div>

      <div className="nx-card">
        <header>
          <h2>Log work</h2>
          <span className="nx-sub">the server checks the kind against the person's role</span>
        </header>
        <div className="nx-form">
          <label className="nx-field">
            day
            <input className="nx-input" type="date" value={day} onChange={(e) => setDay(e.target.value)} />
          </label>
          <label className="nx-field">
            person
            <select className="nx-select" value={form.personId} onChange={(e) => setForm({ ...form, personId: e.target.value })}>
              <option value="">{me?.person ? `me (${me.person.name})` : "pick a person"}</option>
              {(people.data?.people ?? []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} · {label(p.role)}
                </option>
              ))}
            </select>
          </label>
          <label className="nx-field">
            kind
            <select className="nx-select" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>
              {kinds.length ? (
                kinds.map((k) => (
                  <option key={k} value={k}>
                    {label(k)}
                  </option>
                ))
              ) : (
                <option value="">no kinds for this role</option>
              )}
            </select>
          </label>
          <label className="nx-field">
            units
            <input className="nx-input" type="number" min={1} max={50} value={form.units} onChange={(e) => setForm({ ...form, units: e.target.value })} />
          </label>
          <label className="nx-field">
            note
            <input className="nx-input" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="what you did" />
          </label>
          <label className="nx-field">
            link
            <input className="nx-input" value={form.link} onChange={(e) => setForm({ ...form, link: e.target.value })} placeholder="https://…" />
          </label>
        </div>
        <div className="nx-actions">
          <button className="nx-btn" disabled={busy || !form.kind} onClick={log}>
            {busy ? "logging…" : "log"}
          </button>
        </div>
        {err ? (
          <div className="nx-err" style={{ marginTop: 10 }}>
            {err}
          </div>
        ) : null}
        {msg ? (
          <div className="nx-sub" style={{ marginTop: 10, color: "var(--nx-accent)" }}>
            {msg}
          </div>
        ) : null}
      </div>

      <div className="nx-grid" data-cols="2">
        {(pow.data?.progress ?? []).map((pr) => (
          <div className="nx-card" key={pr.person.id}>
            <header>
              <h2>{pr.person.name}</h2>
              <span className="nx-role">{label(pr.person.role)}</span>
            </header>
            {pr.items.length === 0 ? (
              <div className="nx-empty">no daily expectation for this role</div>
            ) : (
              <table className="nx-table">
                <tbody>
                  {pr.items.map((it) => (
                    <tr key={it.kind}>
                      <td>{label(it.kind)}</td>
                      <td style={{ width: "40%" }}>
                        <div className="nx-bar" data-tone={it.ok ? undefined : "warn"}>
                          <i style={{ width: `${Math.min(100, Math.round((it.actual / Math.max(1, it.expected)) * 100))}%` }} />
                        </div>
                      </td>
                      <td>
                        {it.actual}/{it.expected}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        ))}
        {pow.data && pow.data.progress.length === 0 ? <div className="nx-card nx-empty">no one with a daily expectation in this workspace yet</div> : null}
      </div>

      <div className="nx-card">
        <header>
          <h2>Entries</h2>
          <span className="nx-sub">{pow.data?.logs.length ?? 0} on {pow.data?.day ?? day}</span>
        </header>
        {reviewErr ? (
          <div className="nx-err" style={{ marginBottom: 10 }}>
            {reviewErr}
          </div>
        ) : null}
        {pow.loading && !pow.data ? (
          <Loading what="the log" />
        ) : (
          <table className="nx-table">
            <thead>
              <tr>
                <th>person</th>
                <th>kind</th>
                <th>units</th>
                <th>note</th>
                <th>status</th>
                <th>review</th>
              </tr>
            </thead>
            <tbody>
              {(pow.data?.logs ?? []).map((l) => (
                <tr key={l.id}>
                  <td>{names.get(l.personId) ?? `#${l.personId}`}</td>
                  <td>{label(l.kind)}</td>
                  <td>{l.units}</td>
                  <td>
                    {l.note ?? "—"}
                    {l.link ? (
                      <>
                        {" · "}
                        <a href={l.link} target="_blank" rel="noreferrer">
                          link
                        </a>
                      </>
                    ) : null}
                  </td>
                  <td>{l.status}</td>
                  <td>
                    {l.status === "logged" && l.personId !== me?.person?.id ? (
                      <div style={{ display: "flex", gap: 6 }}>
                        <button className="nx-btn" data-variant="ghost" onClick={() => void review(l, "reviewed")}>
                          accept
                        </button>
                        <button className="nx-btn" data-variant="danger" onClick={() => void review(l, "rejected")}>
                          reject
                        </button>
                      </div>
                    ) : (
                      <span className="nx-sub">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {!pow.loading && !pow.data?.logs.length ? <div className="nx-empty">nothing logged on this day</div> : null}
      </div>
    </>
  );
}

// ── approvals ───────────────────────────────────────────────────────────────

function ApprovalsView({ me }: { me: Me | null }) {
  const { data, error, loading, reload } = useApi<{ approvals: Approval[]; pending: number }>("/api/nexta/approvals");
  const people = useApi<{ people: Person[] }>("/api/nexta/people");
  const [form, setForm] = useState({ kind: "custom", title: "", summary: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const names = useMemo(() => new Map((people.data?.people ?? []).map((p) => [p.id, p.name])), [people.data]);
  const canRaise = me ? can(me.role, "approval:create") : false;
  const myRole = me?.role;

  async function create() {
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      await send("/api/nexta/approvals", { kind: form.kind as ApprovalKind, title: form.title, summary: form.summary || undefined });
      setForm({ kind: form.kind, title: "", summary: "" });
      setMsg("request raised");
      reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "could not raise the request");
    } finally {
      setBusy(false);
    }
  }

  async function decide(a: Approval, decision: "approved" | "rejected") {
    setErr(null);
    setMsg(null);
    try {
      await send(`/api/nexta/approvals/${a.id}/decide`, { decision });
      setMsg(`${a.title} ${decision}`);
      reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "decision refused");
    }
  }

  return (
    <>
      <LoadError what="approvals" error={error} retry={reload} />
      <div className="nx-grid" data-cols="3">
        <Kpi label="Pending" value={data?.pending ?? "…"} />
        <Kpi label="Total" value={data?.approvals.length ?? "…"} />
        <Kpi label="Your role" value={myRole ? label(myRole) : "—"} foot="a step is decided by the role named on it" />
      </div>

      <div className="nx-card">
        <header>
          <h2>Raise a request</h2>
          <span className="nx-sub">{canRaise ? "the chain is fixed per kind" : "your role cannot raise requests"}</span>
        </header>
        {canRaise ? (
          <>
            <div className="nx-form">
              <label className="nx-field">
                kind
                <select className="nx-select" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>
                  {APPROVAL_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {label(k)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="nx-field">
                title
                <input className="nx-input" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Q1 dental campaign spend" />
              </label>
              <label className="nx-field">
                summary
                <input className="nx-input" value={form.summary} onChange={(e) => setForm({ ...form, summary: e.target.value })} />
              </label>
            </div>
            <div className="nx-actions">
              <button className="nx-btn" disabled={busy || form.title.trim().length < 3} onClick={create}>
                {busy ? "raising…" : "raise"}
              </button>
            </div>
          </>
        ) : (
          <div className="nx-empty">cmo, cfo, cro, cm, hr and co-president raise requests</div>
        )}
        {err ? (
          <div className="nx-err" style={{ marginTop: 10 }}>
            {err}
          </div>
        ) : null}
        {msg ? (
          <div className="nx-sub" style={{ marginTop: 10, color: "var(--nx-accent)" }}>
            {msg}
          </div>
        ) : null}
      </div>

      <div className="nx-card">
        <header>
          <h2>Chains</h2>
          <span className="nx-sub">ordered steps, one signature each</span>
        </header>
        {loading && !data ? (
          <Loading what="approvals" />
        ) : !data?.approvals.length ? (
          <div className="nx-empty">nothing has been raised yet</div>
        ) : (
          data.approvals.map((a) => {
            const currentRole = a.chain[a.currentStep - 1];
            const mineToDecide = a.status === "pending" && currentRole === myRole && String(a.requesterId) !== String(me?.person?.id ?? "");
            return (
              <div key={a.id} className="nx-approval" style={{ marginBottom: 10 }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                  <strong style={{ fontSize: 13 }}>{a.title}</strong>
                  <span className="nx-chip" data-tone={a.status === "approved" ? "ok" : a.status === "rejected" ? "warn" : undefined}>
                    {a.status} · step {a.currentStep}/{a.chain.length}
                  </span>
                </div>
                <div className="nx-sub">
                  {label(a.kind)} · raised by {names.get(a.requesterId) ?? `#${a.requesterId}`}
                  {a.summary ? ` · ${a.summary}` : ""}
                </div>
                <div className="nx-chain">
                  {a.chain.map((step, i) => (
                    <span key={step + i} data-state={a.status === "approved" || i + 1 < a.currentStep ? "done" : i + 1 === a.currentStep ? "now" : undefined}>
                      {i > 0 ? " → " : ""}
                      {label(step)}
                    </span>
                  ))}
                </div>
                {mineToDecide ? (
                  <div style={{ display: "flex", gap: 6 }}>
                    <button className="nx-btn" onClick={() => void decide(a, "approved")}>
                      approve
                    </button>
                    <button className="nx-btn" data-variant="danger" onClick={() => void decide(a, "rejected")}>
                      reject
                    </button>
                  </div>
                ) : a.status === "pending" ? (
                  <div className="nx-sub">waiting on {currentRole ? label(currentRole) : "—"}</div>
                ) : null}
              </div>
            );
          })
        )}
      </div>
    </>
  );
}

// ── salary ──────────────────────────────────────────────────────────────────

function SalaryView({ me }: { me: Me | null }) {
  const [month, setMonth] = useState(dhakaMonth());
  const { data, error, loading, reload } = useApi<{ month: string; rows: SalaryRow[]; rules: Array<{ role: string; month: string; targetPoints: number; pointValue: number; baseAmount: number }> }>(
    `/api/nexta/salary?month=${month}`,
  );
  const [form, setForm] = useState({ role: "intern", targetPoints: "36", pointValue: "100", baseAmount: "4000" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const canPrepare = me ? can(me.role, "salary:prepare") : false;
  const total = (data?.rows ?? []).reduce((a, r) => a + r.salary.total, 0);
  const met = (data?.rows ?? []).filter((r) => r.salary.requirementMet).length;

  async function saveRule() {
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      await send("/api/nexta/salary/rules", {
        role: form.role,
        month,
        targetPoints: Number(form.targetPoints),
        pointValue: Number(form.pointValue),
        baseAmount: Number(form.baseAmount),
      });
      setMsg(`rule saved for ${label(form.role)} · ${month}`);
      reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "could not save the rule");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <LoadError what="salary" error={error} retry={reload} />
      <div className="nx-grid" data-cols="3">
        <Kpi label="Payroll" value={bdt(total)} foot={month} />
        <Kpi label="Met target" value={`${met}/${data?.rows.length ?? 0}`} foot="base pay releases only at target" />
        <Kpi label="Interns" value={data?.rows.length ?? "…"} foot="only intern roles are on the sheet" />
      </div>

      <div className="nx-card">
        <header>
          <h2>Month</h2>
          <span className="nx-sub">Asia/Dhaka calendar month</span>
        </header>
        <div className="nx-form">
          <label className="nx-field">
            month
            <input className="nx-input" type="month" value={month} onChange={(e) => setMonth(e.target.value || dhakaMonth())} />
          </label>
        </div>
      </div>

      <div className="nx-card">
        <header>
          <h2>Sheet</h2>
          <span className="nx-sub">{data?.month ?? month}</span>
        </header>
        {loading && !data ? (
          <Loading what="the salary sheet" />
        ) : !data?.rows.length ? (
          <div className="nx-empty">no interns to pay yet</div>
        ) : (
          <table className="nx-table">
            <thead>
              <tr>
                <th>person</th>
                <th>role</th>
                <th>points</th>
                <th>progress</th>
                <th>base</th>
                <th>points pay</th>
                <th>total</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={r.person.id}>
                  <td>{r.person.name}</td>
                  <td>{label(r.person.role)}</td>
                  <td>
                    {r.salary.points}/{r.salary.targetPoints}
                  </td>
                  <td style={{ width: "22%" }}>
                    <div className="nx-bar" data-tone={r.salary.requirementMet ? undefined : "warn"}>
                      <i style={{ width: `${r.salary.progressPct}%` }} />
                    </div>
                  </td>
                  <td>{r.salary.requirementMet ? bdt(r.salary.base) : <span className="nx-sub">held</span>}</td>
                  <td>{bdt(r.salary.pointsPay)}</td>
                  <td>
                    <strong>{bdt(r.salary.total)}</strong>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="nx-card">
        <header>
          <h2>Rule</h2>
          <span className="nx-sub">{canPrepare ? "you may set the rule for this month" : "only hr prepares salary rules"}</span>
        </header>
        {canPrepare ? (
          <>
            <div className="nx-form">
              <label className="nx-field">
                role
                <select className="nx-select" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
                  {["intern", "it_intern"].map((r) => (
                    <option key={r} value={r}>
                      {label(r)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="nx-field">
                target points
                <input className="nx-input" type="number" min={1} value={form.targetPoints} onChange={(e) => setForm({ ...form, targetPoints: e.target.value })} />
              </label>
              <label className="nx-field">
                point value (৳)
                <input className="nx-input" type="number" min={0} value={form.pointValue} onChange={(e) => setForm({ ...form, pointValue: e.target.value })} />
              </label>
              <label className="nx-field">
                base (৳)
                <input className="nx-input" type="number" min={0} value={form.baseAmount} onChange={(e) => setForm({ ...form, baseAmount: e.target.value })} />
              </label>
            </div>
            <div className="nx-actions">
              <button className="nx-btn" disabled={busy} onClick={saveRule}>
                {busy ? "saving…" : `save for ${month}`}
              </button>
            </div>
          </>
        ) : (
          <div className="nx-empty">ask hr to set the rule</div>
        )}
        {err ? (
          <div className="nx-err" style={{ marginTop: 10 }}>
            {err}
          </div>
        ) : null}
        {msg ? (
          <div className="nx-sub" style={{ marginTop: 10, color: "var(--nx-accent)" }}>
            {msg}
          </div>
        ) : null}
      </div>
    </>
  );
}

// ── reports ─────────────────────────────────────────────────────────────────

function ReportsView() {
  const leads = useApi<{ leads: Lead[]; pipeline: Pipeline }>("/api/nexta/leads");
  const tasks = useApi<{ tasks: Task[]; open: number }>("/api/nexta/tasks");
  const pow = useApi<{ day: string; logs: PowLog[]; progress: PowProgress[] }>(`/api/nexta/pow?day=${dhakaDay()}`);
  const salary = useApi<{ month: string; rows: SalaryRow[] }>(`/api/nexta/salary?month=${dhakaMonth()}`);
  const people = useApi<{ people: Person[] }>("/api/nexta/people");

  const byOwner = useMemo(() => {
    const rows = new Map<number, { leads: number; sold: number; dots: number; red: number }>();
    for (const l of leads.data?.leads ?? []) {
      const cur = rows.get(l.ownerId) ?? { leads: 0, sold: 0, dots: 0, red: 0 };
      cur.leads += 1;
      if (l.status === "sold") cur.sold += 1;
      if (!GREEN_PATH.includes(l.status as LeadStatus)) cur.red += 1;
      cur.dots += (DOT[l.status as LeadStatus] ?? 0) + (l.status === "sold" && l.plan === "6m" ? 2 : 0);
      rows.set(l.ownerId, cur);
    }
    return [...rows.entries()].sort((a, b) => b[1].dots - a[1].dots);
  }, [leads.data]);

  const taskCounts = useMemo(() => {
    const out: Record<string, number> = {};
    for (const t of tasks.data?.tasks ?? []) out[t.status] = (out[t.status] ?? 0) + 1;
    return out;
  }, [tasks.data]);

  const names = useMemo(() => new Map((people.data?.people ?? []).map((p) => [p.id, p.name])), [people.data]);
  const payroll = (salary.data?.rows ?? []).reduce((a, r) => a + r.salary.total, 0);
  const approved = taskCounts.approved ?? 0;
  const totalTasks = tasks.data?.tasks.length ?? 0;

  return (
    <>
      <LoadError what="reports" error={leads.error ?? tasks.error ?? pow.error ?? salary.error} retry={() => {
        leads.reload();
        tasks.reload();
        pow.reload();
        salary.reload();
      }} />
      <div className="nx-sub">
        assembled from the live endpoints this module already has (/leads, /tasks, /pow, /salary, /people) — there is no dedicated reports endpoint yet, so
        nothing on this page is cached or seeded.
      </div>

      <div className="nx-grid" data-cols="4">
        <Kpi label="Leads" value={leads.data?.pipeline.total ?? "…"} foot={`${leads.data?.pipeline.dots ?? 0} dots net`} />
        <Kpi label="Approved tasks" value={`${approved}/${totalTasks}`} foot={totalTasks ? `${Math.round((approved / totalTasks) * 100)}% of tasks` : "no tasks yet"} />
        <Kpi label="Pow entries today" value={pow.data?.logs.length ?? "…"} foot={pow.data?.day ?? dhakaDay()} />
        <Kpi label="Payroll this month" value={bdt(payroll)} foot={salary.data?.month ?? dhakaMonth()} />
      </div>

      <div className="nx-grid" data-cols="2">
        <div className="nx-card">
          <header>
            <h2>By owner</h2>
            <span className="nx-sub">leads, sales, net dots, red stages</span>
          </header>
          {leads.loading && !leads.data ? (
            <Loading what="the lead rollup" />
          ) : byOwner.length === 0 ? (
            <div className="nx-empty">no leads logged yet</div>
          ) : (
            <table className="nx-table">
              <thead>
                <tr>
                  <th>owner</th>
                  <th>leads</th>
                  <th>sold</th>
                  <th>red</th>
                  <th>dots</th>
                </tr>
              </thead>
              <tbody>
                {byOwner.map(([id, r]) => (
                  <tr key={id}>
                    <td>{names.get(id) ?? `#${id}`}</td>
                    <td>{r.leads}</td>
                    <td>{r.sold}</td>
                    <td>{r.red}</td>
                    <td>{r.dots}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="nx-card">
          <header>
            <h2>Tasks by status</h2>
            <span className="nx-sub">{totalTasks} total</span>
          </header>
          {tasks.loading && !tasks.data ? (
            <Loading what="tasks" />
          ) : totalTasks === 0 ? (
            <div className="nx-empty">no tasks yet</div>
          ) : (
            <table className="nx-table">
              <tbody>
                {TASK_STATUSES.map((s) => (
                  <tr key={s}>
                    <td>{label(s)}</td>
                    <td style={{ width: "45%" }}>
                      <div className="nx-bar" data-tone={s === "rejected" ? "warn" : undefined}>
                        <i style={{ width: `${Math.round(((taskCounts[s] ?? 0) / totalTasks) * 100)}%` }} />
                      </div>
                    </td>
                    <td>{taskCounts[s] ?? 0}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      <div className="nx-card">
        <header>
          <h2>Daily expectations</h2>
          <span className="nx-sub">{pow.data?.day ?? dhakaDay()}</span>
        </header>
        {pow.loading && !pow.data ? (
          <Loading what="proof of work" />
        ) : !pow.data?.progress.length ? (
          <div className="nx-empty">no one with a daily expectation yet</div>
        ) : (
          <table className="nx-table">
            <thead>
              <tr>
                <th>person</th>
                <th>role</th>
                <th>met</th>
                <th>items</th>
              </tr>
            </thead>
            <tbody>
              {pow.data.progress.map((p) => {
                const okCount = p.items.filter((i) => i.ok).length;
                return (
                  <tr key={p.person.id}>
                    <td>{p.person.name}</td>
                    <td>{label(p.person.role)}</td>
                    <td>{p.items.length ? `${okCount}/${p.items.length}` : "—"}</td>
                    <td>{p.items.map((i) => `${label(i.kind)} ${i.actual}/${i.expected}`).join(" · ") || "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}

// ── analytics ───────────────────────────────────────────────────────────────

function AnalyticsView() {
  const analytics = useApi<Analytics>("/api/nexta/analytics");
  const leads = useApi<{ leads: Lead[]; pipeline: Pipeline }>("/api/nexta/leads");
  const data = analytics.data;
  const days = data?.daily ?? [];
  const peak = Math.max(1, ...days.map((d) => d.leads));
  const p = leads.data?.pipeline;
  const redCount = leads.data ? (leads.data.leads.filter((l) => !GREEN_PATH.includes(l.status as LeadStatus)).length) : null;

  return (
    <>
      <LoadError what="analytics" error={analytics.error} retry={analytics.reload} />
      <LoadError what="the lead breakdown" error={leads.error} retry={leads.reload} />
      <div className="nx-grid" data-cols="4">
        <Kpi label="People" value={data?.people ?? "…"} />
        <Kpi label="Leads" value={data?.leads ?? "…"} />
        <Kpi label="Sold" value={data?.sold ?? "…"} foot={`${p?.conversionPct ?? 0}% conversion`} />
        <Kpi label="Dots" value={p?.dots ?? "…"} foot={redCount === null ? "—" : `${redCount} leads in a red stage`} />
      </div>

      <div className="nx-grid" data-cols="2">
        <div className="nx-card">
          <header>
            <h2>Last 14 days</h2>
            <span className="nx-sub">leads / sold</span>
          </header>
          {analytics.loading && !data ? (
            <Loading what="the daily rollup" />
          ) : days.length === 0 ? (
            <div className="nx-empty">nothing logged yet</div>
          ) : (
            <table className="nx-table">
              <thead>
                <tr>
                  <th>day</th>
                  <th>leads</th>
                  <th>sold</th>
                  <th>volume</th>
                </tr>
              </thead>
              <tbody>
                {days.map((d) => (
                  <tr key={d.day}>
                    <td>{d.day}</td>
                    <td>{d.leads}</td>
                    <td>{d.sold}</td>
                    <td style={{ width: "40%" }}>
                      <div className="nx-bar">
                        <i style={{ width: `${Math.round((d.leads / peak) * 100)}%` }} />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="nx-card">
          <header>
            <h2>Stage split</h2>
            <span className="nx-sub">{leads.data?.leads.length ?? 0} leads</span>
          </header>
          {leads.loading && !leads.data ? (
            <Loading what="the stage split" />
          ) : (
            <table className="nx-table">
              <tbody>
                {LEAD_STATUSES.map((s) => (
                  <tr key={s}>
                    <td>{label(s)}</td>
                    <td style={{ width: "45%" }}>
                      <div className="nx-bar" data-tone={GREEN_PATH.includes(s) ? undefined : "warn"}>
                        <i style={{ width: `${Math.round(((p?.byStatus[s] ?? 0) / Math.max(1, p?.total ?? 1)) * 100)}%` }} />
                      </div>
                    </td>
                    <td>{p?.byStatus[s] ?? 0}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </>
  );
}

// ── settings ────────────────────────────────────────────────────────────────

function SettingsView({ limits, role }: { limits: Me["limits"] | undefined; role: Role }) {
  const { data, error, loading, reload } = useApi<{ settings: Settings }>("/api/nexta/settings");
  const [form, setForm] = useState({
    defaultTargetPoints: String(limits?.defaultTargetPoints ?? 36),
    dailyMsgTarget: String(limits?.dailyMsgTarget ?? 30),
    maxInternsPerManager: String(limits?.maxInternsPerManager ?? 5),
    timezone: "Asia/Dhaka",
    powReviewRequired: false,
  });
  const [seeded, setSeeded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const canEdit = can(role, "settings:edit");

  useEffect(() => {
    const s = data?.settings;
    if (!s || seeded) return;
    setForm({
      defaultTargetPoints: String(s.defaultTargetPoints),
      dailyMsgTarget: String(s.dailyMsgTarget),
      maxInternsPerManager: String(s.maxInternsPerManager),
      timezone: s.timezone,
      powReviewRequired: Boolean(s.powReviewRequired),
    });
    setSeeded(true);
  }, [data, seeded]);

  async function save() {
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      await send(
        "/api/nexta/settings",
        {
          defaultTargetPoints: Number(form.defaultTargetPoints),
          dailyMsgTarget: Number(form.dailyMsgTarget),
          maxInternsPerManager: Number(form.maxInternsPerManager),
          timezone: form.timezone,
          powReviewRequired: form.powReviewRequired,
        },
        "PATCH",
      );
      setMsg("settings saved");
      reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "could not save");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <LoadError what="settings" error={error} retry={reload} />
      <div className="nx-card">
        <header>
          <h2>Workspace settings</h2>
          <span className="nx-sub">{loading && !data ? "loading…" : data?.settings ? "one row per workspace" : "no settings row yet"}</span>
        </header>
        <div className="nx-form">
          <label className="nx-field">
            default task points
            <input className="nx-input" type="number" min={1} value={form.defaultTargetPoints} disabled={!canEdit} onChange={(e) => setForm({ ...form, defaultTargetPoints: e.target.value })} />
          </label>
          <label className="nx-field">
            daily message target
            <input className="nx-input" type="number" min={1} value={form.dailyMsgTarget} disabled={!canEdit} onChange={(e) => setForm({ ...form, dailyMsgTarget: e.target.value })} />
          </label>
          <label className="nx-field">
            max interns per manager
            <input className="nx-input" type="number" min={1} value={form.maxInternsPerManager} disabled={!canEdit} onChange={(e) => setForm({ ...form, maxInternsPerManager: e.target.value })} />
          </label>
          <label className="nx-field">
            timezone
            <input className="nx-input" value={form.timezone} disabled={!canEdit} onChange={(e) => setForm({ ...form, timezone: e.target.value })} />
          </label>
        </div>
        <div className="nx-actions">
          <button className="nx-btn" disabled={!canEdit || busy} onClick={save}>
            {busy ? "saving…" : "save"}
          </button>
          {!canEdit ? <span className="nx-sub">only the ceo and president change these</span> : null}
        </div>
        {err ? (
          <div className="nx-err" style={{ marginTop: 10 }}>
            {err}
          </div>
        ) : null}
        {msg ? (
          <div className="nx-sub" style={{ marginTop: 10, color: "var(--nx-accent)" }}>
            {msg}
          </div>
        ) : null}
      </div>
    </>
  );
}
