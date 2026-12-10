import assert from "node:assert/strict";
import { test } from "node:test";
import { createDebugLogger } from "./debug.js";
import { parseResponse } from "./memory.js";

test("デバッグ時だけ解析前の応答と例外を表示し、APIキーを伏せる", (t) => {
  const output = t.mock.method(console, "error", () => {});
  const apiKey = "fake-api-key-for-test";
  const body = `応答の先頭 ${apiKey}`;
  const [off, on] = [false, true].map((enabled) => createDebugLogger(enabled, apiKey));
  let parseError: unknown;
  assert.throws(() => parseResponse(body, "end_turn"), (error) => {
    parseError = error;
    return true;
  });

  off!.responseMetadata(["text", "thinking"], "end_turn");
  off!.responseText(body);
  off!.parseError(parseError);
  assert.equal(output.mock.callCount(), 0);

  on!.responseMetadata(["text", "thinking"], "end_turn");
  on!.responseText(body);
  on!.parseError(parseError);
  on!.parseError(new Error(apiKey));
  const lines = output.mock.calls.map(({ arguments: args }) => args.join(" "));
  assert.equal(lines.length, 4);
  assert.match(lines.join("\n"), /content block types: \["text","thinking"\]/);
  assert.match(lines.join("\n"), /stop_reason: "end_turn"/);
  assert.match(lines.join("\n"), /応答の先頭 \[REDACTED\]/);
  assert.match(lines.join("\n"), /JSON解析の例外: SyntaxError/);
  assert.ok(!lines[3]?.includes("応答の先頭"));
  assert.ok(!lines.join("\n").includes(apiKey));
});
