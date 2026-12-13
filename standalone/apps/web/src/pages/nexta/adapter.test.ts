import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve as resolvePath } from "node:path";
import { test } from "node:test";

import { BLOCKED, FIDELITY, ROUTES, resolve, rootId, viewId, type HttpMethod } from "./adapter";

/**
 * Contract test for the adapter: the SPA's module paths and the root Express
 * routes must agree, and they must agree on the METHOD too.
 *
 * It reads the real backend sources (`server/app.ts` mounts and
 * `server/routes/*.ts` declarations) instead of a hand-copied list, so a route
 * renamed in `server/` fails here rather than at runtime in the browser.
 */
const HERE = dirname(new URL(import.meta.url).pathname);
const REPO = resolvePath(HERE, "../../../../../../");
const SERVER = join(REPO, "server");

const METHODS: HttpMethod[] = ["GET", "POST", "PATCH", "PUT", "DELETE"];
const SAMPLE_UUID = "7d3f9b1e-2c4a-4f6b-9a10-5e8c7d3b2a41";
const PARAM = ":p";

/** `/api/...` + the path a router declares, with every id/param normalised. */
const normalise = (path: string): string =>
  path
    .replace(/\/+$/, "")
    .replace(/\$\{[^}]*\}/g, PARAM)
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, PARAM)
    .replace(/:[A-Za-z_][A-Za-z0-9_]*/g, PARAM)
    .replace(/\/\d+(?=\/|$)/g, PARAM)
    .replace(/\?.*$/, "");

/** Every route the root backend actually declares, as `METHOD /api/prefix/path`. */
function rootRoutes(): Set<string> {
  const app = readFileSync(join(SERVER, "app.ts"), "utf8");

  // import { aRouter, bRouter } from './routes/x'  ->  aRouter|bRouter -> x
  const fileByExport = new Map<string, string>();
  for (const m of app.matchAll(/import\s*\{([^}]+)\}\s*from\s*'\.\/routes\/([\w-]+)'/g)) {
    for (const name of m[1]!.split(",")) fileByExport.set(name.trim(), m[2]!);
  }

  // a file may export several routers; the mount decides the prefix of each
  const prefixByExport = new Map<string, string>();
  for (const m of app.matchAll(/app\.use\(\s*'([^']+)'\s*,\s*(\w+)\(/g)) {
    if (fileByExport.has(m[2]!)) prefixByExport.set(m[2]!, m[1]!);
  }

  const routes = new Set<string>();
  for (const file of readdirSync(join(SERVER, "routes"))) {
    if (!file.endsWith(".ts")) continue;
    const lines = readFileSync(join(SERVER, "routes", file), "utf8").split("\n");
    let current = "";
    for (const line of lines) {
      const fn = /export function (\w+)\(/.exec(line);
      if (fn) current = fn[1]!;
      const decl = /r\.(get|post|patch|put|delete)\(\s*['"]([^'"]*)['"]/.exec(line);
      if (!decl) continue;
      const prefix = prefixByExport.get(current);
      if (!prefix) continue;
      const sub = decl[2] === "/" ? "" : decl[2]!;
      routes.add(`${decl[1]!.toUpperCase()} ${normalise(`${prefix}${sub}`)}`);
    }
  }
  return routes;
}

const ROOT = rootRoutes();

/** A declared route is a pattern: `:pool` accepts any single segment (e.g. `default`). */
const routePattern = (key: string): RegExp =>
  new RegExp(`^${key.replace(/[.*+?^${}()|[\]\\]/g, (c) => (c === ":" ? ":" : `\\${c}`)).replace(/:[A-Za-z_][A-Za-z0-9_]*/g, "[^/]+")}$`);

function hasRoute(key: string): boolean {
  if (ROOT.has(key)) return true;
  const [method, ...rest] = key.split(" ");
  const path = rest.join(" ");
  for (const declared of ROOT) {
    if (!declared.startsWith(`${method} `)) continue;
    if (routePattern(declared).test(`${method} ${path}`)) return true;
  }
  return false;
}

test("the backend index is not empty (a parse failure must not look like a pass)", () => {
  assert.ok(ROOT.size > 60, `only ${ROOT.size} root routes parsed`);
  assert.ok(ROOT.has("GET /api/auth/me"));
  assert.ok(ROOT.has("GET /api/leads"));
});

const SAMPLE_BODY: Record<string, unknown> = {
  "task-move": { status: "in_progress" },
  "lead-status": { status: "messaged" },
};

test("every module path maps onto a route the root server declares, with the same method", () => {
  const missing: string[] = [];
  for (const mapping of ROUTES) {
    // the sample path keeps the mapping's literal segments and fills params with a uuid
    const spaPath = mapping.spa.replace(/^[A-Z]+ /, "").replace(/:id\b/g, SAMPLE_UUID);
    const planned = resolve(spaPath, mapping.method, SAMPLE_BODY[mapping.id] ?? {});
    if ("blocked" in planned) {
      assert.fail(`${mapping.id} is listed in ROUTES but resolves to blocked: ${planned.blocked}`);
    }
    for (const call of planned.calls) {
      const key = `${call.method} ${normalise(call.path)}`;
      if (!hasRoute(key)) missing.push(`${mapping.id}: ${key}`);
    }
  }
  assert.deepEqual(missing, [], `adapter calls with no root route:\n${missing.join("\n")}`);
});

test("every mapping carries a fidelity note, ids are unique, and blocked paths are declared", () => {
  const ids = ROUTES.map((r) => r.id);
  assert.equal(new Set(ids).size, ids.length, "duplicate mapping id");
  for (const id of ids) assert.ok(FIDELITY[id], `no fidelity note for ${id}`);
  for (const key of Object.keys(FIDELITY)) assert.ok(ids.includes(key), `stale fidelity note ${key}`);
  for (const key of Object.keys(BLOCKED)) {
    const path = key.replace(/^[A-Z]+ /, "");
    const planned = resolve(path.replace(/:id\b/g, SAMPLE_UUID), key.split(" ")[0] as HttpMethod, {});
    assert.ok("blocked" in planned, `${key} should report itself blocked`);
  }
});

test("every /api/nexta path the views call is either mapped or explicitly blocked", () => {
  const sources = ["page.tsx", "panels.tsx", "api.ts"].map((f) => readFileSync(join(HERE, f), "utf8"));
  const seen = new Set<string>();
  for (const src of sources) {
    for (const m of src.matchAll(/["'`](\/api\/nexta[^"'`\s]*)/g)) {
      const literal = m[1]!.split("${")[0]!.split("?")[0]!;
      if (literal.includes("*")) continue; // a doc comment, not a call
      seen.add(normalise(literal));
    }
  }
  assert.ok(seen.size >= 10, `only ${seen.size} module paths found in the views`);

  const unmapped: string[] = [];
  for (const path of seen) {
    const known =
      METHODS.some((m) => ROUTES.some((r) => r.method === m && r.match.test(path))) ||
      Object.keys(BLOCKED).some((k) => normalise(k.replace(/^[A-Z]+ /, "")) === path);
    if (!known) unmapped.push(path);
  }
  assert.deepEqual(unmapped, [], `view paths with no mapping:\n${unmapped.join("\n")}`);
});

test("an unknown module path throws instead of leaking through to the network", () => {
  assert.throws(() => resolve("/api/nexta/does-not-exist", "GET", {}), /no root mapping/);
  assert.throws(() => resolve("/api/nexta/leads", "DELETE", {}), /no root mapping/);
});

test("the id bridge round-trips and is stable per uuid", () => {
  const a = viewId(SAMPLE_UUID);
  assert.equal(typeof a, "number");
  assert.equal(viewId(SAMPLE_UUID), a);
  assert.equal(rootId(a!), SAMPLE_UUID);
  assert.notEqual(viewId("8d3f9b1e-2c4a-4f6b-9a10-5e8c7d3b2a41"), a);
  assert.equal(viewId(null), null);
});
