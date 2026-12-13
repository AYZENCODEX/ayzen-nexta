import {
  DAILY_MSG_TARGET,
  DEFAULT_TARGET_POINTS,
  MAX_INTERNS_PER_MANAGER,
  TZ,
  expectationProgress,
} from "@ayzen/nexta-core";
import { FALLBACK_NAV, NEXTA_BASE } from "./views";

/**
 * The adapter between the Nexta SPA and the ONE backend this repository has.
 *
 * `apps/web` was written against a Nexta-local API (`/api/nexta/*`) that shipped
 * with the first revision of this branch. That server is gone: `server/`,
 * `db/` and `shared/` at the repository root are the canonical backend, its
 * session cookie (`nexta`/`ayzen` sid via POST /api/auth/login) and its
 * Postgres schema are the only ones. This module is the seam: every module path
 * the views call is resolved here to a real root route, the request body is
 * translated to that route's schema, and the response is mapped back to the
 * shape the view already renders.
 *
 * Deliberately NOT a server: no second Express app, no second connection pool,
 * no second schema. It runs in the browser, so the existing session cookie,
 * CSRF-free same-origin posture and the root RBAC middleware are untouched.
 *
 * Where a mapping cannot be faithful, `FIDELITY` says so in one line and the
 * view keeps rendering what the root API actually returns. Nothing is invented:
 * a field with no root source is `null`/`[]`, and an endpoint with no root
 * equivalent throws `UnmappedRouteError` instead of pretending to work.
 */

export type HttpMethod = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";

/** One call to the root API. */
export type RootCall = { method: HttpMethod; path: string; body?: unknown };

export type Plan = {
  /**
   * Calls whose parsed bodies arrive in this same order. All-GET plans are
   * issued concurrently (independent reads); a plan containing a write runs
   * them one after another so the mutation order the server sees is the
   * declared order.
   */
  calls: RootCall[];
  /** Join the root bodies into the shape the view expects. */
  adapt: (results: any[]) => unknown;
};

export type Unsupported = { blocked: string };

export type Mapping = {
  /** Stable id, also used by the contract test and by FIDELITY. */
  id: string;
  /** The module path as the views write it, for humans and for the test. */
  spa: string;
  method: HttpMethod;
  match: RegExp;
  plan: (m: RegExpMatchArray, body: any, q: URLSearchParams) => Plan | Unsupported;
};

/** Thrown for a path the adapter does not map. The view shows the message; it never fakes data. */
export class UnmappedRouteError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnmappedRouteError";
  }
}

/* ------------------------------------------------------------------ id bridge */

/**
 * Root ids are UUID strings; the views were typed with numbers (React keys,
 * `ownerId` filters, URL segments). The bridge keeps a stable number per UUID
 * for the life of the tab and maps it back before a request goes out.
 */
const numToUuid = new Map<number, string>();
const uuidToNum = new Map<string, number>();
let nextId = 1000;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** UUID -> view id. Numbers and nulls pass through untouched. */
export function viewId(id: unknown): number | null {
  if (id === null || id === undefined) return null;
  if (typeof id === "number") return id;
  const s = String(id);
  const known = uuidToNum.get(s);
  if (known !== undefined) return known;
  const n = nextId++;
  uuidToNum.set(s, n);
  numToUuid.set(n, s);
  return n;
}

/** View id -> UUID for a path segment. Unknown ids are returned as-is (the root route 404s honestly). */
export function rootId(id: unknown): string {
  if (typeof id === "number") return numToUuid.get(id) ?? String(id);
  return String(id ?? "");
}

const seg = (raw: string | undefined): string => encodeURIComponent(rootId(raw));

const day = (v: unknown): string => (typeof v === "string" && v.length >= 10 ? v.slice(0, 10) : "");
const iso = (v: unknown): string | null => (typeof v === "string" ? v : null);
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : Number(v) || 0);
const arr = (v: unknown): any[] => (Array.isArray(v) ? v : []);

/** Root lists answer `{items,total,page,pageSize}`; pagination is collapsed here because the views render one list. */
const items = (body: any): any[] => arr(body?.items);

/* ------------------------------------------------------------------ mappings */

const person = (u: any) => ({
  id: viewId(u?.id ?? u?.userId),
  name: u?.fullName || u?.username || u?.name || "—",
  role: u?.role ?? "intern",
  pool: u?.pool ?? null,
});

const lead = (l: any) => ({
  id: viewId(l?.id),
  name: l?.username ?? l?.name ?? "—",
  company: null, // no column in `leads`; the view prints a blank cell
  phone: l?.phone ?? null,
  source: l?.source ?? null,
  status: l?.status ?? "new",
  plan: l?.plan ?? null,
  ownerId: viewId(l?.assignedTo) ?? 0,
  day: day(l?.createdAt),
  note: null,
});

const task = (t: any) => ({
  id: viewId(t?.id),
  title: t?.title ?? "—",
  brief: t?.description ?? null,
  kind: t?.kind ?? "custom",
  status: t?.status ?? "open",
  target: num(t?.target),
  done: num(t?.done),
  assigneeId: viewId(t?.assigneeId),
  reviewerId: viewId(t?.reviewedBy),
  dueDay: t?.dueAt ? day(t.dueAt) : null,
});

const powLog = (p: any) => ({
  id: viewId(p?.id),
  personId: viewId(p?.userId) ?? 0,
  kind: p?.kind ?? "other",
  units: num(p?.units),
  note: p?.detail ?? p?.title ?? null,
  link: null, // root stores `proofUploadId`, not a URL; uploads are resolved elsewhere
  status: p?.status ?? "logged",
  day: day(p?.day),
});

const approval = (a: any) => ({
  id: viewId(a?.id),
  kind: a?.kind ?? "custom",
  title: a?.title ?? "—",
  summary: a?.body ?? null,
  status: a?.status ?? "pending",
  currentStep: num(a?.currentStep) || 1,
  chain: arr(a?.chain), // root's list projection has no step roles; empty chain renders no step chips
  requesterId: viewId(a?.requesterId) ?? 0,
});

const salaryRow = (x: any) => ({
  person: { id: viewId(x?.userId), name: x?.username ?? "—", role: x?.role ?? "intern" },
  rule: {
    targetPoints: num(x?.rule?.targetPoints) || DEFAULT_TARGET_POINTS,
    pointValue: num(x?.rule?.pointValue),
    baseAmount: num(x?.rule?.baseAmount),
  },
  salary: {
    points: num(x?.points),
    targetPoints: num(x?.result?.targetPoints) || num(x?.rule?.targetPoints),
    requirementMet: Boolean(x?.result?.requirementMet),
    progressPct: num(x?.result?.progressPct),
    base: num(x?.result?.base),
    pointsPay: num(x?.result?.pointsPay),
    total: num(x?.result?.total),
  },
});

export const ROUTES: Mapping[] = [
  /* ---------------- identity ---------------- */
  {
    id: "me",
    spa: "GET /api/nexta/me",
    method: "GET",
    match: /^\/api\/nexta\/me\/?$/,
    plan: () => ({
      calls: [{ method: "GET", path: "/api/auth/me" }],
      adapt: ([me]) => {
        const u = me?.user ?? {};
        const portal = me?.portal ?? null;
        return {
          // There is one module; the "workspace" row only exists to satisfy the view type.
          workspace: { id: 1, name: "AYZEN Nexta", module: "nexta", order: 10 },
          person: u.id ? { id: viewId(u.id), name: u.username, role: u.role, pool: u.pool ?? null } : null,
          role: u.role ?? "intern",
          portal,
          landing: NEXTA_BASE,
          nav: FALLBACK_NAV,
          limits: {
            maxInternsPerManager: MAX_INTERNS_PER_MANAGER,
            dailyMsgTarget: DAILY_MSG_TARGET,
            defaultTargetPoints: DEFAULT_TARGET_POINTS,
          },
        };
      },
    }),
  },

  /* ---------------- notifications ---------------- */
  {
    id: "notifications",
    spa: "GET /api/nexta/notifications",
    method: "GET",
    match: /^\/api\/nexta\/notifications\/?$/,
    plan: () => ({
      calls: [
        { method: "GET", path: "/api/notifications?pageSize=20" },
        { method: "GET", path: "/api/notifications/count" },
      ],
      adapt: ([list, count]) => ({
        notifications: items(list).map((n) => ({
          id: viewId(n?.id),
          kind: n?.kind ?? "info",
          title: n?.title ?? "—",
          body: n?.body ?? null,
          href: n?.link ?? null,
          readAt: iso(n?.readAt),
          createdAt: n?.createdAt ?? "",
        })),
        unread: num(count?.unread),
      }),
    }),
  },
  {
    id: "notification-read",
    spa: "POST /api/nexta/notifications/:id/read",
    method: "POST",
    match: /^\/api\/nexta\/notifications\/([^/]+)\/read\/?$/,
    plan: (m) => ({
      calls: [{ method: "POST", path: `/api/notifications/${seg(m[1])}/read` }],
      adapt: () => ({ ok: true }), // root answers 204
    }),
  },
  {
    id: "notifications-read-all",
    spa: "POST /api/nexta/notifications/read-all",
    method: "POST",
    match: /^\/api\/nexta\/notifications\/read-all\/?$/,
    plan: () => ({
      calls: [{ method: "POST", path: "/api/notifications/read-all" }],
      adapt: () => ({ ok: true }),
    }),
  },

  /* ---------------- analytics ---------------- */
  {
    id: "analytics",
    spa: "GET /api/nexta/analytics",
    method: "GET",
    match: /^\/api\/nexta\/analytics\/?$/,
    plan: (_m, _b, q) => {
      const range = new URLSearchParams();
      const from = q.get("from");
      const to = q.get("to");
      if (from) range.set("from", from);
      if (to) range.set("to", to);
      const suffix = range.toString() ? `?${range.toString()}` : "";
      return {
        calls: [
          { method: "GET", path: "/api/users?pageSize=1&active=true" },
          { method: "GET", path: "/api/leads?pageSize=1" },
          { method: "GET", path: `/api/analytics/funnel${suffix}` },
        ],
        adapt: ([users, leads, funnel]) => {
          const stages = arr(funnel?.stages);
          const sold = stages.find((s: any) => s?.stage === "sold");
          return {
            people: num(users?.total),
            leads: num(leads?.total),
            sold: num(sold?.reached),
            daily: [], // FIDELITY: root has no per-day series route; the chart renders empty
            from: funnel?.from ?? null,
            to: funnel?.to ?? null,
            stages,
          };
        },
      };
    },
  },

  /* ---------------- approvals ---------------- */
  {
    id: "approvals",
    spa: "GET /api/nexta/approvals",
    method: "GET",
    match: /^\/api\/nexta\/approvals\/?$/,
    plan: (_m, _b, q) => {
      const scope = q.get("scope") === "mine" ? "mine" : "inbox";
      return {
        calls: [{ method: "GET", path: `/api/approvals?scope=${scope}&pageSize=50` }],
        adapt: ([list]) => ({
          approvals: items(list).map(approval),
          pending: items(list).filter((a) => a?.status === "pending").length,
        }),
      };
    },
  },
  {
    id: "approval-create",
    spa: "POST /api/nexta/approvals",
    method: "POST",
    match: /^\/api\/nexta\/approvals\/?$/,
    plan: (_m, body) => ({
      calls: [
        {
          method: "POST",
          path: "/api/approvals",
          body: { kind: body?.kind, title: body?.title, body: body?.summary ?? null },
        },
      ],
      adapt: ([a]) => approval(a),
    }),
  },
  {
    id: "approval-decide",
    spa: "POST /api/nexta/approvals/:id/decide",
    method: "POST",
    match: /^\/api\/nexta\/approvals\/([^/]+)\/decide\/?$/,
    plan: (m, body) => ({
      calls: [
        {
          method: "POST",
          path: `/api/approvals/${seg(m[1])}/decide`,
          body: { decision: body?.decision, ...(body?.note ? { note: body.note } : {}) },
        },
      ],
      adapt: ([a]) => approval(a),
    }),
  },

  /* ---------------- people ---------------- */
  {
    id: "people",
    spa: "GET /api/nexta/people",
    method: "GET",
    match: /^\/api\/nexta\/people\/?$/,
    plan: (_m, _b, q) => {
      const params = new URLSearchParams({ pageSize: "50" });
      if (q.get("role")) params.set("role", q.get("role")!);
      if (q.get("pool")) params.set("pool", q.get("pool")!);
      if (q.get("active") !== "false") params.set("active", "true");
      return {
        calls: [{ method: "GET", path: `/api/users?${params.toString()}` }],
        adapt: ([list]) => {
          const people = items(list).map((u) => ({
            ...person(u),
            status: u?.isActive === false ? "inactive" : "active",
            managerId: viewId(u?.reportsToId),
            email: null, // FIDELITY: /api/users does not expose contact columns
            phone: null,
            joinedDay: null,
          }));
          return { people, count: num(list?.total) || people.length };
        },
      };
    },
  },
  {
    id: "people-create",
    spa: "POST /api/nexta/people",
    method: "POST",
    match: /^\/api\/nexta\/people\/?$/,
    plan: (_m, body) => {
      const name = String(body?.name ?? "").trim();
      // The root route is username-first (3-30 chars, a-z0-9_.); the view collects a display name.
      const username = name
        .toLowerCase()
        .replace(/[^a-z0-9_.]+/g, ".")
        .replace(/^\.+|\.+$/g, "")
        .slice(0, 30);
      return {
        calls: [
          {
            method: "POST",
            path: "/api/users",
            body: {
              username: username.length >= 3 ? username : `user.${Date.now().toString(36).slice(-6)}`,
              fullName: name || undefined,
              role: body?.role,
              pool: body?.pool ?? null,
              ...(body?.managerId ? { reportsToId: rootId(body.managerId) } : {}),
            },
          },
        ],
        adapt: ([u]: any[]) => person(u),
      };
    },
  },

  /* ---------------- hierarchy ---------------- */
  {
    id: "hierarchy",
    spa: "GET /api/nexta/hierarchy",
    method: "GET",
    match: /^\/api\/nexta\/hierarchy\/?$/,
    plan: (_m, _b, q) => {
      const root = q.get("rootId");
      return {
        calls: [{ method: "GET", path: `/api/hierarchy/tree${root ? `?rootId=${encodeURIComponent(rootId(root))}` : ""}` }],
        adapt: ([tree]) => {
          const walk = (n: any, depth: number): any => ({
            id: viewId(n?.id),
            name: n?.fullName || n?.username || "—",
            role: n?.role ?? "intern",
            pool: n?.pool ?? null,
            status: n?.isActive === false ? "inactive" : "active",
            children: arr(n?.children).map((c: any) => walk(c, depth + 1)),
          });
          const roots = arr(tree?.roots).map((n: any) => walk(n, 1));
          let maxDepth = 0;
          const measure = (n: any, d: number) => {
            maxDepth = Math.max(maxDepth, d);
            arr(n.children).forEach((c: any) => measure(c, d + 1));
          };
          roots.forEach((n: any) => measure(n, 1));
          let total = 0;
          const count = (n: any) => {
            total += 1;
            arr(n.children).forEach(count);
          };
          roots.forEach(count);
          return { roots, depth: maxDepth, total };
        },
      };
    },
  },

  /* ---------------- leads ---------------- */
  {
    id: "leads",
    spa: "GET /api/nexta/leads",
    method: "GET",
    match: /^\/api\/nexta\/leads\/?$/,
    plan: (_m, _b, q) => {
      const params = new URLSearchParams({ pageSize: "100" });
      const owner = q.get("ownerId");
      if (owner) params.set("assignedTo", rootId(owner));
      if (q.get("status")) params.set("status", q.get("status")!);
      return {
        calls: [{ method: "GET", path: `/api/leads?${params.toString()}` }],
        adapt: ([list]) => {
          const leads = items(list).map(lead);
          const byStatus: Record<string, number> = {};
          for (const l of leads) byStatus[l.status] = (byStatus[l.status] ?? 0) + 1;
          const total = num(list?.total) || leads.length;
          const sold = byStatus.sold ?? 0;
          return {
            leads,
            pipeline: {
              total,
              dots: 0, // FIDELITY: dot totals live on /api/analytics/leaderboard, not on the lead list
              sold,
              byStatus,
              conversionPct: total ? Math.round((sold / total) * 100) : 0,
            },
          };
        },
      };
    },
  },
  {
    id: "lead-status",
    spa: "POST /api/nexta/leads/:id/status",
    method: "POST",
    match: /^\/api\/nexta\/leads\/([^/]+)\/status\/?$/,
    plan: (m, body) => ({
      calls: [
        {
          method: "POST",
          path: `/api/me/leads/${seg(m[1])}/status`,
          body: {
            // the root transition route names the target status `to`; `plan` is not a field there
            to: body?.status,
            ...(body?.note ? { note: body.note } : {}),
          },
        },
      ],
      adapt: ([r]: any[]) => lead(r?.lead ?? r),
    }),
  },

  /* ---------------- tasks ---------------- */
  {
    id: "tasks",
    spa: "GET /api/nexta/tasks",
    method: "GET",
    match: /^\/api\/nexta\/tasks\/?$/,
    plan: (_m, _b, q) => {
      const params = new URLSearchParams({ pageSize: "50" });
      if (q.get("status")) params.set("status", q.get("status")!);
      if (q.get("mine") === "1" || q.get("mine") === "true") params.set("mine", "1");
      if (q.get("open") === "1" || q.get("open") === "true") params.set("open", "1");
      if (q.get("reviewing") === "1" || q.get("reviewing") === "true") params.set("reviewing", "1");
      return {
        calls: [{ method: "GET", path: `/api/tasks?${params.toString()}` }],
        adapt: ([list]) => {
          const tasks = items(list).map(task);
          return { tasks, open: tasks.filter((t) => t.status !== "approved" && t.status !== "rejected").length };
        },
      };
    },
  },
  {
    id: "task-create",
    spa: "POST /api/nexta/tasks",
    method: "POST",
    match: /^\/api\/nexta\/tasks\/?$/,
    plan: (_m, body) => ({
      calls: [
        {
          method: "POST",
          path: "/api/tasks",
          body: {
            title: body?.title,
            description: body?.brief ?? null,
            kind: body?.kind ?? "custom",
            target: num(body?.target) || 1,
            ...(body?.dueDay ? { dueAt: `${body.dueDay}T18:00:00.000+06:00` } : {}),
            ...(body?.assigneeId ? { assigneeIds: [rootId(body.assigneeId)] } : {}),
          },
        },
      ],
      adapt: ([r]: any[]) => task(r?.task ?? (arr(r?.tasks)[0] ?? r)),
    }),
  },
  {
    id: "task-move",
    spa: "POST /api/nexta/tasks/:id/move",
    method: "POST",
    match: /^\/api\/nexta\/tasks\/([^/]+)\/move\/?$/,
    plan: (m, body) => {
      const id = seg(m[1]);
      const status = String(body?.status ?? "");
      const delta = num(body?.done);
      // The root API has one endpoint per transition, not one "set status" writer:
      // this maps the view's target status onto the transition that reaches it.
      if (status === "in_progress") {
        return { calls: [{ method: "POST", path: `/api/tasks/${id}/start` }], adapt: ([r]: any[]) => task(r?.task) };
      }
      if (status === "submitted") {
        return { calls: [{ method: "POST", path: `/api/tasks/${id}/submit`, body: {} }], adapt: ([r]: any[]) => task(r?.task) };
      }
      if (status === "approved" || status === "done") {
        return {
          calls: [{ method: "POST", path: `/api/tasks/${id}/review`, body: { decision: "approve" } }],
          adapt: ([r]: any[]) => task(r?.task),
        };
      }
      if (status === "open") {
        return { calls: [{ method: "POST", path: `/api/tasks/${id}/release` }], adapt: ([r]: any[]) => task(r?.task) };
      }
      if (status === "claimed") {
        return { calls: [{ method: "POST", path: `/api/tasks/${id}/claim` }], adapt: ([r]: any[]) => task(r?.task) };
      }
      if (delta > 0) {
        return {
          calls: [{ method: "POST", path: `/api/tasks/${id}/progress`, body: { delta } }],
          adapt: ([r]: any[]) => task(r?.task),
        };
      }
      return { blocked: `task transition "${status}" has no root endpoint` };
    },
  },

  /* ---------------- proof of work ---------------- */
  {
    id: "pow",
    spa: "GET /api/nexta/pow",
    method: "GET",
    match: /^\/api\/nexta\/pow\/?$/,
    plan: (_m, _b, q) => {
      const forDay = q.get("day") ?? "";
      const params = new URLSearchParams({ pageSize: "100" });
      if (forDay) {
        params.set("from", forDay);
        params.set("to", forDay);
      }
      if (q.get("status")) params.set("status", q.get("status")!);
      if (q.get("personId")) params.set("userId", rootId(q.get("personId")));
      const summaryParams = new URLSearchParams({ all: "1" });
      if (forDay) {
        summaryParams.set("from", forDay);
        summaryParams.set("to", forDay);
      }
      return {
        calls: [
          { method: "GET", path: `/api/pow?${params.toString()}` },
          { method: "GET", path: `/api/pow/variance?${summaryParams.toString()}` },
        ],
        adapt: ([list, variance]) => {
          const logs = items(list).map(powLog);
          // /api/pow/variance returns one row per person+kind with the expectation table
          // already applied (expected = perDay x days, met = expected reached), so the
          // progress list is a regroup of real numbers, not a guess.
          const byUser = new Map<number, any>();
          for (const row of arr(variance)) {
            const id = viewId(row?.userId) ?? 0;
            const entry = byUser.get(id) ?? {
              person: { id, name: row?.username ?? "—", role: row?.role ?? "intern" },
              items: [],
            };
            entry.items.push({ kind: String(row?.kind), expected: num(row?.expected), actual: num(row?.actual), ok: Boolean(row?.met) });
            byUser.set(id, entry);
          }
          return { day: forDay, logs, progress: [...byUser.values()] };
        },
      };
    },
  },
  {
    id: "pow-create",
    spa: "POST /api/nexta/pow",
    method: "POST",
    match: /^\/api\/nexta\/pow\/?$/,
    plan: (_m, body) => ({
      calls: [
        {
          method: "POST",
          path: "/api/pow",
          body: {
            day: body?.day || undefined,
            kind: body?.kind,
            // root requires a title; the view collects a free note, so the note becomes both.
            title: String(body?.note ?? body?.title ?? body?.kind ?? "log").slice(0, 200),
            detail: body?.note ?? null,
            ...(body?.units ? { units: num(body.units) } : {}),
          },
        },
      ],
      adapt: ([p]: any[]) => powLog(p),
    }),
  },
  {
    id: "pow-review",
    spa: "POST /api/nexta/pow/:id/review",
    method: "POST",
    match: /^\/api\/nexta\/pow\/([^/]+)\/review\/?$/,
    plan: (m, body) => ({
      calls: [
        {
          method: "POST",
          path: `/api/pow/${seg(m[1])}/review`,
          body: {
            decision: body?.decision === "rejected" ? "rejected" : "reviewed",
            ...(body?.note ? { note: body.note } : {}),
          },
        },
      ],
      adapt: ([p]: any[]) => powLog(p),
    }),
  },
  {
    id: "pow-history",
    spa: "GET /api/nexta/pow/history",
    method: "GET",
    match: /^\/api\/nexta\/pow\/history\/?$/,
    plan: (_m, _b, q) => {
      const days = Math.min(Math.max(num(q.get("days")) || 7, 1), 92);
      const to = q.get("to") ?? "";
      const from = q.get("from") ?? "";
      const params = new URLSearchParams({ pageSize: "100" });
      if (from) params.set("from", from);
      if (to) params.set("to", to);
      if (q.get("personId")) params.set("userId", rootId(q.get("personId")));
      return {
        calls: [{ method: "GET", path: `/api/pow?${params.toString()}` }],
        adapt: ([list]) => {
          const logs = items(list).map(powLog);
          const byDay = new Map<string, any[]>();
          for (const l of logs) byDay.set(l.day, [...(byDay.get(l.day) ?? []), l]);
          return {
            from,
            to,
            scope: q.get("personId") ? "person" : "me",
            days: [...byDay.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1)).map(([d, rows]) => ({ day: d, logs: rows })),
            logs,
            span: days, // the view needs no arithmetic; the root route windows by date only
          };
        },
      };
    },
  },

  /* ---------------- salary ---------------- */
  {
    id: "salary",
    spa: "GET /api/nexta/salary",
    method: "GET",
    match: /^\/api\/nexta\/salary\/?$/,
    plan: (_m, _b, q) => {
      const period = q.get("month") ?? "";
      const params = new URLSearchParams({ pageSize: "100" });
      if (period) params.set("period", period);
      return {
        calls: [{ method: "GET", path: `/api/salary/summary?${params.toString()}` }],
        adapt: ([summary]) => ({ month: summary?.period ?? period, rows: items(summary).map(salaryRow) }),
      };
    },
  },
  {
    id: "salary-rules",
    spa: "PUT /api/nexta/salary/rules",
    method: "POST",
    match: /^\/api\/nexta\/salary\/rules\/?$/,
    plan: (_m, body) => ({
      calls: [
        {
          method: "PUT",
          path: "/api/salary/rules/default",
          body: {
            targetPoints: num(body?.targetPoints) || DEFAULT_TARGET_POINTS,
            pointValue: num(body?.pointValue),
            baseAmount: num(body?.baseAmount),
          },
        },
      ],
      adapt: ([r]: any[]) => ({ rule: r?.rule ?? null, pool: r?.pool ?? "default" }),
    }),
  },

  /* ---------------- settings ---------------- */
  {
    id: "settings",
    spa: "GET /api/nexta/settings",
    method: "GET",
    match: /^\/api\/nexta\/settings\/?$/,
    plan: () => ({
      calls: [{ method: "GET", path: "/api/settings" }],
      adapt: ([body]) => {
        const map = new Map<string, unknown>();
        for (const it of arr(body?.items)) map.set(String(it?.key), it?.value);
        return {
          settings: {
            defaultTargetPoints: num(map.get("default_target_points")) || DEFAULT_TARGET_POINTS,
            dailyMsgTarget: num(map.get("daily_msg_target")) || DAILY_MSG_TARGET,
            maxInternsPerManager: num(map.get("max_interns_per_manager")) || MAX_INTERNS_PER_MANAGER,
            timezone: String(map.get("timezone") ?? TZ),
            powReviewRequired: map.has("pow_review_required") ? Boolean(map.get("pow_review_required")) : true,
          },
          canEdit: Boolean(body?.canEdit),
        };
      },
    }),
  },
];

/* ------------------------------------------------------------------ fidelity */

/**
 * One line per endpoint whose mapping is not a pure rename, so a reader (and the
 * contract test) can see exactly where the SPA's assumptions end and the root
 * API's behaviour begins. "composed" = several root calls joined; "lossy" = a
 * field the root API does not carry; "blocked" = no root route exists.
 */
export const FIDELITY: Record<string, "exact" | "composed" | "lossy" | "blocked"> = {
  me: "composed",
  notifications: "composed",
  "notification-read": "exact",
  "notifications-read-all": "exact",
  analytics: "lossy",
  approvals: "lossy",
  "approval-create": "exact",
  "approval-decide": "exact",
  people: "lossy",
  "people-create": "composed",
  hierarchy: "composed",
  leads: "lossy",
  "lead-status": "exact",
  tasks: "exact",
  "task-create": "composed",
  "task-move": "composed",
  pow: "composed",
  "pow-create": "composed",
  "pow-review": "exact",
  "pow-history": "composed",
  salary: "exact",
  "salary-rules": "exact",
  settings: "composed",
};

/** Module endpoints with NO root equivalent. Calling one throws; the view shows the reason. */
export const BLOCKED: Record<string, string> = {
  "POST /api/nexta/leads":
    "the root API has no single-lead create: leads enter through POST /api/leads/import (csv/text batch) or are assigned with POST /api/leads/assign; a one-off create would need a new route and a batch row in the root schema",
};

/* ------------------------------------------------------------------ resolver */

export type Resolved = { calls: RootCall[]; adapt: (results: any[]) => unknown } | { blocked: string };

/** Resolve one module path to its root calls. Unknown paths throw instead of passing through. */
export function resolve(spaPath: string, method: HttpMethod, body: unknown): Resolved {
  const url = new URL(spaPath, "http://local");
  const pathname = url.pathname.replace(/\/+$/, "") || "/";
  const blockedKey = `${method} ${pathname}`;
  if (BLOCKED[blockedKey]) return { blocked: BLOCKED[blockedKey] };

  const mapping = ROUTES.find((r) => r.method === method && r.match.test(pathname));
  if (!mapping) {
    throw new UnmappedRouteError(`no root mapping for ${method} ${pathname}`);
  }
  const m = mapping.match.exec(pathname)!;
  const plan = mapping.plan(m, body, url.searchParams);
  if ("blocked" in plan) return { blocked: plan.blocked };
  return plan;
}

const errorText = (status: number, payload: any): string => {
  const e = payload?.error;
  if (typeof e === "string") return e;
  if (e && typeof e === "object" && typeof e.message === "string") return e.message;
  return `request failed (${status})`;
};

/**
 * Issue a plan's calls, preserving declared order in the result array.
 *
 * All-GET plans overlap (independent reads); a plan containing a write runs them
 * one after another, so the order the server sees stays the declared order and
 * no mutation races ahead of the call before it. Exported so the concurrency
 * contract is testable without a browser.
 */
export async function runCalls<T>(calls: RootCall[], run: (call: RootCall) => Promise<T>): Promise<T[]> {
  if (calls.every((call) => call.method === "GET")) return Promise.all(calls.map(run));
  const out: T[] = [];
  for (const call of calls) out.push(await run(call));
  return out;
}

/**
 * The one fetch the views use. Anything outside /api/nexta/* passes through
 * unchanged (the SPA also loads /api/auth/* for sign-in and logout).
 */
export async function nextaFetch(path: string, init: { method?: HttpMethod; body?: unknown } = {}): Promise<unknown> {
  const method: HttpMethod = init.method ?? "GET";
  if (!path.startsWith("/api/nexta")) {
    const r = await fetch(path, {
      method,
      credentials: "include",
      headers: init.body === undefined ? undefined : { "content-type": "application/json" },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
    return r.json().catch(() => ({}));
  }

  const resolved = resolve(path, method, init.body);
  if ("blocked" in resolved) throw new Error(resolved.blocked);

  const runCall = async (call: RootCall): Promise<unknown> => {
    const r = await fetch(call.path, {
      method: call.method,
      credentials: "include",
      headers: call.body === undefined ? undefined : { "content-type": "application/json" },
      body: call.body === undefined ? undefined : JSON.stringify(call.body),
    });
    const payload = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(errorText(r.status, payload));
    return payload;
  };

  // Read-only plans overlap on the client: `notifications` is list+count,
  // `analytics` is three counters, `pow` is logs+progress. Awaiting them one by
  // one made a view wait N round trips for N independent reads.
  const results = await runCalls(resolved.calls, runCall);
  return resolved.adapt(results);
}

/** Scan helper for the contract test: every literal module path in the view sources. */
export const SPA_SOURCES = ["page.tsx", "panels.tsx", "api.ts"] as const;

export { expectationProgress };
