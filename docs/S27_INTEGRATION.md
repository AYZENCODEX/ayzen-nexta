# S27 — wiring
1. Copy the files over the repo (same paths). `server/app.ts` is the S26 file plus `import { powRouter }` and `app.use('/api/pow', powRouter(db))`; if yours changed since, add those two lines instead of replacing.
2. `server/lib/powNotify.ts` imports `notify`, `NotifyPayload` from `./notify` (S25), `routes/pow.ts` imports `audit` (`../lib/audit`), `asyncHandler` (`../lib/http`), `requireAuth`, `requirePerm` — same imports S26 uses.
3. `client/src/pages/registry.tsx`: `/cm/pow` -> `pages/cm/PowPage`, `/it/pow` -> `pages/it/PowPage`, `/admin/pow` -> `pages/admin/PowPage`. Components import `api/approvals` (`useMeRole`) and `api/_send` from S24-S26, and `../../../shared/*` (components/api) or `../../../../shared/*` (pages) — change if you use an alias.
4. `client/src/nav.ts`: the cm / it / admin POW entries already exist (phase S27) — just make sure they are no longer hidden.
5. No schema change, no migration (pow_logs + pow_kind already exist).
6. Check: `cm1` logs 2 posts -> `hr1` / `copresident` at /admin/pow (or GET /api/pow/variance) sees `cm1 · posts 2/3` red -> 3rd post clears it. `cfo` POST kind=post -> 422. `hr1` POST /api/pow/<ceo log>/review -> 403.
7. Run `npm test` (new: powShared — pure; pow — PGlite + HTTP), `npm run typecheck`, `npm run build`.
