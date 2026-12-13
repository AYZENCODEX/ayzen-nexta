import assert from "node:assert/strict";
import { test } from "node:test";
import { NAV } from "@ayzen/nexta-core";
import { ICON_BY_HREF, NAV_GROUPS, activeGroupId, groupIdForHref, groupNav, matchNavEntry } from "./nav";

const hrefsIn = (nav: readonly { href: string }[]) => nav.map((n) => n.href);

test("every core NAV href is claimed by exactly one group, so nothing hides in More", () => {
  for (const item of NAV) {
    assert.notEqual(groupIdForHref(item.href), "other", `NAV href ${item.href} is not in any group`);
  }
  const claimed = NAV_GROUPS.flatMap((g) => g.hrefs);
  assert.equal(new Set(claimed).size, claimed.length, "an href is claimed by two groups");
});

test("every NAV href has an icon, so the rail is never a row of dots", () => {
  for (const item of NAV) {
    assert.equal(typeof ICON_BY_HREF[item.href], "string", `NAV href ${item.href} has no icon`);
  }
});

test("grouping is lossless and keeps the server order inside a group", () => {
  const grouped = groupNav(NAV).flatMap((g) => g.items);
  assert.equal(grouped.length, NAV.length);
  assert.deepEqual(hrefsIn(grouped).sort(), hrefsIn(NAV).sort());
  for (const group of groupNav(NAV)) {
    const expected = NAV.filter((n) => groupIdForHref(n.href) === group.id);
    assert.deepEqual(hrefsIn(group.items), hrefsIn(expected));
  }
});

test("an unknown href still renders, in More, instead of being dropped", () => {
  const nav = [
    { href: "/nexta", label: "Overview", perm: null },
    { href: "/nexta/experiments", label: "Experiments", perm: null },
  ];
  const groups = groupNav(nav);
  assert.deepEqual(
    groups.map((g) => g.id),
    ["workspace", "other"],
  );
  assert.deepEqual(hrefsIn(groups[1].items), ["/nexta/experiments"]);
});

test("groups with no items are omitted, and a narrow role sees a short sidebar", () => {
  const intern = [
    { href: "/nexta", label: "Overview", perm: null },
    { href: "/nexta/tasks", label: "Tasks", perm: null },
    { href: "/nexta/pow", label: "Proof of work", perm: null },
  ];
  const groups = groupNav(intern);
  assert.deepEqual(
    groups.map((g) => g.id),
    ["workspace", "delivery", "proof"],
  );
});

test("the active group is found from a nested path", () => {
  assert.equal(activeGroupId(NAV, "/nexta"), "workspace");
  assert.equal(activeGroupId(NAV, "/nexta/leads/12"), "pipeline");
  assert.equal(activeGroupId(NAV, "/nexta/salary"), "governance");
  assert.equal(activeGroupId([{ href: "/nexta/leads", label: "Leads", perm: null }], "/nexta/x"), null);
});

test("the longest href owns the path, so the sidebar highlights Tasks not Overview", () => {
  assert.equal(matchNavEntry(NAV, "/nexta/tasks/12")?.href, "/nexta/tasks");
  assert.equal(matchNavEntry(NAV, "/nexta/leads/9")?.href, "/nexta/leads");
  assert.equal(matchNavEntry(NAV, "/nexta")?.href, "/nexta");
  // an unknown /nexta/* path renders the overview, so the overview stays lit
  assert.equal(matchNavEntry(NAV, "/nexta/ghost")?.href, "/nexta");
});
