import { randomUUID, timingSafeEqual } from "node:crypto";
import { apiError, empty } from "../../../../server/http";
import { cleanup } from "../../../../server/ledger";

function authorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  const value = request.headers.get("authorization");
  if (!secret || secret.length < 16 || !value) return false;
  const actual = Buffer.from(value);
  const expected = Buffer.from(`Bearer ${secret}`);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export async function GET(request: Request) {
  const requestId = randomUUID();
  if (!authorized(request)) return apiError(requestId, 401, "UNAUTHENTICATED");
  return await cleanup() ? empty() : apiError(requestId, 500, "INTERNAL_ERROR");
}
