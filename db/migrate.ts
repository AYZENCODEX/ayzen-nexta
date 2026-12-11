import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { db, pool } from './client';

await migrate(db, { migrationsFolder: new URL('./migrations', import.meta.url).pathname });
console.log('migrations applied');
await pool.end();
