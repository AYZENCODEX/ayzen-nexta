/**
 * Demo fixtures for the Nexta module.
 *
 * This file exists so the real page, the real sidebar and the real CSS can be
 * seen without a database: `demo.html` mounts ./pages/nexta/page.tsx unchanged
 * and answers /api/nexta/* from here (see ./main.tsx). Nothing in the app knows
 * about it, and no fixture is imported by production code.
 *
 * The data is shaped like the module API: same envelope keys, same enums from
 * @ayzen/nexta-core, same day/month strings (Asia/Dhaka). Names, leads and
 * amounts are invented.
 */

export type Role = "ceo" | "manager" | "hr" | "intern" | "cm";

const PEOPLE = [
  { id: 1, name: "Rafi Ahmed", role: "ceo", pool: null, status: "active", managerId: null, email: "rafi@ayzen.tech", phone: "+880 1711 000101", joinedDay: "2023-02-14" },
  { id: 2, name: "Nusrat Jahan", role: "manager", pool: "growth", status: "active", managerId: 1, email: "nusrat@ayzen.tech", phone: "+880 1711 000102", joinedDay: "2023-06-01" },
  { id: 3, name: "Sadia Rahman", role: "manager", pool: "outreach", status: "active", managerId: 1, email: "sadia@ayzen.tech", phone: "+880 1711 000103", joinedDay: "2023-09-18" },
  { id: 4, name: "Farhana Yeasmin", role: "hr", pool: null, status: "active", managerId: 1, email: "farhana@ayzen.tech", phone: "+880 1711 000104", joinedDay: "2024-01-08" },
  { id: 5, name: "Mahin Chowdhury", role: "cm", pool: "community", status: "active", managerId: 2, email: "mahin@ayzen.tech", phone: "+880 1711 000105", joinedDay: "2024-03-11" },
  { id: 6, name: "Tanvir Islam", role: "intern", pool: "outreach", status: "active", managerId: 2, email: "tanvir@ayzen.tech", phone: "+880 1711 000106", joinedDay: "2026-08-03" },
  { id: 7, name: "Sabrina Akter", role: "intern", pool: "outreach", status: "active", managerId: 2, email: "sabrina@ayzen.tech", phone: "+880 1711 000107", joinedDay: "2026-09-01" },
  { id: 8, name: "Rakib Hasan", role: "it_intern", pool: "it", status: "active", managerId: 3, email: "rakib@ayzen.tech", phone: "+880 1711 000108", joinedDay: "2026-10-06" },
  { id: 9, name: "Mehedi Karim", role: "intern", pool: "outreach", status: "paused", managerId: 2, email: "mehedi@ayzen.tech", phone: null, joinedDay: "2026-11-02" },
];

const LEADS = [
  { id: 101, name: "Arif Chowdhury", company: "Nexa Studio", phone: "+880 1811 220301", source: "Facebook", status: "interested", plan: "Growth", ownerId: 6, day: "2026-12-12", note: "asked for the pricing deck" },
  { id: 102, name: "Tahmina Sultana", company: "Brightline BD", phone: "+880 1811 220302", source: "Referral", status: "sold", plan: "Scale", ownerId: 6, day: "2026-12-11", note: "paid via bKash" },
  { id: 103, name: "Sabbir Hossain", company: "Orbit Labs", phone: "+880 1811 220303", source: "LinkedIn", status: "messaged", plan: null, ownerId: 7, day: "2026-12-12", note: null },
  { id: 104, name: "Jannatul Ferdous", company: "Green Cart", phone: "+880 1811 220304", source: "Facebook", status: "replied", plan: "Starter", ownerId: 7, day: "2026-12-12", note: "wants a call after 6pm" },
  { id: 105, name: "Kamrul Islam", company: "Delta Freight", phone: "+880 1811 220305", source: "WhatsApp", status: "convinced", plan: "Growth", ownerId: 6, day: "2026-12-10", note: "invoice sent" },
  { id: 106, name: "Nafisa Anjum", company: null, phone: "+880 1811 220306", source: "Instagram", status: "new", plan: null, ownerId: 7, day: "2026-12-13", note: null },
  { id: 107, name: "Rezaul Karim", company: "Harbor Tech", phone: "+880 1811 220307", source: "LinkedIn", status: "no_reply", plan: null, ownerId: 9, day: "2026-12-09", note: null },
  { id: 108, name: "Sumaiya Islam", company: "Pixel Forge", phone: "+880 1811 220308", source: "Referral", status: "sold", plan: "Growth", ownerId: 7, day: "2026-12-08", note: "onboarded Tuesday" },
  { id: 109, name: "Anwar Sadat", company: "Meridian Group", phone: "+880 1811 220309", source: "Facebook", status: "not_interested", plan: null, ownerId: 6, day: "2026-12-07", note: "budget locked till Q1" },
  { id: 110, name: "Fariha Kabir", company: "Lumen Health", phone: "+880 1811 220310", source: "WhatsApp", status: "assigned", plan: null, ownerId: 9, day: "2026-12-13", note: null },
  { id: 111, name: "Shakil Ahmed", company: "Vertex BD", phone: "+880 1811 220311", source: "LinkedIn", status: "sold", plan: "Scale", ownerId: 6, day: "2026-12-06", note: "annual prepay" },
  { id: 112, name: "Mim Akter", company: "Cloud Nectar", phone: "+880 1811 220312", source: "Instagram", status: "spam", plan: null, ownerId: 7, day: "2026-12-05", note: "number invalid" },
  { id: 113, name: "Zahid Hasan", company: "Ridgeway", phone: "+880 1811 220313", source: "Referral", status: "interested", plan: "Starter", ownerId: 7, day: "2026-12-12", note: "demo booked Friday" },
  { id: 114, name: "Rubaiya Noor", company: "FinPeak", phone: "+880 1811 220314", source: "Facebook", status: "dnc", plan: null, ownerId: 9, day: "2026-12-04", note: "asked to be removed" },
];

const TASKS = [
  { id: 301, title: "Dhaka SME outreach · week 50", brief: "40 WhatsApp touches on the new list.", kind: "outreach", status: "in_progress", target: 40, done: 26, assigneeId: 6, reviewerId: 2, dueDay: "2026-12-14" },
  { id: 302, title: "Follow-up calls · warm leads", brief: "Call everyone sitting on 'interested'.", kind: "engagement", status: "claimed", target: 15, done: 4, assigneeId: 7, reviewerId: 2, dueDay: "2026-12-15" },
  { id: 303, title: "LinkedIn carousel · pricing teardown", brief: "8 slides, brand kit v3.", kind: "post", status: "submitted", target: 1, done: 1, assigneeId: 5, reviewerId: 2, dueDay: "2026-12-13" },
  { id: 304, title: "Q1 referral campaign brief", brief: "Two-page brief for approval.", kind: "campaign", status: "open", target: 1, done: 0, assigneeId: null, reviewerId: 1, dueDay: "2026-12-18" },
  { id: 305, title: "Re-engage dormant list", brief: "Segmented by last reply date.", kind: "engagement", status: "approved", target: 60, done: 60, assigneeId: 9, reviewerId: 2, dueDay: "2026-12-10" },
  { id: 306, title: "Fix lead dedupe on import", brief: "Duplicate numbers in the Bangladesh sheet.", kind: "custom", status: "rejected", target: 1, done: 1, assigneeId: 8, reviewerId: 3, dueDay: "2026-12-09" },
  { id: 307, title: "Community AMA moderation", brief: "Two hours in the Telegram group.", kind: "engagement", status: "in_progress", target: 2, done: 1, assigneeId: 5, reviewerId: 2, dueDay: "2026-12-16" },
  { id: 308, title: "Outreach script · v4 rewrite", brief: "Shorter opener, Bangla + English.", kind: "custom", status: "open", target: 1, done: 0, assigneeId: null, reviewerId: 2, dueDay: "2026-12-20" },
];

const POW_LOGS = [
  { id: 401, personId: 6, kind: "outreach", units: 26, note: "WhatsApp touches, week 50", link: null, status: "approved", day: "2026-12-12" },
  { id: 402, personId: 7, kind: "calls", units: 14, note: "warm lead follow-ups", link: null, status: "approved", day: "2026-12-12" },
  { id: 403, personId: 5, kind: "posts", units: 1, note: "carousel published on LinkedIn", link: "https://linkedin.com/p/ayzen", status: "pending", day: "2026-12-12" },
  { id: 404, personId: 6, kind: "replies", units: 9, note: "inbound replies handled", link: null, status: "approved", day: "2026-12-11" },
  { id: 405, personId: 8, kind: "support", units: 6, note: "internal tickets closed", link: null, status: "approved", day: "2026-12-11" },
  { id: 406, personId: 7, kind: "outreach", units: 31, note: "Facebook + Instagram DMs", link: null, status: "approved", day: "2026-12-10" },
  { id: 407, personId: 9, kind: "outreach", units: 12, note: "half day, paused account", link: null, status: "rejected", day: "2026-12-10" },
];

const POW_PROGRESS = [
  { person: { id: 6, name: "Tanvir Islam", role: "intern" }, items: [
    { kind: "outreach", expected: 25, actual: 26, ok: true },
    { kind: "replies", expected: 8, actual: 9, ok: true },
    { kind: "calls", expected: 6, actual: 4, ok: false },
  ] },
  { person: { id: 7, name: "Sabrina Akter", role: "intern" }, items: [
    { kind: "outreach", expected: 25, actual: 31, ok: true },
    { kind: "calls", expected: 12, actual: 14, ok: true },
    { kind: "replies", expected: 8, actual: 5, ok: false },
  ] },
  { person: { id: 5, name: "Mahin Chowdhury", role: "cm" }, items: [
    { kind: "posts", expected: 1, actual: 1, ok: true },
    { kind: "replies", expected: 20, actual: 22, ok: true },
  ] },
];

const APPROVALS = [
  { id: 501, kind: "campaign", title: "Q1 referral campaign", summary: "BDT 180,000 across Meta and LinkedIn for six weeks.", status: "pending", currentStep: 1, chain: ["co_president", "president", "cfo"], requesterId: 2 },
  { id: 502, kind: "finance", title: "Outreach tooling renewal", summary: "WhatsApp Business API, annual, BDT 96,000.", status: "pending", currentStep: 1, chain: ["president"], requesterId: 3 },
  { id: 503, kind: "custom", title: "Add two intern seats", summary: "Outreach pod, starts 1 January.", status: "approved", currentStep: 1, chain: ["president"], requesterId: 4 },
  { id: 504, kind: "community_health", title: "Telegram moderation rota", summary: "Two moderators, evenings.", status: "rejected", currentStep: 1, chain: ["co_president"], requesterId: 5 },
];

const SALARY_ROWS = [
  { person: { id: 6, name: "Tanvir Islam", role: "intern" }, rule: { targetPoints: 120, pointValue: 45, baseAmount: 12000 }, salary: { points: 131, targetPoints: 120, requirementMet: true, progressPct: 100, base: 12000, pointsPay: 5895, total: 17895 } },
  { person: { id: 7, name: "Sabrina Akter", role: "intern" }, rule: { targetPoints: 120, pointValue: 45, baseAmount: 12000 }, salary: { points: 118, targetPoints: 120, requirementMet: false, progressPct: 98, base: 12000, pointsPay: 5310, total: 17310 } },
  { person: { id: 9, name: "Mehedi Karim", role: "intern" }, rule: { targetPoints: 120, pointValue: 45, baseAmount: 12000 }, salary: { points: 74, targetPoints: 120, requirementMet: false, progressPct: 62, base: 12000, pointsPay: 3330, total: 15330 } },
  { person: { id: 5, name: "Mahin Chowdhury", role: "cm" }, rule: { targetPoints: 150, pointValue: 60, baseAmount: 28000 }, salary: { points: 163, targetPoints: 150, requirementMet: true, progressPct: 100, base: 28000, pointsPay: 9780, total: 37780 } },
  { person: { id: 2, name: "Nusrat Jahan", role: "manager" }, rule: { targetPoints: 200, pointValue: 80, baseAmount: 42000 }, salary: { points: 208, targetPoints: 200, requirementMet: true, progressPct: 100, base: 42000, pointsPay: 16640, total: 58640 } },
];

const DAILY = Array.from({ length: 14 }, (_, i) => {
  const d = new Date(Date.UTC(2026, 11, 13) - (13 - i) * 864e5).toISOString().slice(0, 10);
  return { day: d, leads: [18, 24, 21, 30, 27, 12, 9, 26, 33, 29, 35, 31, 14, 11][i], sold: [2, 3, 2, 5, 4, 1, 0, 3, 6, 5, 6, 4, 1, 2][i] };
});

const NOTIFICATIONS = [
  { id: 601, kind: "approval", title: "Q1 referral campaign is waiting on you", body: "Step 1 of 3 · requested by Nusrat Jahan", href: "/nexta/approvals", readAt: null, createdAt: "2026-12-13T02:20:00Z" },
  { id: 602, kind: "task", title: "Carousel submitted for review", body: "LinkedIn carousel · pricing teardown", href: "/nexta/tasks", readAt: null, createdAt: "2026-12-13T01:05:00Z" },
  { id: 603, kind: "pow", title: "3 work logs need review", body: "Outreach pod · 12 December", href: "/nexta/pow", readAt: null, createdAt: "2026-12-12T16:40:00Z" },
  { id: 604, kind: "lead", title: "Deadline in 24h", body: "Dhaka SME outreach · week 50", href: "/nexta/deadlines", readAt: "2026-12-12T09:00:00Z", createdAt: "2026-12-12T08:30:00Z" },
  { id: 605, kind: "salary", title: "November payroll closed", body: "5 payouts, BDT 147,255", href: "/nexta/salary", readAt: "2026-12-11T11:00:00Z", createdAt: "2026-12-11T10:15:00Z" },
];

const ROOTS = [
  { id: 1, name: "Rafi Ahmed", role: "ceo", pool: null, status: "active", children: [
    { id: 2, name: "Nusrat Jahan", role: "manager", pool: "growth", status: "active", children: [
      { id: 6, name: "Tanvir Islam", role: "intern", pool: "outreach", status: "active", children: [] },
      { id: 7, name: "Sabrina Akter", role: "intern", pool: "outreach", status: "active", children: [] },
      { id: 9, name: "Mehedi Karim", role: "intern", pool: "outreach", status: "paused", children: [] },
      { id: 5, name: "Mahin Chowdhury", role: "cm", pool: "community", status: "active", children: [] },
    ] },
    { id: 3, name: "Sadia Rahman", role: "manager", pool: "outreach", status: "active", children: [
      { id: 8, name: "Rakib Hasan", role: "it_intern", pool: "it", status: "active", children: [] },
    ] },
    { id: 4, name: "Farhana Yeasmin", role: "hr", pool: null, status: "active", children: [] },
  ] },
];

/** The signed-in viewer per demo role. `nav` is filled by main.tsx from navFor(role). */
export const VIEWERS: Record<string, { me: any; portal: string | null }> = {
  ceo: {
    portal: "Chairman's office",
    me: { person: { id: 1, name: "Rafi Ahmed", role: "ceo", pool: null }, role: "ceo", landing: "/nexta" },
  },
  manager: {
    portal: "Growth · outreach pod",
    me: { person: { id: 2, name: "Nusrat Jahan", role: "manager", pool: "growth" }, role: "manager", landing: "/nexta" },
  },
  intern: {
    portal: "Outreach intern",
    me: { person: { id: 6, name: "Tanvir Islam", role: "intern", pool: "outreach" }, role: "intern", landing: "/nexta" },
  },
  hr: {
    portal: "People operations",
    me: { person: { id: 4, name: "Farhana Yeasmin", role: "hr", pool: null }, role: "hr", landing: "/nexta" },
  },
};

export function payloadFor(pathname: string, role: string) {
  const viewer = VIEWERS[role] ?? VIEWERS.ceo;
  const people = { people: PEOPLE, count: PEOPLE.length };
  switch (pathname) {
    case "/api/nexta/me":
      return {
        workspace: { id: 10, name: "AYZEN", module: "nexta", order: 10 },
        ...viewer.me,
        portal: viewer.portal,
        limits: { maxInternsPerManager: 3, dailyMsgTarget: 40, defaultTargetPoints: 120 },
      };
    case "/api/nexta/notifications":
      return { notifications: NOTIFICATIONS, unread: NOTIFICATIONS.filter((n) => !n.readAt).length };
    case "/api/nexta/people":
      return people;
    case "/api/nexta/hierarchy":
      return { roots: ROOTS, depth: 3, total: PEOPLE.length };
    case "/api/nexta/leads": {
      const sold = LEADS.filter((l) => l.status === "sold").length;
      const byStatus: Record<string, number> = {};
      for (const l of LEADS) byStatus[l.status] = (byStatus[l.status] ?? 0) + 1;
      return {
        leads: LEADS,
        pipeline: {
          total: LEADS.length,
          dots: LEADS.filter((l) => l.status === "messaged").length,
          sold,
          byStatus,
          conversionPct: Math.round((sold / LEADS.length) * 100),
        },
      };
    }
    case "/api/nexta/tasks":
      return { tasks: TASKS, open: TASKS.filter((t) => t.status !== "approved" && t.status !== "rejected").length };
    case "/api/nexta/pow":
      return { day: "2026-12-13", logs: POW_LOGS, progress: POW_PROGRESS };
    case "/api/nexta/approvals":
      return { approvals: APPROVALS, pending: APPROVALS.filter((a) => a.status === "pending").length };
    case "/api/nexta/salary":
      return {
        month: "2026-12",
        rows: SALARY_ROWS,
        rules: [
          { role: "intern", month: "2026-12", targetPoints: 120, pointValue: 45, baseAmount: 12000 },
          { role: "cm", month: "2026-12", targetPoints: 150, pointValue: 60, baseAmount: 28000 },
          { role: "manager", month: "2026-12", targetPoints: 200, pointValue: 80, baseAmount: 42000 },
        ],
      };
    case "/api/nexta/analytics":
      return { people: PEOPLE.length, leads: LEADS.length, sold: LEADS.filter((l) => l.status === "sold").length, daily: DAILY };
    case "/api/nexta/settings":
      return { settings: { defaultTargetPoints: 120, dailyMsgTarget: 40, maxInternsPerManager: 3, timezone: "Asia/Dhaka", powReviewRequired: true } };
    default:
      return { ok: true };
  }
}
