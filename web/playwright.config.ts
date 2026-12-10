import { randomBytes, scryptSync } from "node:crypto";
import { defineConfig, devices } from "@playwright/test";
import { browserPasswords } from "./e2e/credentials";
import { verifiedDevelopmentDatabase } from "./scripts/dev-database.mjs";

const url = "http://127.0.0.1:3100";
const neon = process.env.RUN_BROWSER_NEON_E2E === "1";
const databaseUrl = neon ? verifiedDevelopmentDatabase() : "";

function fixtureHash(password: string) {
  const salt = randomBytes(16);
  return `scrypt:${salt.toString("hex")}:${scryptSync(password, salt, 64).toString("hex")}`;
}

export default defineConfig({
  testDir: "./e2e",
  testMatch: neon ? "neon.spec.ts" : "home.spec.ts",
  use: { baseURL: url, ...devices["Desktop Chrome"] },
  webServer: {
    command: "npm run dev -- --hostname 127.0.0.1 --port 3100",
    url,
    timeout: 90_000,
    reuseExistingServer: false,
    env: {
      AUTH_URL: url,
      AUTH_SECRET: randomBytes(32).toString("hex"),
      CHILD_PASSWORD_HASH: fixtureHash(browserPasswords.child),
      PARENT_PASSWORD_HASH: fixtureHash(browserPasswords.parent),
      DATABASE_URL: databaseUrl,
      MONTHLY_API_BUDGET_USD: "3.00",
      API_RESERVATION_USD: "0.21536",
      ANTHROPIC_API_KEY: "",
    },
  },
});
