import { eq } from "drizzle-orm";
import { db, nextaAccountsTable } from "@ayzen/nexta-db";
import type { AccountLookup } from "./identity";

/**
 * Default account store: Nexta's own nexta_accounts table (migration 003).
 * Rows are written by the seed script or by whatever provisions logins. An
 * embedder that already has accounts should call configureIdentity() instead.
 */
export const postgresAccountLookup: AccountLookup = async (userId) => {
  const [row] = await db
    .select({
      id: nextaAccountsTable.id,
      email: nextaAccountsTable.email,
      ayzenEmail: nextaAccountsTable.ayzenEmail,
      username: nextaAccountsTable.username,
      displayName: nextaAccountsTable.displayName,
    })
    .from(nextaAccountsTable)
    .where(eq(nextaAccountsTable.id, userId))
    .limit(1);
  return row ?? null;
};

/**
 * Reference adapter for the monolith. Drop this in place of the default when
 * Nexta runs inside ayzen-monolith again:
 *
 *   configureIdentity(async (userId) => {
 *     const [row] = await monolithDb.select({ ... }).from(usersTable).where(eq(usersTable.id, userId));
 *     return row ?? null;
 *   });
 *
 * No route in this repo imports a users table, so nothing else has to change.
 */
