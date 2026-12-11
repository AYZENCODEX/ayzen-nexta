# S26 — wiring
1. `server/app.ts`: replace with the included file (S24/S25 `app.ts` + `/api/approvals`). It needs the S25 files (`server/lib/notify.ts` with `notifyRole`, S24/S25 zip).
2. `client/src/pages/registry.tsx`: `/admin/approvals` -> `pages/admin/ApprovalsPage`. The page imports `../../../../shared/{approvals,permissions,roles}` (relative) and `lib/timeAgo`, `api/_send` from the S24/S25 zip; change the import paths if your client has a `shared` alias. It reads `/api/auth/me` -> `{user:{id,role}}` (S02 shape).
3. Check: `cmo` -> /admin/approvals -> New request (campaign, budget 5000) -> `copresident` bell shows 1, click opens the drawer (`?open=<id>`) -> Approve -> `president` -> `cfo` -> `cmo` sees `approved`. `hr1` calling `POST /api/approvals/<id>/decide` -> 403.
4. Run `npm test` (new: approvalsChain — pure; approvals — PGlite + HTTP), `npm run typecheck`, `npm run build`.
