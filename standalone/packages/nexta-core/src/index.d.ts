// Type surface for @ayzen/nexta-core (runtime lives in ./index.mjs).
export type Role =
  | "ceo" | "pa" | "cto" | "president" | "co_president" | "cfo" | "cmo" | "cro"
  | "cio" | "ht" | "hr" | "manager" | "cm" | "intern" | "it_intern";
export type Pool = "marketing" | "community" | "support" | "it";
export type Portal = "admin" | "hr" | "manager" | "intern" | "cm" | "it";

export declare const ROLES: readonly Role[];
export declare const POOLS: readonly Pool[];
export declare const PORTALS: readonly Portal[];
export declare const ROLE_PORTAL: Record<Role, Portal>;
export declare const ADMIN_GROUP: readonly Role[];
export declare const INTERN_ROLES: readonly Role[];
export declare const ROLE_LABEL: Record<Role, string>;
export declare const PORTAL_LABEL: Record<Portal, string>;
export declare const PARENT_ROLES: Record<Role, readonly Role[]>;
export declare const CREATABLE_ROLES: Record<Role, readonly Role[]>;
export declare const SCOPE: Record<Role, "all" | "hr" | "subtree" | "self">;
export declare const HR_SCOPE_ROLES: readonly Role[];
export declare const MAX_INTERNS_PER_MANAGER: number;

export declare function isRole(r: string): r is Role;
export declare function portalOf(role: string): Portal;
export declare function isInternRole(r: string): boolean;
export declare function isAdminRole(r: string): boolean;
export declare function creatableRoles(role: Role): readonly Role[];
export declare function validParent(child: string, parent: string): boolean;

export type Perm = string;
export declare const PERMS: Record<string, readonly Role[]>;
export declare const PERM_IDS: readonly string[];
export declare function can(role: Role, perm: Perm): boolean;
export declare function canAny(role: Role, perms: Perm[]): boolean;

export declare const TZ: string;
export declare function dhakaDay(d?: Date): string;
export declare function dhakaMonth(d?: Date): string;
export declare function addDays(day: string, n: number): string;
export declare function daysBetween(from: string, to: string): number;

export interface SalaryRule { targetPoints: number; pointValue: number; baseAmount: number }
export interface SalaryResult {
  points: number; targetPoints: number; requirementMet: boolean; progressPct: number;
  base: number; pointsPay: number; total: number;
}
export declare function computeSalary(rule: SalaryRule, points: number): SalaryResult;
export declare function scaleToBudget(amounts: number[], budget: number): number[];
export declare const DEFAULT_SALARY_RULE: Readonly<SalaryRule>;

export type LeadStatus =
  | "new" | "assigned" | "messaged" | "replied" | "interested" | "convinced" | "sold"
  | "no_seen" | "no_reply" | "not_interested" | "spam" | "dnc";
export declare const LEAD_STATUSES: readonly LeadStatus[];
export declare const DOT: Record<LeadStatus, number>;
export declare const GREEN_PATH: readonly LeadStatus[];
export declare const SOFT_RED: readonly LeadStatus[];
export declare const HARD_RED: readonly LeadStatus[];
export declare const RED_STATUSES: readonly LeadStatus[];
export declare const TERMINAL: readonly LeadStatus[];
export declare function isRed(s: LeadStatus): boolean;
export declare function canTransition(from: LeadStatus, to: LeadStatus): boolean;
export declare function nextStatuses(from: LeadStatus): LeadStatus[];
export type SalePlan = "1m" | "6m";
export declare const SALE_PLANS: readonly SalePlan[];
export declare const SALE_POINTS: Record<SalePlan, number>;
export declare const DEFAULT_TARGET_POINTS: number;
export declare const DAILY_MSG_TARGET: number;
export interface PipelineSummary {
  total: number; dots: number; sold: number; active: number; conversionPct: number;
  byStatus: Record<string, number>;
}
export declare function pipelineSummary(leads: ReadonlyArray<{ status: string }>): PipelineSummary;

export type PowKind =
  | "operation" | "report" | "counseling" | "guide" | "task" | "draft"
  | "feedback" | "management" | "review" | "post" | "engagement";
export type PowStatus = "logged" | "reviewed" | "rejected";
export declare const POW_KINDS: readonly PowKind[];
export declare const POW_STATUSES: readonly PowStatus[];
export declare const POW_ROLES: readonly Role[];
export declare function isPowRole(r: string): boolean;
export declare const POW_KINDS_BY_ROLE: Record<string, readonly PowKind[]>;
export declare const POW_EXPECT: Record<string, Partial<Record<PowKind, { perDay: number }>>>;
export declare const POW_REVIEWER: Record<string, readonly Role[]>;
export declare function allowedKinds(role: string): readonly PowKind[];
export declare function kindAllowed(role: string, kind: string): boolean;
export declare function canReviewRole(reviewer: Role, subject: string): boolean;
export declare function reviewableRoles(reviewer: Role): Role[];
export declare function countsTowardExpectation(status: string): boolean;
export declare const MAX_RANGE_DAYS: number;
export declare function daysInRange(from: string, to: string): number;
export declare function dayError(day: string, today: string): string | null;
export declare function rangeError(from: string, to: string): string | null;
export interface ExpectationProgress { kind: PowKind; expected: number; actual: number; ok: boolean }
export declare function expectationProgress(
  role: string,
  logs: ReadonlyArray<{ kind: string; units: number; status: string }>,
  days?: number,
): ExpectationProgress[];
export declare function checkReviewer(
  subject: { id: string; role: string },
  reviewer: { id: string; role: Role },
): "wrong_role" | "own" | null;
export declare function powPath(role: Role): string | null;

export type TaskStatus = "open" | "claimed" | "in_progress" | "submitted" | "approved" | "rejected";
export type TaskKind = "outreach" | "engagement" | "post" | "campaign" | "custom";
export type TaskActorKind = "assignee" | "reviewer" | "system";
export declare const TASK_STATUSES: readonly TaskStatus[];
export declare const TASK_KINDS: readonly TaskKind[];
export declare function canTaskTransition(from: TaskStatus, to: TaskStatus, actorKind: TaskActorKind): boolean;
export declare function initialTaskStatus(hasAssignee: boolean): TaskStatus;
export declare function clampDone(done: number, delta: number, target: number): number;
export declare const PROGRESS_STATUSES: readonly TaskStatus[];
export declare const RELEASE_STATUSES: readonly TaskStatus[];

export type ApprovalKind = "campaign" | "finance" | "custom" | "community_health";
export type ApprovalStatus = "pending" | "approved" | "rejected" | "cancelled";
export type Decision = "approved" | "rejected";
export declare const APPROVAL_CHAINS: Record<ApprovalKind, readonly Role[]>;
export declare const APPROVAL_KINDS: readonly ApprovalKind[];
export declare function isApprovalKind(k: string): k is ApprovalKind;
export declare function chainFor(kind: ApprovalKind): readonly Role[];
export declare function applyDecision(total: number, step: number, decision: Decision): { status: ApprovalStatus; currentStep: number };
export declare function checkDecide(
  a: { status: ApprovalStatus; requesterId: string },
  stepRole: Role | undefined,
  user: { id: string; role: Role },
): "ok" | "not_pending" | "wrong_role" | "own_request";
export declare function payloadError(payload: Record<string, unknown>): string | null;

export interface NavEntry { href: string; label: string; perm: Perm | null; icon: string }
export declare const NAV: readonly NavEntry[];
export declare function isPowRole(r: string): boolean;
export interface PowLogInput { kind?: string; units?: number; note?: string; link?: string | null }
export declare function validatePowLog(log: PowLogInput): string | null;
export interface SalaryRuleInput { targetPoints: number; pointValue: number; baseAmount: number; poolBudgetBdt?: number | null }
export declare function validateSalaryRule(rule: SalaryRuleInput): string | null;

export declare function navFor(role: Role): NavEntry[];
export declare function landingPathFor(role: Role): string;

export interface NextaLimits {
  maxInternsPerManager: number;
  dailyMsgTarget: number;
  defaultTargetPoints: number;
}
export declare const DEFAULT_LIMITS: Readonly<NextaLimits>;
export declare function resolveLimits(
  settings?: { maxInternsPerManager?: number | null; dailyMsgTarget?: number | null; defaultTargetPoints?: number | null } | null,
): NextaLimits;
export declare function canEditPerson(actorRole: Role, targetRole: string): boolean;

export declare function leadPoints(lead: { status?: string; plan?: string | null }): number;
export declare function pointsFor(leads: ReadonlyArray<{ status?: string; plan?: string | null }>): number;

export declare const MAX_LEAD_IMPORT: number;
export declare function normalizePhone(value: unknown): string;
export interface LeadImportRow { name: string; phone: string; company: string | null; source: string }
export interface LeadImportResult {
  valid: LeadImportRow[];
  rejected: Array<{ index: number; reason: string }>;
  truncated: boolean;
}
export declare function normalizeLeadImport(
  rows: unknown,
  options?: { max?: number; existingPhones?: readonly string[] },
): LeadImportResult;
