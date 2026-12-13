import { useEffect, useMemo, useState } from "react";
import { PERM_IDS, can, dhakaDay } from "@ayzen/nexta-core";
import { label, useApi } from "./api";
import type { Approval, Lead, Me, Person, PowLog, PowProgress, Task, TreeNode } from "./page";

/**
 * The role views behind the second half of the Nexta sidebar: team, directory,
 * interns, workload, deadlines, inbox, profile, my leads, lead sources, proof of
 * work history, proof of work standards and the decision trail.
 *
 * Each one is a different cut of the module API the page already uses — no new
 * endpoint, no seeded rows, no placeholder screens. Where a view can only see
 * part of the data (an intern's own leads, a manager's own subtree) the filter
 * is the server's `ownerId` query or the payload's own manager links, and the
 * view says so in one line under the title. Nothing here writes anything except
 * marking a notification read, which is the same call the bell already makes.
 */

function Section({ title, sub, children, actions }: { title: string; sub?: string; children: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="nx-card">
      <header>
        <h2>{title}</h2>
        <span className="nx-sub">{sub}</span>
      </header>
      {children}
      {actions ? <div className="nx-actions">{actions}</div> : null}
    </div>
  );
}

function headcountNote(what: string, n: number): string {
  return `${n} ${what}`;
}

// ── team ────────────────────────────────────────────────────────────────────

type Flat = { node: TreeNode; depth: number; reports: number };

function flatten(nodes: TreeNode[], depth = 0, out: Flat[] = []): Flat[] {
  for (const node of nodes) {
    out.push({ node, depth, reports: node.children.length });
    flatten(node.children, depth + 1, out);
  }
  return out;
}

/**
 * My team: the hierarchy payload cut down to the signed-in person's own subtree.
 * When the account has no person row (a workspace owner who never got one) the
 * view says that instead of pretending an empty org is a team of zero.
 */
export function TeamView({ me }: { me: Me | null }) {
  const hierarchy = useApi<{ roots: TreeNode[]; depth: number; total: number }>("/api/nexta/hierarchy");
  const flat = useMemo(() => flatten(hierarchy.data?.roots ?? []), [hierarchy.data]);
  const mine = me?.person?.id ?? null;
  const root = useMemo(() => {
    if (!mine) return null;
    const hit = flat.find((f) => f.node.id === mine);
    if (!hit) return null;
    return flatten([hit.node]);
  }, [flat, mine]);
  const rows = root ?? flat;
  const scoped = Boolean(root);
  const pools = useMemo(() => {
    const acc: Record<string, number> = {};
    for (const r of rows) acc[r.node.pool ?? "unassigned"] = (acc[r.node.pool ?? "unassigned"] ?? 0) + 1;
    return acc;
  }, [rows]);

  return (
    <>
      <Section
        title={scoped ? "Your team" : "Whole org"}
        sub={
          hierarchy.loading && !hierarchy.data
            ? "loading manager links"
            : scoped
              ? `${rows.length} people under you · manager links from /api/nexta/hierarchy`
              : mine
                ? "you are not in the manager tree yet, so this is the whole org"
                : "this account has no person row, so this is the whole org"
        }
      >
        {hierarchy.error ? <div className="nx-err">could not load the tree: {hierarchy.error}</div> : null}
        {hierarchy.loading && !hierarchy.data ? (
          <div className="nx-load">loading team…</div>
        ) : rows.length === 0 ? (
          <div className="nx-empty">no people in the tree yet — add someone from People</div>
        ) : (
          <table className="nx-table">
            <thead>
              <tr>
                <th>person</th>
                <th>role</th>
                <th>pool</th>
                <th>status</th>
                <th>direct reports</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.node.id}>
                  <td style={{ paddingLeft: 8 + r.depth * 14 }}>
                    {r.depth ? <span className="nx-sub">↳ </span> : null}
                    {r.node.name}
                  </td>
                  <td>{label(r.node.role)}</td>
                  <td>{r.node.pool ?? "—"}</td>
                  <td>{label(r.node.status)}</td>
                  <td>{r.reports || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>

      <div className="nx-grid" data-cols="3">
        {Object.entries(pools).map(([pool, n]) => (
          <div className="nx-card" key={pool}>
            <h2>{label(pool)}</h2>
            <div className="nx-kpi">{n}</div>
            <div className="nx-sub">{headcountNote("people", n)}</div>
          </div>
        ))}
      </div>
    </>
  );
}

// ── directory ───────────────────────────────────────────────────────────────

/**
 * The contact directory: every person row with the fields People exposes, minus
 * the editing. Search is client-side over the 500-row payload the endpoint
 * returns, and a person with no email and no phone is flagged rather than shown
 * as reachable.
 */
export function DirectoryView() {
  const people = useApi<{ people: Person[]; count: number }>("/api/nexta/people");
  const [q, setQ] = useState("");
  const [role, setRole] = useState("");
  const rows = people.data?.people ?? [];
  const roles = useMemo(() => [...new Set(rows.map((p) => p.role))].sort(), [rows]);
  const byId = useMemo(() => new Map(rows.map((p) => [p.id, p])), [rows]);
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return rows.filter((p) => {
      if (role && p.role !== role) return false;
      if (!needle) return true;
      return [p.name, p.email ?? "", p.phone ?? "", p.pool ?? "", p.role].some((v) => v.toLowerCase().includes(needle));
    });
  }, [rows, q, role]);

  return (
    <Section
      title="Directory"
      sub={people.loading && !people.data ? "loading people" : `${shown.length} of ${rows.length} people · /api/nexta/people`}
      actions={
        <>
          <input className="nx-input" placeholder="search name, email, phone" value={q} onChange={(e) => setQ(e.target.value)} />
          <select className="nx-input" value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="">every role</option>
            {roles.map((r) => (
              <option key={r} value={r}>
                {label(r)}
              </option>
            ))}
          </select>
        </>
      }
    >
      {people.error ? <div className="nx-err">could not load people: {people.error}</div> : null}
      {people.loading && !people.data ? (
        <div className="nx-load">loading directory…</div>
      ) : shown.length === 0 ? (
        <div className="nx-empty">{rows.length ? "nobody matches that filter" : "no people yet"}</div>
      ) : (
        <table className="nx-table">
          <thead>
            <tr>
              <th>name</th>
              <th>role</th>
              <th>pool</th>
              <th>manager</th>
              <th>email</th>
              <th>phone</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((p) => (
              <tr key={p.id}>
                <td>{p.name}</td>
                <td>{label(p.role)}</td>
                <td>{p.pool ?? "—"}</td>
                <td>{p.managerId ? (byId.get(p.managerId)?.name ?? `#${p.managerId}`) : "—"}</td>
                <td>{p.email ?? <span className="nx-sub">missing</span>}</td>
                <td>{p.phone ?? <span className="nx-sub">missing</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Section>
  );
}

// ── interns ─────────────────────────────────────────────────────────────────

/**
 * The intern roster by manager, measured against the workspace's own cap
 * (me.limits.maxInternsPerManager, which is what the API refuses on). A manager
 * over the cap is a red row, not a silent one; the cap comes from the same
 * settings payload the settings page edits.
 */
export function InternsView({ me }: { me: Me | null }) {
  const people = useApi<{ people: Person[]; count: number }>("/api/nexta/people");
  const rows = people.data?.people ?? [];
  const cap = me?.limits.maxInternsPerManager ?? 0;
  const interns = rows.filter((p) => p.role === "intern" || p.role === "it_intern");
  const byId = new Map(rows.map((p) => [p.id, p]));
  const groups = useMemo(() => {
    const acc = new Map<number | null, Person[]>();
    for (const i of interns) {
      const key = i.managerId ?? null;
      acc.set(key, [...(acc.get(key) ?? []), i]);
    }
    return [...acc.entries()].sort((a, b) => b[1].length - a[1].length);
  }, [interns]);
  const unmanaged = groups.find(([k]) => k === null)?.[1] ?? [];

  return (
    <>
      <div className="nx-grid" data-cols="3">
        <div className="nx-card">
          <h2>Interns</h2>
          <div className="nx-kpi">{interns.length}</div>
          <div className="nx-sub">intern + it intern roles in /api/nexta/people</div>
        </div>
        <div className="nx-card">
          <h2>Cap</h2>
          <div className="nx-kpi">{cap || "—"}</div>
          <div className="nx-sub">interns per manager, from /api/nexta/me limits</div>
        </div>
        <div className="nx-card">
          <h2>Unassigned</h2>
          <div className="nx-kpi">{unmanaged.length}</div>
          <div className="nx-sub">no manager link, so no reviewer</div>
        </div>
      </div>

      <Section title="Interns per manager" sub={people.loading && !people.data ? "loading people" : "cap check from the settings payload, not a guess"}>
        {people.error ? <div className="nx-err">could not load people: {people.error}</div> : null}
        {people.loading && !people.data ? (
          <div className="nx-load">loading roster…</div>
        ) : groups.length === 0 ? (
          <div className="nx-empty">no interns yet</div>
        ) : (
          <table className="nx-table">
            <thead>
              <tr>
                <th>manager</th>
                <th>interns</th>
                <th>headroom</th>
                <th>names</th>
              </tr>
            </thead>
            <tbody>
              {groups.map(([managerId, list]) => {
                const over = cap > 0 && list.length > cap;
                return (
                  <tr key={managerId ?? "none"}>
                    <td>{managerId ? (byId.get(managerId)?.name ?? `#${managerId}`) : <span className="nx-down">no manager</span>}</td>
                    <td>
                      {list.length}
                      {over ? <span className="nx-chip" data-tone="warn"> over cap</span> : null}
                    </td>
                    <td>{cap > 0 ? Math.max(0, cap - list.length) : "—"}</td>
                    <td className="nx-sub">{list.map((i) => i.name).join(", ")}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Section>
    </>
  );
}

// ── workload ────────────────────────────────────────────────────────────────

/**
 * Where the work sits: tasks grouped by assignee with open/done/overdue counts.
 * Overdue is a dueDay strictly before today in Asia/Dhaka, and a task only
 * counts as done when its status says so — no estimated progress numbers.
 */
export function WorkloadView() {
  const tasks = useApi<{ tasks: Task[]; open: number }>("/api/nexta/tasks");
  const people = useApi<{ people: Person[] }>("/api/nexta/people");
  const today = dhakaDay();
  const list = tasks.data?.tasks ?? [];
  const rows = useMemo(() => {
    const acc = new Map<number | null, { open: number; done: number; late: number }>();
    for (const t of list) {
      const key = t.assigneeId ?? null;
      const cur = acc.get(key) ?? { open: 0, done: 0, late: 0 };
      const done = ["approved", "rejected"].includes(t.status);
      if (done) cur.done += 1;
      else cur.open += 1;
      if (!done && t.dueDay && t.dueDay < today) cur.late += 1;
      acc.set(key, cur);
    }
    return [...acc.entries()].sort((a, b) => b[1].open - a[1].open);
  }, [list, today]);
  const byId = new Map((people.data?.people ?? []).map((p) => [p.id, p]));

  return (
    <Section
      title="Workload by person"
      sub={tasks.loading && !tasks.data ? "loading tasks" : `${list.length} tasks · ${tasks.data?.open ?? 0} not closed`}
    >
      {tasks.error ? <div className="nx-err">could not load tasks: {tasks.error}</div> : null}
      {tasks.loading && !tasks.data ? (
        <div className="nx-load">loading workload…</div>
      ) : rows.length === 0 ? (
        <div className="nx-empty">no tasks assigned yet</div>
      ) : (
        <table className="nx-table">
          <thead>
            <tr>
              <th>person</th>
              <th>open</th>
              <th>closed</th>
              <th>overdue</th>
              <th>share</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([assignee, c]) => {
              const total = c.open + c.done;
              return (
                <tr key={assignee ?? "none"}>
                  <td>{assignee ? (byId.get(assignee)?.name ?? `#${assignee}`) : <span className="nx-sub">unassigned</span>}</td>
                  <td>{c.open}</td>
                  <td>{c.done}</td>
                  <td className={c.late ? "nx-down" : undefined}>{c.late || "—"}</td>
                  <td style={{ width: "40%" }}>
                    <div className="nx-bar">
                      <i style={{ width: `${Math.round((c.open / Math.max(1, list.length)) * 100)}%` }} />
                    </div>
                    <span className="nx-sub">{total ? `${Math.round((c.done / total) * 100)}% closed` : "—"}</span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </Section>
  );
}

// ── deadlines ───────────────────────────────────────────────────────────────

const BUCKETS = ["overdue", "today", "next 7 days", "later", "no due day"] as const;

function bucketOf(task: Task, today: string): (typeof BUCKETS)[number] {
  if (!task.dueDay) return "no due day";
  if (task.dueDay < today) return "overdue";
  if (task.dueDay === today) return "today";
  const day = new Date(`${today}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + 7);
  return task.dueDay <= day.toISOString().slice(0, 10) ? "next 7 days" : "later";
}

/**
 * The same task payload read as a schedule instead of a list of people: what is
 * late, what is due today, what lands this week. Closed tasks are left out
 * because a schedule of finished work is noise.
 */
export function DeadlinesView() {
  const tasks = useApi<{ tasks: Task[]; open: number }>("/api/nexta/tasks");
  const people = useApi<{ people: Person[] }>("/api/nexta/people");
  const today = dhakaDay();
  const byId = new Map((people.data?.people ?? []).map((p) => [p.id, p]));
  const grouped = useMemo(() => {
    const acc = new Map<string, Task[]>();
    for (const t of tasks.data?.tasks ?? []) {
      if (["approved", "rejected"].includes(t.status)) continue;
      const b = bucketOf(t, today);
      acc.set(b, [...(acc.get(b) ?? []), t]);
    }
    return acc;
  }, [tasks.data, today]);

  return (
    <>
      <div className="nx-grid" data-cols="4">
        {BUCKETS.slice(0, 4).map((b) => (
          <div className="nx-card" key={b}>
            <h2>{b}</h2>
            <div className="nx-kpi">{(grouped.get(b) ?? []).length}</div>
            <div className="nx-sub">{b === "overdue" ? "dueDay before today" : `dueDay · ${b}`}</div>
          </div>
        ))}
      </div>
      {tasks.error ? <div className="nx-err">could not load tasks: {tasks.error}</div> : null}
      {BUCKETS.map((b) => {
        const rows = grouped.get(b) ?? [];
        if (!rows.length) return null;
        return (
          <Section key={b} title={b} sub={`${rows.length} open task${rows.length === 1 ? "" : "s"}`}>
            <table className="nx-table">
              <thead>
                <tr>
                  <th>task</th>
                  <th>kind</th>
                  <th>assignee</th>
                  <th>status</th>
                  <th>due</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((t) => (
                  <tr key={t.id}>
                    <td>{t.title}</td>
                    <td>{label(t.kind)}</td>
                    <td>{t.assigneeId ? (byId.get(t.assigneeId)?.name ?? `#${t.assigneeId}`) : "—"}</td>
                    <td>{label(t.status)}</td>
                    <td className={b === "overdue" ? "nx-down" : undefined}>{t.dueDay ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Section>
        );
      })}
      {!tasks.loading && (tasks.data?.tasks ?? []).every((t) => ["approved", "rejected"].includes(t.status)) ? (
        <div className="nx-empty">nothing open — no deadlines to schedule</div>
      ) : null}
    </>
  );
}

// ── inbox ───────────────────────────────────────────────────────────────────

type Notification = { id: number; kind: string; title: string; body: string | null; href: string | null; readAt: string | null; createdAt: string };

/**
 * The full inbox, not just the bell's popover: every notification the module
 * wrote for this person, unread first, with read state it can actually change
 * through the two endpoints the bell uses.
 */
export function InboxView({ onNavigate }: { onNavigate: (to: string) => void }) {
  const feed = useApi<{ notifications: Notification[]; unread: number }>("/api/nexta/notifications");
  const [busy, setBusy] = useState(false);
  const rows = feed.data?.notifications ?? [];
  const sorted = useMemo(() => [...rows].sort((a, b) => Number(Boolean(a.readAt)) - Number(Boolean(b.readAt))), [rows]);

  async function mark(id: number): Promise<void> {
    setBusy(true);
    try {
      const { send } = await import("./api");
      await send(`/api/nexta/notifications/${id}/read`, {});
      feed.reload();
    } catch {
      /* an unread row is the honest failure state */
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section
      title="Inbox"
      sub={feed.loading && !feed.data ? "loading notifications" : `${rows.length} notifications · ${feed.data?.unread ?? 0} unread`}
      actions={
        feed.data?.unread ? (
          <button
            className="nx-btn"
            data-variant="ghost"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                const { send } = await import("./api");
                await send("/api/nexta/notifications/read-all", {});
                feed.reload();
              } catch {
                /* same */
              } finally {
                setBusy(false);
              }
            }}
          >
            mark all read
          </button>
        ) : null
      }
    >
      {feed.error ? <div className="nx-err">could not load the inbox: {feed.error}</div> : null}
      {feed.loading && !feed.data ? (
        <div className="nx-load">loading inbox…</div>
      ) : sorted.length === 0 ? (
        <div className="nx-empty">nothing has needed your attention yet</div>
      ) : (
        sorted.map((n) => (
          <div key={n.id} className="nx-approval" style={{ marginBottom: 8 }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
              <strong style={{ fontSize: 13 }}>{n.title}</strong>
              <span className="nx-chip" data-tone={n.readAt ? undefined : "warn"}>
                {n.readAt ? "read" : "unread"}
              </span>
            </div>
            <div className="nx-sub">
              {label(n.kind)} · {new Date(n.createdAt).toLocaleString("en-GB", { timeZone: "Asia/Dhaka" })}
            </div>
            {n.body ? <div style={{ fontSize: 12, marginTop: 4 }}>{n.body}</div> : null}
            <div className="nx-actions">
              {n.href ? (
                <button className="nx-btn" data-variant="ghost" onClick={() => onNavigate(n.href!)}>
                  open
                </button>
              ) : null}
              {n.readAt ? null : (
                <button className="nx-btn" data-variant="ghost" disabled={busy} onClick={() => void mark(n.id)}>
                  mark read
                </button>
              )}
            </div>
          </div>
        ))
      )}
    </Section>
  );
}

// ── profile ─────────────────────────────────────────────────────────────────

/**
 * My own record: what the module thinks I am (role, portal, pool, limits) and
 * which permissions that role actually carries, read from the same PERMS table
 * the server gates on. No editing — People is where a person is changed.
 */
export function ProfileView({ me }: { me: Me | null }) {
  const hierarchy = useApi<{ roots: TreeNode[]; total: number }>("/api/nexta/hierarchy");
  const flat = useMemo(() => flatten(hierarchy.data?.roots ?? []), [hierarchy.data]);
  const node = flat.find((f) => f.node.id === me?.person?.id) ?? null;
  const above = node ? flat.filter((f) => f.depth === node.depth - 1 && f.node.children.some((c) => c.id === node.node.id))[0] : null;
  const perms = me ? PERM_IDS.filter((p) => can(me.role, p)) : [];

  return (
    <>
      <div className="nx-grid" data-cols="3">
        <div className="nx-card">
          <h2>Signed in as</h2>
          <div className="nx-kpi" style={{ fontSize: 20 }}>
            {me?.person?.name ?? "no person row"}
          </div>
          <div className="nx-sub">
            {me ? `${label(me.role)} · ${me.portal ?? "no portal"} · ${me.person?.pool ?? "no pool"}` : "loading"}
          </div>
        </div>
        <div className="nx-card">
          <h2>Reports to</h2>
          <div className="nx-kpi" style={{ fontSize: 20 }}>
            {above ? above.node.name : "—"}
          </div>
          <div className="nx-sub">{above ? label(above.node.role) : "top of the tree, or no manager link"}</div>
        </div>
        <div className="nx-card">
          <h2>Direct reports</h2>
          <div className="nx-kpi">{node?.reports ?? "—"}</div>
          <div className="nx-sub">children in /api/nexta/hierarchy</div>
        </div>
      </div>

      <Section title="Permissions your role carries" sub={`${perms.length} of ${PERM_IDS.length} · PERMS in @ayzen/nexta-core`}>
        {perms.length === 0 ? (
          <div className="nx-empty">this role carries no permission in the core table</div>
        ) : (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {perms.map((p) => (
              <span className="nx-chip" key={p} data-tone="ok">
                {p}
              </span>
            ))}
          </div>
        )}
      </Section>

      <Section title="Workspace limits" sub="from /api/nexta/me">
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
              <td>default target points</td>
              <td>{me?.limits.defaultTargetPoints ?? "—"}</td>
            </tr>
            <tr>
              <td>landing</td>
              <td>{me?.landing ?? "—"}</td>
            </tr>
          </tbody>
        </table>
      </Section>
    </>
  );
}

// ── my leads ────────────────────────────────────────────────────────────────

/**
 * The intern's own pipeline. The filter is the server's `ownerId` parameter, so
 * this page never receives someone else's leads to then hide them.
 */
export function MyLeadsView({ me }: { me: Me | null }) {
  const ownerId = me?.person?.id ?? null;
  const leads = useApi<{ leads: Lead[]; pipeline: { total: number; sold: number; dots: number; conversionPct: number; byStatus: Record<string, number> } }>(
    ownerId ? `/api/nexta/leads?ownerId=${ownerId}` : null,
  );
  const rows = leads.data?.leads ?? [];
  const pipeline = leads.data?.pipeline;
  const stages = useMemo(() => ["new", "assigned", "messaged", "replied", "interested", "convinced", "sold"], []);

  if (!ownerId) {
    return <div className="nx-empty">this account has no person row, so it owns no leads yet</div>;
  }

  return (
    <>
      <div className="nx-grid" data-cols="4">
        <div className="nx-card">
          <h2>My leads</h2>
          <div className="nx-kpi">{leads.loading && !leads.data ? "…" : (pipeline?.total ?? 0)}</div>
          <div className="nx-sub">ownerId = you, server-side filter</div>
        </div>
        <div className="nx-card">
          <h2>Sold</h2>
          <div className="nx-kpi">{pipeline?.sold ?? 0}</div>
          <div className="nx-sub">{pipeline?.conversionPct ?? 0}% of your leads</div>
        </div>
        <div className="nx-card">
          <h2>Dots</h2>
          <div className="nx-kpi">{pipeline?.dots ?? 0}</div>
          <div className="nx-sub">the same DOT table salary reads</div>
        </div>
        <div className="nx-card">
          <h2>Latest day</h2>
          <div className="nx-kpi" style={{ fontSize: 18 }}>
            {rows[0]?.day ?? "—"}
          </div>
          <div className="nx-sub">newest row by updatedAt</div>
        </div>
      </div>

      <Section title="Funnel" sub="counts by status from /api/nexta/leads">
        {leads.error ? <div className="nx-err">could not load your leads: {leads.error}</div> : null}
        {rows.length === 0 ? (
          <div className="nx-empty">no leads assigned to you yet — claim one from Leads</div>
        ) : (
          <table className="nx-table">
            <thead>
              <tr>
                <th>stage</th>
                <th>count</th>
                <th>share</th>
              </tr>
            </thead>
            <tbody>
              {stages.map((s) => {
                const n = pipeline?.byStatus[s] ?? 0;
                return (
                  <tr key={s}>
                    <td>{label(s)}</td>
                    <td>{n}</td>
                    <td style={{ width: "45%" }}>
                      <div className="nx-bar">
                        <i style={{ width: `${Math.round((n / Math.max(1, rows.length)) * 100)}%` }} />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Section>

      <Section title="Recent" sub={`${rows.length} rows`}>
        <table className="nx-table">
          <thead>
            <tr>
              <th>lead</th>
              <th>company</th>
              <th>status</th>
              <th>plan</th>
              <th>day</th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, 25).map((l) => (
              <tr key={l.id}>
                <td>{l.name}</td>
                <td>{l.company ?? "—"}</td>
                <td>{label(l.status)}</td>
                <td>{l.plan ?? "—"}</td>
                <td>{l.day}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>
    </>
  );
}

// ── lead sources ────────────────────────────────────────────────────────────

/**
 * Which channels produce. Grouped from the leads payload by `source`, counting
 * sold and conversion per channel — a channel with one lead and zero sales is
 * reported as that, not smoothed into a percentage of nothing.
 */
export function LeadSourcesView() {
  const leads = useApi<{ leads: Lead[]; pipeline: { total: number; sold: number } }>("/api/nexta/leads");
  const rows = leads.data?.leads ?? [];
  const groups = useMemo(() => {
    const acc = new Map<string, { total: number; sold: number; owners: Set<number> }>();
    for (const l of rows) {
      const key = l.source?.trim() || "no source";
      const cur = acc.get(key) ?? { total: 0, sold: 0, owners: new Set<number>() };
      cur.total += 1;
      if (l.status === "sold") cur.sold += 1;
      cur.owners.add(l.ownerId);
      acc.set(key, cur);
    }
    return [...acc.entries()].sort((a, b) => b[1].total - a[1].total);
  }, [rows]);

  return (
    <Section title="Lead sources" sub={leads.loading && !leads.data ? "loading leads" : `${groups.length} channels · ${rows.length} leads`}>
      {leads.error ? <div className="nx-err">could not load leads: {leads.error}</div> : null}
      {leads.loading && !leads.data ? (
        <div className="nx-load">loading sources…</div>
      ) : groups.length === 0 ? (
        <div className="nx-empty">no leads logged yet, so no channel has a number</div>
      ) : (
        <table className="nx-table">
          <thead>
            <tr>
              <th>source</th>
              <th>leads</th>
              <th>sold</th>
              <th>conversion</th>
              <th>owners</th>
              <th>volume</th>
            </tr>
          </thead>
          <tbody>
            {groups.map(([source, g]) => (
              <tr key={source}>
                <td>{source}</td>
                <td>{g.total}</td>
                <td>{g.sold}</td>
                <td>{g.total ? `${Math.round((g.sold / g.total) * 100)}%` : "—"}</td>
                <td>{g.owners.size}</td>
                <td style={{ width: "30%" }}>
                  <div className="nx-bar">
                    <i style={{ width: `${Math.round((g.total / Math.max(1, rows.length)) * 100)}%` }} />
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Section>
  );
}

// ── proof of work ───────────────────────────────────────────────────────────

/**
 * The last seven days of proof-of-work logs. GET /api/nexta/pow answers for one
 * business day, so this view asks it seven times and adds the answers up; the
 * day list is Dhaka days, same clock the server writes with.
 */
export function PowHistoryView() {
  const days = useMemo(() => {
    const out: string[] = [];
    const d = new Date();
    for (let i = 0; i < 7; i += 1) {
      const copy = new Date(d.getTime() - i * 86400000);
      out.push(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka", year: "numeric", month: "2-digit", day: "2-digit" }).format(copy));
    }
    return out;
  }, []);
  const history = useApi<{ from: string; to: string; scope: string; days: { day: string; logs: PowLog[] }[]; logs: PowLog[] }>("/api/nexta/pow/history?days=7");
  const flat = useMemo(
    () => (history.data?.days ?? []).flatMap((d) => d.logs.map((l) => ({ ...l, day: d.day }))),
    [history.data],
  );
  const byKind = useMemo(() => {
    const acc = new Map<string, { units: number; approved: number; pending: number; rejected: number }>();
    for (const l of flat) {
      const cur = acc.get(l.kind) ?? { units: 0, approved: 0, pending: 0, rejected: 0 };
      cur.units += l.units;
      if (l.status === "approved") cur.approved += 1;
      else if (l.status === "rejected") cur.rejected += 1;
      else cur.pending += 1;
      acc.set(l.kind, cur);
    }
    return [...acc.entries()].sort((a, b) => b[1].units - a[1].units);
  }, [flat]);

  return (
    <Section
      title="Proof of work, last 7 days"
      sub={history.loading ? "loading seven business days" : `${flat.length} logs · GET /api/nexta/pow/history?days=7 (${history.data?.scope ?? "self"} scope)`}
      actions={
        <button className="nx-btn" data-variant="ghost" onClick={() => history.reload()}>
          refresh
        </button>
      }
    >
      {history.error ? <div className="nx-err">could not load history: {history.error}</div> : null}
      {history.loading ? (
        <div className="nx-load">loading history…</div>
      ) : flat.length === 0 ? (
        <div className="nx-empty">no proof of work logged in the last seven days</div>
      ) : (
        <table className="nx-table">
          <thead>
            <tr>
              <th>kind</th>
              <th>logs</th>
              <th>units</th>
              <th>approved</th>
              <th>pending</th>
              <th>rejected</th>
            </tr>
          </thead>
          <tbody>
            {byKind.map(([kind, k]) => (
              <tr key={kind}>
                <td>{label(kind)}</td>
                <td>{k.approved + k.pending + k.rejected}</td>
                <td>{k.units}</td>
                <td>{k.approved}</td>
                <td className={k.pending ? "nx-down" : undefined}>{k.pending}</td>
                <td>{k.rejected || "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {flat.length ? (
        <div className="nx-sub" style={{ marginTop: 8 }}>
          window: {history.data?.from ?? days[days.length - 1]} to {history.data?.to ?? days[0]} · one query, so a failed window is an error and never rendered as zero output
        </div>
      ) : null}
    </Section>
  );
}

/**
 * Today's expectations next to today's logs, straight from the `/pow` payload's
 * `progress` array — the server computes expected vs actual with
 * expectationProgress(), so this page cannot disagree with what review refuses.
 */
export function PowStandardsView() {
  const day = dhakaDay();
  const pow = useApi<{ day: string; logs: PowLog[]; progress: PowProgress[] }>(`/api/nexta/pow?day=${day}`);
  const progress = pow.data?.progress ?? [];
  const behind = progress.filter((p) => p.items.some((i) => !i.ok && i.expected > 0));

  return (
    <>
      <div className="nx-grid" data-cols="3">
        <div className="nx-card">
          <h2>Day</h2>
          <div className="nx-kpi" style={{ fontSize: 18 }}>
            {pow.data?.day ?? day}
          </div>
          <div className="nx-sub">Asia/Dhaka business day</div>
        </div>
        <div className="nx-card">
          <h2>People tracked</h2>
          <div className="nx-kpi">{progress.length}</div>
          <div className="nx-sub">roles with a proof-of-work expectation</div>
        </div>
        <div className="nx-card">
          <h2>Behind</h2>
          <div className="nx-kpi">{behind.length}</div>
          <div className="nx-sub">at least one expectation short</div>
        </div>
      </div>

      <Section title="Expected vs logged" sub={pow.loading && !pow.data ? "loading progress" : `${pow.data?.logs.length ?? 0} logs today`}>
        {pow.error ? <div className="nx-err">could not load progress: {pow.error}</div> : null}
        {pow.loading && !pow.data ? (
          <div className="nx-load">loading expectations…</div>
        ) : progress.length === 0 ? (
          <div className="nx-empty">no one in a role with a daily expectation yet</div>
        ) : (
          <table className="nx-table">
            <thead>
              <tr>
                <th>person</th>
                <th>expectation</th>
                <th>expected</th>
                <th>logged</th>
                <th>state</th>
              </tr>
            </thead>
            <tbody>
              {progress.flatMap((p) =>
                p.items.map((i) => (
                  <tr key={`${p.person.id}-${i.kind}`}>
                    <td>{p.person.name}</td>
                    <td>{label(i.kind)}</td>
                    <td>{i.expected}</td>
                    <td>{i.actual}</td>
                    <td>
                      <span className="nx-chip" data-tone={i.ok ? "ok" : "warn"}>
                        {i.ok ? "met" : i.expected > 0 ? "short" : "not expected"}
                      </span>
                    </td>
                  </tr>
                )),
              )}
            </tbody>
          </table>
        )}
      </Section>
    </>
  );
}

// ── decision trail ──────────────────────────────────────────────────────────

/**
 * Approvals that are already decided, newest first, with the step they stopped
 * at. Pending chains stay on the Approvals view where they can be acted on; this
 * is the read-only record of what happened.
 */
export function DecisionsView() {
  const approvals = useApi<{ approvals: Approval[]; pending: number }>("/api/nexta/approvals");
  const people = useApi<{ people: Person[] }>("/api/nexta/people");
  const byId = new Map((people.data?.people ?? []).map((p) => [p.id, p]));
  const decided = (approvals.data?.approvals ?? []).filter((a) => a.status !== "pending");
  const byOutcome = decided.reduce<Record<string, number>>((acc, a) => {
    acc[a.status] = (acc[a.status] ?? 0) + 1;
    return acc;
  }, {});

  return (
    <>
      <div className="nx-grid" data-cols="3">
        {["approved", "rejected", "withdrawn"].map((s) => (
          <div className="nx-card" key={s}>
            <h2>{label(s)}</h2>
            <div className="nx-kpi">{byOutcome[s] ?? 0}</div>
            <div className="nx-sub">status = {s} in /api/nexta/approvals</div>
          </div>
        ))}
      </div>

      <Section title="Decision trail" sub={approvals.loading && !approvals.data ? "loading approvals" : `${decided.length} decided · ${approvals.data?.pending ?? 0} still pending`}>
        {approvals.error ? <div className="nx-err">could not load approvals: {approvals.error}</div> : null}
        {approvals.loading && !approvals.data ? (
          <div className="nx-load">loading decisions…</div>
        ) : decided.length === 0 ? (
          <div className="nx-empty">no approval has been decided yet</div>
        ) : (
          <table className="nx-table">
            <thead>
              <tr>
                <th>request</th>
                <th>kind</th>
                <th>requester</th>
                <th>stopped at</th>
                <th>outcome</th>
              </tr>
            </thead>
            <tbody>
              {decided.map((a) => (
                <tr key={a.id}>
                  <td>{a.title}</td>
                  <td>{label(a.kind)}</td>
                  <td>{byId.get(a.requesterId)?.name ?? `#${a.requesterId}`}</td>
                  <td>
                    step {a.currentStep}/{a.chain.length}
                  </td>
                  <td>
                    <span className="nx-chip" data-tone={a.status === "approved" ? "ok" : "warn"}>
                      {label(a.status)}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>
    </>
  );
}
