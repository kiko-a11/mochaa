// @vitest-environment node
import { scryptSync } from "node:crypto";
import { afterEach, expect, test, vi } from "vitest";
import { authenticateFamily, expiryFor, hasActiveRole } from "./account";

const child = "child-example-only";
const parent = "parent-example-only";
function hash(password: string, seed: number, separator = ":") {
  const salt = Buffer.alloc(16, seed);
  return ["scrypt", salt.toString("hex"), scryptSync(password, salt, 64).toString("hex")].join(separator);
}

afterEach(() => { vi.unstubAllEnvs(); });

test("credentials are bound to a role and production requires the distributed rule", async () => {
  vi.stubEnv("CHILD_PASSWORD_HASH", hash(child, 1));
  vi.stubEnv("PARENT_PASSWORD_HASH", hash(parent, 2, "$"));
  vi.stubEnv("NODE_ENV", "production");
  await expect(authenticateFamily({ role: "child", password: child })).resolves.toBeNull();
  vi.stubEnv("AUTH_RATE_LIMIT_CONFIGURED", "true");
  await expect(authenticateFamily({ role: "child", password: child })).resolves.toEqual({ id: "child", role: "child" });
  await expect(authenticateFamily({ role: "parent", password: child })).resolves.toBeNull();
  await expect(authenticateFamily({ role: "parent", password: parent })).resolves.toEqual({ id: "parent", role: "parent" });
});

test("rejects the same passphrase encoded with distinct salts", async () => {
  vi.stubEnv("CHILD_PASSWORD_HASH", hash(child, 1));
  vi.stubEnv("PARENT_PASSWORD_HASH", hash(child, 2));
  await expect(authenticateFamily({ role: "child", password: child })).resolves.toBeNull();
  await expect(authenticateFamily({ role: "parent", password: child })).resolves.toBeNull();
});

test("the parent has a shorter non-sliding expiry and invalid roles are rejected", () => {
  expect(expiryFor("parent", 0)).toBeLessThan(expiryFor("child", 0));
  expect(hasActiveRole("parent", 9, 8)).toBe(true);
  expect(hasActiveRole("parent", 9, 9)).toBe(false);
  expect(hasActiveRole("guest", 9, 8)).toBe(false);
});
