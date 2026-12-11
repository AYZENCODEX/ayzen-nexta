// db/schema.ts — full Nexta schema (all phases). Sessions implement features on top; avoid editing this file.
import {
  pgTable, pgEnum, uuid, text, integer, boolean, timestamp, date, numeric, jsonb,
  uniqueIndex, index, check, type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { ROLES, POOLS } from '../shared/roles';
import { LEAD_STATUSES, SALE_PLANS } from '../shared/dots';

const tstz = (name: string) => timestamp(name, { withTimezone: true });
const createdAt = () => tstz('created_at').notNull().defaultNow();

// ---------- enums ----------
export const roleEnum = pgEnum('role', ROLES);
export const poolEnum = pgEnum('pool', POOLS);
export const teamKindEnum = pgEnum('team_kind', ['sales', 'cs', 'community', 'it']);
export const leadStatusEnum = pgEnum('lead_status', LEAD_STATUSES);
export const salePlanEnum = pgEnum('sale_plan', SALE_PLANS);
export const saleStatusEnum = pgEnum('sale_status', ['pending', 'verified', 'rejected']);
export const taskKindEnum = pgEnum('task_kind', ['outreach', 'engagement', 'post', 'campaign', 'custom']);
export const taskStatusEnum = pgEnum('task_status', ['open', 'claimed', 'in_progress', 'submitted', 'approved', 'rejected']);
export const reportStatusEnum = pgEnum('report_status', ['draft', 'submitted', 'returned', 'manager_approved', 'hr_reviewed']);
export const payrollStatusEnum = pgEnum('payroll_status', ['draft', 'prepared', 'approved', 'paid']);
export const salaryKindEnum = pgEnum('salary_kind', ['base', 'points', 'bonus', 'deduction']);
export const salaryEntryStatusEnum = pgEnum('salary_entry_status', ['pending', 'approved', 'paid']);
export const approvalStatusEnum = pgEnum('approval_status', ['pending', 'approved', 'rejected', 'cancelled']);
export const powKindEnum = pgEnum('pow_kind', [
  'operation', 'report', 'counseling', 'guide', 'task', 'draft', 'feedback',
  'management', 'review', 'post', 'engagement',
]);

// ---------- org ----------
export const seasons = pgTable('seasons', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull().unique(),
  startsOn: date('starts_on'),
  endsOn: date('ends_on'),
  strategyNote: text('strategy_note'), // season-start marketing briefing (markdown)
  isActive: boolean('is_active').notNull().default(false),
  createdAt: createdAt(),
});

export const teams = pgTable('teams', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull().unique(), // M1..M5, CS, IT ...
  kind: teamKindEnum('kind').notNull().default('sales'),
  createdAt: createdAt(),
});

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  username: text('username').notNull().unique(), // always lowercase
  passwordHash: text('password_hash').notNull(),
  role: roleEnum('role').notNull(),
  pool: poolEnum('pool'),
  reportsToId: uuid('reports_to_id').references((): AnyPgColumn => users.id),
  teamId: uuid('team_id').references(() => teams.id),
  seasonId: uuid('season_id').references(() => seasons.id),
  isActive: boolean('is_active').notNull().default(true),
  mustChangePassword: boolean('must_change_password').notNull().default(true),
  lastLoginAt: tstz('last_login_at'),
  createdAt: createdAt(),
}, (t) => [
  index('users_reports_to_idx').on(t.reportsToId),
  index('users_role_idx').on(t.role),
  check('users_username_lower', sql`${t.username} = lower(${t.username})`),
]);

export const sessions = pgTable('sessions', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(), // sha256 of the cookie token
  expiresAt: tstz('expires_at').notNull(),
  ip: text('ip'),
  userAgent: text('user_agent'),
  createdAt: createdAt(),
});

export const profiles = pgTable('profiles', {
  userId: uuid('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  fullName: text('full_name'),
  phone: text('phone'),
  area: text('area'),                      // koi thake
  occupation: text('occupation'),          // student | job | other  (ki kore)
  educationLevel: text('education_level'), // class / year
  institution: text('institution'),        // school / college name
  institutionKind: text('institution_kind'), // school | college | university | other
  dateOfBirth: date('date_of_birth'),
  guardianName: text('guardian_name'),
  guardianPhone: text('guardian_phone'),
  guardianConsent: boolean('guardian_consent').notNull().default(false),
  avatarUploadId: uuid('avatar_upload_id'),
  joinedOn: date('joined_on'),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

// ---------- uploads ----------
export const uploads = pgTable('uploads', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerId: uuid('owner_id').notNull().references(() => users.id),
  kind: text('kind').notNull().default('misc'), // chat_proof | task_proof | avatar | misc
  path: text('path').notNull(),
  mime: text('mime').notNull(),
  size: integer('size').notNull(),
  createdAt: createdAt(),
});

// ---------- leads (the "user list") ----------
export const leadBatches = pgTable('lead_batches', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  source: text('source'), // which telegram group / list
  addedBy: uuid('added_by').notNull().references(() => users.id),
  total: integer('total').notNull().default(0),
  added: integer('added').notNull().default(0),
  duplicates: integer('duplicates').notNull().default(0),
  invalid: integer('invalid').notNull().default(0),
  createdAt: createdAt(),
});

export const leads = pgTable('leads', {
  id: uuid('id').primaryKey().defaultRandom(),
  phone: text('phone'),     // E.164, normalized
  username: text('username'), // telegram username, lowercase, no @
  source: text('source'),
  batchId: uuid('batch_id').references(() => leadBatches.id),
  addedBy: uuid('added_by').references(() => users.id),
  assignedTo: uuid('assigned_to').references(() => users.id),
  assignedAt: tstz('assigned_at'),
  status: leadStatusEnum('status').notNull().default('new'),
  dot: integer('dot').notNull().default(0),
  lastActivityAt: tstz('last_activity_at'),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex('leads_phone_uq').on(t.phone),       // same number never twice -> no double messaging
  uniqueIndex('leads_username_uq').on(t.username),
  index('leads_owner_status_idx').on(t.assignedTo, t.status),
  index('leads_batch_idx').on(t.batchId),
  check('leads_has_contact', sql`${t.phone} is not null or ${t.username} is not null`),
]);

export const leadActivities = pgTable('lead_activities', {
  id: uuid('id').primaryKey().defaultRandom(),
  leadId: uuid('lead_id').notNull().references(() => leads.id),
  internId: uuid('intern_id').notNull().references(() => users.id),
  fromStatus: leadStatusEnum('from_status'),
  toStatus: leadStatusEnum('to_status').notNull(),
  dotDelta: integer('dot_delta').notNull().default(0),
  redReason: text('red_reason'),
  note: text('note'),
  proofUploadId: uuid('proof_upload_id').references(() => uploads.id),
  createdAt: createdAt(),
}, (t) => [
  index('lead_act_intern_day_idx').on(t.internId, t.createdAt),
  index('lead_act_lead_idx').on(t.leadId),
]);

// ---------- tasks ----------
export const tasks = pgTable('tasks', {
  id: uuid('id').primaryKey().defaultRandom(),
  title: text('title').notNull(),
  description: text('description'),
  kind: taskKindEnum('kind').notNull().default('custom'),
  status: taskStatusEnum('status').notNull().default('open'),
  createdBy: uuid('created_by').references(() => users.id), // null = system
  assigneeId: uuid('assignee_id').references(() => users.id), // null = open pool
  teamId: uuid('team_id').references(() => teams.id),         // open-pool visibility
  seasonId: uuid('season_id').references(() => seasons.id),
  target: integer('target').notNull().default(1),
  done: integer('done').notNull().default(0),
  dueAt: tstz('due_at'),
  claimedAt: tstz('claimed_at'),
  submittedAt: tstz('submitted_at'),
  proofUploadId: uuid('proof_upload_id').references(() => uploads.id),
  proofNote: text('proof_note'),
  reviewedBy: uuid('reviewed_by').references(() => users.id),
  reviewedAt: tstz('reviewed_at'),
  reviewNote: text('review_note'),
  autoKey: text('auto_key'), // e.g. daily-outreach:2026-11-30 (idempotent cron)
  createdAt: createdAt(),
}, (t) => [
  index('tasks_assignee_status_idx').on(t.assigneeId, t.status),
  uniqueIndex('tasks_auto_uq').on(t.assigneeId, t.autoKey),
]);

export const taskEvents = pgTable('task_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  taskId: uuid('task_id').notNull().references(() => tasks.id, { onDelete: 'cascade' }),
  actorId: uuid('actor_id').references(() => users.id),
  fromStatus: taskStatusEnum('from_status'),
  toStatus: taskStatusEnum('to_status').notNull(),
  note: text('note'),
  createdAt: createdAt(),
});

// ---------- daily report ----------
export const dailyReports = pgTable('daily_reports', {
  id: uuid('id').primaryKey().defaultRandom(),
  internId: uuid('intern_id').notNull().references(() => users.id),
  day: date('day').notNull(), // business day, Asia/Dhaka
  msgs: integer('msgs').notNull().default(0),
  replies: integer('replies').notNull().default(0),
  interested: integer('interested').notNull().default(0),
  convinced: integer('convinced').notNull().default(0),
  sold: integer('sold').notNull().default(0),
  redCount: integer('red_count').notNull().default(0),
  chatProof: jsonb('chat_proof').$type<string[]>().notNull().default(sql`'[]'::jsonb`), // upload ids
  redDotReasons: text('red_dot_reasons'),
  engagementDone: boolean('engagement_done').notNull().default(false),
  postDone: boolean('post_done').notNull().default(false),
  note: text('note'),
  status: reportStatusEnum('status').notNull().default('draft'),
  submittedAt: tstz('submitted_at'),
  managerId: uuid('manager_id').references(() => users.id),
  managerNote: text('manager_note'),
  managerAt: tstz('manager_at'),
  hrId: uuid('hr_id').references(() => users.id),
  hrNote: text('hr_note'),
  hrAt: tstz('hr_at'),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex('daily_reports_intern_day_uq').on(t.internId, t.day),
  index('daily_reports_status_idx').on(t.status, t.day),
]);

// ---------- sales + salary ----------
export const sales = pgTable('sales', {
  id: uuid('id').primaryKey().defaultRandom(),
  internId: uuid('intern_id').notNull().references(() => users.id),
  leadId: uuid('lead_id').notNull().references(() => leads.id),
  plan: salePlanEnum('plan').notNull(),
  points: integer('points').notNull(),
  status: saleStatusEnum('status').notNull().default('pending'),
  note: text('note'),
  verifiedBy: uuid('verified_by').references(() => users.id),
  verifiedAt: tstz('verified_at'),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex('sales_lead_uq').on(t.leadId),
  index('sales_intern_idx').on(t.internId, t.status),
]);

export const salaryRequirements = pgTable('salary_requirements', {
  id: uuid('id').primaryKey().defaultRandom(),
  pool: poolEnum('pool'), // null = default for everyone
  targetPoints: integer('target_points').notNull().default(36),
  pointValue: numeric('point_value', { precision: 12, scale: 2 }).notNull().default('0'),
  baseAmount: numeric('base_amount', { precision: 12, scale: 2 }).notNull().default('0'),
  poolBudget: numeric('pool_budget', { precision: 14, scale: 2 }), // optional cap, null = flexible
  updatedAt: tstz('updated_at').notNull().defaultNow(),
}, (t) => [uniqueIndex('salary_req_pool_uq').on(t.pool)]);

export const payrollRuns = pgTable('payroll_runs', {
  id: uuid('id').primaryKey().defaultRandom(),
  period: text('period').notNull().unique(), // 'YYYY-MM'
  status: payrollStatusEnum('status').notNull().default('draft'),
  preparedBy: uuid('prepared_by').references(() => users.id),
  approvedBy: uuid('approved_by').references(() => users.id),
  paidBy: uuid('paid_by').references(() => users.id),
  preparedAt: tstz('prepared_at'),
  approvedAt: tstz('approved_at'),
  paidAt: tstz('paid_at'),
  createdAt: createdAt(),
});

export const salaryEntries = pgTable('salary_entries', {
  id: uuid('id').primaryKey().defaultRandom(),
  runId: uuid('run_id').references(() => payrollRuns.id),
  userId: uuid('user_id').notNull().references(() => users.id),
  period: text('period').notNull(),
  kind: salaryKindEnum('kind').notNull(),
  points: integer('points').notNull().default(0),
  amount: numeric('amount', { precision: 12, scale: 2 }).notNull(), // deduction = negative
  status: salaryEntryStatusEnum('status').notNull().default('pending'),
  note: text('note'),
  createdBy: uuid('created_by').references(() => users.id),
  paidAt: tstz('paid_at'),
  createdAt: createdAt(),
}, (t) => [index('salary_entries_user_period_idx').on(t.userId, t.period)]);

// ---------- governance ----------
export const approvals = pgTable('approvals', {
  id: uuid('id').primaryKey().defaultRandom(),
  kind: text('kind').notNull(), // campaign | finance | custom
  title: text('title').notNull(),
  body: text('body'),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
  requesterId: uuid('requester_id').notNull().references(() => users.id),
  status: approvalStatusEnum('status').notNull().default('pending'),
  currentStep: integer('current_step').notNull().default(1),
  createdAt: createdAt(),
});

export const approvalSteps = pgTable('approval_steps', {
  id: uuid('id').primaryKey().defaultRandom(),
  approvalId: uuid('approval_id').notNull().references(() => approvals.id, { onDelete: 'cascade' }),
  stepNo: integer('step_no').notNull(),
  role: roleEnum('role').notNull(),
  decision: text('decision'), // approved | rejected | null
  decidedBy: uuid('decided_by').references(() => users.id),
  note: text('note'),
  decidedAt: tstz('decided_at'),
}, (t) => [uniqueIndex('approval_steps_uq').on(t.approvalId, t.stepNo)]);

export const powLogs = pgTable('pow_logs', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id),
  day: date('day').notNull(),
  kind: powKindEnum('kind').notNull(),
  title: text('title').notNull(),
  detail: text('detail'),
  units: integer('units').notNull().default(1),
  proofUploadId: uuid('proof_upload_id').references(() => uploads.id),
  status: text('status').notNull().default('logged'), // logged | reviewed | rejected
  reviewedBy: uuid('reviewed_by').references(() => users.id),
  reviewNote: text('review_note'),
  createdAt: createdAt(),
}, (t) => [index('pow_user_day_idx').on(t.userId, t.day)]);

// HR red-dot cause reviews + Co-President green-dot case reviews (PDF 3.3.5 / 3.3.12)
export const caseReviews = pgTable('case_reviews', {
  id: uuid('id').primaryKey().defaultRandom(),
  kind: text('kind').notNull(), // red | green
  reviewerId: uuid('reviewer_id').notNull().references(() => users.id),
  internId: uuid('intern_id').references(() => users.id),
  leadId: uuid('lead_id').references(() => leads.id),
  periodFrom: date('period_from'),
  periodTo: date('period_to'),
  summary: text('summary').notNull(),
  details: jsonb('details').$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
  createdAt: createdAt(),
});

// ---------- platform ----------
export const notifications = pgTable('notifications', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull(),
  title: text('title').notNull(),
  body: text('body'),
  link: text('link'),
  readAt: tstz('read_at'),
  createdAt: createdAt(),
}, (t) => [index('notif_user_unread_idx').on(t.userId, t.readAt)]);

export const appSettings = pgTable('app_settings', {
  key: text('key').primaryKey(),
  value: jsonb('value').$type<unknown>().notNull(),
  updatedBy: uuid('updated_by').references(() => users.id),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

export const auditLog = pgTable('audit_log', {
  id: uuid('id').primaryKey().defaultRandom(),
  actorId: uuid('actor_id').references(() => users.id),
  action: text('action').notNull(), // e.g. user.create, salary.pay
  entity: text('entity'),
  entityId: text('entity_id'),
  meta: jsonb('meta').$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
  ip: text('ip'),
  createdAt: createdAt(),
}, (t) => [index('audit_actor_idx').on(t.actorId, t.createdAt)]);
