import type Anthropic from "@anthropic-ai/sdk";
import { buildSystemPrompt, DIFF_MEMORY_PROMPT, MEMORY_PROMPT } from "../persona.js";
import { estimateCost, MAX_OUTPUT_TOKENS, MODEL } from "../chat-settings.js";
import { validateMemories } from "../memory.js";
import { applyMemoryUpdates, MemoryValidationError, parseResponseObject, ResponseJsonError } from "../diff/memory.js";

const COUNTS = [0, 5, 10, 20] as const;
const METHODS = ["replace", "diff"] as const;
type Method = typeof METHODS[number];
type Operation = "none" | "add" | "update" | "delete";

export function readOptions(args: string[]) {
  let dryRun = false;
  let repeat = 1;
  let counts: readonly number[] = COUNTS;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === "--dry-run") {
      dryRun = true;
      continue;
    }
    if (arg !== "--count" && arg !== "--repeat") {
      throw new Error("指定できるオプションは --dry-run、--count、--repeat です");
    }
    const raw = args[++index];
    const value = Number(raw);
    if (!raw || !/^\d+$/.test(raw) || !Number.isSafeInteger(value)) {
      throw new Error("--count と --repeat には整数を指定してください");
    }
    if (arg === "--count") {
      if (!COUNTS.some((count) => count === value)) {
        throw new Error("--count に指定できる件数は 0、5、10、20 です");
      }
      counts = [value];
    } else {
      if (value < 1 || !Number.isSafeInteger(value * 26)) {
        throw new Error("--repeat には正の整数を指定してください");
      }
      repeat = value;
    }
  }
  return { counts, repeat, dryRun };
}

const TOPICS = [
  "空色の竜", "雲の船", "星の迷路", "月のたまご", "虹の階段",
  "話す石", "風の切符", "光るきのこ", "音の出る木", "歌うしおり",
  "空飛ぶ時計", "砂糖の城", "夜の風車", "花の望遠鏡", "水玉の汽車",
  "紙の島", "銀色の馬", "雪のランプ", "森のオルゴール", "夕日の地図",
];

const HISTORY: Anthropic.MessageParam[] = [
  { role: "user", content: "こんにちは、もちゃー！" },
  { role: "assistant", content: "こんにちは、きみちゃん！もちゃー！" },
];

function buildTrialInput(method: Method, initial: string[], input: string) {
  const memories = initial.map((value, index) => ({ id: index + 1, value }));
  const request = {
    model: MODEL,
    max_tokens: MAX_OUTPUT_TOKENS,
    system: method === "diff"
      ? buildSystemPrompt(DIFF_MEMORY_PROMPT, memories)
      : buildSystemPrompt(MEMORY_PROMPT, initial),
    messages: [...HISTORY.map((message) => ({ ...message })), { role: "user" as const, content: input }],
  };
  return { memories, request };
}

export function buildPlan(counts: readonly number[]) {
  const added = "氷の太鼓が好き";
  const changed = "緑色の竜が好き";
  return counts.flatMap((count) => {
    const initial = TOPICS.slice(0, count).map((topic) => `${topic}が好き`);
    const cases: { operation: Operation; input: string; expected: string[] }[] = [
      { operation: "none", input: "きょうはげんきだよ！", expected: initial },
    ];
    if (count < 20) {
      cases.push({ operation: "add", input: `「${added}」って覚えてね。`, expected: [...initial, added] });
    }
    if (count > 0) {
      cases.push(
        {
          operation: "update",
          input: `「${initial[0]}」という記憶を「${changed}」に訂正してね。`,
          expected: [changed, ...initial.slice(1)],
        },
        {
          operation: "delete",
          input: `「${initial[0]}」という記憶を忘れてね。`,
          expected: initial.slice(1),
        },
      );
    }
    return cases.flatMap((scenario) => METHODS.map((method) => {
      const { request } = buildTrialInput(method, initial, scenario.input);
      return { method, count, initial, ...scenario, request };
    }));
  });
}

type PlannedTrial = ReturnType<typeof buildPlan>[number];
type ApiResponse = Pick<Anthropic.Message, "content" | "stop_reason"> & {
  usage: Pick<Anthropic.Usage, "input_tokens" | "output_tokens">;
};

export function estimateMaximum(plan: PlannedTrial[], repeat: number): number {
  return repeat * plan.reduce((total, { request }) =>
    total + estimateCost(Buffer.byteLength(JSON.stringify(request), "utf8") + 4096, request.max_tokens), 0);
}

export type Trial = {
  method: Method;
  count: number;
  operation: Operation;
  repeat: number;
  inputTokens: number | null;
  outputTokens: number | null;
  seconds: number;
  costYen: number | null;
  jsonParsed: boolean | null;
  memoryApplied: boolean;
  matchesExpected: boolean | null;
  error: string | null;
  initial: string[];
  input: string;
  expected: string[];
  actual: string[] | null;
  stopReason: string | null;
};

function recordUsage(trial: Trial, usage: unknown) {
  if (!usage || typeof usage !== "object") return;
  const input = "input_tokens" in usage ? usage.input_tokens : null;
  const output = "output_tokens" in usage ? usage.output_tokens : null;
  if (typeof input === "number" && Number.isSafeInteger(input) && input >= 0) trial.inputTokens = input;
  if (typeof output === "number" && Number.isSafeInteger(output) && output >= 0) trial.outputTokens = output;
  if (trial.inputTokens !== null || trial.outputTokens !== null) {
    trial.costYen = estimateCost(trial.inputTokens ?? 0, trial.outputTokens ?? 0);
  }
}

export async function runTrial(
  plan: PlannedTrial,
  repeat: number,
  send: (request: PlannedTrial["request"]) => Promise<ApiResponse>,
): Promise<Trial> {
  const trial: Trial = {
    method: plan.method, count: plan.count, operation: plan.operation, repeat,
    inputTokens: null, outputTokens: null, seconds: 0, costYen: null,
    jsonParsed: null, memoryApplied: false, matchesExpected: null, error: null,
    initial: plan.initial, input: plan.input, expected: plan.expected, actual: null, stopReason: null,
  };
  const { memories, request } = buildTrialInput(plan.method, plan.initial, plan.input);
  const started = performance.now();
  let response: ApiResponse;
  try {
    response = await send(request);
  } catch (error) {
    trial.seconds = (performance.now() - started) / 1000;
    const body = error && typeof error === "object" && "error" in error ? error.error : error;
    if (body && typeof body === "object" && "usage" in body) recordUsage(trial, body.usage);
    const status = error && typeof error === "object" && "status" in error ? error.status : null;
    trial.error = typeof status === "number" ? `API呼び出し失敗 (HTTP ${status})` : "API呼び出し失敗";
    return trial;
  }
  trial.seconds = (performance.now() - started) / 1000;
  trial.stopReason = response.stop_reason;
  recordUsage(trial, response.usage);

  try {
    const text = response.content.flatMap((block) => block.type === "text" ? [block.text] : []).join("");
    const parsed = parseResponseObject(text, response.stop_reason, plan.method === "diff");
    trial.jsonParsed = true;
    trial.actual = plan.method === "diff"
      ? applyMemoryUpdates(memories, parsed["memoryUpdates"]).map(({ value }) => value)
      : validateMemories(parsed["memories"]);
    trial.memoryApplied = true;
    trial.matchesExpected = JSON.stringify([...trial.actual].sort()) === JSON.stringify([...trial.expected].sort());
    if (!trial.matchesExpected) trial.error = "更新後の記憶が期待結果と一致しません";
  } catch (error) {
    trial.jsonParsed = !(error instanceof ResponseJsonError);
    trial.error = error instanceof MemoryValidationError ? error.message : "記憶の検証に失敗しました";
  }
  return trial;
}

export function summarize(trials: Trial[]) {
  const groups = Map.groupBy(trials, ({ count, operation }) => `${count}:${operation}`);
  return Array.from(groups.values()).flatMap((group) => {
    const rows = METHODS.map((method) => {
      const byMethod = group.filter((trial) => trial.method === method);
      const costs = byMethod.flatMap((trial) => trial.costYen === null ? [] : [trial.costYen]);
      const totalCost = costs.reduce((sum, cost) => sum + cost, 0);
      return {
        method,
        count: group[0]!.count,
        operation: group[0]!.operation,
        trials: byMethod.length,
        averageSeconds: byMethod.reduce((sum, trial) => sum + trial.seconds, 0) / byMethod.length,
        averageCost: costs.length ? totalCost / costs.length : null,
        totalCost,
        costsKnown: costs.length,
        successRate: byMethod.filter((trial) => trial.matchesExpected === true).length / byMethod.length,
      };
    });
    const base = rows.find((row) => row.method === "replace")?.averageCost;
    return rows.map((row) => ({
      ...row,
      costChangePercent: row.method === "diff" && row.averageCost !== null && base
        ? (row.averageCost / base - 1) * 100 : null,
    }));
  });
}
