/**
 * One place where env becomes typed configuration, validated once at boot.
 *
 * Why this exists: every subsystem used to read `process.env` on its own with
 * `Number(x) || fallback` and a silent default. A typo (`DB_POOL_MAX=8x`), a
 * missing production secret, or a production deploy that kept the single-instance
 * defaults all looked exactly like a healthy boot, and the failure showed up
 * later as "login lockout resets on every deploy" or "uploads disappeared".
 *
 * Rules encoded here:
 *  - production must be explicit about the things that only work on one instance
 *    (shared rate-limit/lock counters, storage that survives a redeploy);
 *  - a bad value is a boot failure with the offending keys listed, not a silent
 *    fallback, but only in production (dev and tests stay frictionless);
 *  - everything is parsed from a passed-in env object so tests can assert the
 *    rules without mutating the real process environment.
 */
import { z } from 'zod';

export type EnvSource = Record<string, string | undefined>;

const int = (min: number, max: number, fallback: number) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v.trim() === '' ? fallback : Number(v)))
    .refine((n) => Number.isInteger(n) && n >= min && n <= max, {
      message: `must be a whole number between ${min} and ${max}`,
    });

const bool = (fallback: boolean) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v.trim() === '' ? fallback : /^(1|true|yes|on)$/i.test(v)));

/** An origin list is a security boundary: reject anything that is not scheme://host[:port]. */
const originList = z
  .string()
  .optional()
  .transform((v) => (v ?? '').split(',').map((s) => s.trim()).filter(Boolean))
  .refine((list) => list.every((o) => {
    try {
      const u = new URL(o);
      return (u.protocol === 'https:' || u.protocol === 'http:') && u.pathname === '/' && !u.search && !u.hash;
    } catch {
      return false;
    }
  }), { message: 'every entry must be an origin like https://app.example.com (no path, query or slash)' });

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: int(1, 65_535, 3000),
  APP_VERSION: z.string().max(64).optional(),

  DATABASE_URL: z.string().optional(),
  DB_POOL_MAX: int(1, 50, 8),
  DB_CONNECT_TIMEOUT_MS: int(500, 120_000, 10_000),
  DB_IDLE_TIMEOUT_MS: int(1_000, 600_000, 30_000),
  DB_STATEMENT_TIMEOUT_MS: int(500, 300_000, 15_000),
  DB_QUERY_TIMEOUT_MS: int(500, 300_000, 20_000),
  DB_READY_TIMEOUT_MS: int(100, 30_000, 2_000),

  /** memory = per process (single instance only). postgres = shared counters. */
  RATE_LIMIT_STORE: z.enum(['memory', 'postgres']).optional(),
  /** Escape hatch for a deliberate single-instance production deploy. */
  ALLOW_MEMORY_RATE_LIMIT: bool(false),

  STORAGE_DRIVER: z.enum(['local', 'postgres', 's3']).optional(),
  UPLOAD_DIR: z.string().max(512).optional(),
  UPLOAD_QUOTA_BYTES: int(0, 1_000_000_000_000, 200 * 1024 * 1024),

  SESSION_COOKIE_NAME: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, 'must be a plain cookie name').default('nexta_sid'),
  ALLOWED_ORIGINS: originList,
  TRUST_PROXY: int(0, 10, 1),

  SHUTDOWN_TIMEOUT_MS: int(0, 120_000, 10_000),
  DRAIN_DELAY_MS: int(0, 30_000, 2_000),
  HEADERS_TIMEOUT_MS: int(1_000, 120_000, 20_000),
  REQUEST_TIMEOUT_MS: int(1_000, 300_000, 30_000),
  KEEPALIVE_TIMEOUT_MS: int(1_000, 300_000, 65_000),

  DISABLE_JOBS: bool(false),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).optional(),
  LOG_STACKS: bool(true),
});

export type AppConfig = {
  nodeEnv: 'development' | 'test' | 'production';
  isProd: boolean;
  port: number;
  version: string;
  databaseUrl: string | undefined;
  db: {
    poolMax: number;
    connectTimeoutMs: number;
    idleTimeoutMs: number;
    statementTimeoutMs: number;
    queryTimeoutMs: number;
    readyTimeoutMs: number;
  };
  rateLimitStore: 'memory' | 'postgres';
  storageDriver: 'local' | 'postgres' | 's3';
  uploadDir: string;
  uploadQuotaBytes: number;
  sessionCookieName: string;
  allowedOrigins: string[];
  trustProxy: number;
  shutdownTimeoutMs: number;
  drainDelayMs: number;
  timeouts: { headers: number; request: number; keepAlive: number };
  disableJobs: boolean;
  logLevel: 'debug' | 'info' | 'warn' | 'error' | undefined;
  logStacks: boolean;
  /** Non-fatal but operationally important (printed at boot, shown on /api/ready). */
  warnings: string[];
};

export type ConfigResult = { config: AppConfig; problems: string[] };

const fail = (env: EnvSource, key: string, message: string) => `${key}: ${message}`;

/**
 * Parse + apply the production rules. Pure: no globals touched, so a test can ask
 * "would this environment boot?" without starting anything.
 */
export function parseConfig(env: EnvSource = process.env): ConfigResult {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => fail(env, i.path.join('.') || '(env)', i.message));
    // Still return a usable object so callers can log every problem in one line
    // instead of crashing with the first one and hiding the rest.
    let fallback: z.infer<typeof schema>;
    try {
      fallback = schema.parse({ ...env, NODE_ENV: 'development' });
    } catch {
      fallback = schema.parse({ NODE_ENV: 'development' });
    }
    return { config: build(fallback, { store: 'memory', storage: 'local', warnings: [] }), problems };
  }
  const v = parsed.data;
  const isProd = v.NODE_ENV === 'production';
  const problems: string[] = [];
  const warnings: string[] = [];

  // --- production-only requirements -------------------------------------------
  if (isProd && !v.DATABASE_URL) {
    problems.push(fail(env, 'DATABASE_URL', 'is required when NODE_ENV=production'));
  }
  if (v.DATABASE_URL && !/^postgres(ql)?:\/\//.test(v.DATABASE_URL)) {
    problems.push(fail(env, 'DATABASE_URL', 'must be a postgres:// connection string'));
  }

  // Multi-instance correctness: a per-process counter is not a limit, it is a
  // limit multiplied by the instance count. Production defaults to the shared
  // store; asking for memory needs a written-down, deliberate opt-in.
  const store = v.RATE_LIMIT_STORE ?? (isProd ? 'postgres' : 'memory');
  if (isProd && store === 'memory' && !v.ALLOW_MEMORY_RATE_LIMIT) {
    problems.push(fail(env, 'RATE_LIMIT_STORE',
      'memory is per-instance and is refused in production; set RATE_LIMIT_STORE=postgres '
      + '(or ALLOW_MEMORY_RATE_LIMIT=1 for a deliberate single-instance deploy)'));
  }
  if (isProd && store === 'memory' && v.ALLOW_MEMORY_RATE_LIMIT) {
    warnings.push('RATE_LIMIT_STORE=memory: login lockout and upload limits are per instance, so N instances allow N times the attempts');
  }

  const storage = v.STORAGE_DRIVER ?? 'local';
  if (storage === 'local' && isProd) {
    // Not fatal on purpose: switching the driver on a live deploy would strand
    // the files already written to disk. It IS called out on every boot and on
    // /api/ready so it cannot be forgotten.
    warnings.push('STORAGE_DRIVER=local: uploads live on this instance\'s disk, so they are lost on redeploy and invisible to a second instance (set STORAGE_DRIVER=postgres for shared, durable blobs)');
  }
  if (storage === 's3') {
    problems.push(fail(env, 'STORAGE_DRIVER', 's3 is not implemented in this build; use postgres or local'));
  }

  if (v.DB_QUERY_TIMEOUT_MS < v.DB_STATEMENT_TIMEOUT_MS) {
    warnings.push('DB_QUERY_TIMEOUT_MS is below DB_STATEMENT_TIMEOUT_MS: the client will give up before Postgres does');
  }
  if (v.DB_POOL_MAX > 20 && isProd) {
    warnings.push(`DB_POOL_MAX=${v.DB_POOL_MAX} is larger than a small managed Postgres usually allows; connections above the server cap queue or fail`);
  }

  return { config: build(v, { store, storage, warnings }), problems };
}

function build(
  v: z.infer<typeof schema>,
  resolved: { store: 'memory' | 'postgres'; storage: 'local' | 'postgres' | 's3'; warnings: string[] },
): AppConfig {
  const nodeEnv = v.NODE_ENV;
  const isProd = nodeEnv === 'production';
  return {
    nodeEnv,
    isProd,
    port: v.PORT,
    version: v.APP_VERSION ?? 'dev',
    databaseUrl: v.DATABASE_URL,
    db: {
      poolMax: v.DB_POOL_MAX,
      connectTimeoutMs: v.DB_CONNECT_TIMEOUT_MS,
      idleTimeoutMs: v.DB_IDLE_TIMEOUT_MS,
      statementTimeoutMs: v.DB_STATEMENT_TIMEOUT_MS,
      queryTimeoutMs: v.DB_QUERY_TIMEOUT_MS,
      readyTimeoutMs: v.DB_READY_TIMEOUT_MS,
    },
    rateLimitStore: resolved.store,
    storageDriver: resolved.storage,
    uploadDir: v.UPLOAD_DIR ?? './uploads',
    uploadQuotaBytes: v.UPLOAD_QUOTA_BYTES,
    sessionCookieName: v.SESSION_COOKIE_NAME,
    allowedOrigins: v.ALLOWED_ORIGINS,
    trustProxy: v.TRUST_PROXY,
    shutdownTimeoutMs: v.SHUTDOWN_TIMEOUT_MS,
    drainDelayMs: v.DRAIN_DELAY_MS,
    timeouts: { headers: v.HEADERS_TIMEOUT_MS, request: v.REQUEST_TIMEOUT_MS, keepAlive: v.KEEPALIVE_TIMEOUT_MS },
    disableJobs: v.DISABLE_JOBS,
    logLevel: v.LOG_LEVEL,
    logStacks: v.LOG_STACKS,
    warnings: resolved.warnings,
  };
}

let cached: ConfigResult | null = null;

/** Process-wide config. Parsed on first use; `problems` is the boot gate. */
export function getConfig(): ConfigResult {
  cached ??= parseConfig(process.env);
  return cached;
}

export const config = () => getConfig().config;

/** One line for a boot log: every problem, not just the first. */
export const formatProblems = (problems: string[]): string => problems.join('; ');

/** Tests: forget the cached parse so the next call re-reads process.env. */
export function resetConfigForTests(): void {
  cached = null;
}
