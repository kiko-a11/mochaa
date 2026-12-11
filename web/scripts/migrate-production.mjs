import { spawnSync } from "node:child_process";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { Pool } from "@neondatabase/serverless";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { verifiedProductionDatabase } from "./prod-database.mjs";

const webRoot = fileURLToPath(new URL("../", import.meta.url));
const migrationsFolder = fileURLToPath(new URL("../drizzle", import.meta.url));
const expectedConstraints = [
  "chat_histories:chat_histories_pkey:p",
  "chat_histories:chat_histories_payload:c",
  "chat_requests:chat_requests_pkey:p",
  "chat_requests:chat_requests_amounts_nonnegative:c",
  "chat_requests:chat_requests_confirmed_actual:c",
  "chat_requests:chat_requests_expiry:c",
  "chat_requests:chat_requests_rejected_zero:c",
  "chat_requests:chat_requests_year_month_format:c",
];

async function inspect(pool, name, expected) {
  const { rows: [state] } = await pool.query(`
    select current_database() as name,
      to_regclass('public.chat_histories') is not null as histories,
      to_regclass('public.chat_requests') is not null as requests,
      to_regclass('mochaa_migrations.__drizzle_migrations') is not null as metadata
  `);
  if (state?.name !== name) throw new Error("Database name verification failed.");
  const applied = state.metadata
    ? (await pool.query(`select hash, created_at::text as stamp
        from mochaa_migrations.__drizzle_migrations order by created_at, id`)).rows
    : [];
  if (applied.length > expected.length || applied.some(({ hash, stamp }, index) =>
    expected[index].hash !== hash || String(expected[index].folderMillis) !== stamp)) {
    throw new Error("Migration history differs from the reviewed files.");
  }
  const hasInitial = applied.length > 0;
  if (state.histories !== hasInitial || state.requests !== hasInitial) {
    throw new Error("Legacy or partial application schema. Review it before proceeding.");
  }
  if (hasInitial) {
    const { rows } = await pool.query(`
      select t.relname || ':' || c.conname || ':' || c.contype::text as label
      from pg_constraint c join pg_class t on t.oid = c.conrelid
      join pg_namespace n on n.oid = t.relnamespace
      where n.nspname = 'public' and t.relname in ('chat_requests', 'chat_histories')
        and t.relkind in ('r', 'p') and c.convalidated
    `);
    const found = new Set(rows.map(({ label }) => label));
    if (expectedConstraints.some(label => !found.has(label))) {
      throw new Error("A required validated table constraint is missing.");
    }
    console.log("Verified both application tables and their required primary keys and check constraints.");
  } else {
    console.log("No application tables or applied migrations found.");
  }
  console.log(`Drizzle migrations applied: ${applied.length}/${expected.length}.`);
  return applied.length;
}

async function main() {
  const [mode, ...extra] = process.argv.slice(2);
  if (extra.length || !["check", "apply"].includes(mode)) throw new Error("Invalid command.");
  if (mode === "apply" && (!process.stdin.isTTY || !process.stdout.isTTY)) {
    throw new Error("An interactive terminal is required for approval.");
  }
  const { url, host, name } = verifiedProductionDatabase();
  const expected = readMigrationFiles({ migrationsFolder });
  if (!expected.length) throw new Error("No reviewed migration files found.");
  const pool = new Pool({ connectionString: url, connectionTimeoutMillis: 10000 });
  try {
    console.log(`Production target: ${host}/${name}`);
    if ((await inspect(pool, name, expected)) === expected.length || mode === "check") return;

    const terminal = createInterface({ input: process.stdin, output: process.stdout });
    try {
      const approval = await terminal.question("Type APPLY PRODUCTION to apply pending migrations: ");
      if (approval !== "APPLY PRODUCTION") throw new Error("Production apply was not approved.");
    } finally {
      terminal.close();
    }

    const kit = fileURLToPath(new URL("../node_modules/drizzle-kit/bin.cjs", import.meta.url));
    const child = spawnSync(process.execPath, [kit, "migrate"], {
      cwd: webRoot,
      env: { ...process.env, MOCHAA_DRIZZLE_MIGRATE: "", MOCHAA_DRIZZLE_PRODUCTION: "1" },
      stdio: "ignore",
      windowsHide: true,
    });
    if (child.error || child.status !== 0) throw new Error("Drizzle Kit migration failed.");
    if ((await inspect(pool, name, expected)) !== expected.length) {
      throw new Error("Post-migration verification did not confirm all migrations.");
    }
  } finally {
    await pool.end();
  }
}

try {
  await main();
} catch {
  console.error("Production migration check refused or failed. Verify target, approval, migration history and schema using the runbook.");
  process.exitCode = 1;
}
