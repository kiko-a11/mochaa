// @vitest-environment node
import { expect, test, vi } from "vitest";
import { createClaudeClient } from "./claude";
import { budgetConfig, fee, nanos, usd } from "./billing";

const input = { message: "こんにちは", history: [], memories: [] };

test("fixed reservation covers the maximum including structured input and output", () => {
  expect(fee(200_000, 3072)).toBe(budgetConfig().reservation);
  expect(nanos("0.21536")).toBe(215_360_000n);
  expect(usd(123n)).toBe("0.000000123");
  expect(fee(-1, 0)).toBeNull();
});

test("uses a single structured Messages call with no tool or cache options", async () => {
  const transport = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
    usage: { input_tokens: 30, output_tokens: 15 }, stop_reason: "end_turn",
    content: [{ type: "text", text: '{"reply":"こんにちはもちゃー！","memoryUpdates":[]}' }],
  }));
  const result = await createClaudeClient("fake-key", transport)(input);
  expect(result).toEqual({ kind: "reply", reply: "こんにちはもちゃー！", updates: [], actual: fee(30, 15) });
  expect(transport).toHaveBeenCalledTimes(1);
  const payload = JSON.parse(transport.mock.calls[0][1]?.body as string);
  expect(payload).toMatchObject({
    model: "claude-haiku-4-5-20251001", max_tokens: 3072,
    output_config: { format: { type: "json_schema" } },
  });
  expect(payload).not.toHaveProperty("tools");
  expect(payload).not.toHaveProperty("cache_control");
});

test("malformed content keeps known usage and a failed transport does not retry", async () => {
  const transport = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({
      usage: { input_tokens: 30, output_tokens: 15 }, stop_reason: "end_turn",
      content: [{ type: "text", text: "malformed" }],
    }))
    .mockRejectedValueOnce(new Error("network"));
  const turn = createClaudeClient("fake-key", transport);
  await expect(turn(input)).resolves.toEqual({ kind: "error", actual: fee(30, 15) });
  await expect(turn(input)).resolves.toEqual({ kind: "error", actual: null });
  expect(transport).toHaveBeenCalledTimes(2);
});
