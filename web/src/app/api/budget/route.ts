import { randomUUID } from "node:crypto";
import { apiError, checkAccess, json } from "../../../server/http";
import { budgetState } from "../../../server/ledger";

export async function GET() {
  const requestId = randomUUID();
  const denied = await checkAccess(requestId, "child");
  if (denied) return denied;
  try {
    return json(await budgetState());
  } catch {
    return apiError(requestId, 503, "BUDGET_UNAVAILABLE");
  }
}
