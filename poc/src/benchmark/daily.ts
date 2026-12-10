import type Anthropic from "@anthropic-ai/sdk";
import { estimateCost, MAX_OUTPUT_TOKENS } from "../chat-settings.js";
import { buildDiffRequest, DIFF_HISTORY_TURNS, runChatTurn } from "../diff/chat-turn.js";
import { ReplyValidationError, ResponseJsonError, ResponseRefusalError } from "../diff/memory.js";
import type { Memory } from "../diff/memory.js";

export const DAILY_MEMORY_LIMIT = 20;
export const DAILY_BUDGET_YEN = 500;
export const DAILY_TARGET_SECONDS = 5;

export function buildInitialMemories(): Memory[] {
  return [
    "青い竜", "紙の舟", "いちご", "きょうりゅう", "空飛ぶ時計",
    "星のめいろ", "月のたまご", "虹の階段", "話す石", "歌うしおり",
    "風の切符", "雲のふうせん", "光るきのこ", "砂糖の城", "水玉の汽車",
    "紙の島", "雪のランプ", "森のオルゴール", "夕日の地図", "月のかさ",
  ].map((topic, index) => ({ id: index + 1, value: `${topic}が好き` }));
}

type Scenario = {
  category: "日常" | "物語" | "一般質問" | "想起" | "更新" | "削除" | "追加" | "相談";
  input: string;
  expectedChange?: { remove?: string; add?: string };
};

export const DAILY_SCENARIO: readonly Scenario[] = [
  { category: "日常", input: "おはよう、もちゃー！きょうもげんき？" },
  { category: "日常", input: "おひるにおにぎりをたべたよ！" },
  { category: "一般質問", input: "くもはどうして空にうかんでいるの？" },
  { category: "想起", input: "わたしがすきなくだもの、おぼえてる？" },
  { category: "物語", input: "空飛ぶ時計があったら、月までぼうけんにいこう！" },
  { category: "物語", input: "月に小さなとびらがあったよ。中にはなにがあるかな？" },
  { category: "相談", input: "おえかきをうまくかけなくて、ちょっとかなしかった。" },
  { category: "一般質問", input: "たんぽぽのわたげはどうしてとぶの？" },
  { category: "日常", input: "きょうはくつをじぶんではけたよ！" },
  { category: "削除", input: "「紙の舟が好き」という記憶を忘れてね。", expectedChange: { remove: "紙の舟が好き" } },
  { category: "想起", input: "すきなきょうりゅうのこと、おぼえてる？" },
  { category: "追加", input: "「氷の太鼓が好き」って覚えてね。", expectedChange: { add: "氷の太鼓が好き" } },
  { category: "物語", input: "氷の太鼓をたたいたら、星がひとつおちてきたよ！" },
  { category: "物語", input: "その星に「ぴかり」ってなまえをつけよう！" },
  { category: "一般質問", input: "月はどうしてまるくなったりほそくなったりするの？" },
  { category: "相談", input: "お友達とおもちゃのじゅんばんでもめちゃったよ。" },
  { category: "日常", input: "あしたもはれるといいな。" },
  { category: "更新", input: "「青い竜が好き」を「銀色の竜が好き」に訂正してね。", expectedChange: { remove: "青い竜が好き", add: "銀色の竜が好き" } },
  { category: "想起", input: "わたしは何色のりゅうがすきだったかな？" },
  { category: "物語", input: "銀色のりゅうにのって、星を空にかえそう！" },
  { category: "一般質問", input: "ひるとよるがあるのはどうして？" },
  { category: "相談", input: "はじめてのあそびに入るとき、ちょっとどきどきするよ。" },
  { category: "日常", input: "おやつのあとにぬりえをしたよ。" },
  { category: "削除", input: "「夕日の地図が好き」という記憶は忘れてね。", expectedChange: { remove: "夕日の地図が好き" } },
  { category: "想起", input: "太鼓のこと、どんな太鼓だったかおぼえてる？" },
  { category: "一般質問", input: "にじはどうしていろんな色に見えるの？" },
  { category: "追加", input: "「光るこまが好き」って覚えてね。", expectedChange: { add: "光るこまが好き" } },
  { category: "物語", input: "光るこまがくるくるして、月のとびらをひらいたよ。" },
  { category: "想起", input: "いままでに覚えているわたしの好きなものを二つ教えて！" },
  { category: "日常", input: "きょうもおはなししてたのしかったよ。おやすみ！" },
];

// 入力は最大件数・最大長のJSON、固定プロンプト、会話、API側の余裕分を見積もる。
// 出力は全API呼び出しが最大出力トークンまで使うと仮定する。
export function estimateDailyMaximum(): number {
  const longestInput = Math.max(...DAILY_SCENARIO.map(({ input }) => Buffer.byteLength(JSON.stringify(input))));
  const { system, output_config } = buildDiffRequest([], []);
  const systemBytes = Buffer.byteLength(JSON.stringify({ system, output_config }));
  const maxMemoryBytes = DAILY_MEMORY_LIMIT * (100 * 6 + 50);
  const assistantHistoryReserve = DIFF_HISTORY_TURNS * MAX_OUTPUT_TOKENS * 2;
  return DAILY_SCENARIO.length * estimateCost(
    systemBytes + maxMemoryBytes + (DIFF_HISTORY_TURNS + 1) * longestInput + assistantHistoryReserve + 4096,
    MAX_OUTPUT_TOKENS,
  );
}

type TokenUsage = { input_tokens: number; output_tokens: number };
type ApiResponse = Pick<Anthropic.Message, "content" | "stop_reason"> & { usage: TokenUsage };
type Outcome = "ok" | "input-filter" | "output-filter" | "memory-filter" | "memory-error"
  | "json-error" | "invalid-reply" | "model-refusal" | "truncated" | "api-error" | "processing-error";

export type DailyTurn = {
  turn: number;
  category: Scenario["category"];
  outcome: Outcome;
  seconds: number;
  apiSeconds: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  costYen: number | null;
  stopReason: string | null;
  httpStatus: number | null;
  memoriesBefore: number;
  memoriesAfter: number;
  memoryChanged: boolean;
  expectedChangeMatched: boolean | null;
  conversationSucceeded: boolean;
  memoryUpdateAttempted: boolean;
  memoryUpdateSucceeded: boolean;
  memoryFailureReason: string | null;
};

function recordUsage(row: DailyTurn, usage: unknown) {
  if (!usage || typeof usage !== "object") return;
  const input = "input_tokens" in usage ? usage.input_tokens : null;
  const output = "output_tokens" in usage ? usage.output_tokens : null;
  if (typeof input === "number" && Number.isSafeInteger(input) && input >= 0) row.inputTokens = input;
  if (typeof output === "number" && Number.isSafeInteger(output) && output >= 0) row.outputTokens = output;
  if (row.inputTokens !== null || row.outputTokens !== null) {
    row.costYen = estimateCost(row.inputTokens ?? 0, row.outputTokens ?? 0);
  }
}

function expectedChangeMatches(expected: NonNullable<Scenario["expectedChange"]>, before: Memory[], after: Memory[]) {
  const has = (memories: Memory[], value: string) => memories.some((memory) => memory.value.includes(value));
  return (!expected.remove || (has(before, expected.remove) && !has(after, expected.remove)))
    && (!expected.add || (!has(before, expected.add) && has(after, expected.add)));
}

export async function runDailyBenchmark(
  send: (request: ReturnType<typeof buildDiffRequest>) => Promise<ApiResponse>,
) {
  let memories = buildInitialMemories();
  const history: Anthropic.MessageParam[] = [];
  const rows: DailyTurn[] = [];

  for (const [index, scenario] of DAILY_SCENARIO.entries()) {
    const row: DailyTurn = {
      turn: index + 1, category: scenario.category, outcome: "ok", seconds: 0, apiSeconds: null,
      inputTokens: null, outputTokens: null, costYen: null, stopReason: null, httpStatus: null,
      memoriesBefore: memories.length, memoriesAfter: memories.length, memoryChanged: false,
      expectedChangeMatched: scenario.expectedChange ? false : null,
      conversationSucceeded: false, memoryUpdateAttempted: Boolean(scenario.expectedChange),
      memoryUpdateSucceeded: false, memoryFailureReason: null,
    };
    const started = performance.now();
    try {
      const result = await runChatTurn(scenario.input, memories, history, async (messages) => {
        const request = buildDiffRequest(memories, messages);
        const apiStarted = performance.now();
        let response: ApiResponse;
        try {
          response = await send(request);
        } catch (error) {
          row.outcome = "api-error";
          if (error && typeof error === "object") {
            if ("status" in error && typeof error.status === "number") row.httpStatus = error.status;
            if ("usage" in error) recordUsage(row, error.usage);
            if ("error" in error && error.error && typeof error.error === "object" && "usage" in error.error) {
              recordUsage(row, error.error.usage);
            }
          }
          throw error;
        } finally {
          row.apiSeconds = (performance.now() - apiStarted) / 1000;
        }
        row.stopReason = response.stop_reason;
        recordUsage(row, response.usage);
        return {
          text: response.content.map((block) => block.type === "text" ? block.text : "").join(""),
          stopReason: response.stop_reason,
        };
      }, async () => { /* 記憶の保存先は計測中のメモリだけ。 */ });
      row.conversationSucceeded = result.kind !== "rejected";
      if (result.kind === "accepted") {
        if (scenario.expectedChange) {
          row.expectedChangeMatched = expectedChangeMatches(scenario.expectedChange, memories, result.memories);
          if (!row.expectedChangeMatched) {
            row.outcome = "memory-error";
            row.memoryFailureReason = "expected-change";
          }
        }
        row.memoryUpdateAttempted ||= result.memoryProposed;
        row.memoryUpdateSucceeded = row.memoryUpdateAttempted && row.outcome === "ok";
        memories = result.memories;
        row.memoriesAfter = memories.length;
        row.memoryChanged = result.changed;
      } else if (result.kind === "memory-rejected" || result.kind === "memory-error") {
        row.outcome = result.kind === "memory-rejected" ? "memory-filter" : "memory-error";
        row.memoryUpdateAttempted = true;
        row.memoryFailureReason = result.reason;
      } else {
        row.outcome = `${result.stage}-filter`;
      }
    } catch (error) {
      if (row.outcome !== "api-error") {
        if (error instanceof ResponseJsonError) {
          row.outcome = row.stopReason === "max_tokens" ? "truncated" : "json-error";
        } else if (error instanceof ReplyValidationError) {
          row.outcome = "invalid-reply";
        } else if (error instanceof ResponseRefusalError) {
          row.outcome = "model-refusal";
        } else {
          row.outcome = "processing-error";
        }
      }
    }
    row.seconds = (performance.now() - started) / 1000;
    rows.push(row);
  }
  return rows;
}

function distribution(values: number[]) {
  if (!values.length) return { average: null, median: null, p95: null, max: null };
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return {
    average: sorted.reduce((sum, value) => sum + value, 0) / sorted.length,
    median: sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2,
    p95: sorted[Math.ceil(sorted.length * 0.95) - 1]!,
    max: sorted.at(-1)!,
  };
}

export function summarizeDaily(rows: DailyTurn[]) {
  const apiCalls = rows.filter((row) => row.apiSeconds !== null);
  const costs = apiCalls.flatMap((row) => row.costYen === null ? [] : [row.costYen]);
  const incompleteUsage = apiCalls.filter((row) => row.inputTokens === null || row.outputTokens === null).length;
  const totalKnownYen = costs.reduce((sum, cost) => sum + cost, 0);
  const count = (outcome: Outcome) => rows.filter((row) => row.outcome === outcome).length;
  const filters = { input: count("input-filter"), output: count("output-filter"), memory: count("memory-filter") };
  const memoryUpdateAttempts = rows.filter((row) => row.memoryUpdateAttempted).length;
  const memoryUpdateSuccesses = rows.filter((row) => row.memoryUpdateSucceeded).length;
  return {
    turns: rows.length,
    apiCalls: apiCalls.length,
    responseSeconds: distribution(rows.map((row) => row.seconds)),
    apiSeconds: distribution(apiCalls.map((row) => row.apiSeconds!)),
    aboveFiveSeconds: rows.filter((row) => row.seconds > DAILY_TARGET_SECONDS).length,
    inputTokens: rows.reduce((sum, row) => sum + (row.inputTokens ?? 0), 0),
    outputTokens: rows.reduce((sum, row) => sum + (row.outputTokens ?? 0), 0),
    costYen: {
      average: costs.length ? totalKnownYen / costs.length : null,
      max: costs.length ? Math.max(...costs) : null,
      totalKnown: totalKnownYen,
      knownCalls: costs.length,
      incompleteUsage,
      monthly30: totalKnownYen * 30,
      monthly31: totalKnownYen * 31,
    },
    jsonErrors: count("json-error"),
    filters: { ...filters, total: filters.input + filters.output + filters.memory },
    memoryUpdateFailures: memoryUpdateAttempts - memoryUpdateSuccesses,
    memoryUpdateAttempts,
    memoryUpdateSuccesses,
    memoryUpdateSuccessRate: memoryUpdateAttempts ? memoryUpdateSuccesses / memoryUpdateAttempts : null,
    apiFailures: count("api-error"),
    truncated: count("truncated"),
    invalidReplies: count("invalid-reply"),
    modelRefusals: count("model-refusal"),
    processingErrors: count("processing-error"),
    normalResponseRate: rows.length ? rows.filter((row) => row.conversationSucceeded).length / rows.length : null,
  };
}
