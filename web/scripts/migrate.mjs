import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Pool } from "@neondatabase/serverless";
import { config } from "dotenv";
import { verifiedDevelopmentDatabase } from "./dev-database.mjs";

async function migrate() {
  if (process.argv.length !== 2) throw new Error("unexpected migration arguments");
  config({ path: ".env.local", quiet: true });
  const connectionString = verifiedDevelopmentDatabase();
  const pool = new Pool({ connectionString });

  try {
    const { rows: [state] } = await pool.query(`
      select current_database() as name,
        to_regclass('public.chat_histories') is not null as histories,
        to_regclass('public.chat_requests') is not null as requests,
        to_regclass('mochaa_migrations.__drizzle_migrations') is not null as metadata
    `);
    if (!state || state.name !== process.env.DEV_DATABASE_EXPECTED_NAME) {
      throw new Error("unexpected development database");
    }
    let tracked = false;
    if (state.metadata) {
      const { rows: [result] } = await pool.query(`
        select exists(select 1 from mochaa_migrations.__drizzle_migrations) as applied
      `);
      tracked = result?.applied === true;
    }
    if (state.histories !== state.requests || state.histories !== tracked) {
      throw new Error("legacy or incomplete schema");
    }
  } finally {
    await pool.end();
  }

  const kit = fileURLToPath(new URL("../node_modules/drizzle-kit/bin.cjs", import.meta.url));
  const result = spawnSync(process.execPath, [kit, "migrate"], {
    windowsHide: true,
    env: { ...process.env, MOCHAA_DRIZZLE_MIGRATE: "1" },
    stdio: "ignore",
  });
  if (result.error || result.status !== 0) throw new Error("native migration failed");
}

try {
  await migrate();
  console.log("Development migration check and apply completed.");
} catch {
  console.error("Migration refused or failed. Verify the development target and check for a legacy schema using the migration runbook.");
  process.exitCode = 1;
}
