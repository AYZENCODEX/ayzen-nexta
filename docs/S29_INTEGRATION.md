# S29 — wiring
1. **Two edits to existing shared files (both included as full files, each is a 1–2 line change):**
   - `shared/permissions.ts`: `'ht','cio'` added to `report:review` and `report:missing` (allowed in this phase).
   - `shared/approvals.ts` (S26): new kind `community_health: ['co_president']` — see deviation 1. If your copies changed since, just add those lines.
2. `server/app.ts`: replace with the included file (= S28 `app.ts` + `app.use('/api/dashboard', dashboardTeamRouter(db))`).
3. `client/src/pages/registry.tsx`:
   - `/cm` -> `pages/cm/CmDashboardPage`, `/cm/health` -> `pages/cm/CommunityHealthPage`, `/it` -> `pages/it/ItDashboardPage`
   - `/it/reports` -> `<ReportReviewPage mode="manager" />` (the S14 page; H.T reviews `submitted` reports of IT interns), `/cm/pow` and `/it/pow` -> `PowMine` (S27)
4. Check: `cm1` -> /cm/health -> sentiment 4, bad reviews 2 -> Send. `copresident` bell shows 1 -> /admin/approvals -> Approve. `cm1` -> /cm: health card + approvals say approved. Create a user `ht1` (role `ht`, reports to a `cio` / `cto`), two `it_intern` under it -> `ht1` -> /it -> "Free-tier maintainability check" creates 2 tasks (second click: 0). As `manager1`, `GET /api/reports?status=submitted` never lists an IT intern.
5. Run `npm test` (new: team.shared — pure; dashboardTeam — PGlite + HTTP), `npm run typecheck`, `npm run build`. If a permission test of yours lists the exact holders of `report:review` / `report:missing`, add `ht`, `cio` there.
