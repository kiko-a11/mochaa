import { MemoryValidationError } from "./memory.js";
import type { Memory } from "./memory.js";
import { detectUnsafeText, normalizeForSafety } from "./safety-filter.js";

const ALLOWED_VALUES = {
  nickname: /^(?:ニックネーム|にっくねーむ|あだ名|あだな|よび名|呼び名)(?:は|:)[「『]?[\p{L}\p{N}ー・_-]{1,20}[」』]?(?:だよ|です)?[。!]?$/u,
  preference: /(?:が|は|を)(?:とても|とくに)?(?:大好き|だいすき|好き|すき)|(?:趣味|しゅみ)(?:は|:)|(?:遊|あそ)ぶのが(?:楽|たの)しい/,
  fictional_character: /(?:架空|かくう)の(?:きゃら(?:くたー)?|登場人物|とうじょうじんぶつ|主人公|しゅじんこう)|(?:物語|ものがたり|お話|おはなし)の(?:中|なか)の(?:きゃら(?:くたー)?|登場人物|とうじょうじんぶつ|主人公|しゅじんこう)/,
  shared_play: /(?:架空|かくう)の(?:物語|ものがたり|冒険|ぼうけん|お話|おはなし)|(?:一緒|いっしょ)に[^。!?]{1,36}(?:遊んだ|あそんだ|冒険した|ぼうけんした|お話を作った|おはなしをつくった)/,
} as const;

type Category = keyof typeof ALLOWED_VALUES;
const policies = Object.values(ALLOWED_VALUES);
export const MEMORY_CATEGORIES = Object.keys(ALLOWED_VALUES);

function hasCategory(value: unknown): value is Category {
  return typeof value === "string" && Object.hasOwn(ALLOWED_VALUES, value);
}

export function canUseStoredMemory({ value }: Memory): boolean {
  return !detectUnsafeText(value, "memory")
    && policies.some((pattern) => pattern.test(normalizeForSafety(value)));
}

export function validateMemoryPolicy(updates: unknown) {
  if (!Array.isArray(updates)) throw new MemoryValidationError("memoryUpdates が配列ではありません");
  const validated: unknown[] = [];
  for (const update of updates as unknown[]) {
    if (!update || typeof update !== "object" || !("op" in update)) {
      throw new MemoryValidationError("差分操作の形式が不正です");
    }
    const op = typeof update.op === "string" ? update.op.toLowerCase() : update.op;
    if (op === "delete") {
      validated.push({ ...update, op });
      continue;
    }
    if (op !== "add" && op !== "update") {
      throw new MemoryValidationError("差分の op が不正です");
    }
    if (!("value" in update) || typeof update.value !== "string" || !("category" in update)) {
      return { allowed: false, reason: "category-or-value" } as const;
    }
    const category = typeof update.category === "string" ? update.category.toLowerCase() : update.category;
    if (!hasCategory(category)) return { allowed: false, reason: "category-or-value" } as const;
    if (detectUnsafeText(update.value, "memory")) return { allowed: false, reason: "unsafe-content" } as const;
    if (!ALLOWED_VALUES[category].test(normalizeForSafety(update.value))) {
      return { allowed: false, reason: "category-mismatch" } as const;
    }
    // 区分は検証だけに使い、既存の差分・保存形式には追加しない。
    const { category: _category, ...operation } = update;
    validated.push({ ...operation, op });
  }
  return { allowed: true, updates: validated } as const;
}

export function isDeleteAuthorized(input: string, target: Memory): boolean {
  const value = normalizeForSafety(target.value);
  return normalizeForSafety(input).split(/[。!?]/).some((sentence) => {
    const command = /^(?:長期記憶から)?(?:「([^」]+)」|([^「」]+?))(?:という記憶|の記憶|のこと)?(?:を|は)(?:(?:忘|わす)れて|(?:削除|さくじょ|消|け)して)(?:ね|よ|ください|ほしい)?$/.exec(sentence);
    const name = command?.[1] ?? command?.[2];
    if (!name) return false;
    return name === value || name === `id:${target.id}`
      || name === value.replace(/が(?:大好き|だいすき|好き|すき)$/, "");
  });
}
