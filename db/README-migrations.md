# Migrations

`npm run db:migrate` runs `db/migrate.ts`, which uses drizzle's migrator: it
applies every `db/migrations/*.sql` listed in `meta/_journal.json`, in order, and
records each applied file's hash in `__drizzle_migrations`.

## Current state (important)

This database drifted from the migrator. `db/migrations/0000_init.sql` covers the
original schema, but later tables (notably everything in `db/schema.votes.ts`)
were created outside it. That means:

- a database built from scratch with `db:migrate` is **not** the same as the one
  the running product uses;
- `npm run db:generate` will keep proposing those missing tables;
- do not "fix" this by generating a catch-up migration against production in a
  hurry. Objects that already exist make `CREATE TABLE` fail, and the migrator
  stops at the first failure.

`0001_ops_infra.sql` is deliberately **not generated**: it is hand-written and
every statement is `if not exists`, so it can be applied safely to a database
where the API's runtime safety net (`create table if not exists` in
`server/lib/rateLimitStore.ts`, `server/lib/authLock.ts`,
`server/lib/storage.ts`) already created one of the tables.

## Baseline a pre-migrator database (one time, by someone with DB access)

1. Take a backup / snapshot first.
2. Check which tables exist:
   `select table_name from information_schema.tables where table_schema = 'public' order by 1;`
3. If the schema already matches `db/schema.ts` plus `0001_ops_infra.sql`, stamp
   the baseline instead of re-creating it:

   ```sql
   create table if not exists drizzle.__drizzle_migrations (
     id serial primary key,
     hash text not null,
     created_at bigint
   );
   ```

   then insert the two hashes the migrator would have written (sha256 of the
   file contents, the same values `db:migrate` computes) for `0000_init` and
   `0001_ops_infra`.
4. Run `npm run db:migrate` and confirm it reports no pending work.

Never run any of this against production as part of a code change; it is a
one-off operational task with a backup in hand.
