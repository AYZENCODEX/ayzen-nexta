/**
 * Nexta demo harness.
 *
 * Mounts the real ./pages/nexta/page.tsx — same component, same CSS, same
 * sidebar — with two demo-only shims so it can run without a server:
 *
 *  1. a fetch shim that answers /api/nexta/* from ./fixtures.ts (the data is
 *     invented; the envelopes and enums are the module API's), and
 *  2. a wouter location hook driven by ?path= / history, so one static build can
 *     be walked role by role and page by page.
 *
 * Opened as demo.html?role=ceo&path=/nexta/leads. Nothing here is imported by
 * the production entry point.
 */
import { StrictMode, useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Router } from "wouter";
import { NAV, can } from "@ayzen/nexta-core";
import NextaPage from "../pages/nexta/page";
import { payloadFor, VIEWERS } from "./fixtures";

const params = new URLSearchParams(window.location.search);
const role = params.get("role") ?? "ceo";
const startPath = params.get("path") ?? "/nexta";

/** Demo shim: /api/nexta/* is answered from fixtures, everything else passes through. */
const realFetch = window.fetch.bind(window);
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const { pathname } = new URL(url, window.location.href);
  if (!pathname.startsWith("/api/nexta/")) return realFetch(input as RequestInfo, init);
  const body = payloadFor(pathname, role);
  // one microtask of latency so the loading state is real, not a flash
  await new Promise((r) => setTimeout(r, 24));
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
};

/**
 * Serve the nav the way /api/nexta/me does: the core NAV list, filtered to the
 * perms this role holds. Same rule the server applies, so a narrow role really
 * does get a short sidebar here.
 */
function navFor(r: string) {
  return NAV.filter((n) => !n.perm || can(r as never, n.perm as never)).map((n) => ({ href: n.href, label: n.label, perm: n.perm }));
}

// the shell reads nav off `me`; inject it into the fixture response
const viewer = VIEWERS[role] ?? VIEWERS.ceo;
Object.assign(viewer.me, { nav: navFor(role) });

/** ?path= is the first location, then plain history so the page's own pushState works. */
function useDemoLocation() {
  const [loc, setLoc] = useState(startPath);
  const first = useRef(true);
  useEffect(() => {
    const onPop = () => setLoc(window.location.pathname + window.location.search);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  const navigate = useCallback((to: string, opts?: { replace?: boolean }) => {
    const next = to.startsWith("/") ? to : startPath;
    if (first.current) {
      first.current = false;
      window.history.replaceState(null, "", `?role=${role}&path=${encodeURIComponent(next)}`);
    } else if (opts?.replace) {
      window.history.replaceState(null, "", `?role=${role}&path=${encodeURIComponent(next)}`);
    } else {
      window.history.pushState(null, "", `?role=${role}&path=${encodeURIComponent(next)}`);
    }
    setLoc(next);
  }, []);
  return [loc, navigate] as [string, typeof navigate];
}

document.documentElement.dataset.demoRole = role;
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Router hook={useDemoLocation}>
      <NextaPage />
    </Router>
  </StrictMode>,
);
