import { describe, expect, test } from "vitest";
import { validChatMessage } from "../shared/api-contract";
import { clearMemory, memoryKey, readMemory, saveMemory } from "../ui/memory";
import { nextBudgetDate } from "../ui/room";

describe("chat controls", () => {
  test("counts graphemes and disallows whitespace-only messages", () => {
    expect(validChatMessage("👨‍👩‍👧".repeat(200))).toBe(true);
    expect(validChatMessage("👨‍👩‍👧".repeat(201))).toBe(false);
    expect(validChatMessage("　\n ")).toBe(false);
  });

  test("uses the server month rather than the client date", () => {
    expect(nextBudgetDate("2026-12")).toBe("2027年1月1日");
    expect(nextBudgetDate("2027-02")).toBe("2027年3月1日");
  });
});

describe("local memory", () => {
  test("skips a change when another tab modified the snapshot", () => {
    localStorage.removeItem(memoryKey);
    const snapshot = readMemory(localStorage);
    localStorage.setItem(memoryKey, JSON.stringify([{ id: 4, category: "preference", value: "りんご" }]));
    expect(saveMemory(localStorage, snapshot, [], [])).toBe("changed");
    expect(readMemory(localStorage).value[0].id).toBe(4);
  });

  test("a deliberate reset prevents a delayed reply from repopulating empty memory", () => {
    localStorage.removeItem(memoryKey);
    const snapshot = readMemory(localStorage);
    clearMemory(localStorage);
    expect(saveMemory(localStorage, snapshot,
      [{ op: "add", id: 1, category: "preference", value: "りんご" }])).toBe("changed");
    expect(localStorage.getItem(memoryKey)).toBeNull();
  });

  test("applies validated operations and safely replaces a broken snapshot", () => {
    localStorage.setItem(memoryKey, "{");
    expect(saveMemory(localStorage, readMemory(localStorage), [], [])).toBe("saved");
    expect(saveMemory(localStorage, readMemory(localStorage),
      [{ op: "add", id: 3, category: "preference", value: "りんご" }])).toBe("saved");
    expect(saveMemory(localStorage, readMemory(localStorage),
      [{ op: "delete", id: 5 }])).toBe("failed");
    expect(readMemory(localStorage).value[0].id).toBe(3);
  });
});
