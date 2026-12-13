# Nexta standalone (pnpm workspace)

This directory holds the **standalone Nexta implementation**: its own pnpm workspace, its own
Express API, its own Postgres schema (`nexta_*` tables), and its own Vite + React SPA with the
7-shade theme shell (grouped collapsible sidebar, mobile drawer) and the twelve role views.

It is deliberately **isolated from the existing app at the repository root** (`server/`, `client/`,
`shared/`, `db/`). The two are independent implementations of the same product with incompatible
project layouts, dependency managers, database schemas and module systems, so nothing here imports
from the root app and nothing at the root imports from here.

- root app: npm, `server/ + client/ + shared/ + db/`, drizzle `0000_init.sql` (23 tables, `users`,
  `tasks`, `pow_logs`, `approvals`, `payroll_runs`, ...), deploys to Render + Vercel
- this directory: pnpm workspace, `apps/api + apps/web + packages/nexta-core + packages/db`,
  migrations `001..003` creating only `nexta_*` tables, deployable on its own

Because of that, the root `npm install` / `npm run build` / `npm test` never touch this directory
(root `package.json` declares no `workspaces`, and the root `tsconfig.json` includes only
`shared`, `db`, `server`, `tests`) and installing here never touches the root.

## Layout

```
apps/api            Express 5 API, mounts /api/nexta/*, auth adapter seam, notification writer
apps/web            Vite + React 19 SPA (7-shade theme, grouped sidebar, mobile drawer,
                    12 role views, demo fixtures + screenshot pipeline)
packages/nexta-core framework-free domain core (roles, perms, nav, approval chains, task
                    transitions, salary math) shared by API and SPA
packages/db         drizzle client factory + SQL migrations 001-003 (nexta_* tables only)
demo                fixture-driven demo build + screenshot script (outputs gitignored)
scripts             smoke API runner
```

## Run it

```bash
cd standalone
cp .env.example .env            # set NEXTA_DATABASE_URL + AUTH_SECRET
pnpm install
pnpm db:migrate                 # 001, 002, 003
pnpm db:seed                    # demo workspace + people
pnpm dev                        # api on :8080, web on :5173
```

Checks (run from this directory, state as of this branch):

```bash
pnpm typecheck                  # 4 workspace projects, clean
pnpm test                       # 50 pass / 0 fail  (core 24, api 7, web 19)
pnpm build                      # api bundle + web dist
```

Demo artifacts (PDF + per-role PNG zips) are generated, not committed:

```bash
pnpm demo:build
pnpm demo:shots                 # writes demo/shots/<role>/*.png
```

## API surface

`/api/nexta/me`, `/people`, `/hierarchy`, `/leads` (+`/import`, `/:id/status`), `/tasks`
(+`/:id/move`), `/pow` (+`/history`, `/:id/review`), `/approvals` (+`/:id/decide`), `/salary`
(+`/rules`), `/notifications` (+`/read`, `/read-all`), `/analytics`, `/settings`.

Every route is namespaced under `/api/nexta`, but this app is meant to be deployed as its own
service against its own database; it does not assume the root app's session cookie, users table or
`/api` routes.

## Known gaps before this can replace the root app

1. **Two schemas for one product.** Root `db/` and `packages/db/` model the same domain differently
   (root: `users`/`profiles`/`tasks`/`pow_logs`/`payroll_runs`; here: `nexta_workspaces`/`nexta_people`/
   `nexta_tasks`/`nexta_pow_logs`/`nexta_approvals`/`nexta_salary_rules`). They cannot share one
   database without a migration/reconciliation project.
2. **Auth is an adapter seam.** The API takes an integer user id from `apps/api/src/adapters/auth.ts`;
   the root app owns real login, sessions, argon2 hashes and rate limiting. Wiring this app to the
   root's sessions is unbuilt.
3. **Coverage differs.** Root app has daily cron jobs, uploads, seasons, votes, cases, CSV export,
   admin analytics and ~30 stages of behaviour here absent; this app has the new shell + 12 role
   views the root app does not.
4. **Jobs/notifications.** `nexta_notifications` exists (migration 002); no cron worker is ported.
