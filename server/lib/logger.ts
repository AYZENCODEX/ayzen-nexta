/**
 * Structured, redacted logging.
 *
 * Before this, the server logged with bare console.error(err) / console.log: a
 * free-form string with no request id, so two concurrent failures could not be
 * told apart, and whatever the thrown object carried (headers, a connection
 * string, a captured body) went straight to the platform log. This module gives
 * every line one JSON shape, a request id, and a redaction pass over the known
 * secret-bearing keys, so the logs stay useful without becoming a credential
 * dump.
 *
 * Deliberately dependency-free: one file, no pino/winston, no new install
 * surface.
 */

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const LEVELS: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

/** Keys whose values are never printed, whatever their nesting depth. */
const SECRET_KEYS = [
  'password', 'newpassword', 'currentpassword', 'passwordhash', 'password_hash',
  'token', 'tokenhash', 'token_hash', 'accesstoken', 'access_token', 'refreshtoken', 'refresh_token',
  'authorization', 'cookie', 'set-cookie', 'x-csrf-token', 'csrf', 'csrftoken', 'csrf_token',
  'apikey', 'api_key', 'secret', 'clientsecret', 'client_secret', 'privatekey', 'private_key',
  'sessionid', 'session_id', 'sid', 'otp', 'mfa', 'recoverycode',
];

const REDACTED = '[redacted]';
const MAX_STRING = 300; // a stack or a body in a log line is noise, not evidence
const MAX_KEYS = 40;

const normaliseKey = (k: string) => k.replace(/[^a-z0-9]/gi, '').toLowerCase();
const SECRET_SET = new Set(SECRET_KEYS.map(normaliseKey));

/** Does anything in a connection string look like a credential? */
function looksLikeUrlWithCreds(value: string) {
  return /^[a-z][a-z0-9+.-]*:\/\/[^/\s@]+@/i.test(value);
}

function scrub(value: string): string {
  // postgres://user:pass@host/db must never reach a log line.
  if (looksLikeUrlWithCreds(value)) return REDACTED;
  return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}…` : value;
}

/**
 * Deep-copy `value` with secret-bearing keys replaced and long strings clipped.
 * Cycle-safe and depth-capped: logging must never be the thing that throws.
 */
export function redact(value: unknown, depth = 0, seen: WeakSet<object> = new WeakSet()): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return scrub(value);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'function' || typeof value === 'symbol') return `[${typeof value}]`;
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Error) return redactError(value, depth, seen);
  if (depth >= 4) return '[depth]';
  if (typeof value === 'object') {
    if (seen.has(value as object)) return '[circular]';
    seen.add(value as object);
    if (Array.isArray(value)) return value.slice(0, 20).map((v) => redact(v, depth + 1, seen));
    const out: Record<string, unknown> = {};
    let n = 0;
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (n++ >= MAX_KEYS) { out['…'] = 'truncated'; break; }
      out[k] = SECRET_SET.has(normaliseKey(k)) ? REDACTED : redact(v, depth + 1, seen);
    }
    return out;
  }
  return String(value);
}

/**
 * A stack, reduced to frame locations.
 *
 * The raw stack is not safe to log: a driver error puts its message on the first
 * line, and code that does `throw new Error(sql)` or `throw new Error(JSON.stringify(params))`
 * puts the query and its bind values *inside* a frame. Bind values are exactly
 * where personal data lives.
 *
 * So every frame is rewritten to `basename:line:column`. Anything that is not a
 * frame with a source location (the message line, `at async Object.<anonymous>`
 * with no file, a wrapped error's cause) is dropped rather than truncated: a
 * truncated SQL statement is still a SQL statement. Absolute server paths are
 * dropped with it.
 */
export function scrubStack(stack: string, maxFrames = 15): string {
  const frames: string[] = [];
  for (const line of stack.split('\n')) {
    const loc = line.match(/([^\s()\\/]+):(\d+):(\d+)\)?\s*$/);
    if (!loc) continue;
    frames.push(`at ${loc[1]}:${loc[2]}:${loc[3]}`);
    if (frames.length >= maxFrames) break;
  }
  return frames.join('\n');
}

function redactError(err: Error, depth: number, seen: WeakSet<object>): Record<string, unknown> {
  const out: Record<string, unknown> = {
    name: err.name,
    message: scrub(String(err.message ?? '')),
  };
  // Frame locations only: enough to find the line that threw, nothing that can
  // carry a query or a bind value (see scrubStack).
  if (stacks && err.stack) {
    const trimmed = scrubStack(err.stack);
    if (trimmed) out.stack = trimmed;
  }
  const code = (err as { code?: unknown }).code;
  if (typeof code === 'string' || typeof code === 'number') out.code = code;
  const extra = redact({ ...(err as unknown as Record<string, unknown>) }, depth + 1, seen) as Record<string, unknown>;
  // message/stack are already handled; drop the duplicated Error fields.
  delete extra.name; delete extra.message; delete extra.stack;
  if (Object.keys(extra).length) out.meta = extra;
  return out;
}

export type LogFields = Record<string, unknown>;
export type Logger = {
  debug: (msg: string, fields?: LogFields) => void;
  info: (msg: string, fields?: LogFields) => void;
  warn: (msg: string, fields?: LogFields) => void;
  error: (msg: string, fields?: LogFields | unknown) => void;
  child: (fields: LogFields) => Logger;
};

let threshold: LogLevel = (process.env.LOG_LEVEL as LogLevel) || 'info';

/**
 * Are frame locations logged at all? On by default (they are scrubbed by
 * scrubStack, so they cannot carry a query), and can be turned off entirely for
 * an environment where even file:line is considered too much.
 */
let stacks = process.env.LOG_STACKS !== '0';

/** Tests only: change the level without touching process.env. */
export function setLogLevel(level: LogLevel) { threshold = level; }

/** Tests only: toggle frame logging without reloading the module. */
export function setStackLogging(on: boolean) { stacks = on; }

function emit(level: LogLevel, msg: string, fields: LogFields) {
  if (LEVELS[level] < LEVELS[threshold]) return;
  const line = {
    t: new Date().toISOString(),
    level,
    msg: scrub(String(msg)),
    ...(redact(fields) as LogFields),
  };
  const text = JSON.stringify(line);
  if (level === 'error') console.error(text);
  else if (level === 'warn') console.warn(text);
  else console.log(text);
}

const make = (base: LogFields): Logger => ({
  debug: (m, f) => emit('debug', m, { ...base, ...f }),
  info: (m, f) => emit('info', m, { ...base, ...f }),
  warn: (m, f) => emit('warn', m, { ...base, ...f }),
  // `logger.error(msg, err)` is the shape the error handler wants: an Error is
  // not a fields object, so it gets wrapped rather than spread into nothing.
  error: (m, f) => emit('error', m, { ...base, ...(f instanceof Error ? { err: f } : (f as LogFields) ?? {}) }),
  child: (f) => make({ ...base, ...f }),
});

export const logger: Logger = make({});

/** Per-request child logger: every line from a request carries its id. */
export const requestLogger = (fields: LogFields) => logger.child(fields);
