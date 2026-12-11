import { memoryCategories, type Memory, type MemoryUpdate } from "../shared/api-contract";

export const memoryKey = "mochaa.long-term-memory";
export const memoryResetKey = "mochaa.memory-reset";
const allowed = new Set<string>(memoryCategories);

export function readMemory(storage: Storage) {
  const raw = storage.getItem(memoryKey);
  let value: unknown = [];
  if (raw !== null) {
    try {
      value = JSON.parse(raw);
    } catch {
      value = null;
    }
  }
  // Preserve corrupted entries on the wire so the server can return an authoritative repair.
  return { raw, reset: storage.getItem(memoryResetKey), value: value as Memory[] };
}

function validate(memories: Memory[]) {
  if (!Array.isArray(memories) || memories.length > 20) return false;
  const ids = new Set<number>();
  for (const item of memories) {
    if (!item || !Number.isSafeInteger(item.id) || item.id < 1 || ids.has(item.id)
      || !allowed.has(item.category) || typeof item.value !== "string" || !item.value.trim()) return false;
    ids.add(item.id);
  }
  return true;
}

export function saveMemory(
  storage: Storage, snapshot: ReturnType<typeof readMemory>, updates: MemoryUpdate[], repair?: Memory[],
): "saved" | "changed" | "failed" {
  if (!repair && updates.length === 0) return "saved";
  try {
    if (storage.getItem(memoryKey) !== snapshot.raw || storage.getItem(memoryResetKey) !== snapshot.reset) return "changed";
    if (repair) {
      if (!validate(repair)) return "failed";
      storage.setItem(memoryKey, JSON.stringify(repair));
      return "saved";
    }
    if (!validate(snapshot.value)) return "failed";
    const next = new Map(snapshot.value.map((item) => [item.id, item]));
    for (const update of updates) {
      if (update.op === "delete") {
        if (!next.delete(update.id)) return "failed";
      } else {
        if (next.has(update.id) !== (update.op === "update")) return "failed";
        next.set(update.id, { id: update.id, category: update.category, value: update.value });
      }
    }
    const values = [...next.values()];
    if (!validate(values)) return "failed";
    storage.setItem(memoryKey, JSON.stringify(values));
    return "saved";
  } catch {
    return "failed";
  }
}

export function clearMemory(storage: Storage) {
  storage.removeItem(memoryKey);
  storage.setItem(memoryResetKey, crypto.randomUUID());
}
