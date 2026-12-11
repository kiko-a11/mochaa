import { defineConfig } from "drizzle-kit";
import { verifiedDevelopmentDatabase } from "./scripts/dev-database.mjs";

import { verifiedProductionDatabase } from "./scripts/prod-database.mjs";

const production = process.env.MOCHAA_DRIZZLE_PRODUCTION === "1";
const development = process.env.MOCHAA_DRIZZLE_MIGRATE === "1";
if (production && development) throw new Error("Conflicting migration targets");

const credentials = production
  ? { dbCredentials: { url: verifiedProductionDatabase().url } }
  : development
  ? { dbCredentials: { url: verifiedDevelopmentDatabase() } }
  : {};

export default defineConfig({
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  migrations: { schema: "mochaa_migrations", table: "__drizzle_migrations" },
  ...credentials,
});
