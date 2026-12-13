import assert from "node:assert/strict";
import { test } from "node:test";
import { NAV } from "@ayzen/nexta-core";
import { FALLBACK_NAV, canonicalPath, hrefForView, isRoutableView, viewKeyFor, visibleNav } from "./views";

test("every core NAV href has a view, so no sidebar entry is dead", () => {
  for (const item of NAV) {
    assert.equal(isRoutableView(item.href), true, `NAV href ${item.href} has no registered view`);
  }
});

test("fallback nav keeps the whole core nav in order", () => {
  assert.deepEqual(
    FALLBACK_NAV.map((n) => n.href),
    NAV.map((n) => n.href),
  );
});

test("visibleNav drops hrefs the page cannot render instead of emitting them", () => {
  const nav = [
    { href: "/nexta", label: "Overview", perm: null },
    { href: "/nexta/ghost", label: "Ghost", perm: null },
    { href: "/nexta/leads/", label: "Leads", perm: "lead:read" },
    { href: "/nexta/leads", label: "Leads again", perm: "lead:read" },
  ];
  assert.deepEqual(
    visibleNav(nav).map((n) => n.href),
    ["/nexta", "/nexta/leads"],
  );
});

test("legacy paths land on a real view", () => {
  assert.equal(viewKeyFor("/nexta/pipeline"), "leads");
  assert.equal(viewKeyFor("/nexta/dashboard"), "overview");
  assert.equal(viewKeyFor("/nexta/pipeline?stage=sold"), "leads");
  assert.equal(viewKeyFor("/nexta/people/"), "people");
  assert.equal(viewKeyFor("/nexta/tasks/12"), "tasks");
  assert.equal(canonicalPath("/nexta/leads#top"), "/nexta/leads");
});

test("unknown and empty locations fall back to the overview", () => {
  assert.equal(viewKeyFor("/nexta/nope"), "overview");
  assert.equal(viewKeyFor(""), "overview");
  assert.equal(viewKeyFor("/somewhere/else"), "overview");
});

test("hrefForView round-trips every view key", () => {
  for (const href of ["/nexta", "/nexta/people", "/nexta/hierarchy", "/nexta/leads", "/nexta/tasks", "/nexta/reports", "/nexta/pow", "/nexta/approvals", "/nexta/salary", "/nexta/analytics", "/nexta/settings"]) {
    assert.equal(hrefForView(viewKeyFor(href)), href);
  }
});
