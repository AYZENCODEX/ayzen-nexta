-- 003_nexta_accounts.sql — Nexta's login directory.
-- Replaces the monolith `users` table that PR #87's route read for two fields
-- (display name, email on an invite). One row per login; identity is the id.

CREATE TABLE IF NOT EXISTS nexta_accounts (
  id serial PRIMARY KEY,
  username text,
  display_name text,
  email text,
  ayzen_email text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS nexta_accounts_email_idx ON nexta_accounts (lower(email));
CREATE INDEX IF NOT EXISTS nexta_accounts_ayzen_email_idx ON nexta_accounts (lower(ayzen_email));
