import { defineConfig } from "drizzle-kit";
import { verifiedDevelopmentDatabase } from "./scripts/dev-database.mjs";

const credentials = process.env.MOCHAA_DRIZZLE_MIGRATE === "1"
  ? { dbCredentials: { url: verifiedDevelopmentDatabase() } }
  : {};

export default defineConfig({
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  migrations: { schema: "mochaa_migrations", table: "__drizzle_migrations" },
  ...credentials,
});
