import { validChatMessage, type ApiError, type ChatResponse, type ConversationTurn } from "../shared/api-contract";
import { audit } from "./audit";
import type { Model } from "./claude";
import type { Admission, Settlement, StoredHistory } from "./ledger";
import { record, repairMemories, validateUpdates } from "./memory";
import { detectUnsafeText, isSafetyConcern, rejectionReply } from "./safety-filter";

interface Dependencies {
  reserve(requestId: string): Promise<Admission>;
  settle(requestId: string, actual: bigint | null, history: StoredHistory): Promise<Settlement>;
  saveRejection(history: StoredHistory): Promise<void>;
  model: Model;
}

function isHistoryEntry(value: unknown): value is ConversationTurn {
  return record(value) && validChatMessage(value.userMessage)
    && typeof value.assistantReply === "string" && !!value.assistantReply.trim()
    && value.assistantReply.length <= 2000;
}

function mask(text: string, stage: "input" | "output"): string | null {
  const clauses = text.split(/(?<=[。！？!?\n])/u);
  const rejected = clauses.map((clause) => !!detectUnsafeText(clause, stage));
  if (!rejected.some(Boolean) || !clauses.some((clause, index) => !rejected[index] && clause.trim())) return null;
  const candidate = clauses.map((clause, index) => rejected[index] ? "[伏せ字]" : clause).join("");
  return detectUnsafeText(candidate, stage) ? null : candidate;
}

type Result = { status: number; body: ApiError | ChatResponse };

export async function performChat(requestId: string, raw: unknown, deps: Dependencies): Promise<Result> {
  if (!record(raw) || !validChatMessage(raw.message) || !Array.isArray(raw.history)
    || raw.history.length > 5 || !(raw.history as unknown[]).every(isHistoryEntry)) {
    return { status: 400, body: { requestId, code: "INVALID_INPUT" } };
  }

  const { message } = raw;
  const inputReason = detectUnsafeText(message, "input");
  const { memories, repaired } = repairMemories(raw.memories);
  const memoryRepair = repaired ? memories : undefined;
  if (repaired) audit("memory_repaired", requestId);
  if (inputReason) {
    await deps.saveRejection({
      requestId, status: "safety_rejected", rejectionReason: inputReason,
      userMessage: mask(message, "input"), assistantReply: null,
    });
    const safeReply = isSafetyConcern(message) ? rejectionReply("danger", "input") : rejectionReply(inputReason, "input");
    return { status: 422, body: { requestId, code: "SAFETY_REJECTED", reply: safeReply, memoryRepair } };
  }

  const history = (raw.history as ConversationTurn[])
    .filter((turn) => !detectUnsafeText(turn.userMessage, "input") && !detectUnsafeText(turn.assistantReply, "output"))
    .map(({ userMessage, assistantReply }) => ({ userMessage, assistantReply }));

  let admission: Admission;
  try {
    admission = await deps.reserve(requestId);
  } catch {
    return { status: 503, body: { requestId, code: "BUDGET_UNAVAILABLE" } };
  }
  if (admission.kind === "busy") return { status: 409, body: { requestId, code: "BUSY" } };
  if (admission.kind === "blocked") {
    return { status: 429, body: { requestId, code: "BUDGET_EXHAUSTED", budget: admission.budget } };
  }

  const result = await deps.model({ message, history, memories })
    .catch(() => ({ kind: "error" as const, actual: null }));
  const outputReason = result.kind === "reply" ? detectUnsafeText(result.reply, "output") : undefined;
  const rejected = result.kind === "refused" || !!outputReason;
  const safeReply = result.kind === "reply" && !outputReason ? result.reply : null;
  const saved: StoredHistory = rejected ? {
    requestId, status: "safety_rejected", rejectionReason: outputReason ?? "model_refused",
    userMessage: null,
    assistantReply: result.kind === "reply" ? mask(result.reply, "output") : null,
  } : {
    requestId, status: safeReply === null ? "failed" : "success", userMessage: message, assistantReply: safeReply,
  };

  const settlement = await deps.settle(requestId, result.actual, saved);
  if (settlement.kind === "expired") return { status: 409, body: { requestId, code: "LEASE_EXPIRED" } };
  if (settlement.kind === "unavailable" && !settlement.leaseConfirmed) {
    return { status: 503, body: { requestId, code: "BUDGET_UNAVAILABLE" } };
  }
  const budget = settlement.kind === "complete" ? settlement.budget
    : { ...admission.budget, temporarilyUnavailable: true };

  if (rejected) {
    const reply = outputReason ? rejectionReply(outputReason, "output") : rejectionReply("inappropriate", "output");
    return { status: 422, body: { requestId, code: "SAFETY_REJECTED", reply, memoryRepair, budget } };
  }
  if (result.kind !== "reply" || safeReply === null) {
    return result.kind === "timeout"
      ? { status: 504, body: { requestId, code: "UPSTREAM_TIMEOUT", budget } }
      : { status: 502, body: { requestId, code: "UPSTREAM_ERROR", budget } };
  }

  const changed = validateUpdates(result.updates, memories, message);
  if (!changed) audit("memory_update_rejected", requestId);
  return { status: 200, body: {
    requestId, reply: safeReply, budget,
    memoryUpdates: repaired ? [] : changed?.updates ?? [],
    memoryRepair: repaired ? changed?.memories ?? memoryRepair : undefined,
  } };
}
