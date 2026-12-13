import pg from "pg";
import { databaseUrl } from "@ayzen/nexta-db";
import { createApp } from "./app";

const port = Number(process.env.PORT ?? 8080);

async function assertDatabase(): Promise<void> {
  const client = new pg.Client({ connectionString: databaseUrl() });
  await client.connect();
  const { rows } = await client.query<{ present: boolean }>(
    "select exists (select 1 from information_schema.tables where table_name = 'nexta_people') as present",
  );
  await client.end();
  if (!rows[0]?.present) {
    throw new Error("nexta tables are missing — run `pnpm db:migrate` first");
  }
}

async function main(): Promise<void> {
  try {
    await assertDatabase();
  } catch (error) {
    const message = (error as Error).message;
    if (process.env.NEXTA_ALLOW_NO_DB === "1") {
      console.warn(`[nexta-api] starting without a checked database: ${message}`);
    } else {
      console.error(`[nexta-api] ${message}`);
      process.exit(1);
    }
  }
  const app = createApp();
  app.listen(port, () => {
    console.log(`[nexta-api] listening on http://127.0.0.1:${port}`);
  });
}

main();
