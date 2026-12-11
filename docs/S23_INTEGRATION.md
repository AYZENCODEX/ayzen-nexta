# S23 — wiring (files not in the upload: registry / nav / the leads, reports, salary pages)

1. `server/app.ts`: replace with the included file (S22 `app.ts` + `/api/analytics`, `/api/settings`, `/api/export`).
2. `server/lib/settings.ts`: replace with the included file. It keeps `getSetting(db, key, fallback)` and `setSetting(db, key, value, userId)` as S17/S19/S21 call them. If your S17 version exported other helpers, merge them in.
3. `client/src/pages/registry.tsx`: register `/admin/analytics` -> `pages/admin/AnalyticsPage`, `/admin/settings` -> `pages/admin/SettingsPage`.
   `client/src/nav.ts` already lists Analytics and Settings for the admin portal (phase S23).
4. Export buttons (`components/ExportCsvButton.tsx`) — drop one into each page, next to its filters:
   - leads page (manager/HR/admin): `<ExportCsvButton path="/api/export/leads.csv" params={{ status, internId }} />`
   - reports review page: `<ExportCsvButton path="/api/export/reports.csv" params={{ from, to, internId, status }} />`
   - payroll/salary summary page: `<ExportCsvButton path="/api/export/salary.csv" params={{ period }} />` (only show it to roles with `salary:read_all`)
   The server limits every export to the caller's scope, so the buttons never need extra checks.
5. Salary rules tab: `SalaryRulesTab.tsx` calls S19's `GET /api/salary/rules` and `PUT /api/salary/rules/:pool` and accepts several response shapes. If S19 already shipped its own tab component, import that in `SettingsPage.tsx` instead.
6. Things that only change behaviour if the consumer reads the setting: `daily_msg_target` (S17 job + intern page + S21 dashboards via `getSetting`), `manager_targets` (S18 manager sales page). `report_cutoff_hour` is stored and editable, but nothing reads it until the report late-check (S13/S14) calls `getRegistered(db, 'report_cutoff_hour')`.
7. Check: `ceo` or `president` -> /admin/settings -> change "Daily message target" to 40 -> the intern page target and the next daily-task run use 40; `hr1` sees the same page read-only. /admin/analytics -> funnel bars with % between stages, leaderboard, revenue card. Download leads.csv: a lead with username `=cmd|x` shows as `'=cmd|x`.
8. Run: `npm test` (new: tests/csv.test.ts, tests/analytics.test.ts), `npm run typecheck`, `npm run build`.
