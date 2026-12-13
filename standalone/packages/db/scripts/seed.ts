/**
 * Demo seed: one workspace (AYZEN), a full org tree, leads across the pipeline,
 * tasks in every lifecycle state, POW logs, approval chains and salary rules —
 * enough that all twelve role views have something real to show.
 *
 * Fixed account ids so the dev login screen and scripts/smoke-api.mjs can address
 * them: 1 CEO, 2 HR, 3 manager, 4 intern, 5 intern with no login linked yet.
 * Destructive by design (local/demo only): truncates the nexta_* tables first.
 */
import { sql } from "drizzle-orm";
import { createDb } from "../src/index";
import {
  nextaAccountsTable,
  nextaApprovalsTable,
  nextaLeadsTable,
  nextaPeopleTable,
  nextaPowLogsTable,
  nextaSalaryRulesTable,
  nextaSettingsTable,
  nextaTasksTable,
  nextaWorkspacesTable,
} from "../src/schema/index";

const { db, close } = createDb();

const day = (offset: number): string => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};
const month = (): string => day(0).slice(0, 7);

async function main(): Promise<void> {
  for (const table of [
    "nexta_approvals",
    "nexta_pow_logs",
    "nexta_tasks",
    "nexta_leads",
    "nexta_people",
    "nexta_settings",
    "nexta_salary_rules",
    "nexta_notifications",
    "nexta_workspaces",
    "nexta_accounts",
  ]) {
    await db.execute(sql.raw(`DELETE FROM ${table}`));
    await db.execute(sql.raw(`ALTER SEQUENCE IF EXISTS ${table}_id_seq RESTART WITH 1`));
  }

  await db.insert(nextaAccountsTable).values([
    { id: 1, username: "ayesha", displayName: "Ayesha Karim", email: "ayesha@ayzen.tech", ayzenEmail: "ceo@ayzen.tech" },
    { id: 2, username: "rafi", displayName: "Rafi Hossain", email: "rafi@ayzen.tech", ayzenEmail: "hr@ayzen.tech" },
    { id: 3, username: "nabila", displayName: "Nabila Islam", email: "nabila@ayzen.tech" },
    { id: 4, username: "tanvir", displayName: "Tanvir Ahmed", email: "tanvir@ayzen.tech" },
  ]);
  await db.execute(sql.raw(`ALTER SEQUENCE IF EXISTS nexta_accounts_id_seq RESTART WITH 10`));

  const [workspace] = await db
    .insert(nextaWorkspacesTable)
    .values({ name: "AYZEN", ownerUserId: 1 })
    .returning({ id: nextaWorkspacesTable.id });
  const workspaceId = workspace!.id;

  await db.insert(nextaSettingsTable).values({ workspaceId });

  // The chain roles (co_president, cfo) exist so seeded approvals have a real
  // approver: campaign = co_president -> president -> cfo.
  const people = await db
    .insert(nextaPeopleTable)
    .values([
      { workspaceId, userId: 1, name: "Ayesha Karim", email: "ayesha@ayzen.tech", role: "ceo", status: "active", joinedDay: day(-420) },
      { workspaceId, userId: null, name: "Zarif Chowdhury", email: "zarif@ayzen.tech", role: "co_president", managerId: 1, status: "active", joinedDay: day(-400) },
      { workspaceId, userId: null, name: "Mehnaz Kabir", email: "mehnaz@ayzen.tech", role: "cfo", managerId: 1, status: "active", joinedDay: day(-395) },
      { workspaceId, userId: 2, name: "Rafi Hossain", email: "rafi@ayzen.tech", role: "hr", managerId: 2, status: "active", joinedDay: day(-380) },
      { workspaceId, userId: 3, name: "Nabila Islam", email: "nabila@ayzen.tech", role: "manager", managerId: 4, pool: "marketing", status: "active", joinedDay: day(-300) },
      { workspaceId, userId: null, name: "Maliha Rahman", email: "maliha@ayzen.tech", role: "cm", managerId: 2, pool: "community", status: "active", joinedDay: day(-260) },
      { workspaceId, userId: 4, name: "Tanvir Ahmed", email: "tanvir@ayzen.tech", role: "intern", managerId: 5, pool: "marketing", status: "active", joinedDay: day(-60), telegramHandle: "@tanvir_a" },
      { workspaceId, userId: null, name: "Sadia Noor", email: "sadia@ayzen.tech", role: "intern", managerId: 5, pool: "community", status: "active", joinedDay: day(-30) },
      { workspaceId, userId: null, name: "Imran Sheikh", email: "imran@ayzen.tech", role: "intern", managerId: 5, pool: "support", status: "probation", joinedDay: day(-14) },
      { workspaceId, userId: null, name: "Farhan Ali", email: "farhan@ayzen.tech", role: "intern", managerId: 5, pool: "it", status: "active", joinedDay: day(-7) },
    ])
    .returning({ id: nextaPeopleTable.id, name: nextaPeopleTable.name });

  const byName = new Map(people.map((p) => [p.name, p.id]));
  const tanvir = byName.get("Tanvir Ahmed")!;
  const sadia = byName.get("Sadia Noor")!;
  const imran = byName.get("Imran Sheikh")!;
  const farhan = byName.get("Farhan Ali")!;
  const nabila = byName.get("Nabila Islam")!;

  await db.insert(nextaLeadsTable).values([
    { workspaceId, ownerId: tanvir, name: "Shohoz Logistics", company: "Shohoz", phone: "+8801700000001", source: "cold_dm", status: "new", day: day(0) },
    { workspaceId, ownerId: tanvir, name: "bKash Merchant Ops", company: "bKash", phone: "+8801700000002", source: "referral", status: "assigned", day: day(0) },
    { workspaceId, ownerId: tanvir, name: "Pathao Fleet", company: "Pathao", phone: "+8801700000003", source: "event", status: "messaged", day: day(-1) },
    { workspaceId, ownerId: sadia, name: "Daraz Seller Hub", company: "Daraz", phone: "+8801700000004", source: "inbound", status: "replied", day: day(-1) },
    { workspaceId, ownerId: sadia, name: "Chaldal Growth", company: "Chaldal", phone: "+8801700000005", source: "cold_dm", status: "interested", day: day(-2) },
    { workspaceId, ownerId: imran, name: "Praava Health", company: "Praava", phone: "+8801700000006", source: "referral", status: "convinced", day: day(-3) },
    { workspaceId, ownerId: imran, name: "Sheba Platform", company: "Sheba.xyz", phone: "+8801700000007", source: "inbound", status: "sold", plan: "6m", valueBdt: 24000, day: day(-4) },
    { workspaceId, ownerId: farhan, name: "Foodpanda BD", company: "Foodpanda", phone: "+8801700000008", source: "cold_dm", status: "no_reply", day: day(-5) },
    { workspaceId, ownerId: farhan, name: "TigerIT", company: "TigerIT", phone: "+8801700000009", source: "cold_dm", status: "dnc", day: day(-6) },
    { workspaceId, ownerId: tanvir, name: "Shopup", company: "Shopup", phone: "+8801700000010", source: "event", status: "spam", day: day(-7) },
  ]);

  await db.insert(nextaTasksTable).values([
    { workspaceId, assigneeId: tanvir, reviewerId: nabila, title: "100 outbound DMs — marketing pool", kind: "outreach", target: 100, done: 62, status: "in_progress", dueDay: day(2), brief: "Dhaka logistics + fintech, one thread each." },
    { workspaceId, assigneeId: tanvir, reviewerId: nabila, title: "Publish 3 reels for the launch", kind: "post", target: 3, done: 3, status: "submitted", dueDay: day(-1), evidence: "https://drive.example/reels" },
    { workspaceId, assigneeId: sadia, reviewerId: nabila, title: "Community answers under 30 min", kind: "engagement", target: 40, done: 40, status: "approved", dueDay: day(-3) },
    { workspaceId, assigneeId: imran, reviewerId: nabila, title: "Clean the CRM import", kind: "custom", target: 1, done: 0, status: "rejected", dueDay: day(-2), evidence: "wrong export" },
    { workspaceId, assigneeId: null, reviewerId: nabila, title: "Lead list: 40 Dhaka logistics firms", kind: "outreach", target: 40, done: 0, status: "open", dueDay: day(4) },
    { workspaceId, assigneeId: farhan, reviewerId: nabila, title: "Set up the analytics dashboard", kind: "custom", target: 1, done: 0, status: "claimed", dueDay: day(5) },
  ]);

  await db.insert(nextaPowLogsTable).values([
    { workspaceId, personId: tanvir, day: day(0), kind: "task", units: 62, note: "Shohoz + bKash threads opened" },
    { workspaceId, personId: sadia, day: day(0), kind: "engagement", units: 104, note: "community pool" },
    { workspaceId, personId: nabila, day: day(0), kind: "management", units: 2, note: "two intern reviews" },
    { workspaceId, personId: imran, day: day(-1), kind: "report", units: 1, note: "half day", status: "rejected", reviewNote: "missing the source column" },
    { workspaceId, personId: tanvir, day: day(-1), kind: "post", units: 1, note: "reel 1 live", status: "reviewed", reviewerId: nabila },
  ]);

  await db.insert(nextaApprovalsTable).values([
    { workspaceId, kind: "campaign", title: "Eid campaign budget 80k", summary: "Boost 6 reels over 5 days", payload: { budgetBdt: 80000 }, requesterId: nabila, currentStep: 1 },
    { workspaceId, kind: "finance", title: "Advance against stipend", summary: "5,000 BDT for Sadia Noor", payload: { amountBdt: 5000 }, requesterId: sadia, currentStep: 1 },
    { workspaceId, kind: "community_health", title: "Escalate the spam wave", summary: "42 spam reports in 2 days", payload: {}, requesterId: byName.get("Maliha Rahman")!, currentStep: 1 },
  ]);

  await db.insert(nextaSalaryRulesTable).values([
    { workspaceId, role: "intern", month: month(), targetPoints: 36, pointValue: 100, baseAmount: 4000, poolBudgetBdt: 120000 },
    { workspaceId, role: "manager", month: month(), targetPoints: 36, pointValue: 150, baseAmount: 25000 },
    { workspaceId, role: "hr", month: month(), targetPoints: 36, pointValue: 150, baseAmount: 30000 },
  ]);

  console.log(
    `seeded workspace ${workspaceId}: ${people.length} people, 10 leads, 6 tasks, 5 pow logs, 3 approvals, 3 salary rules`,
  );
  await close();
}

main().catch(async (error) => {
  console.error(`seed failed: ${(error as Error).message}`);
  await close();
  process.exit(1);
});
