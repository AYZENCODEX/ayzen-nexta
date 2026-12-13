import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { KEY_BY_HREF } from "./views";

/**
 * Wiring contract for the standalone SPA: every view in the registry has to be
 * mounted by the shell and rendered by the page switch, and no view may fall
 * back to hard-coded fixtures.
 *
 * The previous revision also asserted that every `/api/nexta/*` path the page
 * calls was served by `standalone/apps/api`. That server was a duplicate of the
 * repository-root API and has been removed, so there is no local router left to
 * assert against; the endpoint mapping onto the root API is tracked in
 * standalone/README.md ("Open gap") until the adapter lands.
 */

const here = (rel: string): string => fileURLToPath(new URL(rel, import.meta.url));

// The page and the role panels are two halves of the same screen.
const VIEW_FILES = ["./page.tsx", "./panels.tsx"];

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

test("no static or seeded data is used where an endpoint exists", () => {
  for (const file of VIEW_FILES) {
    const src = readFileSync(here(file), "utf8");
    for (const banned of ["SAMPLE_", "MOCK_", "PLACEHOLDER_", "fakeLeads", "demoData"]) {
      assert.equal(src.includes(banned), false, `${file} still carries ${banned}`);
    }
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
