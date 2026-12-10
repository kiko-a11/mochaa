import { randomUUID } from "node:crypto";
import { roomHistory } from "../../../../server/history";
import { apiError, checkAccess, json } from "../../../../server/http";
import { latestHistories } from "../../../../server/ledger";

export async function GET() {
  const requestId = randomUUID();
  const denied = await checkAccess(requestId, "child");
  if (denied) return denied;
  try {
    return json(roomHistory(await latestHistories()));
  } catch {
    return apiError(requestId, 500, "INTERNAL_ERROR");
  }
}
