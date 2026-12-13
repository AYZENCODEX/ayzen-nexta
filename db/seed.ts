// db/seed.ts — seedAdmin() for production first run, seedDemo() for dev/tests (fake org + fake leads).
import { eq } from 'drizzle-orm';
import { users, teams, profiles, leads, leadBatches } from './schema';
import type { DB } from './types';
import { hashPassword } from '../server/lib/password';
import type { Role, Pool } from '../shared/roles';

export async function seedAdmin(db: DB, username: string, password: string) {
  const existing = await db.select({ id: users.id }).from(users).where(eq(users.username, username.toLowerCase()));
  if (existing.length) return existing[0]!.id;
  const [u] = await db.insert(users).values({
    username: username.toLowerCase(), passwordHash: await hashPassword(password), role: 'ceo', mustChangePassword: true,
  }).returning({ id: users.id });
  return u!.id;
}

/**
 * Demo-seed guard. Every demo account shares one published password, so the demo org must never land in a
 * production database by accident: production has to opt in explicitly with SEED_DEMO_ALLOW=1.
 */
export function assertDemoSeedAllowed(env: NodeJS.ProcessEnv = process.env): void {
  if (env.NODE_ENV === 'production' && env.SEED_DEMO_ALLOW !== '1') {
    throw new Error(
      'Refusing to seed the demo org in production: it creates ceo/president/hr/manager accounts that all share one password. ' +
        'Use ADMIN_USERNAME + ADMIN_PASSWORD, or set SEED_DEMO_ALLOW=1 on a throwaway environment.',
    );
  }
}

/** Demo org: ceo > president > co_president > hr > 2 managers > 3 interns each, + cfo/cmo/cro/cm/cto. Password for all: Nexta@123 */
export async function seedDemo(db: DB) {
  const passwordHash = await hashPassword('Nexta@123'); // hash once, reuse (argon2 is slow on purpose)
  const [m1, m2] = await db.insert(teams).values([{ name: 'M1', kind: 'sales' }, { name: 'M2', kind: 'sales' }]).returning();
  const mk = async (username: string, role: Role, reportsToId: string | null, extra: { pool?: Pool; teamId?: string } = {}) => {
    const [u] = await db.insert(users).values({ username, role, passwordHash, reportsToId, mustChangePassword: false, ...extra }).returning();
    await db.insert(profiles).values({ userId: u!.id, fullName: username });
    return u!;
  };
  const ceo = await mk('ceo', 'ceo', null);
  const president = await mk('president', 'president', ceo.id);
  const coPres = await mk('copresident', 'co_president', president.id);
  const hr = await mk('hr1', 'hr', coPres.id);
  const cfo = await mk('cfo', 'cfo', ceo.id);
  await mk('cmo', 'cmo', ceo.id); await mk('cro', 'cro', ceo.id); await mk('cto', 'cto', ceo.id);
  const cm = await mk('cm1', 'cm', coPres.id);
  const mgr1 = await mk('manager1', 'manager', hr.id, { pool: 'marketing', teamId: m1!.id });
  const mgr2 = await mk('manager2', 'manager', hr.id, { pool: 'marketing', teamId: m2!.id });
  const interns: Awaited<ReturnType<typeof mk>>[] = [];
  for (const [mgr, team, prefix] of [[mgr1, m1!, 'a'], [mgr2, m2!, 'b']] as const)
    for (let i = 1; i <= 3; i++) interns.push(await mk(`intern_${prefix}${i}`, 'intern', mgr.id, { pool: 'marketing', teamId: team.id }));

  const [batch] = await db.insert(leadBatches).values({ name: 'demo-batch', source: 'demo-group', addedBy: mgr1.id, total: 100, added: 100 }).returning();
  await db.insert(leads).values(Array.from({ length: 100 }, (_, i) => ({
    phone: `+88017000${String(i).padStart(5, '0')}`, username: `demo_user_${String(i).padStart(3, '0')}`,
    source: 'demo-group', batchId: batch!.id, addedBy: mgr1.id,
  })));
  return { ceo, president, coPres, hr, cfo, cm, mgr1, mgr2, interns, batchId: batch!.id };
}
