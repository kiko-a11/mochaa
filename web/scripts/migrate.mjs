import { readFile } from "node:fs/promises";
import { Pool } from "@neondatabase/serverless";
import { config } from "dotenv";

async function migrate() {
  const [file, ...extra] = process.argv.slice(2);
  if (!file || !/^\d{4}_[a-z0-9_]+\.sql$/.test(file) || extra.length > 0) {
    throw new Error("Pass one generated migration filename");
  }

  const migration = await readFile(new URL(`../drizzle/${file}`, import.meta.url), "utf8");
  config({ path: ".env.local", quiet: true });
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL is required");
  }

  const pool = new Pool({ connectionString });
  try {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      for (const statement of migration.split("--> statement-breakpoint")) {
        if (statement.trim()) await client.query(statement);
      }
      await client.query("COMMIT");
    } catch (error) {
      // Release of a failed transaction must discard this connection.
      client.release(true);
      throw error;
    }
    client.release();
  } finally {
    await pool.end();
  }
}

try {
  await migrate();
  console.log("Migration applied.");
} catch {
  console.error("Migration failed. Check the filename, database configuration, and target schema.");
  process.exitCode = 1;
}
