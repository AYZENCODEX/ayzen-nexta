# S24 + S25 — wiring (files that were NOT in the upload: registry / PortalLayout / reports, tasks, sales, payroll, leads routes)

Nothing below was applied for you: those files are not in the zips. Everything new is self-contained; the edits are one-liners.

## S24 — Seasons
1. `server/app.ts`: replace with the included file (S23 `app.ts` + `/api/seasons`, `/api/me/season`, `/api/notifications`).
2. `client/src/pages/registry.tsx`: register `/hr/seasons` and `/admin/seasons` -> `pages/seasons/SeasonsPage` (same component for both). `nav.ts` already lists Seasons for hr and admin.
3. `/intern` page (S21 dashboard): add `<SeasonBanner />` (from `components/SeasonBanner`) at the top. Open on the first view, collapsed afterwards (`localStorage` key `season-seen-<id>`).
4. Check: `hr1` -> /hr/seasons -> New season "Season 1", write a note, Preview, tick Active, Create -> Members -> tick `intern_a1`, `intern_b1` -> Save -> Board tab. Create "Season 2" with Active ticked: Season 1 loses its Active badge. Log in as `intern_a1` (put them in the active season) -> banner on /intern.

## S25 — Notifications
1. `server/lib/notify.ts`: replace with the included file. `notify(db, userId, {kind,title,body?,link?})` is unchanged; added `notifyMany`, `notifyRole(db, role, payload, {exceptUserId?})`. Links that are not in-app paths are dropped.
2. Bell: in `client/src/layouts/PortalLayout.tsx` put `<NotificationBell />` in the topbar (left of the username).
3. Full page: register `/notifications` -> `pages/NotificationsPage` for every portal. NOTE: the S04 router has `/:portal/*`, so a bare `/notifications` is read as a portal name. Safest: register `/intern/notifications`, `/manager/notifications`, `/hr/notifications`, `/admin/notifications`, `/cm/notifications`, `/it/notifications` in the registry and use `<NotificationBell allHref={`/${portal}/notifications`} />`.
4. **Trigger wiring** — add ONE await after the main write succeeded. All helpers are in `server/lib/notifyTriggers.ts`, never throw, and import as `import { onReportReturned, … } from '../lib/notifyTriggers'`:

| Where (phase file) | Add |
|---|---|
| S14 `routes/reports.ts` manager-review, `approve` | `await onReportManagerApproved(db, report.internId, report.day)` |
| S14 manager-review / hr-review, `return` | `await onReportReturned(db, report.internId, report.day, note)` (replaces the S14 inline `notify` so the intern gets one message, not two) |
| S14 hr-review, `approve` | `await onReportHrReviewed(db, report.internId, report.day)` |
| S15 `routes/tasks.ts` create/assign with an assignee | `await onTaskAssigned(db, { assigneeId, actorId: req.user!.id, assigneeRole, title })` (skips self-assign and the open pool) |
| S15 review approve / reject | `await onTaskApproved(db, { assigneeId, assigneeRole, title })` · `await onTaskRejected(db, { assigneeId, assigneeRole, title, note })` |
| S18 `routes/sales.ts` verify / reject | `await onSaleVerified(db, sale.internId, sale.points)` · `await onSaleRejected(db, sale.internId, note)` |
| S20 `routes/payroll.ts` mark paid | `await onPayrollPaid(db, entries.map((e) => e.userId), run.period)` |
| S09 `routes/leads.ts` assign + auto-assign | per intern: `await onLeadsAssigned(db, internId, countJustAssigned)` |

   `assigneeRole` = the assignee's `users.role` (used only to pick `/intern/tasks`, `/manager/tasks`, …).
5. Check: `manager1` returns `intern_a1`'s report -> `intern_a1` bell shows `1` within 30 s (or on refocus) -> click opens `/intern/reports` and the badge clears. `intern_a2` cannot mark it read (404).

## Run
`npm test` (new: seasonBoard, notifyMessages, clientLib — pure, no DB; seasons, notifications — PGlite + HTTP like the S23 tests), `npm run typecheck`, `npm run build`.
