import { memoryCategories, type Memory, type MemoryUpdate } from "../shared/api-contract";
import { detectUnsafeText, normalizeForSafety } from "./safety-filter";

export const maxMemories = 20;

export function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function idValid(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

// Reuse the PoC's category patterns, preserving the category in Web memory.
const patterns: Record<Memory["category"], RegExp> = {
  nickname: /^(?:ニックネーム|にっくねーむ|あだ名|あだな|よび名|呼び名)(?:は|:)[「『]?[\p{L}\p{N}ー・_-]{1,20}[」』]?(?:だよ|です)?[。!]?$/u,
  preference: /(?:が|は|を)(?:とても|とくに)?(?:大好き|だいすき|好き|すき)|(?:趣味|しゅみ)(?:は|:)|(?:遊|あそ)ぶのが(?:楽|たの)しい/,
  fictional_character: /(?:架空|かくう)の(?:きゃら(?:くたー)?|登場人物|とうじょうじんぶつ|主人公|しゅじんこう)|(?:物語|ものがたり|お話|おはなし)の(?:中|なか)の(?:きゃら(?:くたー)?|登場人物|とうじょうじんぶつ|主人公|しゅじんこう)/,
  shared_play: /(?:架空|かくう)の(?:物語|ものがたり|冒険|ぼうけん|お話|おはなし)|(?:一緒|いっしょ)に[^。!?]{1,36}(?:遊んだ|あそんだ|冒険した|ぼうけんした|お話を作った|おはなしをつくった)/,
};

function validMemory(value: unknown): value is Memory {
  if (!record(value) || Object.keys(value).length !== 3 || !idValid(value.id) || typeof value.value !== "string"
    || typeof value.category !== "string" || value.value.length > 100 || !value.value.trim()) return false;
  const category = memoryCategories.find((candidate) => candidate === value.category);
  return category !== undefined && !detectUnsafeText(value.value, "memory")
    && patterns[category].test(normalizeForSafety(value.value));
}

export function repairMemories(input: unknown): { memories: Memory[]; repaired: boolean } {
  if (!Array.isArray(input)) return { memories: [], repaired: true };
  const counts = new Map<number, number>();
  for (const item of input as unknown[]) {
    if (record(item) && idValid(item.id)) counts.set(item.id, (counts.get(item.id) ?? 0) + 1);
  }
  const memories = (input as unknown[]).filter(validMemory)
    .filter(({ id }) => counts.get(id) === 1).slice(0, maxMemories)
    .map(({ id, category, value }) => ({ id, category, value }));
  return { memories, repaired: memories.length !== input.length };
}

function deleteAuthorized(message: string, memory: Memory): boolean {
  const target = normalizeForSafety(memory.value);
  return normalizeForSafety(message).split(/[。!?]/).some((sentence) => {
    const command = /^(?:長期記憶から)?(?:「([^」]+)」|([^「」]+?))(?:という記憶|の記憶|のこと)?(?:を|は)(?:(?:忘|わす)れて|(?:削除|さくじょ|消|け)して)(?:ね|よ|ください|ほしい)?$/.exec(sentence);
    const name = command?.[1] ?? command?.[2];
    return !!name && (name === target || name === `id:${memory.id}`
      || name === target.replace(/が(?:大好き|だいすき|好き|すき)$/, ""));
  });
}

export function validateUpdates(input: unknown, previous: Memory[], message: string):
  { updates: MemoryUpdate[]; memories: Memory[] } | null {
  if (!Array.isArray(input) || input.length > maxMemories * 2) return null;

  const original = new Map(previous.map((memory) => [memory.id, memory]));
  const next = new Map(original);
  const operated = new Set<number>();
  const updates: MemoryUpdate[] = [];
  let candidate = 1;
  for (const change of input as unknown[]) {
    if (!record(change)) return null;
    const { op, category, value } = change;
    if (op === "add") {
      if (Object.hasOwn(change, "id")) return null;
      while (original.has(candidate) || next.has(candidate)) candidate++;
      const memory = { id: candidate++, category, value };
      if (!validMemory(memory)) return null;
      next.set(memory.id, memory);
      updates.push({ ...memory, op });
      continue;
    }

    const id = change.id;
    if (!idValid(id) || operated.has(id)) return null;
    const target = original.get(id);
    if (!target) return null;
    operated.add(id);
    if (op === "delete") {
      if (!deleteAuthorized(message, target)) return null;
      next.delete(id);
      updates.push({ op, id });
    } else if (op === "update") {
      const memory = { id, category, value };
      if (!validMemory(memory)) return null;
      next.set(id, memory);
      updates.push({ ...memory, op });
    } else {
      return null;
    }
  }

  const memories = [...next.values()];
  if (memories.length > maxMemories
    || new Set(memories.map(({ value }) => normalizeForSafety(value))).size !== memories.length) return null;
  return { memories, updates };
}
