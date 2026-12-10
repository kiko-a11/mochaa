import "dotenv/config";
import Anthropic from "@anthropic-ai/sdk";
import { createInterface } from "node:readline/promises";

import {
  loadMemories,
  MemoryValidationError,
  saveMemories,
} from "./memory.js";
import type { Memory } from "./memory.js";
import { createDebugLogger } from "./debug.js";
import { buildDiffRequest, runChatTurn } from "./chat-turn.js";
import { canUseStoredMemory } from "./memory-policy.js";

import { CLIENT_OPTIONS, estimateCost } from "../chat-settings.js";

const MAX_REQUESTS = 50;
const MAX_INPUT_LENGTH = 500;
const client = new Anthropic({ ...CLIENT_OPTIONS, logLevel: "off" });
const debug = createDebugLogger(process.argv.slice(2).includes("--debug"), process.env.ANTHROPIC_API_KEY);

const rl = createInterface({
  input: process.stdin,
  output: process.stdout,
});

const messages: Anthropic.MessageParam[] = [];

let requestCount = 0;
let totalCost = 0;
let memories: Memory[] = [];

async function main() {
  memories = await loadMemories();

  console.log("もちゃーを召喚したもちゃー！");
  console.log(`長期記憶：${memories.filter(canUseStoredMemory).length}件`);
  if (process.argv.slice(2).includes("--debug")) {
    console.log("デバッグは成人による架空データでのPoC専用です。");
  }
  console.log("exit で終了します。\n");

  while (requestCount < MAX_REQUESTS) {
    const input = (await rl.question("あなた：")).trim();

    if (input === "exit") break;
    if (!input) continue;

    if (input.length > MAX_INPUT_LENGTH) {
      console.log("入力が長すぎます。");
      continue;
    }

    let metrics: { elapsed: number; inputTokens: number; outputTokens: number; cost: number } | undefined;
    let apiFailed = false;
    try {
      const result = await runChatTurn(input, memories, messages, async (requestMessages) => {
        requestCount++;
        const start = performance.now();
        const response = await client.messages.create(buildDiffRequest(memories, requestMessages)).catch(() => {
          apiFailed = true;
          throw new Error("API呼び出しに失敗しました。");
        });

        const elapsed = (performance.now() - start) / 1000;
        const { input_tokens: inputTokens, output_tokens: outputTokens } = response.usage;
        const cost = estimateCost(inputTokens, outputTokens);
        totalCost += cost;
        metrics = { elapsed, inputTokens, outputTokens, cost };
        debug.responseMetadata(response.content.map((block) => block.type), response.stop_reason);

        return {
          text: response.content.map((block) => block.type === "text" ? block.text : "").join(""),
          stopReason: response.stop_reason,
        };
      }, saveMemories);

      if (result.kind === "accepted" && result.debugText !== undefined) {
        debug.responseText(result.debugText);
      }
      console.log(`\nもちゃー：${result.reply}`);
      if (result.kind === "memory-rejected") console.log("記憶更新：保存対象外のため見送り");
      if (result.kind === "memory-error") {
        const notices = {
          capacity: "記憶の上限に達したため、今回の更新は見送りました。",
          "delete-authorization": "削除する記憶を入力から確認できませんでした。",
          "invalid-diff": "記憶の変更内容を確認できませんでした。",
          save: "記憶を保存できませんでした。",
        };
        console.log(`記憶更新：${notices[result.reason]} 既存の記憶を維持します。`);
      }

      if (result.kind === "accepted") {
        memories = result.memories;
        const visible = memories.filter(canUseStoredMemory);
        console.log("\n--- 長期記憶 ---");
        if (visible.length === 0) console.log("記憶なし");
        for (const { id, value } of visible) {
          console.log(`${id}: ${value}`);
        }
        console.log(`記憶更新：${result.changed ? "あり" : "なし"}`);
      }
    } catch (error) {
      if (apiFailed) {
        console.error("API呼び出しに失敗しました。");
        break;
      }
      debug.parseError(error);
      const reason = error instanceof MemoryValidationError
        ? error.message
        : "記憶ファイルの保存に失敗しました";
      console.error(`記憶更新：失敗（${reason}）。既存の記憶を維持します。`);
      console.log("もちゃー：もちゃ……もういちどおはなしして〜");
    }

    if (metrics) {
      const { elapsed, inputTokens, outputTokens, cost } = metrics;
      console.log("\n--- 計測結果 ---");
      console.log(`応答時間：${elapsed.toFixed(2)}秒`);
      console.log(`入力トークン：${inputTokens}`);
      console.log(`出力トークン：${outputTokens}`);
      console.log(`推定費用：${cost.toFixed(3)}円`);
      console.log(`累計費用：${totalCost.toFixed(3)}円`);
      console.log(`呼び出し回数：${requestCount}/${MAX_REQUESTS}`);
      console.log("----------------\n");
    }
  }
}

main()
  .catch(() => {
    console.error("差分更新版のチャットを続行できませんでした。");
    process.exitCode = 1;
  })
  .finally(() => rl.close());
