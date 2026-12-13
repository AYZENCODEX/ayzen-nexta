/**
 * Minimal forward-only migration runner.
 *
 * Applies every packages/db/migrations/*.sql file in filename order inside one
 * transaction, records it in nexta_schema_migrations, and skips files already
 * applied. The monolith uses its own drizzle-kit/journal pipeline; the standalone
 * does not need that machinery for ten tables.
 */
import { readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { buildPoolConfig, databaseUrl } from "../src/index";

const here = dirname(fileURLToPath(import.meta.url));
const migrationsDir = join(here, "..", "migrations");

async function main(): Promise<void> {
  const target = databaseUrl();
  const client = new pg.Client(buildPoolConfig(target));
  await client.connect();
  console.log(`migrating ${new URL(target).host}${new URL(target).pathname}`);

  await client.query(`
    CREATE TABLE IF NOT EXISTS nexta_schema_migrations (
      name text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  const done = new Set(
    (await client.query<{ name: string }>("SELECT name FROM nexta_schema_migrations")).rows.map((r) => r.name),
  );

  const files = (await readdir(migrationsDir)).filter((f) => f.endsWith(".sql")).sort();
  let applied = 0;
  for (const file of files) {
    if (done.has(file)) {
      console.log(`  = ${file} (already applied)`);
      continue;
    }
    const sql = await readFile(join(migrationsDir, file), "utf8");
    await client.query("BEGIN");
    try {
      await client.query(sql);
      await client.query("INSERT INTO nexta_schema_migrations (name) VALUES ($1)", [file]);
      await client.query("COMMIT");
      applied += 1;
      console.log(`  + ${file}`);
    } catch (error) {
      await client.query("ROLLBACK");
      throw new Error(`${file} failed: ${(error as Error).message}`);
    }
  }
  console.log(applied === 0 ? "schema up to date" : `applied ${applied} migration(s)`);
  await client.end();
}

main().catch((error) => {
  console.error((error as Error).message);
  process.exit(1);
});
