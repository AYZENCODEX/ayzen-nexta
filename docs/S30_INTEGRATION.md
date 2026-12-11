# S30 — wiring
1. **Schema (new file, existing tables untouched):** copy `db/schema.votes.ts`. In `drizzle.config.ts` set `schema: ['./db/schema.ts', './db/schema.votes.ts']`, then `npm run db:generate`. The generated SQL should match `db/migrations.S30.reference.sql` (reference only, do not copy it in). Then `npm run db:migrate`.
2. **`server/app.ts`:** replace with the included file (= S29 `app.ts` + `/api/people` and `/api/votes`).
3. **Client:** `client/src/pages/registry.tsx` -> `/admin/votes` = `pages/admin/VotesPage` (CEO + President; also reachable by weight holders). Add a "Votes" item in `nav.ts` for `ceo` and `president` (and for anyone you give a weight).
4. **Alert / Fire buttons:** `components/governance/FireActions.tsx` is one reusable cell. Put it in the POW variance list and the people tables, only when `can(role, 'fire:intern')`:
   `<FireActions userId={row.id} username={row.username} />`
5. **CEO setup:** as `ceo` open /admin/votes -> Voting weights -> add people and weights -> Save. Without weights nobody can vote.
6. **Check:** `president` -> /admin/votes -> pick `cfo` + reason -> Send to CEO (stays "waiting for CEO"). `ceo` bell shows 1 -> Approve. Weight holders vote -> `president` Close and count. Fire: `president` -> Fire on an intern -> that intern can no longer log in and their unworked leads are claimable again.
7. Run `npm test` (new: `votes.shared` pure, `fire` PGlite + HTTP; needs the generated migration), `npm run typecheck`, `npm run build`.
