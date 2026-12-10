import { randomUUID } from "node:crypto";
import { readFile, rename, rm, writeFile } from "node:fs/promises";

const MEMORY_PATH = "./memory-diff.json";
export const MAX_MEMORIES = 20;
const MAX_MEMORY_LENGTH = 100;

export type Memory = { id: number; value: string };

// CLIに表示できる固定の診断文。API応答やファイルの内容は含めない。
export class MemoryValidationError extends Error {}
export class MemoryCapacityError extends MemoryValidationError {}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isMemoryValue(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    value.length <= MAX_MEMORY_LENGTH
  );
}

function isId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function validateMemories(value: unknown, allowLegacy = false): Memory[] {
  if (!Array.isArray(value)) {
    throw new MemoryValidationError("記憶の配列または20件の上限が不正です");
  }
  if (value.length > MAX_MEMORIES) {
    throw new MemoryCapacityError("記憶の配列または20件の上限が不正です");
  }

  const ids = new Set<number | string>();
  const values = new Set<string>();
  const items = value.map((item: unknown) => {
    if (
      !isObject(item) ||
      !(isId(item.id) || (allowLegacy && typeof item.id === "string" && item.id.trim())) ||
      !isMemoryValue(item.value) ||
      ids.has(item.id) ||
      values.has(item.value)
    ) {
      throw new MemoryValidationError("適用後の記憶に不正な項目または重複があります");
    }
    ids.add(item.id);
    values.add(item.value);
    return { id: item.id, value: item.value };
  });
  let nextId = 1;
  return items.map(({ id, value }) => {
    if (isId(id)) return { id, value };
    while (ids.has(nextId)) nextId++;
    ids.add(nextId);
    return { id: nextId, value };
  });
}

export function applyMemoryUpdates(
  memories: Memory[],
  updates: unknown,
): Memory[] {
  if (!Array.isArray(updates)) {
    throw new MemoryValidationError("memoryUpdates が配列ではありません");
  }

  const next = new Map(validateMemories(memories).map((memory) => [memory.id, memory]));
  const originalIds = new Set(next.keys());
  const touched = new Set<number>();
  let newId = 1;

  for (const update of updates as unknown[]) {
    if (!isObject(update)) {
      throw new MemoryValidationError("差分操作がオブジェクトではありません");
    }
    const { op, id, value } = update;
    const fields = Object.keys(update).length;

    if (op === "add") {
      if (fields !== 2 || !isMemoryValue(value)) {
        throw new MemoryValidationError("add には op と有効な value が必要です");
      }
      while (originalIds.has(newId) || next.has(newId)) newId++;
      next.set(newId, { id: newId, value });
      continue;
    }

    if (op !== "update" && op !== "delete") {
      throw new MemoryValidationError("差分の op が add・update・delete のいずれでもありません");
    }
    if (!isId(id) || !originalIds.has(id)) {
      throw new MemoryValidationError("差分の対象IDが見つかりません");
    }
    if (touched.has(id)) {
      throw new MemoryValidationError("同じIDへの差分操作が重複しています");
    }

    if (op === "update" && fields === 3 && isMemoryValue(value)) {
      next.set(id, { id, value });
    } else if (op === "delete" && fields === 2) {
      next.delete(id);
    } else {
      throw new MemoryValidationError("update または delete の項目が不正です");
    }
    touched.add(id);
  }

  return validateMemories([...next.values()]);
}

export class ResponseJsonError extends MemoryValidationError {}
export class ReplyValidationError extends MemoryValidationError {}
export class ResponseRefusalError extends MemoryValidationError {}

export function parseResponseObject(
  text: string,
  stopReason: string | null,
  allowFenced = false,
): Record<string, unknown> & { reply: string } {
  if (stopReason === "max_tokens") {
    throw new ResponseJsonError("出力トークン上限に到達しました");
  }

  let json = text.trim();
  if (allowFenced && !json.startsWith("{") && !json.startsWith("[")) {
    const fenced = [...json.matchAll(/(?:^|\r?\n)[ \t]*```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*```[ \t]*(?=\r?\n|$)/gi)];
    if (fenced.length === 1 && fenced[0]?.[1] !== undefined) json = fenced[0][1];
  }
  json = json.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  return parseReplyObject(json);
}

function parseReplyObject(json: string): Record<string, unknown> & { reply: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (cause) {
    throw new ResponseJsonError("API応答をJSONとして解析できません", { cause });
  }
  if (!isObject(parsed) || typeof parsed.reply !== "string" || !parsed.reply.trim()) {
    throw new ReplyValidationError("reply が空か、文字列ではありません");
  }

  return { ...parsed, reply: parsed.reply };
}

export function parseResponse(text: string, stopReason: string | null) {
  const parsed = parseResponseObject(text, stopReason, true);
  return { reply: parsed.reply, memoryUpdates: parsed["memoryUpdates"] };
}

export function parseStructuredDiffResponse(text: string, stopReason: string | null) {
  if (stopReason === "refusal") {
    throw new ResponseRefusalError("モデルが応答を拒否しました");
  }
  if (stopReason === "max_tokens") {
    throw new ResponseJsonError("出力トークン上限に到達しました");
  }
  const parsed = parseReplyObject(text);
  return { reply: parsed.reply, memoryUpdates: parsed["memoryUpdates"] };
}

export async function loadMemories(path = MEMORY_PATH): Promise<Memory[]> {
  try {
    const parsed: unknown = JSON.parse(await readFile(path, "utf8"));
    return validateMemories(isObject(parsed) ? parsed.memories : undefined, true);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

export async function saveMemories(memories: Memory[], path = MEMORY_PATH): Promise<void> {
  const data = JSON.stringify({ memories: validateMemories(memories) }, null, 2);
  const tempPath = `${path}.${randomUUID()}.tmp`;
  await writeFile(tempPath, data, { encoding: "utf8", mode: 0o600, flag: "wx" });
  try {
    await rename(tempPath, path);
  } catch (error) {
    await rm(tempPath, { force: true }).catch(() => {});
    throw error;
  }
}
