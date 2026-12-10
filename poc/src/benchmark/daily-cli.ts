import { mkdir, writeFile } from "node:fs/promises";
import { createInterface } from "node:readline/promises";
import Anthropic from "@anthropic-ai/sdk";
import { CLIENT_OPTIONS, MAX_OUTPUT_TOKENS, MODEL, PRICING } from "../chat-settings.js";
import { DIFF_HISTORY_TURNS } from "../diff/chat-turn.js";
import {
  DAILY_BUDGET_YEN,
  DAILY_MEMORY_LIMIT,
  DAILY_SCENARIO,
  DAILY_TARGET_SECONDS,
  estimateDailyMaximum,
  runDailyBenchmark,
  summarizeDaily,
} from "./daily.js";

const RESULT_PATH = "results/benchmark-daily.json";

function format(value: number | null, digits = 3) {
  return value === null ? "—" : value.toFixed(digits);
}

async function main() {
  const args = process.argv.slice(2);
  if (args.some((arg) => arg !== "--dry-run")) {
    console.error("指定できるオプションは --dry-run です。");
    process.exitCode = 1;
    return;
  }

  const settings = {
    model: MODEL, pricing: PRICING, maxOutputTokens: MAX_OUTPUT_TOKENS,
    initialMemoryCount: DAILY_MEMORY_LIMIT, maxHistoryTurns: DIFF_HISTORY_TURNS,
    turnsPerDay: DAILY_SCENARIO.length, timeoutMs: CLIENT_OPTIONS.timeout,
    maxRetries: CLIENT_OPTIONS.maxRetries, targetSeconds: DAILY_TARGET_SECONDS,
    monthlyTotalBudgetYen: DAILY_BUDGET_YEN,
  };
  console.table(DAILY_SCENARIO.map(({ category, input }, index) => ({ turn: index + 1, category, input })));
  console.log(`差分更新方式・モデル ${MODEL}・差分版CLIの人格と安全フィルターを使用`);
  console.log(`初期記憶 ${settings.initialMemoryCount} 件・履歴最大 ${settings.maxHistoryTurns} 往復・出力上限 ${MAX_OUTPUT_TOKENS} トークン`);
  console.log(`予定API呼び出し 最大 ${settings.turnsPerDay} 回（逐次実行、自動リトライなし、入力拒否時は呼び出しなし）`);
  console.log(`保守的な推定最大費用 ${(Math.ceil(estimateDailyMaximum() * 100) / 100).toFixed(2)} 円（計測1回分、最大出力・最大記憶・履歴の余裕分を含む）`);
  console.log(`単価の仮定 入力 ${PRICING.input} USD・出力 ${PRICING.output} USD（各100万トークンあたり）、${PRICING.usdJpy} 円/USD`);

  if (args.includes("--dry-run")) return;

  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await terminal.question(`実API計測を開始し、${RESULT_PATH} を上書きしますか？ [y/N] `);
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
  const rows = await runDailyBenchmark((request) => client.messages.create(request));
  const summary = summarizeDaily(rows);
  console.table(rows.map((row) => ({
    ...row, seconds: format(row.seconds), apiSeconds: format(row.apiSeconds), costYen: format(row.costYen),
  })));
  console.table([
    { 区間: "送信処理開始〜返答判定", ...summary.responseSeconds },
    { 区間: "API待ち", ...summary.apiSeconds },
  ].map(({ 区間, average, median, p95, max }) => ({
    区間, 平均秒: format(average), 中央値秒: format(median), P95秒: format(p95), 最大秒: format(max),
  })));
  const cost = summary.costYen;
  console.table({
    "5秒超過件数": summary.aboveFiveSeconds,
    API呼び出し: summary.apiCalls,
    入力トークン既知分: summary.inputTokens,
    出力トークン既知分: summary.outputTokens,
    API費用平均円: format(cost.average),
    API費用最大円: format(cost.max),
    API費用合計円: format(cost.totalKnown),
    使用量不明または一部のみの件数: cost.incompleteUsage,
    "月間推定API費用30日円": format(cost.monthly30),
    "月間推定API費用31日円": format(cost.monthly31),
    JSON解析エラー: summary.jsonErrors,
    フィルター拒否: summary.filters.total,
    入力拒否: summary.filters.input,
    出力拒否: summary.filters.output,
    記憶拒否: summary.filters.memory,
    記憶更新失敗: summary.memoryUpdateFailures,
    記憶更新対象: summary.memoryUpdateAttempts,
    記憶更新成功: summary.memoryUpdateSuccesses,
    記憶更新成功率: summary.memoryUpdateSuccessRate === null ? "—" : `${format(summary.memoryUpdateSuccessRate * 100, 1)}%`,
    API失敗: summary.apiFailures,
    出力打ち切り: summary.truncated,
    返答形式エラー: summary.invalidReplies,
    モデルによる拒否: summary.modelRefusals,
    その他処理エラー: summary.processingErrors,
    正常な会話応答率: summary.normalResponseRate === null ? "—" : `${format(summary.normalResponseRate * 100, 1)}%`,
  });
  if (cost.incompleteUsage) console.log("月間推定額は取得できた使用量の分だけを外挿しています。");
  console.log(`月 ${DAILY_BUDGET_YEN} 円はインフラ等を含む総運用費用の上限です。この計測で算出するのはAPI費用です。`);

  await mkdir("results", { recursive: true });
  await writeFile(RESULT_PATH, JSON.stringify({ settings, rows, summary }, null, 2) + "\n");
  console.log(`計測結果を ${RESULT_PATH} に保存しました。`);
}

main().catch(() => {
  console.error("計測の準備、確認、または結果の保存に失敗しました。");
  process.exitCode = 1;
});
