-- 002_nexta_notifications.sql — the inbox table PR #87 depends on.
-- routes/nexta.ts inserts into and reads from this table (POST /nexta/approvals
-- notifies the approver, /nexta/notifications is the inbox), but lib/db in
-- ayzen-monolith never defined it, so the PR cannot compile there as-is.

CREATE TABLE IF NOT EXISTS nexta_notifications (
  id serial PRIMARY KEY,
  workspace_id integer NOT NULL,
  person_id integer NOT NULL,
  kind text NOT NULL,
  title text NOT NULL,
  body text,
  href text,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS nexta_notifications_workspace_person_idx ON nexta_notifications (workspace_id, person_id);
CREATE INDEX IF NOT EXISTS nexta_notifications_unread_idx ON nexta_notifications (workspace_id, person_id, read_at);
