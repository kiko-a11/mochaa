import { randomUUID } from "node:crypto";
import { clientLog } from "../../../server/client-log";
import { apiError, checkAccess, empty, readJson } from "../../../server/http";

export async function POST(request: Request) {
  const requestId = randomUUID();
  const denied = await checkAccess(requestId);
  if (denied) return denied;
  let entry;
  try {
    entry = clientLog(await readJson(request));
  } catch {
    return apiError(requestId, 400, "INVALID_INPUT");
  }
  if (!entry) return apiError(requestId, 400, "INVALID_INPUT");
  console.info(JSON.stringify(entry));
  return empty();
}
