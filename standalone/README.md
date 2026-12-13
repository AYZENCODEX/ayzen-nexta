# Nexta standalone UI (pnpm workspace)

This directory holds the **UI reference for Nexta module #10**: a Vite + React 19 SPA with the
7-shade theme shell (grouped collapsible sidebar, mobile drawer), the twelve role views, the demo
fixtures and the screenshot pipeline.

It holds **no server and no database**. The API, the session/auth stack and the schema are the ones
that already exist at the repository root, and they are the source of truth:

- `server/` Express API (`/api/*`: auth, users, leads, tasks, pow, approvals, payroll, salary, seasons,
  votes, cases, uploads, export, notifications, analytics, settings)
- `db/` drizzle schema + `0000_init.sql` (23 tables: `users`, `profiles`, `tasks`, `pow_logs`,
  `approvals`, `payroll_runs`, `seasons`, ...)
- `shared/` the pure domain rules (roles, permissions, pow, dots, tasks, approvals, salary)

## What was removed from this PR (dedupe, revision 2)

The first revision of this PR carried a second, complete Nexta backend next to the existing one:

| removed | why |
|---|---|
| `apps/api/**` (`src/app.ts`, `src/index.ts`, `src/routes/nexta.ts` 1,235 lines, `src/adapters/auth.ts`, `src/adapters/identity.ts`, `src/adapters/identity.pg.ts`, `nexta-route-authz.test.mjs`, `scripts/build.mjs`) | a second Express service serving `/api/nexta/*`: 28 endpoints that already exist, better, in `server/routes/*` (users, leads, tasks, pow, approvals, salary, notifications, analytics, settings) |
| `packages/db/**` (`001_nexta_core.sql`, `002_nexta_notifications.sql`, `003_nexta_accounts.sql`, `src/schema/nexta.ts` + `accounts.ts` + `notifications.ts`, `src/index.ts`, `scripts/migrate.ts`, `scripts/seed.ts`) | a second schema lineage: 8 `nexta_*` tables modelling `users`/`tasks`/`pow_logs`/`approvals`/`payroll_runs`/`notifications`/`settings` again, with no path to one database |
| `scripts/smoke-api.mjs` | smoke runner for the removed API |

`packages/nexta-core` stays, because the SPA cannot compile without it: it is the SPA's copy of
`shared/*` plus the only genuinely new thing here, the sidebar `NAV` tree for the twelve role
views. It is a mirror, not a second source of truth; the root `shared/*` wins on any disagreement.

Nothing at the repository root was deleted or rewritten by this revision. The two pieces the
standalone backend had that the root rules genuinely lacked were promoted into `shared/`
(additive only, covered by `tests/pipelineSummary.test.ts`):

- `pipelineSummary()` + `PipelineSummary` in `shared/dots.ts` (pipeline counts, dot score, active
  count, sold conversion %)
- `DEFAULT_SALARY_RULE` in `shared/salary.ts` (the 36 points / 100 BDT / 4,000 BDT default)

Everything else in the removed backend was a strict subset of the root implementation. The old
`GET /api/nexta/salary` is a concrete example: it summed the dots of the whole workspace into one
number and divided it evenly across every intern, then paid each intern that average. Root
`server/routes/salary.ts` + `db/queries/salary.ts` computes per-intern dots from their own leads.

## Layout

```
apps/web            Vite + React 19 SPA (7-shade theme, grouped sidebar, mobile drawer,
                    12 role views, demo fixtures + screenshot pipeline)
packages/nexta-core framework-free rules + NAV, mirroring shared/* (SPA only)
demo                fixture-driven demo build + screenshot script (outputs gitignored)
```

## Run it

```bash
cd standalone && pnpm install
pnpm dev:web                    # SPA on :5173, /api proxied to the root server
pnpm typecheck
pnpm test                       # core + web unit tests
pnpm build                      # web dist
```

Demo (no server, no database, fixture data):

```bash
pnpm demo:build
pnpm demo:shots                 # writes demo/shots/<role>/*.png
```

## Open gap (explicit, not hidden)

The SPA still calls `/api/nexta/*`. Those paths belong to the removed server, so live mode does not
work until the page's data layer is pointed at the existing root endpoints through a thin adapter.
The mapping is understood but not written:

| SPA call | existing root endpoint | shape note |
|---|---|---|
| `GET /nexta/me` | `GET /api/auth/me` + `GET /api/profile` | root user ids are uuid, not int |
| `GET/POST/PATCH /nexta/people` | `GET/POST/PATCH /api/users` | `people` has no pool/joined-day columns |
| `GET /nexta/hierarchy` | `GET /api/hierarchy` | same tree, root returns `reportsTo` |
| `/nexta/leads*` | `/api/leads`, `/api/me/leads`, `POST /api/leads/import` | root has batches + activity log |
| `/nexta/tasks*` | `/api/tasks` (+ `/api/tasks/:id/move`) | same state machine (`shared/tasks.ts`) |
| `/nexta/pow*` | `/api/pow` (+ `/review`, `/history`) | same rules (`shared/pow.ts`) |
| `/nexta/approvals*` | `/api/approvals` | root stores steps in `approval_steps`, not jsonb events |
| `/nexta/salary*` | `/api/salary/summary`, `/api/payroll` | root is per-intern, not workspace average |
| `/nexta/notifications*` | `/api/notifications` | same |
| `/nexta/analytics` | `/api/analytics`, `/api/dashboard*` | different payloads |
| `/nexta/settings` | `/api/settings` | root is key/value `app_settings` |

Unmatched / not portable: `nexta_workspaces` (per-user workspace row; root is single-org), the
dev-login route and `x-nexta-user` header (root has real session cookies + argon2), and
`maxInternsPerManager` as a stored setting (root enforces `MAX_INTERNS_PER_MANAGER` in
`shared/roles.ts`).
