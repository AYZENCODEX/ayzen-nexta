// packages/nexta-core/src/index.mjs
//
// Nexta domain core — ported from the original Nexta project (shared/roles.ts,
// shared/permissions.ts, shared/salary.ts, shared/dots.ts, shared/pow.ts,
// shared/tasks.ts, shared/approvals.ts, shared/time.ts) into AYZEN's
// install-free `*.mjs` + `*.d.ts` package convention (same shape as
// @ayzen/coaching-core) so the SPA, the API server and node --test can all
// import one copy of the rules.
//
// Everything here is pure: no DB, no network, no React. AYZEN's module #10
// (id "nexta") mounts it at /nexta (SPA) and /api/nexta (API).

// ── roles / portals ────────────────────────────────────────────────────────
export const ROLES = Object.freeze([
  "ceo", "pa", "cto", "president", "co_president", "cfo", "cmo", "cro",
  "cio", "ht", "hr", "manager", "cm", "intern", "it_intern",
]);

export const POOLS = Object.freeze(["marketing", "community", "support", "it"]);
export const PORTALS = Object.freeze(["admin", "hr", "manager", "intern", "cm", "it"]);

export const ROLE_PORTAL = Object.freeze({
  ceo: "admin", pa: "admin", cto: "admin", president: "admin",
  co_president: "admin", cfo: "admin", cmo: "admin", cro: "admin",
  cio: "it", ht: "it", hr: "hr", manager: "manager", cm: "cm",
  intern: "intern", it_intern: "intern",
});

export const ADMIN_GROUP = Object.freeze(["ceo", "pa", "cto", "president", "co_president", "cfo", "cmo", "cro"]);
export const INTERN_ROLES = Object.freeze(["intern", "it_intern"]);

export const ROLE_LABEL = Object.freeze({
  ceo: "CEO", pa: "PA", cto: "CTO", president: "President", co_president: "Co-President",
  cfo: "CFO", cmo: "CMO", cro: "CRO", cio: "CIO", ht: "Head of Tech", hr: "HR",
  manager: "Manager", cm: "Community Manager", intern: "Intern", it_intern: "IT Intern",
});

export const PORTAL_LABEL = Object.freeze({
  admin: "Admin portal", hr: "HR portal", manager: "Manager portal",
  intern: "Intern portal", cm: "Community portal", it: "IT portal",
});

/** Who may be the direct parent (reports_to) of a role. Empty = top of tree. */
export const PARENT_ROLES = Object.freeze({
  ceo: [],
  pa: ["ceo"],
  cto: ["ceo"], president: ["ceo"], cfo: ["ceo"], cmo: ["ceo"], cro: ["ceo"],
  co_president: ["president"],
  hr: ["co_president", "president"],
  manager: ["hr"],
  intern: ["manager"],
  cm: ["co_president", "president", "cmo"],
  cio: ["cto"],
  ht: ["cio", "cto"],
  it_intern: ["ht"],
});

/** Who may create which roles (admin UI + API guard). */
export const CREATABLE_ROLES = Object.freeze({
  ceo: ROLES, president: ROLES,
  co_president: ["hr", "manager", "intern", "cm"],
  hr: ["manager", "intern"],
  cio: ["ht", "it_intern"], ht: ["it_intern"],
  pa: [], cto: [], cfo: [], cmo: [], cro: [], manager: [], cm: [], intern: [], it_intern: [],
});

/** Data visibility: all = everyone; hr = manager/cm/intern roles; subtree = self + descendants; self = only self. */
export const SCOPE = Object.freeze({
  ceo: "all", pa: "all", cto: "all", president: "all", co_president: "all",
  cfo: "all", cmo: "all", cro: "all",
  hr: "hr",
  manager: "subtree", cm: "subtree", cio: "subtree", ht: "subtree",
  intern: "self", it_intern: "self",
});
export const HR_SCOPE_ROLES = Object.freeze(["manager", "cm", "intern"]);
export const MAX_INTERNS_PER_MANAGER = 5;

export const isRole = (r) => ROLES.includes(r);
export const portalOf = (role) => ROLE_PORTAL[role] ?? "intern";
export const isInternRole = (r) => INTERN_ROLES.includes(r);
export const isAdminRole = (r) => ADMIN_GROUP.includes(r);

/** Roles `role` may create. */
export const creatableRoles = (role) => CREATABLE_ROLES[role] ?? [];
/** True when `parent` is a legal reports_to for `child`. */
export const validParent = (child, parent) => (PARENT_ROLES[child] ?? []).includes(parent);

// ── permissions ────────────────────────────────────────────────────────────
export const PERMS = Object.freeze({
  // people
  "user:read": ["ceo", "pa", "cto", "president", "co_president", "cfo", "cmo", "cro", "hr", "manager", "cm", "cio", "ht"],
  "user:create": ["ceo", "president", "co_president", "hr", "cio", "ht"],
  "user:update": ["ceo", "president", "co_president", "hr", "cio", "ht"],
  "team:manage": ["ceo", "president", "co_president", "hr"],
  "profile:read": ["ceo", "pa", "cto", "president", "co_president", "cfo", "cmo", "cro", "hr", "manager", "cm", "cio", "ht"],
  // leads
  "lead:import": ["manager", "hr", "president"],
  "lead:assign": ["manager", "hr", "president"],
  "lead:read": ["ceo", "president", "co_president", "cro", "hr", "manager"],
  "lead:claim": ["intern"],
  "lead:work": ["intern"],
  // reports
  "report:submit": ["intern", "it_intern"],
  "report:review": ["manager", "hr", "co_president", "president", "ht", "cio"],
  "report:review_hr": ["hr", "co_president", "president"],
  "report:missing": ["hr", "co_president", "president", "manager", "ht", "cio"],
  // tasks
  "task:assign": ["manager", "hr", "co_president", "president", "cmo", "cro", "ht", "cio", "cm"],
  "task:review": ["manager", "hr", "co_president", "president", "ht", "cio", "cm"],
  "task:work": ["intern", "it_intern"],
  // sales / salary
  "sale:create": ["intern"],
  "sale:verify": ["manager", "hr", "cro"],
  "salary:prepare": ["hr"],
  "salary:approve": ["president"],
  "salary:pay": ["cfo"],
  "salary:read_all": ["ceo", "president", "co_president", "cfo", "hr"],
  // governance
  "case:review": ["hr", "co_president", "president"],
  "approval:create": ["cmo", "cfo", "cro", "cm", "hr", "co_president"],
  "approval:read_all": ["ceo", "president", "co_president", "cfo"],
  "pow:log": ["ceo", "cto", "president", "co_president", "cfo", "cmo", "cro", "cio", "ht", "hr", "manager", "cm"],
  "pow:review": ["ceo", "president", "co_president", "hr", "cio"],
  "fire:intern": ["president"],
  "fire:vote:start": ["ceo"],
  "season:manage": ["hr", "cro", "president", "co_president"],
  "analytics:read": ["ceo", "pa", "cto", "president", "co_president", "cfo", "cmo", "cro", "hr"],
  "settings:edit": ["ceo", "president"],
  "audit:read": ["ceo", "president", "co_president"],
});
export const PERM_IDS = Object.freeze(Object.keys(PERMS));

export function can(role, perm) {
  return (PERMS[perm] ?? []).includes(role);
}
export function canAny(role, perms) {
  return perms.some((p) => can(role, p));
}

// ── time (business day is Asia/Dhaka) ──────────────────────────────────────
export const TZ = "Asia/Dhaka";

/** 'YYYY-MM-DD' of the given instant in Asia/Dhaka. Never use toISOString().slice(0,10) for business days. */
export function dhakaDay(d = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}
export function dhakaMonth(d = new Date()) {
  return dhakaDay(d).slice(0, 7);
}
/** Add n days to a 'YYYY-MM-DD' string (pure date math, no timezone drift). */
export function addDays(day, n) {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
export function daysBetween(from, to) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

// ── salary ─────────────────────────────────────────────────────────────────
// v1 rule (single source of truth, from the original project): base is paid only
// if the target points are met; points always pay pointValue each.
const r2 = (n) => Math.round(n * 100) / 100;

export function computeSalary(rule, points) {
  const target = Math.max(1, rule.targetPoints);
  const requirementMet = points >= target;
  return {
    points, targetPoints: target, requirementMet,
    progressPct: Math.min(100, Math.round((points / target) * 100)),
    base: requirementMet ? r2(rule.baseAmount) : 0,
    pointsPay: r2(points * rule.pointValue),
    total: r2((requirementMet ? rule.baseAmount : 0) + points * rule.pointValue),
  };
}

/** Pool scaling: if total exceeds the pool budget, scale everyone by the same ratio. */
export function scaleToBudget(amounts, budget) {
  const total = amounts.reduce((a, b) => a + b, 0);
  if (total <= budget || total === 0) return amounts.map(r2);
  const k = budget / total;
  return amounts.map((a) => r2(a * k));
}

export const DEFAULT_SALARY_RULE = Object.freeze({ targetPoints: 36, pointValue: 100, baseAmount: 4000 });

// ── leads / dots ───────────────────────────────────────────────────────────
export const LEAD_STATUSES = Object.freeze([
  "new", "assigned", "messaged", "replied", "interested", "convinced", "sold",
  "no_seen", "no_reply", "not_interested", "spam", "dnc",
]);

/** Dot value of a lead = value of its current stage. An intern's score is the sum over their leads. */
export const DOT = Object.freeze({
  new: 0, assigned: 0, dnc: 0,
  messaged: 1, replied: 2, interested: 3, convinced: 4, sold: 5,
  no_seen: -1, no_reply: -2, not_interested: -3, spam: -4,
});

export const GREEN_PATH = Object.freeze(["assigned", "messaged", "replied", "interested", "convinced", "sold"]);
export const SOFT_RED = Object.freeze(["no_seen", "no_reply"]);
export const HARD_RED = Object.freeze(["not_interested", "spam", "dnc"]);
export const RED_STATUSES = Object.freeze(["no_seen", "no_reply", "not_interested", "spam"]);
export const TERMINAL = Object.freeze(["sold", "not_interested", "spam", "dnc"]);

const idx = (s) => GREEN_PATH.indexOf(s);
export const isRed = (s) => RED_STATUSES.includes(s);

export function canTransition(from, to) {
  if (from === to || from === "new" || TERMINAL.includes(from)) return false;
  if (from === "assigned") return to === "messaged"; // first touch must be a message
  if (to === "new" || to === "assigned") return false;
  if (HARD_RED.includes(to)) return true;
  if (to === "no_seen") return from === "messaged";
  if (to === "no_reply") return from === "messaged" || from === "no_seen";
  const fromIdx = SOFT_RED.includes(from) ? idx("messaged") : idx(from);
  return idx(to) > fromIdx;
}

export function nextStatuses(from) {
  return LEAD_STATUSES.filter((to) => canTransition(from, to));
}

export const SALE_PLANS = Object.freeze(["1m", "6m"]);
export const SALE_POINTS = Object.freeze({ "1m": 1, "6m": 3 });
export const DEFAULT_TARGET_POINTS = 36;
export const DAILY_MSG_TARGET = 30;

/** Lead pipeline counts + dot score for a set of leads. */
export function pipelineSummary(leads) {
  const byStatus = Object.fromEntries(LEAD_STATUSES.map((s) => [s, 0]));
  let dots = 0;
  for (const l of leads) {
    const status = LEAD_STATUSES.includes(l.status) ? l.status : "new";
    byStatus[status] += 1;
    dots += DOT[status];
  }
  const total = leads.length;
  const sold = byStatus.sold;
  return {
    total, dots, byStatus, sold,
    active: total - sold - byStatus.not_interested - byStatus.spam - byStatus.dnc,
    conversionPct: total ? Math.round((sold / total) * 100) : 0,
  };
}

// ── proof of work ──────────────────────────────────────────────────────────
export const POW_KINDS = Object.freeze([
  "operation", "report", "counseling", "guide", "task", "draft", "feedback", "management", "review", "post", "engagement",
]);
export const POW_STATUSES = Object.freeze(["logged", "reviewed", "rejected"]);
export const POW_ROLES = Object.freeze([
  "cm", "manager", "hr", "cmo", "cfo", "cro", "cto", "president", "ceo", "co_president", "cio", "ht",
]);
export const isPowRole = (r) => POW_ROLES.includes(r);
// ── input validators ────────────────────────────────────────────────────────
// One place decides what a usable proof-of-work entry or salary rule looks like,
// so the SPA form, the API and the tests can never disagree.

export function validatePowLog(log) {
  const units = log.units ?? 1;
  if (!Number.isInteger(units) || units < 1 || units > 50) return "units must be a whole number between 1 and 50";
  const note = (log.note ?? "").trim();
  if (note.length < 8) return "say what you actually did (at least 8 characters)";
  if (note.length > 2000) return "keep the note under 2000 characters";
  if (log.link && !/^https?:\/\//i.test(log.link)) return "the link must start with http(s)://";
  return null;
}

export function validateSalaryRule(rule) {
  const { targetPoints, pointValue, baseAmount, poolBudgetBdt } = rule;
  if (!Number.isInteger(targetPoints) || targetPoints < 1 || targetPoints > 500) return "target points must be 1-500";
  if (!Number.isInteger(pointValue) || pointValue < 0) return "point value cannot be negative";
  if (!Number.isInteger(baseAmount) || baseAmount < 0) return "base amount cannot be negative";
  if (baseAmount === 0 && pointValue === 0) return "a rule that pays nothing is not a rule";
  if (poolBudgetBdt != null && poolBudgetBdt < 0) return "the pool budget cannot be negative";
  return null;
}


const C_LEVEL_KINDS = Object.freeze(["operation", "report", "counseling", "guide", "task", "draft", "feedback", "management", "review"]);

export const POW_KINDS_BY_ROLE = Object.freeze({
  cm: ["post", "engagement", "report", "task"],
  manager: ["management", "report", "review"],
  hr: ["management", "report", "review", "counseling"],
  cmo: C_LEVEL_KINDS, cfo: C_LEVEL_KINDS, cro: C_LEVEL_KINDS, cto: C_LEVEL_KINDS, president: C_LEVEL_KINDS,
  ceo: C_LEVEL_KINDS, co_president: C_LEVEL_KINDS, cio: C_LEVEL_KINDS, ht: C_LEVEL_KINDS,
});

/** Hard expectations. CM posts three times a day on all social accounts. */
export const POW_EXPECT = Object.freeze({ cm: Object.freeze({ post: Object.freeze({ perDay: 3 }) }) });

export const POW_REVIEWER = Object.freeze({
  cm: ["hr", "co_president"],
  hr: ["co_president"],
  manager: ["hr"],
  cio: ["cto"],
  ht: ["cto", "cio"],
  cmo: ["president", "ceo"], cfo: ["president", "ceo"], cro: ["president", "ceo"], cto: ["president", "ceo"],
  co_president: ["president", "ceo"],
  president: ["ceo"],
  ceo: ["president"],
});

export const allowedKinds = (role) => (isPowRole(role) ? POW_KINDS_BY_ROLE[role] : []);
export const kindAllowed = (role, kind) => allowedKinds(role).includes(kind);
export const canReviewRole = (reviewer, subject) => isPowRole(subject) && (POW_REVIEWER[subject] ?? []).includes(reviewer);
export const reviewableRoles = (reviewer) => POW_ROLES.filter((r) => (POW_REVIEWER[r] ?? []).includes(reviewer));
export const countsTowardExpectation = (status) => status !== "rejected";

export const MAX_RANGE_DAYS = 92;

export function dayError(day, today) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(`${day}T00:00:00Z`)) || addDays(day, 0) !== day) return "Invalid day";
  if (day > today) return "Day cannot be in the future";
  return null;
}
export function daysInRange(from, to) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}
export function rangeError(from, to) {
  if (dayError(from, "9999-12-31") || dayError(to, "9999-12-31")) return "Invalid date range";
  if (from > to) return "from must not be after to";
  if (daysInRange(from, to) > MAX_RANGE_DAYS) return `Range is limited to ${MAX_RANGE_DAYS} days`;
  return null;
}

/** Progress of `role` against POW_EXPECT over `days` days. `logs` must already be limited to that period. */
export function expectationProgress(role, logs, days = 1) {
  if (!isPowRole(role)) return [];
  const exp = POW_EXPECT[role] ?? {};
  return Object.entries(exp).map(([kind, e]) => {
    const expected = e.perDay * days;
    const actual = logs
      .filter((l) => l.kind === kind && countsTowardExpectation(l.status))
      .reduce((s, l) => s + (l.units ?? 1), 0);
    return { kind, expected, actual, ok: actual >= expected };
  });
}

/** Reviewer check that does not need the database. null = allowed so far. */
export function checkReviewer(subject, reviewer) {
  if (!canReviewRole(reviewer.role, subject.role)) return "wrong_role";
  if (subject.id === reviewer.id) return "own";
  return null;
}

// ── tasks ──────────────────────────────────────────────────────────────────
export const TASK_STATUSES = Object.freeze(["open", "claimed", "in_progress", "submitted", "approved", "rejected"]);
export const TASK_KINDS = Object.freeze(["outreach", "engagement", "post", "campaign", "custom"]);

const MOVES = {
  assignee: [
    ["open", "claimed"],
    ["claimed", "in_progress"],
    ["claimed", "open"],
    ["in_progress", "open"],
    ["in_progress", "submitted"],
    ["rejected", "in_progress"],
  ],
  reviewer: [
    ["submitted", "approved"],
    ["submitted", "rejected"],
  ],
  system: [["claimed", "approved"]],
};

export function canTaskTransition(from, to, actorKind) {
  return (MOVES[actorKind] ?? []).some(([f, t]) => f === from && t === to);
}
/** A task created with an assignee starts claimed; without one it goes to the open pool. */
export const initialTaskStatus = (hasAssignee) => (hasAssignee ? "claimed" : "open");
export function clampDone(done, delta, target) {
  return Math.max(0, Math.min(target, done + delta));
}
export const PROGRESS_STATUSES = Object.freeze(["claimed", "in_progress"]);
export const RELEASE_STATUSES = Object.freeze(["claimed", "in_progress"]);

// ── approvals ──────────────────────────────────────────────────────────────
export const APPROVAL_CHAINS = Object.freeze({
  campaign: ["co_president", "president", "cfo"],
  finance: ["president"],
  custom: ["president"],
  community_health: ["co_president"],
});
export const APPROVAL_KINDS = Object.freeze(Object.keys(APPROVAL_CHAINS));
export const isApprovalKind = (k) => Object.prototype.hasOwnProperty.call(APPROVAL_CHAINS, k);
export const chainFor = (kind) => APPROVAL_CHAINS[kind] ?? [];

/** After a decision on step `step` of a chain with `total` steps. Approve moves on (or finishes), reject ends the flow. */
export function applyDecision(total, step, decision) {
  if (decision === "rejected") return { status: "rejected", currentStep: step };
  return step >= total ? { status: "approved", currentStep: step } : { status: "pending", currentStep: step + 1 };
}

/** only while pending, only the role of the current step, never the requester. */
export function checkDecide(approval, stepRole, user) {
  if (approval.status !== "pending") return "not_pending";
  if (!stepRole || stepRole !== user.role) return "wrong_role";
  if (approval.requesterId === user.id) return "own_request";
  return "ok";
}

export function payloadError(payload) {
  if ("budget" in payload) {
    const b = payload.budget;
    if (typeof b !== "number" || !Number.isFinite(b) || b < 0 || b > 1e9) return "payload.budget must be a number between 0 and 1,000,000,000";
  }
  if (JSON.stringify(payload).length > 10_000) return "payload is too large";
  return null;
}

// ── navigation (single source for the SPA shell + API bootstrap) ───────────
export const NAV = Object.freeze([
  { href: "/nexta", label: "Overview", icon: "LayoutDashboard", perm: null },
  { href: "/nexta/people", label: "People", icon: "Users", perm: "user:read" },
  { href: "/nexta/hierarchy", label: "Hierarchy", icon: "Network", perm: "user:read" },
  { href: "/nexta/tasks", label: "Tasks", icon: "ListChecks", perm: null },
  { href: "/nexta/reports", label: "Reports", icon: "FileText", perm: null },
  { href: "/nexta/leads", label: "Leads", icon: "Target", perm: "lead:read" },
  { href: "/nexta/pow", label: "Proof of work", icon: "BadgeCheck", perm: "pow:log" },
  { href: "/nexta/approvals", label: "Approvals", icon: "Stamp", perm: "approval:create" },
  { href: "/nexta/salary", label: "Salary", icon: "Wallet", perm: null },
  { href: "/nexta/analytics", label: "Analytics", icon: "BarChart3", perm: "analytics:read" },
  { href: "/nexta/settings", label: "Settings", icon: "Settings", perm: "settings:edit" },
  // Role views over the same module API: each one is a different cut of data the
  // viewer is already allowed to read, so the perm here is the read perm the API
  // enforces, not a new privilege.
  { href: "/nexta/team", label: "My team", icon: "UsersRound", perm: "user:read" },
  { href: "/nexta/directory", label: "Directory", icon: "Contact", perm: "profile:read" },
  { href: "/nexta/interns", label: "Interns", icon: "GraduationCap", perm: "team:manage" },
  { href: "/nexta/workload", label: "Workload", icon: "Gauge", perm: null },
  { href: "/nexta/deadlines", label: "Deadlines", icon: "CalendarClock", perm: null },
  { href: "/nexta/inbox", label: "Inbox", icon: "Bell", perm: null },
  { href: "/nexta/profile", label: "My profile", icon: "IdCard", perm: null },
  { href: "/nexta/my-leads", label: "My leads", icon: "Hand", perm: "lead:work" },
  { href: "/nexta/lead-sources", label: "Lead sources", icon: "Radio", perm: "lead:read" },
  { href: "/nexta/pow-history", label: "Work log", icon: "History", perm: "pow:log" },
  { href: "/nexta/pow-standards", label: "Standards", icon: "Ruler", perm: "pow:review" },
  { href: "/nexta/decisions", label: "Decisions", icon: "GitBranch", perm: "approval:read_all" },
]);

/** Nav entries a role may see (null perm = everyone). */
export function navFor(role) {
  return NAV.filter((n) => !n.perm || can(role, n.perm));
}

export function landingPathFor(role) {
  return "/nexta";
}

// ── workspace limits (nexta_settings → enforced numbers) ────────────────────
// The settings endpoint writes a row; before the audit the API kept answering
// with the constants below and ignored it, so a CEO could "raise the intern cap
// to 8" and still be refused at 5. One resolver, used by /me, people-create and
// the SPA's standards screen.
export const DEFAULT_LIMITS = Object.freeze({
  maxInternsPerManager: MAX_INTERNS_PER_MANAGER,
  dailyMsgTarget: DAILY_MSG_TARGET,
  defaultTargetPoints: DEFAULT_TARGET_POINTS,
});

const limitInt = (value, fallback, max) =>
  Number.isInteger(value) && value > 0 ? Math.min(value, max) : fallback;

export function resolveLimits(settings) {
  const s = settings ?? {};
  return {
    maxInternsPerManager: limitInt(s.maxInternsPerManager, DEFAULT_LIMITS.maxInternsPerManager, 50),
    dailyMsgTarget: limitInt(s.dailyMsgTarget, DEFAULT_LIMITS.dailyMsgTarget, 500),
    defaultTargetPoints: limitInt(s.defaultTargetPoints, DEFAULT_LIMITS.defaultTargetPoints, 500),
  };
}

/** May `actorRole` edit / offboard / reassign a person who holds `targetRole`? */
export function canEditPerson(actorRole, targetRole) {
  if (!can(actorRole, "user:update")) return false;
  if (!isRole(targetRole)) return false;
  return actorRole === "ceo" || creatableRoles(actorRole).includes(targetRole);
}

// ── lead points (one formula for the pipeline card and payroll) ─────────────
/** Dot value of one lead; a 6-month sale is worth two extra dots. */
export function leadPoints(lead) {
  const status = LEAD_STATUSES.includes(lead?.status) ? lead.status : "new";
  const bonus = status === "sold" && lead?.plan === "6m" ? 2 : 0;
  return DOT[status] + bonus;
}

export function pointsFor(leads) {
  return leads.reduce((sum, lead) => sum + leadPoints(lead), 0);
}

// ── lead import ────────────────────────────────────────────────────────────
export const MAX_LEAD_IMPORT = 500;

/** Bangladeshi numbers land in one shape: digits only, local 0XXXXXXXXXX. */
export function normalizePhone(value) {
  if (value == null) return "";
  let digits = String(value).replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.length === 13 && digits.startsWith("880")) digits = `0${digits.slice(3)}`;
  if (digits.length < 6 || digits.length > 20) return "";
  return digits;
}

/**
 * Turn a pasted CSV/JSON batch into insert-ready leads.
 * Rejects, never silently drops: the caller reports `rejected` back to the user.
 * A phone is required here (that is what makes an import de-duplicable) and a
 * phone already in the workspace or earlier in the same file is a duplicate.
 */
export function normalizeLeadImport(rows, options = {}) {
  const max = options.max ?? MAX_LEAD_IMPORT;
  const seen = new Set((options.existingPhones ?? []).map(normalizePhone).filter(Boolean));
  const valid = [];
  const rejected = [];
  if (!Array.isArray(rows)) return { valid, rejected: [{ index: -1, reason: "rows must be an array" }], truncated: false };
  rows.slice(0, max).forEach((raw, index) => {
    const name = String(raw?.name ?? "").trim();
    if (name.length < 2 || name.length > 160) {
      rejected.push({ index, reason: "name must be 2-160 characters" });
      return;
    }
    const phone = normalizePhone(raw?.phone);
    if (!phone) {
      rejected.push({ index, reason: "a phone number is required to import a lead" });
      return;
    }
    if (seen.has(phone)) {
      rejected.push({ index, reason: `duplicate phone ${phone}` });
      return;
    }
    seen.add(phone);
    const company = raw?.company == null ? null : String(raw.company).trim().slice(0, 160) || null;
    const source = raw?.source == null ? "import" : String(raw.source).trim().slice(0, 40) || "import";
    valid.push({ name, phone, company, source });
  });
  return { valid, rejected, truncated: rows.length > max };
}
