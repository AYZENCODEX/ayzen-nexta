import { useCallback, useEffect, useState } from "react";
import { nextaFetch } from "./adapter";
import { CACHE_TTL_MS, clearCache, dedupe, readCache, writeCache } from "./cache";

/**
 * The two calls every Nexta view makes, plus the three formatters they all
 * share. Extracted from page.tsx so the role views in ./panels.tsx read the same
 * module API through the same code: one fetch shape, one error shape.
 *
 * Both go through ./adapter, which maps each `/api/nexta/*` path onto the
 * repository-root API (`server/routes/*`) that this repo actually runs: the
 * module keeps its own view models, not its own backend.
 *
 * Reads go through ./cache, which adds three things the first revision lacked:
 * one in-flight request per path (the shell and the inbox both read the
 * notification feed), a short-lived hit served from memory so re-entering a view
 * is instant, and stale-while-revalidate so a returning view keeps its rows on
 * screen while it refreshes instead of flashing "loading".
 */

export type ApiState<T> = { data: T | null; error: string | null; loading: boolean; reload: () => void };

/**
 * GET a module path; `null` parks the hook (a filter that is not chosen yet).
 *
 * `loading` is only true when there is nothing to show: a cache hit, fresh or
 * stale, keeps `loading` false and revalidates in the background. `reload()`
 * bypasses the cache (that is the retry button, and the post-write refresh).
 */
export function useApi<T>(path: string | null, opts: { ttl?: number } = {}): ApiState<T> {
  const ttl = opts.ttl ?? CACHE_TTL_MS;
  const hit = path ? readCache<T>(path) : null;
  const [data, setData] = useState<T | null>(hit ? hit.value : null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(Boolean(path && !hit));
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    if (!path) {
      setLoading(false);
      return;
    }
    let alive = true;
    const cached = tick === 0 ? readCache<T>(path) : null;
    const fresh = Boolean(cached) && Date.now() - cached!.at < ttl;

    if (cached) {
      // Paint what we already have; only a stale entry triggers a refetch.
      setData(cached.value);
      setError(null);
      setLoading(false);
      if (fresh) return;
    } else {
      setLoading(true);
    }

    dedupe<T>(path, () => nextaFetch(path).then((body) => (body ?? {}) as T))
      .then((body) => {
        if (!alive) return;
        writeCache(path, body);
        setData(body);
        setError(null);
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
  }, [path, tick, ttl]);

  return { data, error, loading, reload };
}

/**
 * POST/PATCH a module path. The server decides; a refusal comes back as an error string.
 *
 * A write invalidates the read cache, so the reload a view fires afterwards (and
 * the next view the user opens) sees the post-write state, not the pre-write one.
 */
export async function send<T = unknown>(path: string, body: unknown, method: "POST" | "PATCH" = "POST"): Promise<T> {
  const res = (await nextaFetch(path, { method, body })) as T;
  clearCache();
  return res;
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
