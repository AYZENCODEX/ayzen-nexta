import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

import { nextaFetch, resolve, runCalls, type RootCall } from "./adapter";
import { CACHE_TTL_MS, cacheSize, cacheKeys, clearCache, dedupe, isFresh, readCache, writeCache } from "./cache";

/**
 * Performance contract for the Nexta read path.
 *
 * Three things are asserted here, because all three were regressions that a
 * green typecheck did not notice:
 *
 *   1. a read plan's independent calls overlap instead of costing one round trip
 *      each (a view used to wait N x RTT for N independent reads);
 *   2. a write plan still runs in declared order (nothing may race a mutation);
 *   3. the read cache serves a repeat view from memory, shares one in-flight
 *      request between concurrent callers, and never caches a failure.
 */

const here = (rel: string): string => fileURLToPath(new URL(rel, import.meta.url));
const realFetch = globalThis.fetch;

type Call = { url: string; method: string };

/** Replace fetch with a latency-simulating stub and record concurrency. */
function stubFetch(latencyMs: number, payload: (url: string) => unknown) {
  const seen: Call[] = [];
  let active = 0;
  let peak = 0;
  globalThis.fetch = (async (input: any, init: any = {}) => {
    seen.push({ url: String(input), method: init.method ?? "GET" });
    active += 1;
    peak = Math.max(peak, active);
    await new Promise((r) => setTimeout(r, latencyMs));
    active -= 1;
    return new Response(JSON.stringify(payload(String(input))), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  return { seen, peak: () => peak };
}

test.afterEach(() => {
  globalThis.fetch = realFetch;
  clearCache();
});

test("a read plan overlaps its calls instead of serialising them", async () => {
  // Warm the module graph first: the very first nextaFetch in this process pays
  // for the TS import + first-touch JIT, which would otherwise be measured here.
  stubFetch(0, () => ({}));
  await nextaFetch("/api/nexta/me");
  const stub = stubFetch(60, (url) => (url.includes("/count") ? { unread: 4 } : { items: [{ id: 1, title: "hello" }] }));
  const started = Date.now();
  const out = (await nextaFetch("/api/nexta/notifications")) as { notifications: unknown[]; unread: number };
  const elapsed = Date.now() - started;

  assert.equal(stub.seen.length, 2, "the notifications view is two root reads");
  assert.equal(stub.peak(), 2, "both reads must be in flight together");
  // Two 60 ms reads in parallel finish in ~60 ms, not ~120 ms.
  assert.ok(elapsed < 110, `expected one round trip of latency, took ${elapsed}ms`);
  // Order of the joined payload is still the declared order (list, then count).
  assert.equal(out.unread, 4);
  assert.equal(out.notifications.length, 1);
});

test("the three-read analytics plan is one round trip deep", async () => {
  const stub = stubFetch(40, (url) =>
    url.startsWith("/api/users")
      ? { total: 11 }
      : url.startsWith("/api/leads")
        ? { total: 120 }
        : { stages: [{ stage: "sold", reached: 7 }] },
  );
  const started = Date.now();
  const out = (await nextaFetch("/api/nexta/analytics")) as { people: number; leads: number; sold: number };
  const elapsed = Date.now() - started;

  assert.equal(stub.seen.length, 3);
  assert.equal(stub.peak(), 3);
  assert.ok(elapsed < 90, `three 40 ms reads must overlap, took ${elapsed}ms`);
  assert.equal(out.people, 11);
  assert.equal(out.leads, 120);
  assert.equal(out.sold, 7);
});

test("a plan containing a write stays sequential, in declared order", async () => {
  const calls: RootCall[] = [
    { method: "POST", path: "/api/tasks/1/start" },
    { method: "GET", path: "/api/tasks/1" },
    { method: "POST", path: "/api/tasks/1/submit", body: {} },
  ];
  const seen: string[] = [];
  let active = 0;
  let peak = 0;
  const results = await runCalls(calls, async (call) => {
    seen.push(call.path);
    active += 1;
    peak = Math.max(peak, active);
    await new Promise((r) => setTimeout(r, 5));
    active -= 1;
    return call.path;
  });

  assert.equal(peak, 1, "a write plan must never overlap");
  assert.deepEqual(seen, calls.map((c) => c.path));
  assert.deepEqual(results, calls.map((c) => c.path));
});

test("every multi-call plan is independent reads, so overlap is safe", () => {
  // Matches the adapter's rule: overlap is only applied to all-GET plans. This
  // guards the assumption directly, on the real plans the views use.
  const spa = ["/api/nexta/notifications", "/api/nexta/analytics", "/api/nexta/pow?day=2026-12-13", "/api/nexta/me", "/api/nexta/people"];
  for (const path of spa) {
    const resolved = resolve(path, "GET", undefined);
    if ("blocked" in resolved) continue;
    if (resolved.calls.length > 1) {
      assert.ok(
        resolved.calls.every((c) => c.method === "GET"),
        `${path} mixes methods inside one plan; it must stay sequential`,
      );
    }
  }
});

test("the cache keeps a response and reports its age", () => {
  writeCache("/api/nexta/people", { people: [1, 2], count: 2 });
  const hit = readCache<{ count: number }>("/api/nexta/people");
  assert.equal(hit?.value.count, 2);
  assert.equal(isFresh(hit, CACHE_TTL_MS, hit!.at), true);
  assert.equal(isFresh(hit, CACHE_TTL_MS, hit!.at + CACHE_TTL_MS + 1), false, "a stale entry must not be served as fresh");
  assert.equal(readCache("/api/nexta/nope"), null);
});

test("concurrent readers of the same path share one request", async () => {
  let hits = 0;
  const load = () =>
    dedupe("/api/nexta/people", async () => {
      hits += 1;
      await new Promise((r) => setTimeout(r, 20));
      return { people: [], count: 0 };
    });
  // The shell and the inbox both read the notification feed like this.
  await Promise.all([load(), load(), load()]);
  assert.equal(hits, 1, "three concurrent mounts must cost one round trip");
  await load();
  assert.equal(hits, 2, "the in-flight entry is dropped once it settles");
});

test("a failed read is not cached, so the next mount retries", async () => {
  let attempts = 0;
  const load = () =>
    dedupe("/api/nexta/people", async () => {
      attempts += 1;
      throw new Error("boom");
    });
  await assert.rejects(load());
  await assert.rejects(load());
  assert.equal(attempts, 2);
  assert.equal(cacheSize(), 0);
});

test("clearing the cache drops every read (write invalidation)", () => {
  writeCache("/api/nexta/people", {});
  writeCache("/api/nexta/leads", {});
  assert.equal(cacheSize(), 2);
  assert.equal(clearCache(), 2);
  assert.deepEqual(cacheKeys(), []);
});

test("views read the module API through the static import, not a dynamic one", () => {
  // A dynamic `import("./api")` inside a view defeats code splitting (Vite warns
  // INEFFECTIVE_DYNAMIC_IMPORT) and adds a microtask hop before every write.
  for (const file of ["page.tsx", "panels.tsx"]) {
    const src = readFileSync(here(`./${file}`), "utf8");
    assert.equal(src.includes('import("./api")'), false, `${file} still dynamically imports ./api`);
  }
});
