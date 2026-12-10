import assert from "node:assert/strict";
import { test } from "node:test";
import { buildPlan, estimateMaximum, readOptions, runTrial, summarize } from "./benchmark.js";

test("既定は26回で、件数・反復を指定できる", () => {
  const options = readOptions(["--dry-run"]);
  const plan = buildPlan(options.counts);
  assert.equal(plan.length * options.repeat, 26);
  for (const [count, expected] of [[0, 4], [5, 8], [10, 8], [20, 6]] as const) {
    const single = readOptions(["--count", String(count), "--repeat", "2"]);
    assert.equal(buildPlan(single.counts).length * single.repeat, expected * 2);
  }
  assert.throws(() => readOptions(["--count", "3"]));
  assert.throws(() => readOptions(["--repeat", "0"]));
  assert.equal(estimateMaximum(plan, 2), 2 * estimateMaximum(plan, 1));
  for (let index = 0; index < plan.length; index += 2) {
    const { system: _replacePrompt, ...replace } = plan[index]!.request;
    const { system: _diffPrompt, ...diff } = plan[index + 1]!.request;
    assert.deepEqual(replace, diff);
    assert.deepEqual(plan[index]!.initial, plan[index + 1]!.initial);
  }
});

function response(text: string) {
  return Promise.resolve({
    content: [{ type: "text" as const, text, citations: null }],
    stop_reason: "end_turn" as const,
    usage: { input_tokens: 2000, output_tokens: 100 },
  });
}

test("結果を照合し、失敗にも使用量を記録する", async () => {
  const [replace, diff] = buildPlan([5]).filter(({ operation }) => operation === "update");
  const valid = await runTrial(replace!, 1, () => response(JSON.stringify({
    reply: "わかったもちゃー", memories: [...replace!.expected].reverse(),
  })));
  const applied = await runTrial(diff!, 1, () => response(JSON.stringify({
    reply: "わかったもちゃー", memoryUpdates: [{ op: "update", id: 1, value: diff!.expected[0] }],
  })));
  const mismatch = await runTrial(diff!, 2, () => response('{"reply":"もちゃー","memoryUpdates":[]}'));
  const invalid = await runTrial(diff!, 3, () => response("壊れたJSON"));
  const unavailable = await runTrial(diff!, 4, () => Promise.reject({
    status: 500, error: { usage: { input_tokens: 300 } },
  }));
  assert.equal(valid.matchesExpected, true);
  assert.equal(applied.matchesExpected, true);
  assert.equal(mismatch.memoryApplied, true);
  assert.equal(mismatch.matchesExpected, false);
  assert.equal(invalid.jsonParsed, false);
  assert.equal(invalid.costYen, 0.4);
  assert.equal(unavailable.jsonParsed, null);
  assert.ok(unavailable.costYen !== null && Math.abs(unavailable.costYen - 0.048) < 1e-10);
  assert.deepEqual(mismatch.actual, diff!.initial);

  const summary = summarize([valid, applied, mismatch, invalid, unavailable]);
  assert.equal(summary[1]?.successRate, 0.25);
  assert.equal(summary[1]?.costsKnown, 4);
  assert.ok(Math.abs((summary[1]?.costChangePercent ?? 0) + 22) < 1e-10);
});
