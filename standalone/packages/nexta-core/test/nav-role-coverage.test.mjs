import test from "node:test";
import assert from "node:assert/strict";
import { NAV, PERMS, ROLES, can, navFor } from "../src/index.mjs";

/**
 * Route and access contract for the role views (wave 2).
 *
 * Each added screen has to be a real href, gated by a perm the API already
 * enforces, and reachable by at least one role. These tests fail loudly if a
 * view is added to the sidebar with a permission that does not exist, if two
 * entries point at the same path, or if a role loses coverage.
 */

const WAVE_2 = [
  { href: "/nexta/team", perm: "user:read" },
  { href: "/nexta/directory", perm: "profile:read" },
  { href: "/nexta/interns", perm: "team:manage" },
  { href: "/nexta/workload", perm: null },
  { href: "/nexta/deadlines", perm: null },
  { href: "/nexta/inbox", perm: null },
  { href: "/nexta/profile", perm: null },
  { href: "/nexta/my-leads", perm: "lead:work" },
  { href: "/nexta/lead-sources", perm: "lead:read" },
  { href: "/nexta/pow-history", perm: "pow:log" },
  { href: "/nexta/pow-standards", perm: "pow:review" },
  { href: "/nexta/decisions", perm: "approval:read_all" },
];

/** The eleven screens that existed before this batch, frozen so the gain is measurable. */
const WAVE_1 = [
  { href: "/nexta", perm: null },
  { href: "/nexta/people", perm: "user:read" },
  { href: "/nexta/hierarchy", perm: "user:read" },
  { href: "/nexta/tasks", perm: null },
  { href: "/nexta/reports", perm: null },
  { href: "/nexta/leads", perm: "lead:read" },
  { href: "/nexta/pow", perm: "pow:log" },
  { href: "/nexta/approvals", perm: "approval:create" },
  { href: "/nexta/salary", perm: null },
  { href: "/nexta/analytics", perm: "analytics:read" },
  { href: "/nexta/settings", perm: "settings:edit" },
];

const visibleCount = (entries, role) => entries.filter((e) => !e.perm || can(role, e.perm)).length;

test("every nav href is a /nexta path and appears once", () => {
  const seen = new Set();
  for (const item of NAV) {
    assert.match(item.href, /^\/nexta(\/[a-z-]+)?$/, `bad href ${item.href}`);
    assert.equal(seen.has(item.href), false, `duplicate nav href ${item.href}`);
    seen.add(item.href);
  }
});

test("every nav perm is a permission that exists", () => {
  for (const item of NAV) {
    if (item.perm === null) continue;
    assert.ok(PERMS[item.perm], `${item.href} is gated by unknown perm ${item.perm}`);
    assert.ok(PERMS[item.perm].length > 0, `${item.href} perm ${item.perm} is granted to nobody`);
  }
});

test("wave 2 screens are registered with the documented perm", () => {
  for (const want of WAVE_2) {
    const found = NAV.find((n) => n.href === want.href);
    assert.ok(found, `${want.href} is missing from NAV`);
    assert.equal(found.perm, want.perm, `${want.href} perm drifted`);
  }
});

test("a nav entry only shows to a role that can pass its perm", () => {
  for (const role of ROLES) {
    const hrefs = navFor(role).map((n) => n.href);
    for (const href of hrefs) {
      const entry = NAV.find((n) => n.href === href);
      if (entry.perm) assert.equal(can(role, entry.perm), true, `${role} sees ${href} without ${entry.perm}`);
    }
    // …and a role that fails the perm never sees it.
    for (const item of NAV) {
      if (item.perm && !can(role, item.perm)) {
        assert.equal(hrefs.includes(item.href), false, `${role} must not see ${item.href}`);
      }
    }
  }
});

test("no role regressed and every role gained pages", () => {
  for (const role of ROLES) {
    const before = visibleCount(WAVE_1, role);
    const now = navFor(role).length;
    const added = visibleCount(WAVE_2, role);
    assert.equal(now, before + added, `${role}: ${before} + ${added} != ${now}`);
    assert.ok(now > before, `${role} did not gain a single page (${before} -> ${now})`);
  }
});

test("coverage floors per portal role", () => {
  const floors = { ceo: 21, president: 21, co_president: 21, hr: 20, manager: 16, cm: 15, intern: 9, it_intern: 8 };
  for (const [role, floor] of Object.entries(floors)) {
    const now = navFor(role).length;
    assert.ok(now >= floor, `${role} has ${now} pages, floor is ${floor}`);
  }
});

test("interns get their own work surfaces and never people-wide ones", () => {
  const intern = navFor("intern").map((n) => n.href);
  for (const href of ["/nexta/my-leads", "/nexta/deadlines", "/nexta/inbox", "/nexta/profile"]) {
    assert.ok(intern.includes(href), `intern is missing ${href}`);
  }
  for (const href of ["/nexta/team", "/nexta/directory", "/nexta/interns", "/nexta/decisions", "/nexta/lead-sources"]) {
    assert.equal(intern.includes(href), false, `intern must not reach ${href}`);
  }
});
