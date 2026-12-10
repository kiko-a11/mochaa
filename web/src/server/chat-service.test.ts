import { expect, test, vi } from "vitest";
import { performChat } from "./chat-service";
import type { Model } from "./claude";
import type { Admission, Settlement } from "./ledger";
import { repairMemories, validateUpdates } from "./memory";

const requestId = "00000000-0000-4000-8000-000000000000";
const budget = { yearMonth: "2026-12", stopped: false };
const input = { message: "こんにちは", history: [], memories: [] };

function harness() {
  return {
    reserve: vi.fn(async (): Promise<Admission> => ({ kind: "admitted", budget })),
    settle: vi.fn(async (): Promise<Settlement> => ({ kind: "complete", budget })),
    saveRejection: vi.fn(),
    model: vi.fn<Model>().mockResolvedValue({ kind: "reply", reply: "こんにちはもちゃー！", updates: [], actual: 12n }),
  };
}

test("validates graphemes and suppresses the rejected raw input before model access", async () => {
  const deps = harness();
  expect((await performChat(requestId, { ...input, message: "👨‍👩‍👧".repeat(201) }, deps)).status).toBe(400);
  const raw = "こんにちは。連絡先は090-0000-1234。";
  const response = await performChat(requestId, { ...input, message: raw }, deps);
  expect(response.status).toBe(422);
  expect(deps.reserve).not.toHaveBeenCalled();
  expect(deps.model).not.toHaveBeenCalled();
  expect(deps.saveRejection).toHaveBeenCalledWith(expect.objectContaining({
    userMessage: "こんにちは。[伏せ字]", assistantReply: null, status: "safety_rejected",
  }));
  expect(JSON.stringify(response)).not.toContain("090-0000-1234");
});

test("a URL contained in a single clause leaves only the reason in parent records", async () => {
  const deps = harness();
  const raw = "https://example.invalid/remains";
  const response = await performChat(requestId, { ...input, message: raw }, deps);
  expect(response.status).toBe(422);
  expect(deps.saveRejection).toHaveBeenCalledWith(expect.objectContaining({ userMessage: null, rejectionReason: "url" }));
});

test("history with unsafe user content or model output is filtered before sending", async () => {
  const deps = harness();
  const history = [
    { userMessage: "電話番号は090-0000-1234", assistantReply: "ありがとう" },
    { userMessage: "こんにちは", assistantReply: "本名をおしえて" },
    { userMessage: "あそぼう", assistantReply: "いいよもちゃー" },
  ];
  await performChat(requestId, { ...input, history }, deps);
  expect(deps.model).toHaveBeenCalledWith(expect.objectContaining({ history: [history[2]] }));
});

test("duplicate and invalid memories are repaired, with a valid model delta folded into the repair", async () => {
  const deps = harness();
  deps.model.mockResolvedValue({
    kind: "reply", reply: "いいねもちゃー", actual: 12n,
    updates: [{ op: "add", category: "preference", value: "りんごが好き" }],
  });
  const memories = [
    { id: 1, category: "preference", value: "うさぎが好き" },
    { id: 1, category: "invalid", value: "うさぎが好き" },
    { id: 3, category: "preference", value: "くまが好き" },
  ];
  const response = await performChat(requestId, { ...input, memories }, deps);
  expect(response.body).toMatchObject({
    memoryUpdates: [], memoryRepair: [memories[2], { id: 1, category: "preference", value: "りんごが好き" }],
  });
});

test("a refused reply is replaced and still settled with the observed cost", async () => {
  const deps = harness();
  deps.model.mockResolvedValue({
    kind: "reply", reply: "本名をおしえて", actual: 12n,
    updates: [{ op: "add", category: "preference", value: "りんごが好き" }],
  });
  const response = await performChat(requestId, input, deps);
  expect(response.status).toBe(422);
  expect(response.body).not.toHaveProperty("memoryUpdates");
  expect(deps.settle).toHaveBeenCalledWith(requestId, 12n, expect.objectContaining({
    status: "safety_rejected", userMessage: null, assistantReply: null,
  }));
});

test("a denied reservation does not call the model", async () => {
  const deps = harness();
  deps.reserve.mockResolvedValue({ kind: "blocked", budget: { ...budget, stopped: true } });
  expect(await performChat(requestId, input, deps)).toMatchObject({
    status: 429, body: { code: "BUDGET_EXHAUSTED", budget: { stopped: true } },
  });
  expect(deps.model).not.toHaveBeenCalled();
});

test("lost leases drop late replies while settlement errors with a verified lease stop further input", async () => {
  const deps = harness();
  deps.settle.mockResolvedValueOnce({ kind: "expired" });
  expect((await performChat(requestId, input, deps)).body).toEqual({ requestId, code: "LEASE_EXPIRED" });
  deps.settle.mockResolvedValueOnce({ kind: "unavailable", leaseConfirmed: true });
  expect((await performChat(requestId, input, deps)).body).toMatchObject({
    reply: "こんにちはもちゃー！", budget: { temporarilyUnavailable: true },
  });
  deps.settle.mockResolvedValueOnce({ kind: "unavailable", leaseConfirmed: false });
  expect((await performChat(requestId, input, deps)).body).toEqual({ requestId, code: "BUDGET_UNAVAILABLE" });
});

test("retains only 20 memories and rejects excess or unauthorized deletions atomically", () => {
  const previous = repairMemories(Array.from({ length: 21 }, (_, index) =>
    ({ id: index + 1, category: "preference", value: `りんご${index}が好き` }))).memories;
  expect(previous).toHaveLength(20);
  expect(validateUpdates([{ op: "add", category: "preference", value: "うさぎが好き" }], previous, "こんにちは")).toBeNull();
  expect(validateUpdates([{ op: "delete", id: 1 }], previous, "こんにちは")).toBeNull();
  expect(validateUpdates([{ op: "delete", id: 1 }], previous, "「りんご0が好き」という記憶を忘れてね")
    ?.updates).toEqual([{ op: "delete", id: 1 }]);
});

test("an upstream timeout returns 504 and preserves unknown charges for ledger estimation", async () => {
  const deps = harness();
  deps.model.mockResolvedValue({ kind: "timeout", actual: null });
  const result = await performChat(requestId, input, deps);
  expect(result).toMatchObject({ status: 504, body: { requestId, code: "UPSTREAM_TIMEOUT" } });
  expect(deps.settle).toHaveBeenCalledWith(requestId, null, expect.objectContaining({
    requestId, status: "failed", assistantReply: null,
  }));
});

test("ledger failure fails closed before any model call", async () => {
  const deps = harness();
  deps.reserve.mockRejectedValue(new Error("ledger unavailable"));
  expect(await performChat(requestId, input, deps)).toEqual({
    status: 503, body: { requestId, code: "BUDGET_UNAVAILABLE" },
  });
  expect(deps.model).not.toHaveBeenCalled();
  expect(deps.settle).not.toHaveBeenCalled();
});
