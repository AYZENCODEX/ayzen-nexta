/**
 * Identity seam.
 *
 * In ayzen-monolith, routes/nexta.ts read the `users` table straight out of
 * @workspace/db (username, displayName, email, ayzenEmail) for two things only:
 * naming the founder's person row, and matching an HR invite by email. That is
 * the whole coupling. The standalone keeps the same shape behind one function,
 * with a default implementation over Nexta's own `nexta_accounts` table, so an
 * embedder (the monolith, or any other host) can point it at its real account
 * store with a single configureIdentity() call and touch no route code.
 */

export type Account = {
  id: number;
  email?: string | null;
  ayzenEmail?: string | null;
  username?: string | null;
  displayName?: string | null;
};

export type AccountLookup = (userId: number) => Promise<Account | null>;

let lookup: AccountLookup | null = null;

/** Replace the account store. Call once, before the first request. */
export function configureIdentity(next: AccountLookup): void {
  lookup = next;
}

export async function lookupAccount(userId: number): Promise<Account | null> {
  if (!lookup) {
    const { postgresAccountLookup } = await import("./identity.pg");
    lookup = postgresAccountLookup;
  }
  return lookup(userId);
}
