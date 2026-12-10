import { randomUUID } from "node:crypto";
import { groupedHistory, validDate } from "../../../../server/history";
import { apiError, checkAccess, json } from "../../../../server/http";
import { parentHistories } from "../../../../server/ledger";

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
