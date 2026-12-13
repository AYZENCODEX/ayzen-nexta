import test from "node:test";
import assert from "node:assert/strict";
import {
  can, canTransition, clampDone, computeSalary, DEFAULT_SALARY_RULE, DOT,
  expectationProgress, initialTaskStatus, navFor, nextStatuses, pipelineSummary,
  scaleToBudget, applyDecision, checkDecide, chainFor, dayError, daysBetween,
  addDays, dhakaDay, portalOf, validParent, canTaskTransition, POW_KINDS_BY_ROLE,
} from "../src/index.mjs";

test("salary: base only pays when the point target is met", () => {
  const rule = { targetPoints: 36, pointValue: 100, baseAmount: 4000 };
  const below = computeSalary(rule, 35);
  assert.equal(below.base, 0);
  assert.equal(below.pointsPay, 3500);
  assert.equal(below.total, 3500);
  const met = computeSalary(rule, 36);
  assert.equal(met.base, 4000);
  assert.equal(met.total, 7600);
  assert.equal(met.progressPct, 100);
});

test("salary: pool scaling caps the total at the budget", () => {
  const scaled = scaleToBudget([1000, 2000, 3000], 3000);
  assert.deepEqual(scaled, [500, 1000, 1500]);
  assert.deepEqual(scaleToBudget([100, 200], 1000), [100, 200]);
});

test("dots: green path is forward-only, assigned must message first", () => {
  assert.equal(canTransition("assigned", "messaged"), true);
  assert.equal(canTransition("assigned", "interested"), false);
  assert.equal(canTransition("messaged", "no_seen"), true);
  assert.equal(canTransition("no_seen", "no_seen"), false);
  assert.equal(canTransition("sold", "replied"), false);
  assert.deepEqual(nextStatuses("replied").includes("sold"), true);
  assert.equal(DOT.sold, 5);
  assert.equal(DOT.spam, -4);
});

test("pipeline summary sums current stage dots", () => {
  const s = pipelineSummary([
    { status: "sold" }, { status: "convinced" }, { status: "no_reply" }, { status: "new" },
  ]);
  assert.equal(s.total, 4);
  assert.equal(s.sold, 1);
  assert.equal(s.dots, 5 + 4 - 2 + 0);
  assert.equal(s.active, 3);
});

test("pow: cm expectation is three posts a day, rejected logs do not count", () => {
  const logs = [
    { kind: "post", units: 2, status: "logged" },
    { kind: "post", units: 1, status: "rejected" },
  ];
  const [p] = expectationProgress("cm", logs, 1);
  assert.equal(p.kind, "post");
  assert.equal(p.expected, 3);
  assert.equal(p.actual, 2);
  assert.equal(p.ok, false);
  assert.equal(POW_KINDS_BY_ROLE.cm.includes("engagement"), true);
});

test("tasks: the intern cannot approve his own work", () => {
  assert.equal(canTaskTransition("submitted", "approved", "assignee"), false);
  assert.equal(canTaskTransition("submitted", "approved", "reviewer"), true);
  assert.equal(initialTaskStatus(false), "open");
  assert.equal(initialTaskStatus(true), "claimed");
  assert.equal(clampDone(9, 5, 10), 10);
  assert.equal(clampDone(1, -5, 10), 0);
});

test("approvals: chain walks forward and reject ends it", () => {
  const total = chainFor("campaign").length;
  assert.deepEqual(applyDecision(total, 1, "approved"), { status: "pending", currentStep: 2 });
  assert.deepEqual(applyDecision(total, total, "approved"), { status: "approved", currentStep: total });
  assert.deepEqual(applyDecision(total, 2, "rejected"), { status: "rejected", currentStep: 2 });
  assert.equal(checkDecide({ status: "pending", requesterId: "u1" }, "cfo", { id: "u1", role: "cfo" }), "own_request");
  assert.equal(checkDecide({ status: "pending", requesterId: "u2" }, "cfo", { id: "u3", role: "cfo" }), "ok");
  assert.equal(checkDecide({ status: "approved", requesterId: "u2" }, "cfo", { id: "u3", role: "cfo" }), "not_pending");
});

test("time: business days are Asia/Dhaka and date math does not drift", () => {
  assert.equal(addDays("2026-02-28", 1), "2026-03-01");
  assert.equal(daysBetween("2026-12-01", "2026-12-09"), 8);
  assert.match(dhakaDay(new Date("2026-12-09T19:00:00Z")), /^2026-12-10$/);
  assert.equal(dayError("2026-12-09", "2026-12-09"), null);
  assert.equal(dayError("2026-12-10", "2026-12-09"), "Day cannot be in the future");
});

test("permissions: interns cannot read the salary of others, hr prepares but cfo pays", () => {
  assert.equal(can("intern", "lead:work"), true);
  assert.equal(can("intern", "salary:read_all"), false);
  assert.equal(can("hr", "salary:prepare"), true);
  assert.equal(can("hr", "salary:pay"), false);
  assert.equal(can("cfo", "salary:pay"), true);
  assert.equal(can("ceo", "settings:edit"), true);
  assert.equal(can("manager", "settings:edit"), false);
});

test("org: roles map to portals and the parent rules hold", () => {
  assert.equal(portalOf("cio"), "it");
  assert.equal(portalOf("hr"), "hr");
  assert.equal(portalOf("it_intern"), "intern");
  assert.equal(validParent("intern", "manager"), true);
  assert.equal(validParent("intern", "ceo"), false);
  assert.equal(DEFAULT_SALARY_RULE.targetPoints, 36);
});

test("nav: an intern sees no admin-only surfaces", () => {
  const hrefs = navFor("intern").map((n) => n.href);
  assert.equal(hrefs.includes("/nexta/settings"), false);
  assert.equal(hrefs.includes("/nexta"), true);
  const admin = navFor("ceo").map((n) => n.href);
  assert.equal(admin.includes("/nexta/settings"), true);
});
