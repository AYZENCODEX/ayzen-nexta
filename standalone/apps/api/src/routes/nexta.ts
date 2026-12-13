import { Router } from "express";
import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import {
  db,
  nextaApprovalsTable,
  nextaLeadsTable,
  nextaNotificationsTable,
  nextaPeopleTable,
  nextaPowLogsTable,
  nextaSalaryRulesTable,
  nextaSettingsTable,
  nextaTasksTable,
  nextaWorkspacesTable,
} from "@ayzen/nexta-db";
import {
  DAILY_MSG_TARGET,
  DEFAULT_SALARY_RULE,
  DEFAULT_TARGET_POINTS,
  MAX_LEAD_IMPORT,
  MAX_INTERNS_PER_MANAGER,
  addDays,
  applyDecision,
  can,
  canAny,
  canEditPerson,
  canTaskTransition,
  canTransition,
  canReviewRole,
  chainFor,
  checkDecide,
  computeSalary,
  creatableRoles,
  daysInRange,
  dhakaDay,
  dhakaMonth,
  expectationProgress,
  isInternRole,
  isPowRole,
  isRole,
  kindAllowed,
  landingPathFor,
  leadPoints,
  navFor,
  normalizeLeadImport,
  pipelineSummary,
  pointsFor,
  portalOf,
  rangeError,
  resolveLimits,
  scaleToBudget,
  validParent,
  validatePowLog,
  validateSalaryRule,
} from "@ayzen/nexta-core";
import type { Role } from "@ayzen/nexta-core";
import { requireAuth, getRequestUser } from "../adapters/auth";
import { lookupAccount } from "../adapters/identity";

/**
 * Nexta (module #10) — people ops.
 *
 * Every number that decides money or permission lives in @ayzen/nexta-core:
 * this router only persists, scopes to the caller's workspace and refuses the
 * moves the core says are illegal (a lead can never skip a stage, an intern can
 * never approve his own task, a CFO cannot sign his own campaign request).
 */
const router = Router();

type Actor = { userId: number };

/**
 * Which workspace does this login belong to?
 *
 * Before the audit this only ever matched `ownerUserId`, so an employee logging
 * in landed in a brand new empty tenant — and worse, `loadActor` found no person
 * row and every router fell back to the literal role "ceo". The lookup now walks
 * the real paths: owned workspace, a person row already linked to the login, then
 * an invite (a person row HR created with this email and no login yet), which the
 * login claims once and only once.
 */
async function findWorkspace(userId: number): Promise<number | null> {
  const [owned] = await db
    .select({ id: nextaWorkspacesTable.id })
    .from(nextaWorkspacesTable)
    .where(eq(nextaWorkspacesTable.ownerUserId, userId))
    .limit(1);
  if (owned) return owned.id;

  const [linked] = await db
    .select({ workspaceId: nextaPeopleTable.workspaceId })
    .from(nextaPeopleTable)
    .where(eq(nextaPeopleTable.userId, userId))
    .limit(1);
  if (linked) return linked.workspaceId;

  const emails = await accountEmails(userId);
  if (emails.length === 0) return null;
  const [invite] = await db
    .select({ id: nextaPeopleTable.id, workspaceId: nextaPeopleTable.workspaceId })
    .from(nextaPeopleTable)
    .where(
      and(
        isNull(nextaPeopleTable.userId),
        or(...emails.map((email) => eq(sql`lower(${nextaPeopleTable.email})`, email))),
      ),
    )
    .limit(1);
  if (!invite) return null;

  const [claimed] = await db
    .update(nextaPeopleTable)
    .set({ userId, updatedAt: new Date() })
    .where(and(eq(nextaPeopleTable.id, invite.id), isNull(nextaPeopleTable.userId)))
    .returning({ workspaceId: nextaPeopleTable.workspaceId });
  if (claimed) return claimed.workspaceId;

  // lost a claim race — read what the winner wrote
  const [again] = await db
    .select({ workspaceId: nextaPeopleTable.workspaceId })
    .from(nextaPeopleTable)
    .where(eq(nextaPeopleTable.userId, userId))
    .limit(1);
  return again?.workspaceId ?? invite.workspaceId;
}

async function accountEmails(userId: number): Promise<string[]> {
  const account = await lookupAccount(userId);
  return [account?.email, account?.ayzenEmail]
    .filter((value): value is string => typeof value === "string" && value.trim().length > 0)
    .map((value) => value.trim().toLowerCase());
}

/**
 * The first member of a new tenant is its founder, so they get a real person row
 * with role "ceo" — recorded, not assumed. Every other member arrives through a
 * person row or an invite created by HR.
 */
async function ensureWorkspace(userId: number): Promise<number> {
  const found = await findWorkspace(userId);
  if (found) return found;
  const [created] = await db
    .insert(nextaWorkspacesTable)
    .values({ name: "AYZEN", ownerUserId: userId })
    .returning({ id: nextaWorkspacesTable.id });
  await db.insert(nextaSettingsTable).values({ workspaceId: created.id }).onConflictDoNothing();
  const account = await lookupAccount(userId);
  await db.insert(nextaPeopleTable).values({
    workspaceId: created.id,
    userId,
    name: account?.displayName?.trim() || account?.username || "Founder",
    email: account?.email ?? null,
    role: "ceo",
    status: "active",
    joinedDay: dhakaDay(),
  });
  return created.id;
}

async function loadActor(workspaceId: number, actor: Actor) {
  const [person] = await db
    .select()
    .from(nextaPeopleTable)
    .where(and(eq(nextaPeopleTable.workspaceId, workspaceId), eq(nextaPeopleTable.userId, actor.userId)))
    .limit(1);
  return person ?? null;
}

/**
 * The caller's person row, or a 403. There is no implicit role: a login with no
 * person record in the workspace is refused instead of silently becoming CEO.
 */
async function actorOf(
  res: import("express").Response,
  workspaceId: number,
  userId: number,
): Promise<typeof nextaPeopleTable.$inferSelect | null> {
  const person = await loadActor(workspaceId, { userId });
  if (!person) deny(res, 403, "no nexta person record for this login in this workspace");
  return person;
}

async function settingsOf(workspaceId: number) {
  const [row] = await db
    .select()
    .from(nextaSettingsTable)
    .where(eq(nextaSettingsTable.workspaceId, workspaceId))
    .limit(1);
  return resolveLimits(row);
}

/** Every active person of the workspace, the org tree and the intern counts. */
async function rosterOf(workspaceId: number) {
  return db.select().from(nextaPeopleTable).where(eq(nextaPeopleTable.workspaceId, workspaceId));
}

/** One person, always scoped to the workspace — never a bare id lookup. */
async function loadPerson(workspaceId: number, id: number) {
  if (!Number.isInteger(id) || id <= 0) return null;
  const [row] = await db
    .select()
    .from(nextaPeopleTable)
    .where(and(eq(nextaPeopleTable.workspaceId, workspaceId), eq(nextaPeopleTable.id, id)))
    .limit(1);
  return row ?? null;
}

function descendantsOf(rows: Array<{ id: number; managerId: number | null }>, rootId: number): Set<number> {
  const children = new Map<number, number[]>();
  rows.forEach((row) => {
    if (row.managerId == null) return;
    children.set(row.managerId, [...(children.get(row.managerId) ?? []), row.id]);
  });
  const seen = new Set<number>();
  const stack = [...(children.get(rootId) ?? [])];
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    stack.push(...(children.get(id) ?? []));
  }
  return seen;
}

function deny(res: import("express").Response, code: number, error: string): void {
  res.status(code).json({ error });
}

/**
 * Drop one inbox row for a person. Best effort on purpose: a notification is a
 * convenience, so a failed insert must never roll back or 500 the real action
 * (an approval decision, a review) that triggered it.
 */
async function notify(
  workspaceId: number,
  personId: number | null | undefined,
  entry: { kind: string; title: string; body?: string | null; href?: string | null },
): Promise<void> {
  if (!personId) return;
  try {
    await db.insert(nextaNotificationsTable).values({
      workspaceId,
      personId,
      kind: entry.kind,
      title: entry.title,
      body: entry.body ?? null,
      href: entry.href ?? null,
    });
  } catch {
    /* a missed notification is not a failed action */
  }
}

const personInput = z.object({
  name: z.string().min(2).max(120),
  email: z.string().email().optional(),
  phone: z.string().max(40).optional(),
  role: z.string().min(2).max(30),
  pool: z.enum(["marketing", "community", "support", "it"]).optional(),
  managerId: z.number().int().positive().nullable().optional(),
  telegramHandle: z.string().max(64).optional(),
});

const leadInput = z.object({
  name: z.string().min(1).max(160),
  company: z.string().max(160).optional(),
  phone: z.string().max(40).optional(),
  ownerId: z.number().int().positive().optional(),
  source: z.string().max(40).optional(),
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

const taskInput = z.object({
  title: z.string().min(2).max(200),
  brief: z.string().max(4000).optional(),
  kind: z.enum(["outreach", "engagement", "post", "campaign", "custom"]).optional(),
  assigneeId: z.number().int().positive().nullable().optional(),
  reviewerId: z.number().int().positive().nullable().optional(),
  target: z.number().int().min(1).max(10_000).optional(),
  dueDay: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

// ── bootstrap ───────────────────────────────────────────────────────────────
router.get("/nexta/me", requireAuth, async (req, res): Promise<void> => {
  const auth = getRequestUser(req);
  if (!auth) return deny(res, 401, "unauthorized");
  const workspaceId = await ensureWorkspace(auth.userId);
  const person = await loadActor(workspaceId, { userId: auth.userId });
  // No person row, no role. The old fallback handed "ceo" to any login without
  // a person record, which is exactly the escalation this audit closes.
  if (!person) return deny(res, 403, "no nexta person record for this login");
  const role = person.role as Role;
  const limits = await settingsOf(workspaceId);
  res.json({
    workspace: { id: workspaceId, name: "AYZEN", module: "nexta", order: 10 },
    person: { id: person.id, name: person.name, role: person.role, pool: person.pool },
    role,
    portal: portalOf(role),
    landing: landingPathFor(role),
    nav: navFor(role),
    limits,
  });
});

// ── people + hierarchy ──────────────────────────────────────────────────────
router.get("/nexta/people", requireAuth, async (req, res): Promise<void> => {
  const auth = getRequestUser(req)!;
  const workspaceId = await ensureWorkspace(auth.userId);
  const actor = await actorOf(res, workspaceId, auth.userId);
  if (!actor) return;
  const portal = typeof req.query.portal === "string" ? req.query.portal : null;
  const rows = await db
    .select()
    .from(nextaPeopleTable)
    .where(eq(nextaPeopleTable.workspaceId, workspaceId))
    .orderBy(desc(nextaPeopleTable.createdAt));
  const people = portal ? rows.filter((p) => portalOf(p.role) === portal) : rows;
  res.json({ people, count: people.length });
});

router.post("/nexta/people", requireAuth, async (req, res): Promise<void> => {
  const auth = getRequestUser(req)!;
  const workspaceId = await ensureWorkspace(auth.userId);
  const actor = await actorOf(res, workspaceId, auth.userId);
  if (!actor) return;
  const actorRole = actor.role as Role;
  if (!can(actorRole, "user:create")) return deny(res, 403, "you cannot create people");
  const parsed = personInput.safeParse(req.body);
  if (!parsed.success) return deny(res, 400, parsed.error.issues[0]?.message ?? "invalid person");
  const input = parsed.data;
  if (!creatableRoles(actorRole).includes(input.role as Role) && actorRole !== "ceo") {
    return deny(res, 403, `a ${actorRole} cannot create a ${input.role}`);
  }
  const limits = await settingsOf(workspaceId);
  if (input.managerId) {
    const [manager] = await db
      .select()
      .from(nextaPeopleTable)
      .where(and(eq(nextaPeopleTable.workspaceId, workspaceId), eq(nextaPeopleTable.id, input.managerId)))
      .limit(1);
    if (!manager) return deny(res, 400, "manager not found");
    if (!validParent(input.role as Role, manager.role as Role)) {
      return deny(res, 400, `a ${input.role} cannot report to a ${manager.role}`);
    }
    if (isInternRole(input.role)) {
      const [{ n }] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(nextaPeopleTable)
        .where(
          and(
            eq(nextaPeopleTable.workspaceId, workspaceId),
            eq(nextaPeopleTable.managerId, manager.id),
            eq(nextaPeopleTable.status, "active"),
          ),
        );
      if (n >= limits.maxInternsPerManager) {
        return deny(res, 409, `${manager.name} already carries ${limits.maxInternsPerManager} interns`);
      }
    }
  }
  const [row] = await db
    .insert(nextaPeopleTable)
    .values({
      workspaceId,
      name: input.name,
      email: input.email,
      phone: input.phone,
      role: input.role,
      pool: input.pool,
      managerId: input.managerId ?? null,
      telegramHandle: input.telegramHandle,
      joinedDay: dhakaDay(),
      userId: null,
    })
    .returning();
  res.status(201).json({ person: row });
});

const personUpdateInput = z.object({
  name: z.string().min(2).max(120).optional(),
  email: z.string().email().nullable().optional(),
  phone: z.string().max(40).nullable().optional(),
  role: z.string().min(2).max(30).optional(),
  pool: z.enum(["marketing", "community", "support", "it"]).nullable().optional(),
  managerId: z.number().int().positive().nullable().optional(),
  telegramHandle: z.string().max(64).nullable().optional(),
  status: z.enum(["active", "offboarded"]).optional(),
});

/**
 * Edit / re-parent / offboard a person.
 *
 * The twelve role screens let HR walk the directory, but before this endpoint the
 * only person write was "create" — a promotion, a manager swap or an offboarding
 * had no API at all. Every guard lives here too: the role ladder, the reporting
 * rules, no cycles, no self-managed reports, the settings intern cap, and a hard
 * stop on offboarding somebody who still has reports.
 */
router.patch("/nexta/people/:id", requireAuth, async (req, res): Promise<void> => {
  const auth = getRequestUser(req)!;
  const workspaceId = await ensureWorkspace(auth.userId);
  const actor = await actorOf(res, workspaceId, auth.userId);
  if (!actor) return;
  const actorRole = actor.role as Role;
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return deny(res, 400, "invalid person id");
  const parsed = personUpdateInput.safeParse(req.body ?? {});
  if (!parsed.success) return deny(res, 400, parsed.error.issues[0]?.message ?? "invalid person update");
  const input = parsed.data;
  if (Object.keys(input).length === 0) return deny(res, 400, "nothing to change");

  const roster = await rosterOf(workspaceId);
  const target = roster.find((p) => p.id === id);
  if (!target) return deny(res, 404, "person not found in this workspace");
  const targetRole = target.role as Role;
  if (!canEditPerson(actorRole, targetRole)) return deny(res, 403, `a ${actorRole} cannot edit a ${targetRole}`);

  const nextRole = (input.role ?? target.role) as Role;
  const roleChanged = nextRole !== targetRole;
  if (roleChanged) {
    if (!canEditPerson(actorRole, nextRole)) return deny(res, 403, `a ${actorRole} cannot make someone a ${nextRole}`);
    if (target.userId != null && target.userId === actor.userId) return deny(res, 403, "you cannot change your own role");
    if (targetRole === "ceo") return deny(res, 403, "the founder's role cannot be changed");
  }

  const limits = await settingsOf(workspaceId);
  let nextManagerId: number | null = target.managerId;
  const managerTouched = input.managerId !== undefined || roleChanged;
  if (input.managerId !== undefined && input.managerId === target.id) {
    return deny(res, 400, "a person cannot manage themselves");
  }
  if (managerTouched) {
    nextManagerId = input.managerId !== undefined ? input.managerId ?? null : target.managerId;
    if (nextManagerId != null) {
      const manager = roster.find((p) => p.id === nextManagerId);
      if (!manager) return deny(res, 400, "manager not found in this workspace");
      if (manager.status !== "active") return deny(res, 400, `${manager.name} is offboarded`);
      if (!validParent(nextRole, manager.role as Role)) {
        return deny(res, 400, `a ${nextRole} cannot report to a ${manager.role}`);
      }
      if (descendantsOf(roster, target.id).has(manager.id)) {
        return deny(res, 400, `${manager.name} already reports to ${target.name} (cycle)`);
      }
      if (isInternRole(nextRole)) {
        const carried = roster.filter(
          (p) => p.managerId === manager.id && p.status === "active" && p.id !== target.id && isInternRole(p.role),
        ).length;
        if (carried >= limits.maxInternsPerManager) {
          return deny(res, 409, `${manager.name} already carries ${limits.maxInternsPerManager} interns`);
        }
      }
    }
  }

  const nextStatus = input.status ?? target.status;
  if (nextStatus === "offboarded" && target.status !== "offboarded") {
    const reports = roster.filter((p) => p.managerId === target.id && p.status === "active");
    if (reports.length > 0) {
      return deny(res, 409, `reassign ${reports.length} report(s) before offboarding ${target.name}`);
    }
  }

  const patch: Record<string, unknown> = { updatedAt: new Date() };
  if (input.name !== undefined) patch.name = input.name.trim();
  if (input.email !== undefined) patch.email = input.email?.trim().toLowerCase() ?? null;
  if (input.phone !== undefined) patch.phone = input.phone?.trim() ?? null;
  if (input.pool !== undefined) patch.pool = input.pool;
  if (input.telegramHandle !== undefined) patch.telegramHandle = input.telegramHandle?.trim() ?? null;
  if (roleChanged) patch.role = nextRole;
  if (managerTouched) patch.managerId = nextManagerId;
  if (input.status !== undefined) {
    patch.status = input.status;
    patch.offboardedDay = input.status === "offboarded" ? dhakaDay() : null;
  }

  const [updated] = await db
    .update(nextaPeopleTable)
    .set(patch)
    .where(and(eq(nextaPeopleTable.workspaceId, workspaceId), eq(nextaPeopleTable.id, id)))
    .returning();
  if (!updated) return deny(res, 404, "person not found in this workspace");

  if (roleChanged) {
    await notify(workspaceId, target.id, {
      kind: "role",
      title: `you are now ${nextRole}`,
      body: `${actor.name} changed your role.`,
      href: "/nexta/profile",
    });
  }
  if (managerTouched && nextManagerId !== target.managerId) {
    const managerName = nextManagerId == null ? null : roster.find((p) => p.id === nextManagerId)?.name ?? null;
    await notify(workspaceId, target.id, {
      kind: "manager",
      title: managerName ? `you now report to ${managerName}` : "you no longer report to a manager",
      body: `${actor.name} updated the org tree.`,
      href: "/nexta/profile",
    });
    if (nextManagerId != null) {
      await notify(workspaceId, nextManagerId, {
        kind: "manager",
        title: `${updated.name} now reports to you`,
        body: `${actor.name} re-parented the team.`,
        href: "/nexta/team",
      });
    }
  }
  res.json({ person: updated });
});

router.get("/nexta/hierarchy", requireAuth, async (req, res): Promise<void> => {
  const auth = getRequestUser(req)!;
  const workspaceId = await ensureWorkspace(auth.userId);
  const actor = await actorOf(res, workspaceId, auth.userId);
  if (!actor) return;
  const rows = await db.select().from(nextaPeopleTable).where(eq(nextaPeopleTable.workspaceId, workspaceId));
  type Node = { id: number; name: string; role: string; pool: string | null; status: string; children: Node[] };
  const nodes = new Map<number, Node & { managerId: number | null }>(
    rows.map((p) => [p.id, { id: p.id, name: p.name, role: p.role, pool: p.pool, status: p.status, children: [], managerId: p.managerId }]),
  );
  const roots: Node[] = [];
  for (const node of nodes.values()) {
    const parent = node.managerId ? nodes.get(node.managerId) : null;
    if (parent) parent.children.push(node);
    else roots.push(node);
  }
  const depthOf = (node: Node, depth = 0): number => (node.children.length ? Math.max(...node.children.map((c) => depthOf(c, depth + 1))) : depth);
  res.json({ roots, depth: roots.length ? Math.max(...roots.map((r) => depthOf(r))) : 0, total: rows.length });
});

// ── leads (dot pipeline) ────────────────────────────────────────────────────
router.get("/nexta/leads", requireAuth, async (req, res): Promise<void> => {
  const auth = getRequestUser(req)!;
  const workspaceId = await ensureWorkspace(auth.userId);
  const actor = await actorOf(res, workspaceId, auth.userId);
  if (!actor) return;
  const day = typeof req.query.day === "string" ? req.query.day : null;
  const ownerId = typeof req.query.ownerId === "string" ? Number(req.query.ownerId) : null;
  const filters = [eq(nextaLeadsTable.workspaceId, workspaceId)];
  if (day) filters.push(eq(nextaLeadsTable.day, day));
  if (ownerId && Number.isFinite(ownerId)) filters.push(eq(nextaLeadsTable.ownerId, ownerId));
  const rows = await db.select().from(nextaLeadsTable).where(and(...filters)).orderBy(desc(nextaLeadsTable.updatedAt)).limit(500);
  const summary = pipelineSummary(rows);
  res.json({ leads: rows, pipeline: { ...summary, dotsByLead: undefined } });
});

router.post("/nexta/leads", requireAuth, async (req, res): Promise<void> => {
  const auth = getRequestUser(req)!;
  const workspaceId = await ensureWorkspace(auth.userId);
  const actor = await actorOf(res, workspaceId, auth.userId);
  if (!actor) return;
  const role = actor.role as Role;
  // "lead:create" never existed in PERMS, so this route 403'd for every role
  // including the CEO. One person logs their own lead; the pipeline owners import
  // and assign in bulk.
  if (!canAny(role, ["lead:work", "lead:claim", "lead:import", "lead:assign"])) {
    return deny(res, 403, "you cannot add leads");
  }
  const parsed = leadInput.safeParse(req.body);
  if (!parsed.success) return deny(res, 400, parsed.error.issues[0]?.message ?? "invalid lead");
  const ownerId = parsed.data.ownerId ?? actor.id;
  if (ownerId !== actor.id) {
    if (!can(role, "lead:assign")) return deny(res, 403, "you cannot assign leads to someone else");
    const owner = await loadPerson(workspaceId, ownerId);
    if (!owner) return deny(res, 400, "lead owner not found in this workspace");
    if (owner.status !== "active") return deny(res, 400, `${owner.name} is offboarded`);
  }
  const day = parsed.data.day ?? dhakaDay();
  if (day > dhakaDay()) return deny(res, 400, "a lead cannot be dated in the future");
  const [row] = await db
    .insert(nextaLeadsTable)
    .values({
      workspaceId,
      ownerId,
      name: parsed.data.name,
      company: parsed.data.company,
      phone: parsed.data.phone,
      source: parsed.data.source ?? "manual",
      day,
      status: "new",
    })
    .returning();
  res.status(201).json({ lead: row });
});

/**
 * Bulk lead import — the intern dashboard's "paste your sheet" flow.
 * Rows are normalised and rejected per row (name required, phone normalised to
 * the Dhaka `01…` form), so one bad row cannot sink the batch.
 */
router.post("/nexta/leads/import", requireAuth, async (req, res): Promise<void> => {
  const auth = getRequestUser(req)!;
  const workspaceId = await ensureWorkspace(auth.userId);
  const actor = await actorOf(res, workspaceId, auth.userId);
  if (!actor) return;
  const role = actor.role as Role;
  if (!canAny(role, ["lead:import", "lead:assign"])) return deny(res, 403, "you cannot import leads");
  const parsed = z
    .object({
      ownerId: z.number().int().positive().optional(),
      day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      source: z.string().max(40).optional(),
      rows: z.array(z.unknown()).min(1).max(MAX_LEAD_IMPORT),
    })
    .safeParse(req.body);
  if (!parsed.success) return deny(res, 400, parsed.error.issues[0]?.message ?? "invalid import");
  const ownerId = parsed.data.ownerId ?? actor.id;
  const owner = await loadPerson(workspaceId, ownerId);
  if (!owner) return deny(res, 400, "lead owner not found in this workspace");
  if (ownerId !== actor.id && !can(role, "lead:assign")) return deny(res, 403, "you cannot import for someone else");
  const day = parsed.data.day ?? dhakaDay();
  if (day > dhakaDay()) return deny(res, 400, "a lead cannot be dated in the future");

  const result = normalizeLeadImport(parsed.data.rows);
  if (result.valid.length === 0) {
    res.status(422).json({ imported: 0, rejected: result.rejected.length, rows: result.rejected });
    return;
  }
  const inserted = await db
    .insert(nextaLeadsTable)
    .values(
      result.valid.map((r) => ({
        workspaceId,
        ownerId,
        name: r.name,
        company: r.company,
        phone: r.phone,
        source: parsed.data.source ?? r.source ?? "import",
        day,
        status: "new",
      })),
    )
    .returning({ id: nextaLeadsTable.id });
  res.status(201).json({
    imported: inserted.length,
    rejected: result.rejected.length,
    truncated: result.truncated,
    rows: result.rejected,
  });
});

router.post("/nexta/leads/:id/status", requireAuth, async (req, res): Promise<void> => {
  const auth = getRequestUser(req)!;
  const workspaceId = await ensureWorkspace(auth.userId);
  const actor = await actorOf(res, workspaceId, auth.userId);
  if (!actor) return;
  const role = actor.role as Role;
  const id = Number(req.params.id);
  const body = z.object({ status: z.string(), plan: z.enum(["1m", "6m"]).optional(), note: z.string().max(2000).optional() }).safeParse(req.body);
  if (!body.success) return deny(res, 400, "invalid status");
  const [lead] = await db
    .select()
    .from(nextaLeadsTable)
    .where(and(eq(nextaLeadsTable.workspaceId, workspaceId), eq(nextaLeadsTable.id, id)))
    .limit(1);
  if (!lead) return deny(res, 404, "lead not found");
  // An intern may only move the leads they own; managers/HR can move any.
  const manages = canAny(role, ["lead:assign", "lead:read"]);
  if (!manages && (!can(role, "lead:work") || lead.ownerId !== actor.id)) {
    return deny(res, 403, "you can only work your own leads");
  }
  if (!canTransition(lead.status as never, body.data.status as never)) {
    return deny(res, 409, `a lead cannot go from ${lead.status} to ${body.data.status}`);
  }
  if (body.data.status === "sold" && !body.data.plan) return deny(res, 400, "a sold lead needs a plan");
  if (lead.status === "sold") return deny(res, 409, "this lead is already closed");
  const [row] = await db
    .update(nextaLeadsTable)
    .set({
      status: body.data.status,
      plan: body.data.status === "sold" ? body.data.plan ?? lead.plan : lead.plan,
      note: body.data.note ?? lead.note,
      updatedAt: new Date(),
    })
    .where(and(eq(nextaLeadsTable.workspaceId, workspaceId), eq(nextaLeadsTable.id, id)))
    .returning();
  if (body.data.status === "sold" && row) {
    await notify(workspaceId, lead.ownerId, {
      kind: "sale",
      title: `sold: ${lead.name}`,
      body: `${leadPoints({ status: "sold", plan: body.data.plan ?? "1m" })} point(s) for the ${body.data.plan ?? "1m"} plan.`,
      href: "/nexta/leads",
    });
  }
  res.json({ lead: row, dot: row ? leadPoints(row) : 0 });
});

/** Reassign / edit a lead's owner — used by the manager and HR screens. */
router.patch("/nexta/leads/:id", requireAuth, async (req, res): Promise<void> => {
  const auth = getRequestUser(req)!;
  const workspaceId = await ensureWorkspace(auth.userId);
  const actor = await actorOf(res, workspaceId, auth.userId);
  if (!actor) return;
  const role = actor.role as Role;
  const id = Number(req.params.id);
  const parsed = z
    .object({
      ownerId: z.number().int().positive().optional(),
      name: z.string().min(2).max(120).optional(),
      company: z.string().max(120).nullable().optional(),
      phone: z.string().max(40).nullable().optional(),
      note: z.string().max(2000).nullable().optional(),
    })
    .safeParse(req.body ?? {});
  if (!parsed.success) return deny(res, 400, parsed.error.issues[0]?.message ?? "invalid lead update");
  if (Object.keys(parsed.data).length === 0) return deny(res, 400, "nothing to change");
  const [lead] = await db
    .select()
    .from(nextaLeadsTable)
    .where(and(eq(nextaLeadsTable.workspaceId, workspaceId), eq(nextaLeadsTable.id, id)))
    .limit(1);
  if (!lead) return deny(res, 404, "lead not found");
  const owns = lead.ownerId === actor.id;
  if (parsed.data.ownerId !== undefined && parsed.data.ownerId !== lead.ownerId) {
    if (!can(role, "lead:assign")) return deny(res, 403, "you cannot reassign leads");
    const owner = await loadPerson(workspaceId, parsed.data.ownerId);
    if (!owner) return deny(res, 400, "lead owner not found in this workspace");
    if (owner.status !== "active") return deny(res, 400, `${owner.name} is offboarded`);
  } else if (!owns && !canAny(role, ["lead:assign", "lead:read"])) {
    return deny(res, 403, "you can only edit your own leads");
  }
  const patch: Record<string, unknown> = { updatedAt: new Date() };
  if (parsed.data.ownerId !== undefined) patch.ownerId = parsed.data.ownerId;
  if (parsed.data.name !== undefined) patch.name = parsed.data.name.trim();
  if (parsed.data.company !== undefined) patch.company = parsed.data.company;
  if (parsed.data.phone !== undefined) patch.phone = parsed.data.phone;
  if (parsed.data.note !== undefined) patch.note = parsed.data.note;
  const [row] = await db
    .update(nextaLeadsTable)
    .set(patch)
    .where(and(eq(nextaLeadsTable.workspaceId, workspaceId), eq(nextaLeadsTable.id, id)))
    .returning();
  if (parsed.data.ownerId !== undefined && parsed.data.ownerId !== lead.ownerId) {
    await notify(workspaceId, parsed.data.ownerId, {
      kind: "lead",
      title: `${row?.name ?? lead.name} is yours`,
      body: `${actor.name} assigned you a lead.`,
      href: "/nexta/leads",
    });
  }
  res.json({ lead: row });
});

// ── tasks ───────────────────────────────────────────────────────────────────
router.get("/nexta/tasks", requireAuth, async (req, res): Promise<void> => {
  const auth = getRequestUser(req)!;
  const workspaceId = await ensureWorkspace(auth.userId);
  const actor = await actorOf(res, workspaceId, auth.userId);
  if (!actor) return;
  const status = typeof req.query.status === "string" ? req.query.status : null;
  const filters = [eq(nextaTasksTable.workspaceId, workspaceId)];
  if (status) filters.push(eq(nextaTasksTable.status, status));
  const rows = await db.select().from(nextaTasksTable).where(and(...filters)).orderBy(desc(nextaTasksTable.createdAt)).limit(500);
  res.json({ tasks: rows, open: rows.filter((t) => !["approved", "rejected"].includes(t.status)).length });
});

router.post("/nexta/tasks", requireAuth, async (req, res): Promise<void> => {
  const auth = getRequestUser(req)!;
  const workspaceId = await ensureWorkspace(auth.userId);
  const parsed = taskInput.safeParse(req.body);
  if (!parsed.success) return deny(res, 400, parsed.error.issues[0]?.message ?? "invalid task");
  const actor = await actorOf(res, workspaceId, auth.userId);
  if (!actor) return;
  if (!can(actor.role as Role, "task:assign")) return deny(res, 403, "you cannot assign tasks");
  const [row] = await db
    .insert(nextaTasksTable)
    .values({
      workspaceId,
      title: parsed.data.title,
      brief: parsed.data.brief,
      kind: parsed.data.kind ?? "custom",
      assigneeId: parsed.data.assigneeId ?? null,
      reviewerId: parsed.data.reviewerId ?? actor?.id ?? null,
      target: parsed.data.target ?? 1,
      dueDay: parsed.data.dueDay,
      status: parsed.data.assigneeId ? "claimed" : "open",
    })
    .returning();
  await notify(workspaceId, row.assigneeId, {
    kind: "task",
    title: `New task: ${row.title}`,
    body: row.dueDay ? `due ${row.dueDay}` : "no due day",
    href: "/nexta/tasks",
  });
  res.status(201).json({ task: row });
});

router.post("/nexta/tasks/:id/move", requireAuth, async (req, res): Promise<void> => {
  const auth = getRequestUser(req)!;
  const workspaceId = await ensureWorkspace(auth.userId);
  const id = Number(req.params.id);
  const body = z.object({ status: z.string(), done: z.number().int().min(0).optional(), evidence: z.string().max(4000).optional() }).safeParse(req.body);
  if (!body.success) return deny(res, 400, "invalid move");
  const [task] = await db
    .select()
    .from(nextaTasksTable)
    .where(and(eq(nextaTasksTable.workspaceId, workspaceId), eq(nextaTasksTable.id, id)))
    .limit(1);
  if (!task) return deny(res, 404, "task not found");
  const actor = await actorOf(res, workspaceId, auth.userId);
  if (!actor) return;
  const isAssignee = actor ? actor.id === task.assigneeId : false;
  const isReviewer = actor ? actor.id === task.reviewerId : false;
  const actorKind = isReviewer ? "reviewer" : isAssignee ? "assignee" : "system";
  if (!canTaskTransition(task.status as never, body.data.status as never, actorKind)) {
    return deny(res, 403, `${actorKind} cannot move ${task.status} to ${body.data.status}`);
  }
  const nextDone = body.data.done ?? task.done;
  if (body.data.status === "approved" && nextDone < task.target) return deny(res, 409, "the target is not met yet");
  const [row] = await db
    .update(nextaTasksTable)
    .set({
      status: body.data.status,
      done: Math.max(0, Math.min(nextDone, task.target)),
      evidence: body.data.evidence ?? task.evidence,
      updatedAt: new Date(),
    })
    .where(and(eq(nextaTasksTable.workspaceId, workspaceId), eq(nextaTasksTable.id, id)))
    .returning();
  res.json({ task: row });
});

// ── proof of work ───────────────────────────────────────────────────────────
router.get("/nexta/pow", requireAuth, async (req, res): Promise<void> => {
  const auth = getRequestUser(req)!;
  const workspaceId = await ensureWorkspace(auth.userId);
  const actor = await actorOf(res, workspaceId, auth.userId);
  if (!actor) return;
  const day = typeof req.query.day === "string" ? req.query.day : dhakaDay();
  const personId = typeof req.query.personId === "string" ? Number(req.query.personId) : null;
  // Proof of work is personal output: reviewing somebody else's logs is a
  // management action, so everyone else is pinned to their own person id.
  const seesAllPow = canAny(actor.role as Role, ["pow:review", "user:update"]);
  const filters = [eq(nextaPowLogsTable.workspaceId, workspaceId), eq(nextaPowLogsTable.day, day)];
  if (!seesAllPow) filters.push(eq(nextaPowLogsTable.personId, actor.id));
  else if (personId && Number.isFinite(personId)) filters.push(eq(nextaPowLogsTable.personId, personId));
  const logs = await db.select().from(nextaPowLogsTable).where(and(...filters)).orderBy(desc(nextaPowLogsTable.createdAt));
  const people = await db
    .select({ id: nextaPeopleTable.id, name: nextaPeopleTable.name, role: nextaPeopleTable.role })
    .from(nextaPeopleTable)
    .where(eq(nextaPeopleTable.workspaceId, workspaceId));
  const progress = people
    .filter((p) => isPowRole(p.role) && (seesAllPow || p.id === actor.id))
    .map((p) => ({
      person: p,
      items: expectationProgress(
        p.role,
        logs.filter((l) => l.personId === p.id).map((l) => ({ kind: l.kind, units: l.units, status: l.status })),
      ),
    }));
  res.json({ day, logs, progress });
});

/**
 * The last N Dhaka days of proof of work in one round trip.
 *
 * The screen used to fan out seven GET /nexta/pow?day= calls; that is seven
 * round trips for one table and seven chances to render a failed day as "no
 * output". One query, one answer, same visibility rules as the single day.
 */
router.get("/nexta/pow/history", requireAuth, async (req, res): Promise<void> => {
  const auth = getRequestUser(req)!;
  const workspaceId = await ensureWorkspace(auth.userId);
  const actor = await actorOf(res, workspaceId, auth.userId);
  if (!actor) return;
  const daysWanted = Math.min(31, Math.max(1, Number(req.query.days ?? 7) || 7));
  const today = dhakaDay();
  const dayList: string[] = [];
  for (let i = 0; i < daysWanted; i += 1) dayList.push(addDays(today, -i));
  const seesAllPow = canAny(actor.role as Role, ["pow:review", "user:update"]);
  const filters = [
    eq(nextaPowLogsTable.workspaceId, workspaceId),
    inArray(nextaPowLogsTable.day, dayList),
  ];
  if (!seesAllPow) filters.push(eq(nextaPowLogsTable.personId, actor.id));
  const logs = await db
    .select()
    .from(nextaPowLogsTable)
    .where(and(...filters))
    .orderBy(desc(nextaPowLogsTable.day), desc(nextaPowLogsTable.createdAt));
  const byDay = new Map<string, typeof logs>();
  for (const d of dayList) byDay.set(d, []);
  for (const log of logs) byDay.get(log.day)?.push(log);
  res.json({
    from: dayList[dayList.length - 1]!,
    to: today,
    scope: seesAllPow ? "workspace" : "self",
    days: dayList.map((d) => ({ day: d, logs: byDay.get(d) ?? [] })),
    logs,
  });
});

router.post("/nexta/pow", requireAuth, async (req, res): Promise<void> => {
  const auth = getRequestUser(req)!;
  const workspaceId = await ensureWorkspace(auth.userId);
  const body = z.object({ personId: z.number().int().positive(), kind: z.string(), units: z.number().int().min(1).max(50).optional(), note: z.string().max(2000).optional(), link: z.string().max(500).optional(), day: z.string().optional() }).safeParse(req.body);
  if (!body.success) return deny(res, 400, "invalid log");
  const actor = await actorOf(res, workspaceId, auth.userId);
  if (!actor) return;
  const [person] = await db
    .select()
    .from(nextaPeopleTable)
    .where(and(eq(nextaPeopleTable.workspaceId, workspaceId), eq(nextaPeopleTable.id, body.data.personId)))
    .limit(1);
  if (!person) return deny(res, 404, "person not found");
  // You log your own work. Logging for somebody else is a management action.
  if (person.id !== actor.id && !canAny(actor.role as Role, ["pow:review", "user:update"])) {
    return deny(res, 403, "you can only log proof of work for yourself");
  }
  if (!kindAllowed(person.role, body.data.kind)) return deny(res, 409, `a ${person.role} cannot log ${body.data.kind}`);
  const check = validatePowLog({ kind: body.data.kind, units: body.data.units ?? 1, note: body.data.note, link: body.data.link });
  if (check) return deny(res, 400, check);
  const [row] = await db
    .insert(nextaPowLogsTable)
    .values({
      workspaceId,
      personId: person.id,
      kind: body.data.kind,
      units: body.data.units ?? 1,
      note: body.data.note,
      link: body.data.link,
      day: body.data.day ?? dhakaDay(),
      status: "logged",
    })
    .returning();
  res.status(201).json({ log: row });
});

router.post("/nexta/pow/:id/review", requireAuth, async (req, res): Promise<void> => {
  const auth = getRequestUser(req)!;
  const workspaceId = await ensureWorkspace(auth.userId);
  const id = Number(req.params.id);
  const body = z.object({ decision: z.enum(["reviewed", "rejected"]), note: z.string().max(1000).optional() }).safeParse(req.body);
  if (!body.success) return deny(res, 400, "invalid review");
  const [log] = await db
    .select()
    .from(nextaPowLogsTable)
    .where(and(eq(nextaPowLogsTable.workspaceId, workspaceId), eq(nextaPowLogsTable.id, id)))
    .limit(1);
  if (!log) return deny(res, 404, "log not found");
  if (log.status !== "logged") return deny(res, 409, "already reviewed");
  const actor = await actorOf(res, workspaceId, auth.userId);
  if (!actor) return;
  const [subject] = await db.select().from(nextaPeopleTable).where(eq(nextaPeopleTable.id, log.personId)).limit(1);
  if (!subject) return deny(res, 404, "person not found");
  if (subject.id === actor.id) return deny(res, 403, "you cannot review your own log");
  if (!canReviewRole(actor.role as Role, subject.role as Role)) return deny(res, 403, `a ${actor.role} cannot review a ${subject.role}`);
  const [row] = await db
    .update(nextaPowLogsTable)
    .set({ status: body.data.decision, reviewerId: actor.id, reviewNote: body.data.note })
    .where(and(eq(nextaPowLogsTable.workspaceId, workspaceId), eq(nextaPowLogsTable.id, id)))
    .returning();
  await notify(workspaceId, log.personId, {
    kind: "pow",
    title: `Proof of work ${body.data.decision}`,
    body: body.data.note ?? `${actor.name} reviewed your ${log.kind} log`,
    href: "/nexta/pow",
  });
  res.json({ log: row });
});

// ── approvals ───────────────────────────────────────────────────────────────
router.get("/nexta/approvals", requireAuth, async (req, res): Promise<void> => {
  const auth = getRequestUser(req)!;
  const workspaceId = await ensureWorkspace(auth.userId);
  const actor = await actorOf(res, workspaceId, auth.userId);
  if (!actor) return;
  const rows = await db
    .select()
    .from(nextaApprovalsTable)
    .where(eq(nextaApprovalsTable.workspaceId, workspaceId))
    .orderBy(desc(nextaApprovalsTable.createdAt))
    .limit(200);
  res.json({
    approvals: rows.map((a) => ({ ...a, chain: chainFor(a.kind as never) })),
    pending: rows.filter((a) => a.status === "pending").length,
  });
});

router.post("/nexta/approvals", requireAuth, async (req, res): Promise<void> => {
  const auth = getRequestUser(req)!;
  const workspaceId = await ensureWorkspace(auth.userId);
  const body = z
    .object({
      kind: z.enum(["campaign", "finance", "custom", "community_health"]),
      title: z.string().min(3).max(200),
      summary: z.string().max(2000).optional(),
      payload: z.record(z.string(), z.unknown()).optional(),
    })
    .safeParse(req.body);
  if (!body.success) return deny(res, 400, "invalid request");
  const actor = await actorOf(res, workspaceId, auth.userId);
  if (!actor) return;
  const [row] = await db
    .insert(nextaApprovalsTable)
    .values({
      workspaceId,
      kind: body.data.kind,
      title: body.data.title,
      summary: body.data.summary,
      payload: body.data.payload ?? {},
      requesterId: actor.id,
      status: "pending",
      currentStep: 1,
      events: [{ at: new Date().toISOString(), by: actor.id, action: "requested" }],
    })
    .returning();
  res.status(201).json({ approval: { ...row, chain: chainFor(row.kind as never) } });
});

router.post("/nexta/approvals/:id/decide", requireAuth, async (req, res): Promise<void> => {
  const auth = getRequestUser(req)!;
  const workspaceId = await ensureWorkspace(auth.userId);
  const id = Number(req.params.id);
  const body = z.object({ decision: z.enum(["approved", "rejected"]), note: z.string().max(1000).optional() }).safeParse(req.body);
  if (!body.success) return deny(res, 400, "invalid decision");
  const [row] = await db
    .select()
    .from(nextaApprovalsTable)
    .where(and(eq(nextaApprovalsTable.workspaceId, workspaceId), eq(nextaApprovalsTable.id, id)))
    .limit(1);
  if (!row) return deny(res, 404, "approval not found");
  const actor = await actorOf(res, workspaceId, auth.userId);
  if (!actor) return;
  const chain = chainFor(row.kind as never);
  const verdict = checkDecide(
    { status: row.status as never, requesterId: String(row.requesterId) },
    chain[row.currentStep - 1],
    { id: String(actor.id), role: actor.role as never },
  );
  if (verdict !== "ok") return deny(res, 403, verdict);
  const next = applyDecision(chain.length, row.currentStep, body.data.decision);
  const [updated] = await db
    .update(nextaApprovalsTable)
    .set({
      status: next.status,
      currentStep: next.currentStep,
      events: [...(row.events ?? []), { at: new Date().toISOString(), by: actor.id, action: body.data.decision, note: body.data.note, step: row.currentStep }],
      updatedAt: new Date(),
    })
    .where(and(eq(nextaApprovalsTable.workspaceId, workspaceId), eq(nextaApprovalsTable.id, id)))
    .returning();
  // Only the requester is told: the next approver in the chain is whoever holds
  // the role, and that is a lookup the inbox does not need to grow into a fan-out.
  await notify(workspaceId, row.requesterId, {
    kind: "approval",
    title: `${row.title} ${body.data.decision}`,
    body: body.data.decision === "approved" && next.status === "pending" ? `moved to step ${next.currentStep} of ${chain.length}` : body.data.note ?? undefined,
    href: "/nexta/approvals",
  });
  res.json({ approval: { ...updated, chain } });
});

// ── salary ──────────────────────────────────────────────────────────────────
router.get("/nexta/salary", requireAuth, async (req, res): Promise<void> => {
  const auth = getRequestUser(req)!;
  const workspaceId = await ensureWorkspace(auth.userId);
  const actor = await actorOf(res, workspaceId, auth.userId);
  if (!actor) return;
  const month = typeof req.query.month === "string" ? req.query.month : dhakaMonth();
  const rules = await db.select().from(nextaSalaryRulesTable).where(and(eq(nextaSalaryRulesTable.workspaceId, workspaceId), eq(nextaSalaryRulesTable.month, month)));
  const people = await db.select().from(nextaPeopleTable).where(eq(nextaPeopleTable.workspaceId, workspaceId));
  const [{ dots }] = await db
    .select({ dots: sql<number>`coalesce(sum(case status when 'sold' then 5 else 0 end), 0)::int` })
    .from(nextaLeadsTable)
    .where(and(eq(nextaLeadsTable.workspaceId, workspaceId), sql`${nextaLeadsTable.day} LIKE ${`${month}%`}`));
  const rows = people
    .filter((p) => isInternRole(p.role))
    .map((p) => {
      const rule = rules.find((r) => r.role === p.role) ?? DEFAULT_SALARY_RULE;
      return { person: { id: p.id, name: p.name, role: p.role }, rule, salary: computeSalary(rule as never, Math.round(dots / Math.max(1, people.length))) };
    });
  // Pay is not a workspace-wide read: only the payroll roles see everyone.
  // Everyone else sees their own row and nobody else's.
  const seesAll = can(actor.role as Role, "salary:read_all");
  const visible = seesAll ? rows : rows.filter((r) => r.person.id === actor.id);
  res.json({ month, rows: visible, rules: seesAll ? rules : [], scope: seesAll ? "workspace" : "self" });
});

router.post("/nexta/salary/rules", requireAuth, async (req, res): Promise<void> => {
  const auth = getRequestUser(req)!;
  const workspaceId = await ensureWorkspace(auth.userId);
  const actor = await actorOf(res, workspaceId, auth.userId);
  if (!actor) return;
  if (!can(actor.role as Role, "salary:prepare")) return deny(res, 403, "you cannot prepare salary");
  const body = z
    .object({
      role: z.string().min(2).max(30),
      month: z.string().regex(/^\d{4}-\d{2}$/),
      targetPoints: z.number().int().min(1).max(500),
      pointValue: z.number().int().min(0).max(100_000),
      baseAmount: z.number().int().min(0).max(10_000_000),
      poolBudgetBdt: z.number().int().min(0).nullable().optional(),
    })
    .safeParse(req.body);
  if (!body.success) return deny(res, 400, "invalid rule");
  const problem = validateSalaryRule?.(body.data as never);
  if (problem) return deny(res, 400, problem);
  const [row] = await db
    .insert(nextaSalaryRulesTable)
    .values({ workspaceId, ...body.data, poolBudgetBdt: body.data.poolBudgetBdt ?? null })
    .onConflictDoUpdate({
      target: [nextaSalaryRulesTable.workspaceId, nextaSalaryRulesTable.role, nextaSalaryRulesTable.month],
      set: { targetPoints: body.data.targetPoints, pointValue: body.data.pointValue, baseAmount: body.data.baseAmount, poolBudgetBdt: body.data.poolBudgetBdt ?? null },
    })
    .returning();
  res.json({ rule: row });
});

// ── inbox ───────────────────────────────────────────────────────────────────
router.get("/nexta/notifications", requireAuth, async (req, res): Promise<void> => {
  const auth = getRequestUser(req)!;
  const workspaceId = await ensureWorkspace(auth.userId);
  const actor = await actorOf(res, workspaceId, auth.userId);
  if (!actor) return;
  const unreadOnly = req.query.unread === "1";
  const filters = [eq(nextaNotificationsTable.workspaceId, workspaceId), eq(nextaNotificationsTable.personId, actor.id)];
  if (unreadOnly) filters.push(isNull(nextaNotificationsTable.readAt));
  const rows = await db
    .select()
    .from(nextaNotificationsTable)
    .where(and(...filters))
    .orderBy(desc(nextaNotificationsTable.createdAt))
    .limit(50);
  const [unreadCount] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(nextaNotificationsTable)
    .where(
      and(
        eq(nextaNotificationsTable.workspaceId, workspaceId),
        eq(nextaNotificationsTable.personId, actor.id),
        isNull(nextaNotificationsTable.readAt),
      ),
    );
  res.json({ notifications: rows, unread: unreadCount.n });
});

router.post("/nexta/notifications/:id/read", requireAuth, async (req, res): Promise<void> => {
  const auth = getRequestUser(req)!;
  const workspaceId = await ensureWorkspace(auth.userId);
  const actor = await actorOf(res, workspaceId, auth.userId);
  if (!actor) return;
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return deny(res, 400, "invalid notification");
  // The person_id filter is the authorisation: you can only read your own inbox.
  const [row] = await db
    .update(nextaNotificationsTable)
    .set({ readAt: new Date() })
    .where(
      and(
        eq(nextaNotificationsTable.workspaceId, workspaceId),
        eq(nextaNotificationsTable.personId, actor.id),
        eq(nextaNotificationsTable.id, id),
      ),
    )
    .returning();
  if (!row) return deny(res, 404, "notification not found");
  res.json({ notification: row });
});

router.post("/nexta/notifications/read-all", requireAuth, async (req, res): Promise<void> => {
  const auth = getRequestUser(req)!;
  const workspaceId = await ensureWorkspace(auth.userId);
  const actor = await actorOf(res, workspaceId, auth.userId);
  if (!actor) return;
  const rows = await db
    .update(nextaNotificationsTable)
    .set({ readAt: new Date() })
    .where(
      and(
        eq(nextaNotificationsTable.workspaceId, workspaceId),
        eq(nextaNotificationsTable.personId, actor.id),
        isNull(nextaNotificationsTable.readAt),
      ),
    )
    .returning({ id: nextaNotificationsTable.id });
  res.json({ marked: rows.length });
});

// ── analytics + settings ────────────────────────────────────────────────────
router.get("/nexta/analytics", requireAuth, async (req, res): Promise<void> => {
  const auth = getRequestUser(req)!;
  const workspaceId = await ensureWorkspace(auth.userId);
  const actor = await actorOf(res, workspaceId, auth.userId);
  if (!actor) return;
  const [peopleCount] = await db.select({ n: sql<number>`count(*)::int` }).from(nextaPeopleTable).where(eq(nextaPeopleTable.workspaceId, workspaceId));
  const [leadCount] = await db.select({ n: sql<number>`count(*)::int` }).from(nextaLeadsTable).where(eq(nextaLeadsTable.workspaceId, workspaceId));
  const [soldCount] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(nextaLeadsTable)
    .where(and(eq(nextaLeadsTable.workspaceId, workspaceId), eq(nextaLeadsTable.status, "sold")));
  const daily = await db
    .select({ day: nextaLeadsTable.day, leads: sql<number>`count(*)::int`, sold: sql<number>`count(*) filter (where status = 'sold')::int` })
    .from(nextaLeadsTable)
    .where(eq(nextaLeadsTable.workspaceId, workspaceId))
    .groupBy(nextaLeadsTable.day)
    .orderBy(desc(nextaLeadsTable.day))
    .limit(14);
  res.json({ people: peopleCount.n, leads: leadCount.n, sold: soldCount.n, daily });
});

router.get("/nexta/settings", requireAuth, async (req, res): Promise<void> => {
  const auth = getRequestUser(req)!;
  const workspaceId = await ensureWorkspace(auth.userId);
  const actor = await actorOf(res, workspaceId, auth.userId);
  if (!actor) return;
  const [row] = await db.select().from(nextaSettingsTable).where(eq(nextaSettingsTable.workspaceId, workspaceId)).limit(1);
  res.json({ settings: row ?? null });
});

router.patch("/nexta/settings", requireAuth, async (req, res): Promise<void> => {
  const auth = getRequestUser(req)!;
  const workspaceId = await ensureWorkspace(auth.userId);
  const actor = await actorOf(res, workspaceId, auth.userId);
  if (!actor) return;
  if (!can(actor.role as Role, "settings:edit")) return deny(res, 403, "you cannot change settings");
  const body = z
    .object({
      defaultTargetPoints: z.number().int().min(1).max(500).optional(),
      dailyMsgTarget: z.number().int().min(1).max(500).optional(),
      maxInternsPerManager: z.number().int().min(1).max(50).optional(),
      timezone: z.string().max(60).optional(),
      powReviewRequired: z.boolean().optional(),
    })
    .safeParse(req.body);
  if (!body.success) return deny(res, 400, "invalid settings");
  const [row] = await db
    .update(nextaSettingsTable)
    .set({ ...body.data, updatedAt: new Date() })
    .where(eq(nextaSettingsTable.workspaceId, workspaceId))
    .returning();
  res.json({ settings: row });
});

export default router;
