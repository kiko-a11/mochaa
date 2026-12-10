import type Anthropic from "@anthropic-ai/sdk";
import { applyMemoryUpdates, MAX_MEMORIES, MemoryCapacityError, parseStructuredDiffResponse } from "./memory.js";
import type { Memory } from "./memory.js";
import { detectUnsafeText, isSafetyConcern, rejectionReply } from "./safety-filter.js";
import { canUseStoredMemory, isDeleteAuthorized, validateMemoryPolicy } from "./memory-policy.js";
import { MAX_OUTPUT_TOKENS, MODEL } from "../chat-settings.js";
import { DIFF_MEMORY_POLICY_PROMPT, DIFF_PERSONA_PROMPT, PRIVACY_AND_SAFETY_PROMPT } from "./privacy-prompt.js";
import { DIFF_OUTPUT_CONFIG } from "./response-schema.js";

export const DIFF_HISTORY_TURNS = 5;

export function buildDiffRequest(memories: Memory[], messages: Anthropic.MessageParam[]) {
  const vacancies = Math.max(0, MAX_MEMORIES - memories.length);
  const capacity = vacancies
    ? `空き${vacancies}/${MAX_MEMORIES}。add は空き以内。`
    : `満杯${MAX_MEMORIES}/${MAX_MEMORIES}。add は提案しない。許可された訂正・削除は可。`;
  const pairs = memories.filter(canUseStoredMemory).map(({ id, value }) => [id, value]);
  return {
    model: MODEL,
    max_tokens: MAX_OUTPUT_TOKENS,
    system: [
      DIFF_PERSONA_PROMPT,
      PRIVACY_AND_SAFETY_PROMPT,
      DIFF_MEMORY_POLICY_PROMPT,
      capacity,
      `既存記憶 [id,内容]: ${JSON.stringify(pairs)}`,
    ].join("\n\n"),
    output_config: DIFF_OUTPUT_CONFIG,
    messages,
  };
}

export async function runChatTurn(
  input: string,
  memories: Memory[],
  history: Anthropic.MessageParam[],
  send: (messages: Anthropic.MessageParam[]) => Promise<{ text: string; stopReason: string | null }>,
  save: (memories: Memory[]) => Promise<void>,
) {
  const inputReason = detectUnsafeText(input);
  if (inputReason) {
    const reply = isSafetyConcern(input)
      ? rejectionReply(inputReason, "input") + rejectionReply("danger", "input")
      : rejectionReply(inputReason, "input");
    return { kind: "rejected", stage: "input", reply } as const;
  }

  const user = { role: "user", content: input } as const;
  const { text, stopReason } = await send([...history.slice(-DIFF_HISTORY_TURNS * 2), user]);
  const result = parseStructuredDiffResponse(text, stopReason);
  const outputReason = detectUnsafeText(result.reply, "output");
  if (outputReason) return { kind: "rejected", stage: "output", reply: rejectionReply(outputReason, "output") } as const;

  let next: Memory[];
  let memoryProposed = false;
  try {
    const policy = validateMemoryPolicy(result.memoryUpdates);
    if (!policy.allowed) return { kind: "memory-rejected", reason: policy.reason, reply: result.reply } as const;
    memoryProposed = policy.updates.length > 0;
    next = applyMemoryUpdates(memories, policy.updates);
    const unauthorized = policy.updates.some((op) => {
      if (!op || typeof op !== "object" || !("op" in op) || op.op !== "delete" || !("id" in op)) return false;
      const target = memories.find(({ id }) => id === op.id);
      return !target || !isDeleteAuthorized(input, target);
    });
    if (unauthorized) {
      return { kind: "memory-error", reason: "delete-authorization", reply: result.reply } as const;
    }
  } catch (error) {
    const reason = error instanceof MemoryCapacityError ? "capacity" : "invalid-diff";
    return { kind: "memory-error", reason, reply: result.reply } as const;
  }
  const changed = JSON.stringify(memories) !== JSON.stringify(next);
  if (changed) {
    try {
      await save(next);
    } catch {
      return { kind: "memory-error", reason: "save", reply: result.reply } as const;
    }
  }
  history.push(user, { role: "assistant", content: result.reply });
  // 生の本文には reply 以外の文章や未使用の項目も含まれ得る。
  const debugText = detectUnsafeText(text, "output") ? undefined : text;
  return { kind: "accepted", reply: result.reply, memories: next, changed, memoryProposed, debugText } as const;
}
