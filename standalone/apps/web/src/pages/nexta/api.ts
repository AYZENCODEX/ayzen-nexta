import { useCallback, useEffect, useState } from "react";

/**
 * The two calls every Nexta view makes, plus the three formatters they all
 * share. Extracted from page.tsx so the role views in ./panels.tsx read the same
 * module API through the same code: one fetch shape, one error shape.
 */

export type ApiState<T> = { data: T | null; error: string | null; loading: boolean; reload: () => void };

/** GET a module path; `null` parks the hook (a filter that is not chosen yet). */
export function useApi<T>(path: string | null): ApiState<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(Boolean(path));
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  useEffect(() => {
    if (!path) {
      setLoading(false);
      return;
    }
    let alive = true;
    setLoading(true);
    fetch(path, { credentials: "include" })
      .then(async (r) => {
        const body = (await r.json().catch(() => ({}))) as Record<string, unknown>;
        if (!r.ok) throw new Error(typeof body.error === "string" ? body.error : `request failed (${r.status})`);
        if (alive) {
          setData(body as T);
          setError(null);
        }
      })
      .catch((e: unknown) => {
        if (alive) setError(e instanceof Error ? e.message : "request failed");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [path, tick]);
  return { data, error, loading, reload };
}

/** POST/PATCH a module path. The server decides; a refusal comes back as an error string. */
export async function send<T = unknown>(path: string, body: unknown, method: "POST" | "PATCH" = "POST"): Promise<T> {
  const r = await fetch(path, {
    method,
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = (await r.json().catch(() => ({}))) as Record<string, unknown>;
  if (!r.ok) throw new Error(typeof json.error === "string" ? json.error : `request failed (${r.status})`);
  return json as T;
}

export const label = (s: string): string => s.replace(/_/g, " ");
export const bdt = (n: number): string => `৳${Math.round(n).toLocaleString("en-US")}`;
export const initialsOf = (name: string): string =>
  name
    .split(" ")
    .map((s) => s[0] ?? "")
    .join("")
    .slice(0, 2)
    .toUpperCase();
