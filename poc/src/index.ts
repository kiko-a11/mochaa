import "dotenv/config";
import Anthropic from "@anthropic-ai/sdk";
import { createInterface } from "node:readline/promises";

import { buildSystemPrompt, MEMORY_PROMPT } from "./persona.js";

import { loadMemories, saveMemories, validateMemories } from "./memory.js";

import { CLIENT_OPTIONS, estimateCost, MAX_OUTPUT_TOKENS, MODEL } from "./chat-settings.js";

const MAX_REQUESTS = 50;
const MAX_INPUT_LENGTH = 500;
const client = new Anthropic(CLIENT_OPTIONS);

const rl = createInterface({
  input: process.stdin,
  output: process.stdout,
});

const messages: Anthropic.MessageParam[] = [];

type MochaaResponse = {
  reply: string;
  memories: string[];
};

let requestCount = 0;
let totalCost = 0;
let memories: string[] = [];

function parseResponse(text: string): MochaaResponse {
  // Markdownのコードブロックが付いた場合にも対応
  const json = text
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "");

  const parsed = JSON.parse(json);

  if (!parsed || typeof parsed.reply !== "string" || !parsed.reply.trim()) {
    throw new Error("返答の形式が不正です");
  }

  return {
    reply: parsed.reply,
    memories: validateMemories(parsed.memories),
  };
}

async function main() {
  memories = await loadMemories();

  console.log("もちゃーを召喚したもちゃー！");
  console.log(`長期記憶：${memories.length}件`);
  console.log("exit で終了します。\n");

  while (requestCount < MAX_REQUESTS) {
    const input = (await rl.question("あなた：")).trim();

    if (input === "exit") break;
    if (!input) continue;

    if (input.length > MAX_INPUT_LENGTH) {
      console.log("入力が長すぎます。");
      continue;
    }

    const requestMessages: Anthropic.MessageParam[] = [
      ...messages.slice(-10),
      { role: "user", content: input },
    ];

    requestCount++;

    try {
      const start = performance.now();

      const response = await client.messages.create({
        model: MODEL,
        max_tokens: MAX_OUTPUT_TOKENS,
        system: buildSystemPrompt(MEMORY_PROMPT, memories),
        messages: requestMessages,
      });

      const elapsed = (performance.now() - start) / 1000;

      const { input_tokens, output_tokens } = response.usage;

      const cost = estimateCost(input_tokens, output_tokens);

      totalCost += cost;

      const text = response.content
        .map((block) => (block.type === "text" ? block.text : ""))
        .join("");

      try {
        if (response.stop_reason === "max_tokens") {
          throw new Error("出力トークン上限に到達しました");
        }

        const result = parseResponse(text);

        const memoryChanged =
          JSON.stringify(memories) !== JSON.stringify(result.memories);

        // 記憶に変更があった場合のみ保存
        if (memoryChanged) {
          await saveMemories(result.memories);
          memories = result.memories;
        }

        messages.push(
          { role: "user", content: input },
          { role: "assistant", content: result.reply },
        );

        console.log(`\nもちゃー：${result.reply}`);

        console.log("\n--- 長期記憶 ---");

        if (memories.length === 0) {
          console.log("記憶なし");
        } else {
          memories.forEach((memory, index) => {
            console.log(`${index + 1}. ${memory}`);
          });
        }

        console.log(`記憶更新：${memoryChanged ? "あり" : "なし"}`);
      } catch (error) {
        console.error("返答または記憶の処理に失敗しました。");
        console.error(error);
        console.log("もちゃー：もちゃ……もういちどおはなしして〜");
      }

      console.log("\n--- 計測結果 ---");
      console.log(`応答時間：${elapsed.toFixed(2)}秒`);
      console.log(`入力トークン：${input_tokens}`);
      console.log(`出力トークン：${output_tokens}`);
      console.log(`推定費用：${cost.toFixed(3)}円`);
      console.log(`累計費用：${totalCost.toFixed(3)}円`);
      console.log(`呼び出し回数：${requestCount}/${MAX_REQUESTS}`);
      console.log("----------------\n");
    } catch (error) {
      console.error("API呼び出しに失敗しました。", error);
      break;
    }
  }
}

main()
  .catch(console.error)
  .finally(() => rl.close());
