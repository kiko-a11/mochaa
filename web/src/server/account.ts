import { scrypt, timingSafeEqual } from "node:crypto";
import type { Role } from "../shared/api-contract";

export const childSessionSeconds = 60 * 60 * 24 * 30;
const parentSessionSeconds = 60 * 60;
const credentialFormat = /^scrypt([:$])((?:[0-9a-f]{2}){16,64})\1([0-9a-f]{128})$/;
const dummySalt = Buffer.alloc(16);
const dummyHash = Buffer.alloc(64);

export function isRole(value: unknown): value is Role {
  return value === "child" || value === "parent";
}

export function expiryFor(role: Role, now = Date.now()): number {
  return now + (role === "child" ? childSessionSeconds : parentSessionSeconds) * 1000;
}

export function hasActiveRole(role: unknown, expiry: unknown, now = Date.now()): role is Role {
  return isRole(role) && typeof expiry === "number" && Number.isFinite(expiry) && expiry > now;
}

async function matches(password: string, encoded: string | undefined) {
  const configured = encoded?.match(credentialFormat);
  const salt = configured ? Buffer.from(configured[2], "hex") : dummySalt;
  const hash = configured ? Buffer.from(configured[3], "hex") : dummyHash;
  const derived = await new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 64, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
  const matched = timingSafeEqual(derived, hash);
  return configured !== undefined && matched;
}

export async function authenticateFamily(credentials: Partial<Record<"role" | "password", unknown>>) {
  // Production requires the shared WAF limit to be installed before enabling credentials.
  if (process.env.NODE_ENV === "production" && process.env.AUTH_RATE_LIMIT_CONFIGURED !== "true") {
    return null;
  }
  const { role, password } = credentials;
  if (!isRole(role) || typeof password !== "string" || password.length < 12 || password.length > 256) {
    return null;
  }
  const [child, parent] = await Promise.all([
    matches(password, process.env.CHILD_PASSWORD_HASH),
    matches(password, process.env.PARENT_PASSWORD_HASH),
  ]);
  if (role === "child" ? child && !parent : parent && !child) return { id: role, role };
  return null;
}
