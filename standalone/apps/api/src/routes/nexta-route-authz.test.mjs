/**
 * Regression guard for the Nexta route file.
 *
 * The audit found the worst bug in this module: `loadActor` returned undefined for
 * a login with no person record, and every role check then did
 * `(actor?.role) ?? "ceo"`. Any authenticated account without a person row was
 * therefore treated as the chief executive. The fix is `actorOf(res, ws, userId)`,
 * which answers 403 and returns null.
 *
 * These assertions read the route source and fail if a route is added without the
 * gate, or if the `?? "ceo"` default ever comes back. They need no database, so
 * they run in the ordinary CI lane.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(join(here, "nexta.ts"), "utf8");

/** Every route declaration and the text of its body. */
function routes() {
  const parts = source.split(/\n(?=router\.(get|post|patch|put|delete)\()/);
  return parts
    .filter((chunk) => /^router\.(get|post|patch|put|delete)\(/.test(chunk))
    .map((chunk) => {
      const head = chunk.match(/^router\.(get|post|patch|put|delete)\("([^"]+)"/);
      return { method: head[1].toUpperCase(), path: head[2], body: chunk };
    });
}

const all = routes();

test("the route file is parsed, not empty", () => {
  assert.ok(all.length >= 20, `expected at least 20 nexta routes, found ${all.length}`);
});

test("every nexta route resolves a person row or answers 403", () => {
  for (const route of all) {
    const gated = route.body.includes("actorOf(res, workspaceId") || route.body.includes("await loadActor(workspaceId, { userId: auth.userId })");
    assert.ok(gated, `${route.method} ${route.path} does not resolve the caller before acting`);
    if (route.body.includes("actorOf(res, workspaceId")) {
      assert.match(route.body, /if \(!actor\) return;/, `${route.method} ${route.path} ignores the actorOf result`);
    } else {
      // The only acceptable direct loadActor is /nexta/me, which denies on its own.
      assert.equal(route.path, "/nexta/me", `${route.method} ${route.path} must use actorOf`);
    }
  }
});

test("no route silently promotes a missing person to ceo", () => {
  assert.equal(source.includes('?? "ceo"'), false, 'the `?? "ceo"` default is back');
  assert.equal(source.includes('?? "CEO"'), false);
  assert.equal(/actor\?\.role/.test(source), false, "actor is nullable only before actorOf returns");
});

test("the actor helper itself refuses instead of guessing", () => {
  const helper = source.slice(source.indexOf("async function actorOf("), source.indexOf("async function settingsOf("));
  assert.match(helper, /deny\(res, 403/);
  assert.match(helper, /return person;/);
  assert.equal(helper.includes("ceo"), false);
});

test("pay is scoped: salary rows are filtered unless the caller may read all", () => {
  assert.match(source, /salary:read_all/);
  assert.match(source, /scope: seesAll \? "workspace" : "self"/);
});

test("proof of work cannot be logged on another person's behalf without a management role", () => {
  assert.match(source, /you can only log proof of work for yourself/);
  assert.match(source, /pow:review/);
});

test("every workspace read is scoped by workspace_id", () => {
  // A bare `.where(eq(<table>.id, id))` update would cross tenants.
  const unscoped = source.match(/\.where\(eq\(nexta[A-Za-z]+Table\.id, id\)\)/g) ?? [];
  assert.deepEqual(unscoped, [], `unscoped id lookups: ${unscoped.join(", ")}`);
});
