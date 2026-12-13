import { pgTable, serial, text, integer, timestamp, index } from "drizzle-orm/pg-core";

/**
 * Nexta inbox rows.
 *
 * This table is the one piece the monolith extraction had to add: PR #87's route
 * file imports `nextaNotificationsTable` from @workspace/db, but no such export
 * (and no `nexta_notifications` table) exists in ayzen-monolith's lib/db on
 * either main or the PR branch. Without it the route file cannot compile, so the
 * standalone repo ships the definition and its migration (002) itself.
 *
 * Columns are exactly the ones routes/nexta.ts reads and writes: workspaceId,
 * personId, kind, title, body, href, readAt, createdAt.
 */
export const nextaNotificationsTable = pgTable("nexta_notifications", {
  id: serial("id").primaryKey(),
  workspaceId: integer("workspace_id").notNull(),
  personId: integer("person_id").notNull(),
  kind: text("kind").notNull(),
  title: text("title").notNull(),
  body: text("body"),
  href: text("href"),
  readAt: timestamp("read_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [
  index("nexta_notifications_workspace_person_idx").on(t.workspaceId, t.personId),
  index("nexta_notifications_unread_idx").on(t.workspaceId, t.personId, t.readAt),
]);

/** Row type for callers that only need the read shape. */
export type NotificationRow = typeof nextaNotificationsTable.$inferSelect;
