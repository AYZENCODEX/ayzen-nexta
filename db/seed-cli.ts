import { db, pool } from './client';
import { seedAdmin, seedDemo } from './seed';

const demo = process.argv.includes('--demo');
if (demo) { await seedDemo(db); console.log('demo org seeded (password Nexta@123 for all)'); }
else {
  const u = process.env.ADMIN_USERNAME, p = process.env.ADMIN_PASSWORD;
  if (!u || !p) throw new Error('Set ADMIN_USERNAME and ADMIN_PASSWORD');
  await seedAdmin(db, u, p); console.log(`admin "${u}" ready (must change password at first login)`);
}
await pool.end();
