import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from './schema';
import { logger } from '../server/lib/logger';

/**
 * Connection string is required in production. Without it pg falls back to
 * localhost and the process boots "healthy" only to fail every query; failing
 * loudly at import time is the cheaper failure.
 */
const connectionString = process.env.DATABASE_URL;
if (!connectionString && process.env.NODE_ENV === 'production') {
  throw new Error('DATABASE_URL is required when NODE_ENV=production');
}

const num = (v: string | undefined, fallback: number) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

/**
 * Pool settings that stop one slow query from taking the whole app down:
 *
 *  - 8 connections, not unlimited: the free-tier Postgres allows far fewer, and
 *    a queue inside pg is better than a connection storm the server refuses.
 *  - connectionTimeoutMillis: a dead network used to hang the request forever
 *    (the browser then span until its own timeout). Now it fails in 10 s, which
 *    the error handler can turn into a 500 instead of a hung socket.
 *  - idleTimeoutMillis: releases connections so the provider's idle reaper does
 *    not kill them mid-use.
 *  - statement_timeout: the server-side kill switch. A runaway query is stopped
 *    by Postgres itself, so the connection is freed instead of pinning a slot.
 *  - query_timeout: the client-side belt to that brace.
 *  - allowExitOnIdle: only used by scripts/migrations closing the pool.
 */
export const pool = new Pool({
  connectionString,
  max: num(process.env.DB_POOL_MAX, 8),
  connectionTimeoutMillis: num(process.env.DB_CONNECT_TIMEOUT_MS, 10_000),
  idleTimeoutMillis: num(process.env.DB_IDLE_TIMEOUT_MS, 30_000),
  statement_timeout: num(process.env.DB_STATEMENT_TIMEOUT_MS, 15_000),
  query_timeout: num(process.env.DB_QUERY_TIMEOUT_MS, 20_000),
  application_name: process.env.DB_APP_NAME ?? 'nexta-api',
});

/**
 * An idle client that errors (provider restart, failover, network blip) emits
 * 'error' on the pool. With no listener, Node treats it as an unhandled 'error'
 * event and kills the process: a database restart became a full outage. One
 * listener turns that into a logged, survivable event.
 */
pool.on('error', (err) => {
  logger.error('db pool idle client error', { err });
});

/** Readiness probe lives in server/lib/readiness.ts so it can run on the injected db. */

export const db = drizzle(pool, { schema });
