import { expect, test } from "vitest";
import { verifiedProductionDatabase } from "../../scripts/prod-database.mjs";

const sample = {
  NODE_ENV: "test",
  PROD_DATABASE_URL: "postgresql://test@ep-prod.example.neon.tech/mochaa?sslmode=require",
  PROD_DATABASE_EXPECTED_HOST: "ep-prod.example.neon.tech",
  PROD_DATABASE_EXPECTED_NAME: "mochaa",
  DEV_DATABASE_URL: "postgresql://test@ep-dev.example.neon.tech/mochaa?sslmode=require",
} as const;

test("requires the independently confirmed production identity and a development reference", () => {
  expect(verifiedProductionDatabase(sample).name).toBe("mochaa");
  expect(() => verifiedProductionDatabase({ ...sample, PROD_DATABASE_EXPECTED_NAME: "wrong" })).toThrow();
  expect(() => verifiedProductionDatabase({ ...sample, PROD_DATABASE_EXPECTED_HOST: "ep-other.example.neon.tech" })).toThrow();
  expect(() => verifiedProductionDatabase({ ...sample, DEV_DATABASE_URL: undefined })).toThrow();
});

test("rejects shared endpoints even with pooling aliases or a different database", () => {
  expect(() => verifiedProductionDatabase({ ...sample,
    DEV_DATABASE_URL: "postgresql://test@ep-prod-pooler.example.neon.tech/other?sslmode=require",
  })).toThrow();
});

test("rejects unsafe options and remote execution", () => {
  expect(() => verifiedProductionDatabase({ ...sample, PROD_DATABASE_URL: sample.PROD_DATABASE_URL + "&host=other" })).toThrow();
  expect(() => verifiedProductionDatabase({ ...sample, PROD_DATABASE_URL: sample.PROD_DATABASE_URL.replace("require", "disable") })).toThrow();
  expect(() => verifiedProductionDatabase({ ...sample, VERCEL: "1" })).toThrow();
  expect(() => verifiedProductionDatabase({ ...sample, CI: "true" })).toThrow();
});
