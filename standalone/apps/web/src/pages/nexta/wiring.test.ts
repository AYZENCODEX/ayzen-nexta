import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { KEY_BY_HREF } from "./views";

/**
 * Wiring contract: every /api/nexta/* path the page calls must exist on the
 * router it is mounted under, and every view in the registry must be rendered
 * by the page's switch. This catches the exact drift that left the sidebar with
 * dead links after the merge, without needing a database or a running server.
 */

const here = (rel: string): string => fileURLToPath(new URL(rel, import.meta.url));

function routerRoutes(rel: string): Set<string> {
  const src = readFileSync(here(rel), "utf8");
  const out = new Set<string>();
  for (const m of src.matchAll(/router\.(get|post|patch|put|delete)\(\s*"([^"]+)"/g)) {
    out.add(`${m[1]!.toUpperCase()} /api${m[2]!}`);
  }
  return out;
}

/**
 * Path literals the page passes to fetch(): template literals may embed a query
 * (`?status=${s}`) or an id, so the shape is taken from the part before the
 * first `?` or `${`.
 */
function calledPaths(rel: string): Set<string> {
  const src = readFileSync(here(rel), "utf8");
  const out = new Set<string>();
  for (const m of src.matchAll(/`(\/api\/nexta[^`]*)`|["'](\/api\/nexta[^"']*)["']/g)) {
    const raw = m[1] ?? m[2] ?? "";
    const path = raw.split("?")[0]!.split("${")[0]!.replace(/\/+$/, "");
    if (path) out.add(path || "/api/nexta");
  }
  return out;
}

/** "/a/:param/b" matches "/a/:id/b" segment-wise (any :x matches any :y). */
function matches(called: string, route: string): boolean {
  const a = called.split("?")[0]!.split("/");
  const b = route.split("/");
  if (a.length !== b.length) return false;
  return a.every((seg, i) => seg.startsWith(":") && b[i]!.startsWith(":") ? true : seg === b[i]);
}

const routes = routerRoutes("../../../../api/src/routes/nexta.ts");
// The page and the role panels are two halves of the same screen; a path called
// from either one has to be routed.
const VIEW_FILES = ["./page.tsx", "./panels.tsx"];
const calls = new Set<string>();
for (const file of VIEW_FILES) for (const p of calledPaths(file)) calls.add(p);

test("the router exposes the endpoints the page depends on", () => {
  for (const expected of [
    "GET /api/nexta/me",
    "GET /api/nexta/people",
    "POST /api/nexta/people",
    "GET /api/nexta/hierarchy",
    "GET /api/nexta/leads",
    "POST /api/nexta/leads",
    "POST /api/nexta/leads/:id/status",
    "GET /api/nexta/tasks",
    "POST /api/nexta/tasks",
    "POST /api/nexta/tasks/:id/move",
    "GET /api/nexta/pow",
    "POST /api/nexta/pow",
    "POST /api/nexta/pow/:id/review",
    "GET /api/nexta/approvals",
    "POST /api/nexta/approvals",
    "POST /api/nexta/approvals/:id/decide",
    "GET /api/nexta/salary",
    "POST /api/nexta/salary/rules",
    "GET /api/nexta/analytics",
    "GET /api/nexta/settings",
    "PATCH /api/nexta/settings",
    "GET /api/nexta/notifications",
    "POST /api/nexta/notifications/:id/read",
    "POST /api/nexta/notifications/read-all",
  ]) {
    assert.equal(routes.has(expected), true, `router is missing ${expected}`);
  }
});

test("every api path the page calls is routed", () => {
  for (const needed of ["/api/nexta/me", "/api/nexta/people", "/api/nexta/leads", "/api/nexta/tasks", "/api/nexta/pow", "/api/nexta/approvals", "/api/nexta/salary", "/api/nexta/analytics", "/api/nexta/settings"]) {
    assert.equal(calls.has(needed), true, `page never calls ${needed}`);
  }
  for (const call of calls) {
    const hit = [...routes].some((r) => matches(call, r.slice(r.indexOf(" ") + 1)));
    assert.equal(hit, true, `page calls ${call} but no route matches it`);
  }
});

test("no static or seeded data is used where an endpoint exists", () => {
  for (const file of VIEW_FILES) {
    const src = readFileSync(here(file), "utf8");
    for (const banned of ["SAMPLE_", "MOCK_", "PLACEHOLDER_", "fakeLeads", "demoData"]) {
      assert.equal(src.includes(banned), false, `${file} still carries ${banned}`);
    }
  }
});

test("every registered href is mounted by the app shell", () => {
  // Standalone, Nexta owns its own router (apps/web/src/App.tsx) instead of the
  // monolith's route-config table, so the contract is a prefix mount rather than
  // one route per href.
  const src = readFileSync(here("../../App.tsx"), "utf8");
  const mounts = [...src.matchAll(/path="([^"]+)"/g)].map((m) => m[1]!.replace(/\/:.*$/, "").replace(/\/\*$/, ""));
  for (const href of Object.keys(KEY_BY_HREF)) {
    assert.ok(
      mounts.some((mount) => href === mount || href.startsWith(`${mount}/`)),
      `${href} is in the registry but no route in App.tsx mounts it`,
    );
  }
});

test("every registered view is rendered by the page switch", () => {
  const src = readFileSync(here("./page.tsx"), "utf8");
  for (const key of new Set(Object.values(KEY_BY_HREF))) {
    if (key === "overview") continue; // rendered as the default branch
    assert.match(src, new RegExp(`case "${key}":`), `view key "${key}" is in the registry but not in the switch`);
  }
});

test("every view loads something from the module API", () => {
  for (const file of VIEW_FILES) {
    const src = readFileSync(here(file), "utf8");
    const views = src.split(/\n(?:export )?function (?=[A-Z])/).slice(1);
    for (const chunk of views) {
      const name = chunk.slice(0, chunk.indexOf("("));
      if (!name.endsWith("View") || name === "View") continue;
      assert.match(chunk, /useApi<|send\(/, `${name} does not call the nexta API`);
    }
  }
});
