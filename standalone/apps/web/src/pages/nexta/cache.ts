/**
 * The read cache behind ./api's `useApi`.
 *
 * Why it exists: every Nexta view is a fresh mount (the shell renders
 * `<View key={viewKey} …/>`), so switching tabs used to re-issue the whole read
 * fan-out of the view being entered, and the shell re-issued `/api/nexta/me` and
 * `/api/nexta/notifications` on every mount. Two components asking for the same
 * path at the same time (the bell and the inbox both read the notification feed)
 * fired the same request twice.
 *
 * What it does, in three rules:
 *   1. one in-flight request per path — `dedupe` hands every caller the same
 *      promise, so a double mount costs one round trip;
 *   2. a fresh hit (younger than the TTL) is served without touching the
 *      network, so re-entering a view paints from memory;
 *   3. a stale hit is still returned immediately and revalidated in the
 *      background, so the UI never falls back to a skeleton while it refreshes.
 *
 * Nothing here holds a response forever: writes (`send`) clear the cache, and a
 * reader may bypass it entirely (`reload`). Framework-free on purpose, so the
 * rules are unit-testable without a DOM.
 */

export type CacheEntry<T> = { value: T; at: number };

/** How long a read is trusted without a revalidation. */
export const CACHE_TTL_MS = 15_000;

const store = new Map<string, CacheEntry<unknown>>();
const inflight = new Map<string, Promise<unknown>>();

/** The cached response for `key`, or null when nothing has been stored yet. */
export function readCache<T>(key: string): CacheEntry<T> | null {
  const hit = store.get(key);
  return hit ? (hit as CacheEntry<T>) : null;
}

/** True when `entry` may be served without a network call. */
export function isFresh(entry: CacheEntry<unknown> | null, ttl: number = CACHE_TTL_MS, now: number = Date.now()): boolean {
  return Boolean(entry) && now - entry!.at < ttl;
}

/** Store a response. Only successful reads are stored; errors must not be cached. */
export function writeCache<T>(key: string, value: T, now: number = Date.now()): void {
  store.set(key, { value, at: now });
}

/**
 * Run `load` at most once per key at a time, and give every concurrent caller
 * the same promise. The promise is forgotten as soon as it settles, so a failure
 * is retried by the next caller instead of being handed out again.
 */
export function dedupe<T>(key: string, load: () => Promise<T>): Promise<T> {
  const running = inflight.get(key);
  if (running) return running as Promise<T>;
  const p = load().finally(() => {
    if (inflight.get(key) === p) inflight.delete(key);
  });
  inflight.set(key, p);
  return p;
}

/**
 * Drop cached reads so the next mount refetches. Called after a successful
 * mutation, and by `reload()`. Passing a prefix clears only those paths.
 * Returns how many entries were dropped (handy in tests and in the perf log).
 */
export function clearCache(prefix?: string): number {
  let dropped = 0;
  for (const key of [...store.keys()]) {
    if (prefix === undefined || key.startsWith(prefix)) {
      store.delete(key);
      dropped += 1;
    }
  }
  return dropped;
}

/** Test/introspection helper: how many responses are held right now. */
export function cacheSize(): number {
  return store.size;
}

/** Test/introspection helper: the keys currently held, sorted. */
export function cacheKeys(): string[] {
  return [...store.keys()].sort();
}
