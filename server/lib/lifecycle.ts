/**
 * Process lifecycle state, shared by the shutdown handler and the probes.
 *
 * The gap this closes: a graceful shutdown that only calls `server.close()`
 * still leaves the instance answering `/api/ready` with 200 for the seconds
 * between SIGTERM and the last in-flight request. The platform keeps routing
 * new requests to a process that is about to exit, and those requests are
 * exactly the ones cut off mid-flight.
 *
 * With a drain flag the order is: SIGTERM -> readiness flips to 503 -> the
 * load balancer stops sending new traffic -> in-flight requests finish ->
 * sockets close. That is what makes "graceful" observable instead of hopeful.
 */

let draining = false;
let startedAt = Date.now();

export const markDraining = (): void => {
  draining = true;
};

export const isDraining = (): boolean => draining;

export const uptimeSeconds = (): number => Math.round((Date.now() - startedAt) / 1000);

/** Tests: reset so one file's shutdown does not leak into the next. */
export function resetLifecycleForTests(): void {
  draining = false;
  startedAt = Date.now();
}
