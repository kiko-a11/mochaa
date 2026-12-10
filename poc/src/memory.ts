import { readFile, writeFile, rename } from "node:fs/promises";

const MEMORY_PATH = "./memory.json";
const MAX_MEMORIES = 20;
const MAX_MEMORY_LENGTH = 100;

export function validateMemories(value: unknown): string[] {
  if (
    !Array.isArray(value) ||
    !value.every(
      (item) =>
        typeof item === "string" &&
        item.length > 0 &&
        item.length <= MAX_MEMORY_LENGTH,
    ) ||
    value.length > MAX_MEMORIES
  ) {
    throw new Error("記憶の形式が不正です");
  }

  return [...new Set(value)];
}

export async function loadMemories(): Promise<string[]> {
  try {
    const data = await readFile(MEMORY_PATH, "utf-8");
    const parsed = JSON.parse(data);

    return validateMemories(parsed.memories);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return [];
    }

    throw error;
  }
}

export async function saveMemories(memories: string[]): Promise<void> {
  const validated = validateMemories(memories);

  const data = JSON.stringify({ memories: validated }, null, 2);

  const tempPath = `${MEMORY_PATH}.tmp`;

  await writeFile(tempPath, data, {
    encoding: "utf-8",
    mode: 0o600,
  });

  await rename(tempPath, MEMORY_PATH);
}
