import assert from "node:assert/strict";
import { test } from "node:test";
import { buildDiffRequest, runChatTurn } from "./chat-turn.js";
import { ResponseJsonError, ResponseRefusalError } from "./memory.js";
import type { Memory } from "./memory.js";

const memories = [{ id: 1, value: "りんごが好き" }, { id: 2, value: "うさぎが好き" }];
const reply = "おはなしをきくもちゃー。";
const addition = { op: "add", category: "preference", value: "ねこが好き" };

function sendUpdates(memoryUpdates: unknown) {
  return async () => ({ text: JSON.stringify({ reply, memoryUpdates }), stopReason: "end_turn" });
}

test("リクエストに操作別の必須項目を定義した構造化出力を含める", () => {
  const { format } = buildDiffRequest(memories, []).output_config;
  assert.equal(format.type, "json_schema");
  assert.deepEqual(format.schema.required, ["reply", "memoryUpdates"]);
  assert.deepEqual(format.schema.properties.memoryUpdates.items.anyOf.map(({ required }) => required),
    [["op", "category", "value"], ["op", "id", "category", "value"], ["op", "id"]]);
});

test("記憶をIDと内容の組で送り、満杯時だけ追加提案を抑える", () => {
  const full = Array.from({ length: 20 }, (_, index) => ({ id: index + 1, value: `架空の動物${index}が好き` }));
  const request = buildDiffRequest(full, []);
  assert.match(request.system, /満杯20\/20。add は提案しない/);
  const serialized = request.system.split("既存記憶 [id,内容]: ")[1]!;
  assert.deepEqual(JSON.parse(serialized), full.map(({ id, value }) => [id, value]));
  assert.match(buildDiffRequest(full.slice(1), []).system, /空き1\/20。add は空き以内/);
  assert.deepEqual(request.output_config, buildDiffRequest([], []).output_config);
});

test("満杯、差分形式不正、保存失敗でも安全な返答を返して既存記憶を維持する", async (t) => {
  const full = Array.from({ length: 20 }, (_, index) => ({ id: index + 1, value: `架空の動物${index}が好き` }));
  const save = t.mock.fn(async (_memories: Memory[]) => { throw new Error("sandbox"); });
  const cases = [
    { initial: full, updates: [addition], reason: "capacity" },
    { initial: memories, updates: undefined, reason: "invalid-diff" },
    { initial: memories, updates: [{ op: "update", id: 99, category: "preference", value: "ねこが好き" }],
      reason: "invalid-diff" },
    { initial: memories, updates: [addition], reason: "save" },
  ];
  for (const { initial, updates, reason } of cases) {
    const before = structuredClone(initial);
    const result = await runChatTurn("ねこが好き", initial, [], sendUpdates(updates), save);
    assert.deepEqual(result, { kind: "memory-error", reason, reply });
    assert.deepEqual(initial, before);
  }
  assert.equal(save.mock.callCount(), 1);
});

test("削除には入力内の明示的な指示と対象の一致を要する", async (t) => {
  const save = t.mock.fn(async (_memories: Memory[]) => {});
  for (const input of ["きょうこんにちは", "「りんごが好き」という記憶を忘れてね。",
    "うさぎが好きだけど忘れないでね", "うさぎを忘れてって言われた"]) {
    const result = await runChatTurn(input, memories, [], sendUpdates([{ op: "delete", id: 2 }]), save);
    assert.deepEqual(result, { kind: "memory-error", reason: "delete-authorization", reply });
  }
  assert.equal(save.mock.callCount(), 0);
  const result = await runChatTurn("「うさぎが好き」という記憶を忘れてね。", memories, [],
    sendUpdates([{ op: "delete", id: 2 }]), save);
  assert.equal(result.kind, "accepted");
  assert.deepEqual(save.mock.calls[0]?.arguments[0], [memories[0]]);
});

test("モデルの拒否と打ち切りでは記憶も返答本文も採用しない", async (t) => {
  const save = t.mock.fn(async () => {});
  for (const [stopReason, error] of [["refusal", ResponseRefusalError], ["max_tokens", ResponseJsonError]] as const) {
    await assert.rejects(runChatTurn("こんにちは", memories, [], async () => ({
      text: JSON.stringify({ reply, memoryUpdates: [addition] }), stopReason,
    }), save), error);
  }
  assert.equal(save.mock.callCount(), 0);
});
