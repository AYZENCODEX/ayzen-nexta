// compile-only: proves node-postgres db AND pglite db are both accepted as DB
import type { DB } from '../db/types';
import type { db as prodDb } from '../db/client';
import type { PgliteDatabase } from 'drizzle-orm/pglite';
export const a = (x: typeof prodDb): DB => x;
export const b = (x: PgliteDatabase): DB => x;
