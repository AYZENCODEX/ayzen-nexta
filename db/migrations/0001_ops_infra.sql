-- 0001_ops_infra.sql — operational tables the API needs in every environment.
--
-- Hand-written rather than generated for two reasons: every statement is
-- `if not exists`, so it is safe on a database where the API's runtime safety
-- net has already created one of these tables, and it contains nothing but the
-- tables this migration is responsible for (a generated file would have pulled
-- in unrelated drift: schema.votes.ts was never migrated).
--
-- Each statement is separated by drizzle's statement-breakpoint marker: the
-- migrator runs one chunk per query, and pglite/Postgres reject several commands
-- inside a single prepared statement.

create table if not exists rate_limit_hits (
  key text primary key,
  count integer not null default 0,
  reset_at timestamptz not null
);
--> statement-breakpoint
-- Sweep target: expired windows are deleted, so this keeps that cheap.
create index if not exists rate_limit_hits_reset_idx on rate_limit_hits (reset_at);
--> statement-breakpoint
-- Failed-login lockout, shared by every instance (five wrong passwords mean
-- five, not five per process).
create table if not exists auth_locks (
  key text primary key,
  fails integer not null default 0,
  locked_until timestamptz,
  updated_at timestamptz not null default now()
);
--> statement-breakpoint
create index if not exists auth_locks_locked_until_idx on auth_locks (locked_until);
--> statement-breakpoint
-- Uploaded bytes for deployments without object storage: a redeploy wipes the
-- container disk, so "durable" has to mean somewhere the filesystem is not.
-- Files are capped at 5 MB by the upload route, so a row stays small.
create table if not exists upload_blobs (
  key text primary key,
  data bytea not null,
  size integer not null,
  created_at timestamptz not null default now()
);
