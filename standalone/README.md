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

## The adapter (`apps/web/src/pages/nexta/adapter.ts`)

The SPA's data layer writes module paths (`/api/nexta/...`); `adapter.ts` resolves each one to the
root Express routes in `server/routes/*`, translates the request body to that route's zod schema and
maps the response back to the shape the view already renders. It runs in the browser, so the root
session cookie (`POST /api/auth/login`, argon2), RBAC middleware and Postgres schema stay the only
ones: no second server, no second pool, no `nexta_*` tables.

`api.ts` routes both `useApi` (GET) and `send` (POST/PATCH) through `nextaFetch`. Anything outside
`/api/nexta/*` passes through untouched, which is how sign-in and logout keep hitting `/api/auth/*`.

Root ids are UUIDs and the views are typed with numbers, so `viewId()`/`rootId()` keep a per-tab
bridge between them; a UUID is mapped back to its own string before any request goes out.

| SPA path | root endpoint(s) | fidelity |
|---|---|---|
| `GET me` | `GET /api/auth/me` | composed: person + role from the session; `nav` comes from `views.ts`, `limits` from nexta-core (`MAX_INTERNS_PER_MANAGER`, `DAILY_MSG_TARGET`, `DEFAULT_TARGET_POINTS`) because root has no workspace/nav rows |
| `GET notifications`, `POST :id/read`, `POST read-all` | `GET /api/notifications`, `/count`, `/:id/read`, `/read-all` | exact (unread count is a second call) |
| `GET analytics` | `/api/users?pageSize=1`, `/api/leads?pageSize=1`, `/api/analytics/funnel` | lossy: root has no per-day series, so `daily` is `[]` |
| `GET approvals`, `POST approvals`, `POST :id/decide` | `GET/POST /api/approvals`, `/:id/decide` | lossy: the list projection carries no step roles, so `chain` is `[]` (root keeps steps in `approval_steps`) |
| `GET people`, `POST people` | `GET/POST /api/users` | lossy: no email/phone/joined-day in the list select; create derives a root `username` from the display name |
| `GET hierarchy` | `GET /api/hierarchy/tree` | composed: same tree, depth/total counted client-side |
| `GET leads`, `POST :id/status` | `GET /api/leads`, `POST /api/me/leads/:id/status` | lossy: `company`/`note` have no column; `pipeline.dots` is 0 (dots live on the leaderboard) |
| `POST leads` | none | **blocked**: root has no single-lead create (leads enter by `POST /api/leads/import` or `/assign`) |
| `GET tasks`, `POST tasks`, `POST :id/move` | `GET/POST /api/tasks`, `/:id/{claim,start,progress,submit,review,release}` | composed: root has one endpoint per transition, so `move` maps the target status onto it |
| `GET pow`, `POST pow`, `POST :id/review`, `GET pow/history` | `GET/POST /api/pow`, `/:id/review`, `/variance` | composed: `progress` comes from `/api/pow/variance` (`all=1`), which already applies `POW_EXPECT`; `pow:create` uses the note as the required `title` |
| `GET salary`, `PUT salary/rules` | `GET /api/salary/summary`, `PUT /api/salary/rules/:pool` | exact: per-intern rows; rules are written to the `default` pool |
| `GET settings` | `GET /api/settings` | composed: root is a key/value table; unknown keys fall back to nexta-core defaults |

`adapter.test.ts` is the contract: it parses `server/app.ts` mounts and the `r.<verb>('/path')`
declarations in every `server/routes/*.ts`, then asserts (a) every mapping resolves to a declared
route with the same verb, (b) every `/api/nexta` literal in `page.tsx`/`panels.tsx`/`api.ts` is
mapped or listed in `BLOCKED`, and (c) an unknown path throws instead of leaking to the network.

Unmatched / not portable: `nexta_workspaces` (per-user workspace row; root is single-org), the
dev-login route and `x-nexta-user` header (root has real session cookies + argon2; `DevLogin.tsx`
signs in through `POST /api/auth/login`), and `maxInternsPerManager` as a stored setting (root
enforces `MAX_INTERNS_PER_MANAGER` in `shared/roles.ts`).

