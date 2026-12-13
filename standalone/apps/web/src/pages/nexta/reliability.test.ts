import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { ViewBoundary } from "./Boundary";

/**
 * Crash-rate contract.
 *
 * A render error used to unmount the whole module (React's default for an
 * uncaught error): blank page, sidebar gone, and the only recovery was a hard
 * reload. The boundary turns that into one broken panel with a retry, and these
 * tests pin both halves: the fallback it renders, and the fact that it is
 * actually mounted around the views and the app root.
 */

const here = (rel: string): string => fileURLToPath(new URL(rel, import.meta.url));

test("a render error becomes state, not a blank tree", () => {
  const err = new Error("rows is not a function");
  assert.deepEqual(ViewBoundary.getDerivedStateFromError(err), { error: err });
});

test("the fallback names the failure and offers a retry", () => {
  const boundary = new ViewBoundary({ children: null, what: "Leads" });
  boundary.state = { error: new Error("cannot read properties of null (reading 'map')") };
  const html = renderToStaticMarkup(boundary.render() as any);

  assert.match(html, /Leads could not render/);
  assert.match(html, /cannot read properties of null/, "the real message stays visible, not a silent empty state");
  assert.match(html, /try again/);
  assert.match(html, /role="alert"/);
});

test("a healthy boundary renders its children unchanged", () => {
  const boundary = new ViewBoundary({ children: createElement("span", null, "ok"), what: "Pow" });
  assert.equal(renderToStaticMarkup(boundary.render() as any), "<span>ok</span>");
});

test("the views and the app root are actually wrapped", () => {
  const page = readFileSync(here("./page.tsx"), "utf8");
  assert.match(page, /<ViewBoundary[\s\S]{0,160}<View view=\{viewKey\}/, "the view switch must sit inside a boundary");
  assert.match(page, /key=\{viewKey\}/, "and be keyed by view, so navigating away clears the error");

  const main = readFileSync(here("../../main.tsx"), "utf8");
  assert.match(main, /<ViewBoundary what="nexta">[\s\S]{0,120}<App \/>/, "the app root needs its own boundary");
});
