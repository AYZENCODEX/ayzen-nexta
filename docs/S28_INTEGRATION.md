# S28 — wiring
1. Needs S26 + S27 files in the repo (`listApprovals`, `variance`, `summary`, `/api/pow`). `server/app.ts` here = S27 app.ts + `dashboardAdminRouter` mounted at `/api/dashboard/admin` BEFORE `/api/dashboard`. If yours changed, just add those two lines.
2. `server/routes/dashboardAdmin.ts` does `import * as analytics from '../../db/queries/analytics'` and passes `analytics.revenue(db,{month})` and `analytics.funnel(db,{from,to})` (S23 spec signatures). If `tsc` complains there, adjust ONLY the two lines in `defaultDeps`.
3. `client/src/pages/registry.tsx`: `/admin` -> `pages/admin/DashboardPage`. Imports: `api/_send`, `lib/timeAgo` (S24-S26), `../../../shared/*` (api, components) — change if you use an alias.
4. `DashboardBlocks.tsx` exports `BLOCK_COMPONENTS`, `BlockCard`, `BlockGrid`, `Stat`, `GenericData` for S29 (add ids to `shared/dashboardBlocks.ts` + `BLOCK_COMPONENTS`).
5. No schema change, no migration, no new permission.
6. Check: log in as `ceo` / `president` / `copresident` / `cfo` / `cro` / `cmo` / `cto` -> /admin shows exactly that role's cards. `cfo`: payroll runs, approved-not-paid total, approvals for me only. The Approvals card equals the tab on /admin/approvals; POW count equals the red chips on /admin/pow.
7. Run `npm test` (new: dashboardBlocks — pure; dashboardAdmin — PGlite + HTTP), `npm run typecheck`, `npm run build`.
