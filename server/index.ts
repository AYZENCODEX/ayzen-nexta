import path from 'node:path';
import { db, pool } from '../db/client';
import { createApp } from './app';
import { startJobs } from './jobs';
import { errorHandler } from './middleware/error';
import { mountStatic } from './lib/static';
import { logger } from './lib/logger';

const app = createApp();

if (process.env.NODE_ENV === 'production') {
  // Hashed assets get an immutable cache; index.html must always revalidate.
  mountStatic(app, path.resolve(process.cwd(), 'client/dist'));
  app.use(errorHandler);
}

const port = Number(process.env.PORT ?? 3000);
const server = app.listen(port, () => logger.info('api listening', { port }));

/**
 * Socket timeouts. Node's defaults leave a half-open connection alive for
 * minutes: a client that opens a request and dribbles headers holds a slot, and
 * enough of those starve the real traffic. These are the cheap, standard caps.
 */
server.headersTimeout = Number(process.env.HEADERS_TIMEOUT_MS ?? 20_000);
server.requestTimeout = Number(process.env.REQUEST_TIMEOUT_MS ?? 30_000);
server.keepAliveTimeout = Number(process.env.KEEPALIVE_TIMEOUT_MS ?? 65_000); // > proxy idle, avoids 502 races

if (process.env.DISABLE_JOBS !== '1') startJobs(db);

/**
 * Graceful shutdown: stop accepting, let in-flight requests finish, then close
 * the pool. Without this a deploy (or a platform SIGTERM) severs in-flight
 * writes mid-transaction and the pool's sockets are left to the server's reaper.
 */
let shuttingDown = false;
const shutdown = async (signal: string) => {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info('shutting down', { signal });
  const force = setTimeout(() => {
    logger.warn('shutdown timed out, exiting hard');
    process.exit(1);
  }, Number(process.env.SHUTDOWN_TIMEOUT_MS ?? 10_000));
  force.unref();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  try {
    await pool.end();
  } catch (e) {
    logger.warn('pool close failed', { err: e });
  }
  clearTimeout(force);
  process.exit(0);
};

for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.on(sig, () => void shutdown(sig));
}

/**
 * Last-resort handlers. A rejected promise with no handler is a hard crash on
 * modern Node with no log line explaining it; log it, and treat an uncaught
 * exception as fatal on purpose (state is unknown at that point) but exit after
 * the line is written so the platform restarts a clean process.
 */
process.on('unhandledRejection', (reason) => {
  logger.error('unhandled promise rejection', { err: reason });
});
process.on('uncaughtException', (err) => {
  logger.error('uncaught exception, exiting', { err });
  void shutdown('uncaughtException');
});
