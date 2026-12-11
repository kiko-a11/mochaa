import { randomUUID } from "node:crypto";
import { groupedHistory, validDate } from "../../../../server/history";
import { apiError, checkAccess, empty, json } from "../../../../server/http";
import { clearHistories, parentHistories } from "../../../../server/ledger";

export async function GET(request: Request) {
  const requestId = randomUUID();
  const denied = await checkAccess(requestId, "parent");
  if (denied) return denied;
  const dates = new URL(request.url).searchParams.getAll("date");
  if (dates.length > 1 || dates.some((date) => !validDate(date))) {
    return apiError(requestId, 400, "INVALID_INPUT");
  }
  try {
    const history = await parentHistories(dates[0]);
    return await checkAccess(requestId, "parent") ?? json(groupedHistory(history));
  } catch {
    return apiError(requestId, 500, "INTERNAL_ERROR");
  }
}

export async function DELETE(request: Request) {
  const requestId = randomUUID();
  const denied = await checkAccess(requestId, "parent");
  if (denied) return denied;
  if (request.headers.get("origin") !== new URL(request.url).origin) {
    return apiError(requestId, 403, "FORBIDDEN");
  }
  try {
    return await clearHistories() ? empty() : apiError(requestId, 409, "BUSY");
  } catch {
    return apiError(requestId, 500, "INTERNAL_ERROR");
  }
}
