// @vitest-environment node
import { expect, test } from "vitest";
import { verifiedDevelopmentDatabase } from "../../scripts/dev-database.mjs";

const dev = {
  NODE_ENV: "test",
  DEV_DATABASE_CONFIRM: "development",
  DEV_DATABASE_EXPECTED_HOST: "ep-scratch-pooler.example.neon.tech",
  DEV_DATABASE_EXPECTED_NAME: "scratch",
  DEV_DATABASE_URL: "postgresql://fixture:fixture@ep-scratch-pooler.example.neon.tech/scratch?sslmode=require",
} as const satisfies NodeJS.ProcessEnv;

test("accepts only an independently identified development target", () => {
  expect(verifiedDevelopmentDatabase(dev)).toBe(dev.DEV_DATABASE_URL);
  expect(() => verifiedDevelopmentDatabase({ ...dev, DEV_DATABASE_EXPECTED_NAME: "different" }))
    .toThrow("separately verified development Neon database");
  expect(() => verifiedDevelopmentDatabase({ ...dev, DEV_DATABASE_EXPECTED_HOST: "different.neon.tech" }))
    .toThrow();
  expect(() => verifiedDevelopmentDatabase({ ...dev, DEV_DATABASE_CONFIRM: "" })).toThrow();
});

test("does not use DATABASE_URL, production config, or known prod endpoint variants", () => {
  expect(() => verifiedDevelopmentDatabase({ NODE_ENV: "test", DATABASE_URL: dev.DEV_DATABASE_URL })).toThrow();
  expect(() => verifiedDevelopmentDatabase({ ...dev, NODE_ENV: "production" })).toThrow();
  expect(() => verifiedDevelopmentDatabase({ ...dev, VERCEL: "1" })).toThrow();
  expect(() => verifiedDevelopmentDatabase({
    ...dev, PROD_DATABASE_URL: "postgresql://fixture:fixture@ep-scratch.example.neon.tech/scratch?sslmode=require",
  })).toThrow();
});

test("rejects TLS downgrade and connection query overrides", () => {
  expect(() => verifiedDevelopmentDatabase({ ...dev, DEV_DATABASE_URL: dev.DEV_DATABASE_URL.replace("require", "disable") }))
    .toThrow();
  expect(() => verifiedDevelopmentDatabase({ ...dev, DEV_DATABASE_URL: dev.DEV_DATABASE_URL + "&host=other.neon.tech" }))
    .toThrow();
});
