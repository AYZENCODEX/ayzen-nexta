import { pgTable, serial, text, integer, boolean, timestamp, jsonb, uniqueIndex, index } from "drizzle-orm/pg-core";

/**
 * Nexta (module #10) — people ops: the org tree, interns, outreach leads, tasks,
 * proof of work, multi-step approvals and salary runs.
 *
 * One workspace per AYZEN org; `manager_uplines` keeps the hierarchy edges flat
 * so a manager can be re-parented without touching any person row.
 */
export const nextaWorkspacesTable = pgTable("nexta_workspaces", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  ownerUserId: integer("owner_user_id").notNull(),
  status: text("status").notNull().default("active"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (t) => [uniqueIndex("nexta_workspaces_owner_idx").on(t.ownerUserId)]);

export const nextaPeopleTable = pgTable("nexta_people", {
  id: serial("id").primaryKey(),
  workspaceId: integer("workspace_id").notNull(),
  userId: integer("user_id"),
  name: text("name").notNull(),
  email: text("email"),
  phone: text("phone"),
  role: text("role").notNull().default("intern"),
  pool: text("pool"),
  managerId: integer("manager_id"),
  status: text("status").notNull().default("active"),
  joinedDay: text("joined_day"),
  offboardedDay: text("offboarded_day"),
  telegramHandle: text("telegram_handle"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (t) => [
  index("nexta_people_workspace_idx").on(t.workspaceId),
  index("nexta_people_manager_idx").on(t.workspaceId, t.managerId),
]);

export const nextaLeadsTable = pgTable("nexta_leads", {
  id: serial("id").primaryKey(),
  workspaceId: integer("workspace_id").notNull(),
  ownerId: integer("owner_id").notNull(),
  name: text("name").notNull(),
  company: text("company"),
  phone: text("phone"),
  source: text("source").notNull().default("manual"),
  status: text("status").notNull().default("new"),
  plan: text("plan"),
  valueBdt: integer("value_bdt"),
  day: text("day").notNull(),
  note: text("note"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (t) => [
  index("nexta_leads_workspace_day_idx").on(t.workspaceId, t.day),
  index("nexta_leads_owner_idx").on(t.workspaceId, t.ownerId),
]);

export const nextaTasksTable = pgTable("nexta_tasks", {
  id: serial("id").primaryKey(),
  workspaceId: integer("workspace_id").notNull(),
  kind: text("kind").notNull().default("custom"),
  title: text("title").notNull(),
  brief: text("brief"),
  assigneeId: integer("assignee_id"),
  reviewerId: integer("reviewer_id"),
  target: integer("target").notNull().default(1),
  done: integer("done").notNull().default(0),
  status: text("status").notNull().default("open"),
  dueDay: text("due_day"),
  evidence: text("evidence"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (t) => [
  index("nexta_tasks_workspace_status_idx").on(t.workspaceId, t.status),
  index("nexta_tasks_assignee_idx").on(t.workspaceId, t.assigneeId),
]);

export const nextaPowLogsTable = pgTable("nexta_pow_logs", {
  id: serial("id").primaryKey(),
  workspaceId: integer("workspace_id").notNull(),
  personId: integer("person_id").notNull(),
  kind: text("kind").notNull(),
  day: text("day").notNull(),
  units: integer("units").notNull().default(1),
  note: text("note"),
  link: text("link"),
  status: text("status").notNull().default("logged"),
  reviewerId: integer("reviewer_id"),
  reviewNote: text("review_note"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [
  index("nexta_pow_workspace_day_idx").on(t.workspaceId, t.day),
  index("nexta_pow_person_idx").on(t.workspaceId, t.personId),
]);

export const nextaApprovalsTable = pgTable("nexta_approvals", {
  id: serial("id").primaryKey(),
  workspaceId: integer("workspace_id").notNull(),
  kind: text("kind").notNull(),
  title: text("title").notNull(),
  summary: text("summary"),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
  requesterId: integer("requester_id").notNull(),
  status: text("status").notNull().default("pending"),
  currentStep: integer("current_step").notNull().default(1),
  events: jsonb("events").$type<Array<Record<string, unknown>>>().notNull().default([]),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (t) => [index("nexta_approvals_workspace_status_idx").on(t.workspaceId, t.status)]);

export const nextaSalaryRulesTable = pgTable("nexta_salary_rules", {
  id: serial("id").primaryKey(),
  workspaceId: integer("workspace_id").notNull(),
  role: text("role").notNull(),
  month: text("month").notNull(),
  targetPoints: integer("target_points").notNull().default(36),
  pointValue: integer("point_value").notNull().default(100),
  baseAmount: integer("base_amount").notNull().default(4000),
  poolBudgetBdt: integer("pool_budget_bdt"),
  paidAt: timestamp("paid_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [uniqueIndex("nexta_salary_rules_unique_idx").on(t.workspaceId, t.role, t.month)]);

export const nextaSettingsTable = pgTable("nexta_settings", {
  workspaceId: integer("workspace_id").primaryKey(),
  defaultTargetPoints: integer("default_target_points").notNull().default(36),
  dailyMsgTarget: integer("daily_msg_target").notNull().default(30),
  maxInternsPerManager: integer("max_interns_per_manager").notNull().default(5),
  timezone: text("timezone").notNull().default("Asia/Dhaka"),
  powReviewRequired: boolean("pow_review_required").notNull().default(true),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});
