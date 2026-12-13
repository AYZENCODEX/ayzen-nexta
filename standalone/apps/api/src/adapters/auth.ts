import { createHmac, timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, Response } from "express";

/**
 * Auth adapter — the single monolith seam in the API.
 *
 * ayzen-monolith's `middlewares/auth.ts` is ~900 lines: it verifies a JWT or a
 * legacy base64 token, re-reads the role from the DB, then runs every role check
 * through the Policy & Authorization Mega Engine (PDP, audit writer, telemetry).
 * Nexta used exactly one thing from it: `requireAuth` + `getRequestUser`, i.e.
 * "give me a verified userId, or answer 401". This file is that contract:
 *
 *   requireAuth   middleware: verifies the session, sets req.user, else 401
 *   getRequestUser(req)       the verified { userId, role? } or null
 *
 * The token is a compact HS256 JWT signed with AUTH_SECRET. Nexta does not issue
 * logins in production: the host does, and passes the userId in. For local use the
 * dev routes in app.ts mint one. Authorization (what a role may do) is untouched
 * and still lives entirely in @ayzen/nexta-core inside the routes.
 */

export type AuthUser = { userId: number; role?: string };

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
      nextaAuthType?: "session" | "dev-header";
    }
  }
}

const SESSION_COOKIE = process.env.NEXTA_SESSION_COOKIE ?? "nexta_session";
const TOKEN_TTL_SECONDS = Number(process.env.NEXTA_SESSION_TTL ?? 60 * 60 * 8);

function secret(): string {
  const value = process.env.AUTH_SECRET;
  if (value && value.length >= 16) return value;
  if (process.env.NODE_ENV === "production") {
    throw new Error("AUTH_SECRET (>=16 chars) must be set in production");
  }
  return "nexta-dev-secret-do-not-use-in-production";
}

export function authSecretIsDev(): boolean {
  return !(process.env.AUTH_SECRET && process.env.AUTH_SECRET.length >= 16);
}

const b64url = (input: Buffer | string): string =>
  Buffer.from(input).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

const fromB64url = (input: string): Buffer =>
  Buffer.from(input.replace(/-/g, "+").replace(/_/g, "/"), "base64");

function sign(payload: string): string {
  return b64url(createHmac("sha256", secret()).update(payload).digest());
}

/** Mint a session token. Used by the dev login route and by scripts/mint-session. */
export function signSession(userId: number, opts: { role?: string; ttlSeconds?: number } = {}): string {
  const header = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const now = Math.floor(Date.now() / 1000);
  const body = b64url(
    JSON.stringify({
      sub: String(userId),
      ...(opts.role ? { role: opts.role } : {}),
      iat: now,
      exp: now + (opts.ttlSeconds ?? TOKEN_TTL_SECONDS),
    }),
  );
  const unsigned = `${header}.${body}`;
  return `${unsigned}.${sign(unsigned)}`;
}

export function verifySession(token: string): AuthUser | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [header, body, signature] = parts as [string, string, string];
  const expected = sign(`${header}.${body}`);
  if (expected.length !== signature.length) return null;
  if (!timingSafeEqual(Buffer.from(expected), Buffer.from(signature))) return null;
  try {
    const claims = JSON.parse(fromB64url(body).toString("utf8")) as { sub?: string; exp?: number; role?: string };
    const userId = Number(claims.sub);
    if (!Number.isInteger(userId) || userId <= 0) return null;
    if (typeof claims.exp === "number" && claims.exp * 1000 < Date.now()) return null;
    return { userId, ...(claims.role ? { role: claims.role } : {}) };
  } catch {
    return null;
  }
}

function cookieValue(req: Request, name: string): string | null {
  const raw = req.headers.cookie;
  if (!raw) return null;
  for (const part of raw.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return decodeURIComponent(rest.join("="));
  }
  return null;
}

export function bearerOrCookie(req: Request): string | null {
  const header = req.headers.authorization;
  if (header?.toLowerCase().startsWith("bearer ")) return header.slice(7).trim();
  return cookieValue(req, SESSION_COOKIE);
}

/**
 * Dev-only escape hatch: `x-nexta-user: 3` authenticates as user 3 with no
 * token. Off unless NEXTA_DEV_AUTH=1, and refused outright in production.
 */
function devHeaderUser(req: Request): AuthUser | null {
  if (process.env.NEXTA_DEV_AUTH !== "1" || process.env.NODE_ENV === "production") return null;
  const raw = req.headers["x-nexta-user"];
  const value = Array.isArray(raw) ? raw[0] : raw;
  const userId = Number(value);
  if (!Number.isInteger(userId) || userId <= 0) return null;
  return { userId };
}

export const requireAuth = (req: Request, res: Response, next: NextFunction): void => {
  const fromHeader = devHeaderUser(req);
  if (fromHeader) {
    req.user = fromHeader;
    req.nextaAuthType = "dev-header";
    next();
    return;
  }
  const token = bearerOrCookie(req);
  const user = token ? verifySession(token) : null;
  if (!user) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }
  req.user = user;
  req.nextaAuthType = "session";
  next();
};

export function getRequestUser(req: Request): AuthUser | null {
  return req.user ?? null;
}

export const sessionCookie = {
  name: SESSION_COOKIE,
  serialize(userId: number, opts: { ttlSeconds?: number } = {}): string {
    const token = signSession(userId, opts);
    const maxAge = opts.ttlSeconds ?? TOKEN_TTL_SECONDS;
    const attrs = [
      `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
      "Path=/",
      "HttpOnly",
      "SameSite=Lax",
      `Max-Age=${maxAge}`,
    ];
    if (process.env.NEXTA_SESSION_SECURE === "1" || process.env.NODE_ENV === "production") attrs.push("Secure");
    return attrs.join("; ");
  },
};
