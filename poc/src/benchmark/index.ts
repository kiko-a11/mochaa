import { mkdir, writeFile } from "node:fs/promises";
import { createInterface } from "node:readline/promises";
import Anthropic from "@anthropic-ai/sdk";
import { CLIENT_OPTIONS, MAX_OUTPUT_TOKENS, MODEL, PRICING } from "../chat-settings.js";
import { buildPlan, estimateMaximum, readOptions, runTrial, summarize } from "./benchmark.js";
import type { Trial } from "./benchmark.js";

const SETTINGS = {
  model: MODEL,
  maxOutputTokens: MAX_OUTPUT_TOKENS,
  pricing: PRICING,
  timeoutMs: CLIENT_OPTIONS.timeout,
  maxRetries: CLIENT_OPTIONS.maxRetries,
};

function format(value: number | null, digits = 3) {
  return value === null ? "—" : value.toFixed(digits);
}

async function writeResults(trials: Trial[], options: ReturnType<typeof readOptions>) {
  const summary = summarize(trials);
  const measuredTotal = summary.reduce((sum, row) => sum + row.totalCost, 0);
  console.table(summary.map((row) => ({
    method: row.method, count: row.count, operation: row.operation, trials: row.trials,
    averageSeconds: format(row.averageSeconds),
    averageYen: format(row.averageCost),
    costsKnown: row.costsKnown,
    successRate: `${format(row.successRate * 100, 1)}%`,
    diffCostChange: row.costChangePercent === null ? "—" : `${format(row.costChangePercent, 1)}%`,
  })));
  console.log(`取得できた使用量に基づく推定費用の合計 ${format(measuredTotal)} 円`);

  const columns = [
    "method", "count", "operation", "repeat", "inputTokens", "outputTokens", "seconds", "costYen",
    "jsonParsed", "memoryApplied", "matchesExpected", "error", "stopReason",
  ] as const satisfies readonly (keyof Trial)[];
  const csv = [
    columns.join(","),
    ...trials.map((trial) => columns.map((column) => {
      const value = trial[column];
      return typeof value === "string" ? `"${value.replaceAll('"', '""')}"` : (value ?? "");
    }).join(",")),
  ].join("\r\n") + "\r\n";
  const markdown = [
    "# POC-04-06 長期記憶比較の計測結果",
    "",
    `モデル \`${MODEL}\`、最大出力 ${MAX_OUTPUT_TOKENS} トークン。単価は入力 ${PRICING.input} USD、出力 ${PRICING.output} USD（各100万トークンあたり）、為替は ${PRICING.usdJpy} 円/USD。`,
    "",
    "| 記憶件数 | 操作 | 方式 | 試行 | 平均応答秒 | 平均推定円 | 費用取得件数 | 成功率 | 差分版の費用増減率 |",
    "| ---: | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |",
    ...summary.map((row) =>
      `| ${row.count} | ${row.operation} | ${row.method} | ${row.trials} | ${format(row.averageSeconds)} | ${format(row.averageCost)} | ${row.costsKnown} | ${format(row.successRate * 100, 1)}% | ${row.costChangePercent === null ? "—" : `${format(row.costChangePercent, 1)}%`} |`),
    "",
    `取得できた使用量に基づく推定費用の合計は ${format(measuredTotal)} 円。`,
    "",
    "成功率は全試行のうち、記憶の適用に成功し、内容が順序を問わず期待結果と一致した割合。応答時間は失敗を含むAPI待ち時間。費用平均には失敗時に取得できた使用量も含み、使用量が不明な試行は分母に含めない。費用増減率は同じ件数・操作の全件置換版の平均費用を基準とする。",
    "",
  ].join("\n");

  await mkdir("results", { recursive: true });
  await Promise.all([
    writeFile("results/benchmark.json", JSON.stringify({ settings: SETTINGS, options, trials, summary, measuredTotal }, null, 2) + "\n"),
    writeFile("results/benchmark.csv", csv),
    writeFile("results/benchmark-summary.md", markdown),
  ]);
}

async function main() {
  const options = readOptions(process.argv.slice(2));
  const plan = buildPlan(options.counts);
  console.table(plan.filter(({ method }) => method === "replace").map(({ count, operation, input }) => ({
    count, operation, input, calls: options.repeat * 2,
  })));
  console.log(`モデル ${MODEL}、最大出力 ${MAX_OUTPUT_TOKENS} トークン、共通の会話履歴1往復、各方式・操作を ${options.repeat} 回ずつ実行`);
  console.log(`単価の仮定 入力 ${PRICING.input} USD・出力 ${PRICING.output} USD（各100万トークンあたり）、${PRICING.usdJpy} 円/USD`);
  console.log(`予定API呼び出し ${plan.length * options.repeat} 回（逐次実行・自動リトライなし）`);
  console.log("試行前に作業用の記憶と会話履歴を毎回初期化します。既存の記憶ファイルは保持します。");
  console.log(`保守的な推定最大費用 ${(Math.ceil(estimateMaximum(plan, options.repeat) * 100) / 100).toFixed(2)} 円（入力はリクエストのUTF-8バイト数 + 4,096 をトークン数と仮定し、出力は上限で計算）`);
  if (options.dryRun) return;

  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await terminal.question("API計測を実行し、既存の計測結果を上書きしますか？ [y/N] ");
    if (answer.trim().toLowerCase() !== "y") return;
  } finally {
    terminal.close();
  }

  await import("dotenv/config");
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    console.error("ANTHROPIC_API_KEY が設定されていません。");
    process.exitCode = 1;
    return;
  }
  const client = new Anthropic({ ...CLIENT_OPTIONS, apiKey, logLevel: "off" });
  const trials: Trial[] = [];
  for (let repeat = 1; repeat <= options.repeat; repeat++) {
    for (const scenario of plan) {
      trials.push(await runTrial(scenario, repeat, (request) => client.messages.create(request)));
    }
  }
  console.table(trials.map(({ initial: _initial, input: _input, expected: _expected, actual: _actual, ...row }) => ({
    ...row, seconds: format(row.seconds), costYen: format(row.costYen),
  })));
  await writeResults(trials, options);
}

main().catch((error: unknown) => {
  if (error instanceof Error && error.message.startsWith("--")) {
    console.error(error.message);
  } else if (error instanceof Error && error.message.startsWith("指定できるオプション")) {
    console.error(error.message);
  } else {
    console.error("計測の準備、確認、または結果の保存に失敗しました。");
  }
  process.exitCode = 1;
});
