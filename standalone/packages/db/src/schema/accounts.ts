import { pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";

/**
 * Nexta's own login directory — the standalone replacement for the monolith's
 * `users` table. It is deliberately tiny: Nexta only ever needs a name and an
 * email to name a founder and to match an HR invite. Passwords and sessions are
 * not Nexta's business (the auth adapter verifies a signed session and hands the
 * route a userId).
 */
export const nextaAccountsTable = pgTable("nexta_accounts", {
  id: serial("id").primaryKey(),
  username: text("username"),
  displayName: text("display_name"),
  email: text("email"),
  ayzenEmail: text("ayzen_email"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});
