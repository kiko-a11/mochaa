import { randomUUID } from "node:crypto";
import { audit } from "../../../server/audit";
import { configuredModel } from "../../../server/claude";
import { performChat } from "../../../server/chat-service";
import { apiError, checkAccess, json, readJson } from "../../../server/http";
import { reserve, saveRejection, settle } from "../../../server/ledger";

export async function POST(request: Request) {
  const requestId = randomUUID();
  const denied = await checkAccess(requestId, "child");
  if (denied) return denied;
  let raw: unknown;
  try {
    raw = await readJson(request);
  } catch {
    return apiError(requestId, 400, "INVALID_INPUT");
  }
  const model = configuredModel();
  if (!model) {
    audit("claude_configuration_error", requestId);
    return apiError(requestId, 500, "INTERNAL_ERROR");
  }
  try {
    const { body, status } = await performChat(requestId, raw, { reserve, saveRejection, settle, model });
    return await checkAccess(requestId, "child") ?? json(body, status);
  } catch {
    return apiError(requestId, 500, "INTERNAL_ERROR");
  }
}
