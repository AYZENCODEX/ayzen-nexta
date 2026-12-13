-- 001_nexta_core.sql — Nexta's own tables.
-- Extracted from ayzen-monolith migrations/148_nexta_module.sql (module #10).
-- Column-for-column identical to packages/db/src/schema/nexta.ts. Nothing here
-- references another module's table: a person's login is an integer handed over
-- by the auth adapter, never a foreign key into a monolith `users` table.

CREATE TABLE IF NOT EXISTS nexta_workspaces (
  id serial PRIMARY KEY,
  name text NOT NULL,
  owner_user_id integer NOT NULL,
  status text NOT NULL DEFAULT 'active',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS nexta_workspaces_owner_idx ON nexta_workspaces (owner_user_id);

CREATE TABLE IF NOT EXISTS nexta_people (
  id serial PRIMARY KEY,
  workspace_id integer NOT NULL,
  user_id integer,
  name text NOT NULL,
  email text,
  phone text,
  role text NOT NULL DEFAULT 'intern',
  pool text,
  manager_id integer,
  status text NOT NULL DEFAULT 'active',
  joined_day text,
  offboarded_day text,
  telegram_handle text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS nexta_people_workspace_idx ON nexta_people (workspace_id);
CREATE INDEX IF NOT EXISTS nexta_people_manager_idx ON nexta_people (workspace_id, manager_id);

CREATE TABLE IF NOT EXISTS nexta_leads (
  id serial PRIMARY KEY,
  workspace_id integer NOT NULL,
  owner_id integer NOT NULL,
  name text NOT NULL,
  company text,
  phone text,
  source text NOT NULL DEFAULT 'manual',
  status text NOT NULL DEFAULT 'new',
  plan text,
  value_bdt integer,
  day text NOT NULL,
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS nexta_leads_workspace_day_idx ON nexta_leads (workspace_id, day);
CREATE INDEX IF NOT EXISTS nexta_leads_owner_idx ON nexta_leads (workspace_id, owner_id);

CREATE TABLE IF NOT EXISTS nexta_tasks (
  id serial PRIMARY KEY,
  workspace_id integer NOT NULL,
  kind text NOT NULL DEFAULT 'custom',
  title text NOT NULL,
  brief text,
  assignee_id integer,
  reviewer_id integer,
  target integer NOT NULL DEFAULT 1,
  done integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'open',
  due_day text,
  evidence text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS nexta_tasks_workspace_status_idx ON nexta_tasks (workspace_id, status);
CREATE INDEX IF NOT EXISTS nexta_tasks_assignee_idx ON nexta_tasks (workspace_id, assignee_id);

CREATE TABLE IF NOT EXISTS nexta_pow_logs (
  id serial PRIMARY KEY,
  workspace_id integer NOT NULL,
  person_id integer NOT NULL,
  kind text NOT NULL,
  day text NOT NULL,
  units integer NOT NULL DEFAULT 1,
  note text,
  link text,
  status text NOT NULL DEFAULT 'logged',
  reviewer_id integer,
  review_note text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS nexta_pow_workspace_day_idx ON nexta_pow_logs (workspace_id, day);
CREATE INDEX IF NOT EXISTS nexta_pow_person_idx ON nexta_pow_logs (workspace_id, person_id);

CREATE TABLE IF NOT EXISTS nexta_approvals (
  id serial PRIMARY KEY,
  workspace_id integer NOT NULL,
  kind text NOT NULL,
  title text NOT NULL,
  summary text,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  requester_id integer NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  current_step integer NOT NULL DEFAULT 1,
  events jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS nexta_approvals_workspace_status_idx ON nexta_approvals (workspace_id, status);

CREATE TABLE IF NOT EXISTS nexta_salary_rules (
  id serial PRIMARY KEY,
  workspace_id integer NOT NULL,
  role text NOT NULL,
  month text NOT NULL,
  target_points integer NOT NULL DEFAULT 36,
  point_value integer NOT NULL DEFAULT 100,
  base_amount integer NOT NULL DEFAULT 4000,
  pool_budget_bdt integer,
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS nexta_salary_rules_unique_idx ON nexta_salary_rules (workspace_id, role, month);

CREATE TABLE IF NOT EXISTS nexta_settings (
  workspace_id integer PRIMARY KEY,
  default_target_points integer NOT NULL DEFAULT 36,
  daily_msg_target integer NOT NULL DEFAULT 30,
  max_interns_per_manager integer NOT NULL DEFAULT 5,
  timezone text NOT NULL DEFAULT 'Asia/Dhaka',
  pow_review_required boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);
