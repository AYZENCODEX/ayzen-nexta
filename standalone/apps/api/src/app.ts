import express, { type NextFunction, type Request, type Response } from "express";
import pg from "pg";
import { databaseUrl } from "@ayzen/nexta-db";
import nextaRouter from "./routes/nexta";
import { authSecretIsDev, bearerOrCookie, requireAuth, sessionCookie, verifySession } from "./adapters/auth";

/**
 * Express app for Nexta. One module router, mounted at /api, exactly as the
 * page expects (`/api/nexta/*`). Everything module-specific lives in
 * routes/nexta.ts; this file is transport concerns only: JSON body parsing,
 * same-origin/CORS policy, health, and the dev login.
 */
export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "1mb" }));

  const allowed = (process.env.NEXTA_CORS_ORIGIN ?? "http://localhost:5173")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && allowed.includes(origin)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Access-Control-Allow-Credentials", "true");
      res.setHeader("Vary", "Origin");
    }
    if (req.method === "OPTIONS") {
      res.setHeader("Access-Control-Allow-Methods", "GET,POST,PATCH,PUT,DELETE,OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "content-type,authorization,x-nexta-user");
      res.status(204).end();
      return;
    }
    next();
  });

  app.get("/health", async (_req, res) => {
    let database = "unknown";
    try {
      const client = new pg.Client({ connectionString: databaseUrl() });
      await client.connect();
      await client.query("select 1");
      await client.end();
      database = "up";
    } catch {
      database = "down";
    }
    res.status(database === "up" ? 200 : 503).json({ ok: database === "up", module: "nexta", database });
  });

  /** Who am I, session-wise. The SPA calls this before mounting the shell. */
  app.get("/api/auth/session", (req, res) => {
    const token = bearerOrCookie(req);
    const user = token ? verifySession(token) : null;
    res.json({ user });
  });

  /**
   * Dev login: mint a session for a seeded account id. Refused in production and
   * unless NEXTA_DEV_AUTH=1, so it can never become a production backdoor.
   */
  app.post("/api/auth/dev-login", (req, res) => {
    if (process.env.NEXTA_DEV_AUTH !== "1" || process.env.NODE_ENV === "production") {
      res.status(404).json({ error: "not found" });
      return;
    }
    const userId = Number((req.body as { userId?: number } | undefined)?.userId);
    if (!Number.isInteger(userId) || userId <= 0) {
      res.status(400).json({ error: "userId required" });
      return;
    }
    res.setHeader("Set-Cookie", sessionCookie.serialize(userId));
    res.json({ ok: true, userId, token: sessionCookie.serialize(userId).split(";")[0]?.split("=")[1] });
  });

  app.get("/api/auth/me", requireAuth, (req, res) => {
    res.json({ user: req.user ?? null });
  });

  app.use("/api", nextaRouter);

  app.use((_req, res) => {
    res.status(404).json({ error: "not found" });
  });

  app.use((error: Error, _req: Request, res: Response, _next: NextFunction) => {
    console.error("[nexta-api]", error.message);
    res.status(500).json({ error: "internal error" });
  });

  if (authSecretIsDev()) {
    console.warn("[nexta-api] AUTH_SECRET is not set, using the dev secret. Set it before deploying.");
  }

  return app;
}
