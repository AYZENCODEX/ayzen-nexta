import { db, pool } from './client';
import { assertDemoSeedAllowed, seedAdmin, seedDemo } from './seed';

const demo = process.argv.includes('--demo');
if (demo) {
  assertDemoSeedAllowed(); // production must opt in: one shared password for every demo account
  await seedDemo(db);
  console.log('demo org seeded (see db/seed.ts seedDemo for the demo credentials; dev/test only)');
} else {
  const u = process.env.ADMIN_USERNAME, p = process.env.ADMIN_PASSWORD;
  if (!u || !p) throw new Error('Set ADMIN_USERNAME and ADMIN_PASSWORD');
  await seedAdmin(db, u, p); console.log(`admin "${u}" ready (must change password at first login)`);
}
await pool.end();
