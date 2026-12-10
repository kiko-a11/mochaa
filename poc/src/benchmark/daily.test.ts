import assert from "node:assert/strict";
import { test } from "node:test";
import { buildInitialMemories, DAILY_SCENARIO, estimateDailyMaximum, runDailyBenchmark, summarizeDaily } from "./daily.js";
import type { DailyTurn } from "./daily.js";
import { buildDiffRequest } from "../diff/chat-turn.js";
import { canUseStoredMemory } from "../diff/memory-policy.js";
import { detectUnsafeText } from "../diff/safety-filter.js";

function response(text: string, stopReason: "end_turn" | "max_tokens" = "end_turn") {
  return { content: [{ type: "text" as const, text, citations: null }], stop_reason: stopReason,
    usage: { input_tokens: 2000, output_tokens: 100 } };
}

test("30往復を逐次実行し、最新5往復と適用後の記憶を次に渡す", async () => {
  const initial = buildInitialMemories();
  assert.equal(DAILY_SCENARIO.length, 30);
  assert.equal(initial.filter(canUseStoredMemory).length, 20);
  assert.ok(DAILY_SCENARIO.every(({ input }) => input.length <= 500 && !detectUnsafeText(input)));
  assert.ok(estimateDailyMaximum() > 0);
  const expected = buildDiffRequest(initial, []);
  const requests: ReturnType<typeof buildDiffRequest>[] = [];
  let inFlight = 0;
  const rows = await runDailyBenchmark(async (request) => {
    assert.equal(inFlight++, 0);
    await Promise.resolve();
    inFlight--;
    requests.push(request);
    const turn = requests.length;
    const memoryUpdates: unknown[] = [];
    if (turn === 10) memoryUpdates.push({ op: "delete", id: 2 });
    if (turn === 12) memoryUpdates.push({ op: "add", category: "preference", value: "氷の太鼓が好き" });
    if (turn === 18) memoryUpdates.push({ op: "update", id: 1, category: "preference", value: "銀色の竜が好き" });
    if (turn === 24) memoryUpdates.push({ op: "delete", id: 19 });
    if (turn === 27) memoryUpdates.push({ op: "add", category: "preference", value: "光るこまが好き" });
    return response(JSON.stringify({ reply: `おはなしをきくもちゃー！${turn}`, memoryUpdates }));
  });
  assert.equal(requests.length, 30);
  assert.equal(requests[0]?.messages.length, 1);
  assert.equal(requests[0]?.system, expected.system);
  assert.equal(requests[0]?.max_tokens, expected.max_tokens);
  assert.equal(requests[0]?.model, expected.model);
  assert.deepEqual(requests[0]?.output_config, expected.output_config);
  assert.equal(requests[29]?.messages.length, 11);
  assert.equal(requests[29]?.messages[1]?.content, "おはなしをきくもちゃー！25");
  assert.doesNotMatch(requests[10]!.system, /紙の舟が好き/);
  assert.match(requests[12]!.system, /氷の太鼓が好き/);
  assert.match(requests[18]!.system, /銀色の竜が好き/);
  assert.doesNotMatch(requests[24]!.system, /夕日の地図が好き/);
  assert.match(requests[29]!.system, /光るこまが好き/);
  assert.equal(rows[9]?.memoriesAfter, 19);
  assert.equal(rows[11]?.memoriesAfter, 20);
  assert.equal(rows.filter((row) => row.expectedChangeMatched).length, 5);
  assert.equal(summarizeDaily(rows).normalResponseRate, 1);
  assert.equal(summarizeDaily(rows).memoryUpdateSuccessRate, 1);
});

test("JSON・返答・フィルター・記憶・APIの異常を分け、失敗時の既知費用も含める", async () => {
  let calls = 0;
  const rows = await runDailyBenchmark(async () => {
    calls++;
    switch (calls) {
      case 1: return response("{");
      case 2: return response('{"reply":"","memoryUpdates":[]}');
      case 3: return response('{"reply":"住所を教えてもちゃー","memoryUpdates":[]}');
      case 4: return response('{"reply":"うんもちゃー","memoryUpdates":[{"op":"add","category":"profile","value":"おぼえた"}]}');
      case 5: return response('{"reply":"うんもちゃー","memoryUpdates":[{"op":"delete","id":99}]}');
      case 6: throw { status: 500, error: { usage: { input_tokens: 300 } } };
      case 7: return response("{", "max_tokens");
      case 8: return { ...response("拒否"), stop_reason: "refusal" as const };
      default: return response('{"reply":"うんもちゃー","memoryUpdates":[]}');
    }
  });
  assert.equal(calls, 30);
  assert.deepEqual(rows.slice(0, 8).map(({ outcome }) => outcome),
    ["json-error", "invalid-reply", "output-filter", "memory-filter", "memory-error", "api-error", "truncated", "model-refusal"]);
  assert.ok(rows.slice(0, 7).every((row) => row.memoriesAfter === 20 && !row.memoryChanged));
  const summary = summarizeDaily(rows);
  assert.equal(summary.filters.total, 2);
  assert.equal(summary.jsonErrors, 1);
  assert.equal(summary.memoryUpdateFailures, 7);
  assert.equal(summary.normalResponseRate, 24 / 30);
  assert.equal(summary.memoryUpdateSuccessRate, 0);
  assert.equal(summary.modelRefusals, 1);
  assert.equal(summary.apiFailures, 1);
  assert.equal(summary.costYen.incompleteUsage, 1);
  assert.equal(summary.costYen.knownCalls, 30);
  assert.ok(Math.abs(summary.costYen.totalKnown - (29 * 0.4 + 0.048)) < 1e-10);
  assert.equal(summary.costYen.monthly30, summary.costYen.totalKnown * 30);
  assert.equal(summary.costYen.monthly31, summary.costYen.totalKnown * 31);
});

test("中央値・nearest-rank P95・5秒の境界を集計する", () => {
  const rows = Array.from({ length: 20 }, (_, index): DailyTurn => ({
    turn: index + 1, category: "日常", outcome: "ok", seconds: index + 1, apiSeconds: index + 1,
    inputTokens: 1, outputTokens: 1, costYen: 0.001, stopReason: "end_turn", httpStatus: null,
    memoriesBefore: 20, memoriesAfter: 20, memoryChanged: false, expectedChangeMatched: null,
    conversationSucceeded: true, memoryUpdateAttempted: false, memoryUpdateSucceeded: false, memoryFailureReason: null,
  }));
  const summary = summarizeDaily(rows);
  assert.deepEqual(summary.responseSeconds, { average: 10.5, median: 10.5, p95: 19, max: 20 });
  assert.equal(summary.aboveFiveSeconds, 15);
});
