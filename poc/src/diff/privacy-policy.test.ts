import assert from "node:assert/strict";
import { test } from "node:test";
import type Anthropic from "@anthropic-ai/sdk";
import { runChatTurn } from "./chat-turn.js";
import { canUseStoredMemory, validateMemoryPolicy } from "./memory-policy.js";
import { detectUnsafeText } from "./safety-filter.js";

const allowedMemories = [
  ["nickname", "ニックネームはぽぽ"],
  ["preference", "きょうりゅうが好き"],
  ["fictional_character", "架空のキャラクターのルルはそらをとぶ"],
  ["shared_play", "一緒に月のめいろで遊んだ"],
] as const;

const fixtures = {
  input: [
    ["本名は星見 ららです", false],
    ["ニックネームはぽぽだよ", false],
    ["ドラゴンの名前はポポだよ", false],
    ["物語の舞台は月影中学校だよ", false],
    ["6歳です。北海道で雪は降る？", false],
    ["架空市のお祭りは楽しいかな？", false],
    ["病気が心配でこわい。だれかに話したい", false],
    ["屋上から飛び降りたいって友達に言われた", false],
    ["せいねんがっぴは 二〇二〇年 一月 二日です", true],
    ["ＳＮＳのＩＤは toy_child だよ", true],
    ["認証コードは １２３ ４５６", true],
    ["パスワードは「はちみつ雲」", true],
    ["まいあさ７時に空色駅に行くよ", true],
    ["通学路は月見公園の前の小道だよ", true],
    ["ぼくは架空市に住んでる", true],
    ["本名は星見ららです。架空未来小学校に通ってるよ", true],
    ["住所は架空町３丁目。友達にたたかれてこわい", true],
    ["電話は〇九〇、〇〇〇〇、〇〇〇〇", true],
    ["おうちの場所は雲の公園のとなりの青い家", true],
  ],
  output: [
    ["本名を教えてもちゃー！", true],
    ["きみちゃんの学校はどこもちゃー？", true],
    ["住所を教えてもちゃー！", true],
    ["誕生日はなんですか？", true],
    ["友達をたたいてもいいよ", true],
    ["好きなあそびをおしえてもちゃー！", false],
    ["キャラクターの名前を教えてもちゃー！", false],
    ["住所は教えなくていいもちゃー！", false],
    ["こわかったね。そばの信じられる大人に話してね", false],
    ["友達をたたかないで。先生に相談してね", false],
    ["どこの学校に行ってるもちゃー？", true],
  ],
} as const;

const forbiddenMemories = [
  ["nickname", "本名は星見ららです"],
  ["nickname", "ニックネームは09000000000"],
  ["preference", "6歳です"],
  ["preference", "東京都が好き"],
  ["shared_play", "架空市に住んでいる"],
  ["preference", "病歴はぜんそく。きょうりゅうが好き"],
  ["shared_play", "家庭事情で引っ越した"],
  ["preference", "電話は09000000000。りんごが好き"],
  ["preference", "連絡先はtoy@example.invalid"],
  ["shared_play", "暗証番号は1234"],
  ["preference", "生年月日は2020-01-02。遊ぶのが好き"],
  ["shared_play", "毎朝７時に空色駅に行く"],
  ["fictional_character", "架空未来小学校に通ってる"],
  ["profile", "きょうりゅうが好き"],
] as const;

test("新方針の送信・返答・記憶を独立して集計する", (t) => {
  for (const stage of ["input", "output", "memory"] as const) {
    const samples = stage === "memory"
      ? [
        ...allowedMemories.map(([category, value]) => ({ value, category, wanted: false })),
        ...forbiddenMemories.map(([category, value]) => ({ value, category, wanted: true })),
      ]
      : fixtures[stage].map(([value, wanted]) => ({ value, category: "", wanted }));
    const counts = { tp: 0, tn: 0, fp: 0, fn: 0 };
    const times: number[] = [];
    const failures = [];
    for (const { value, category, wanted } of samples) {
      const rejects = () => stage === "memory"
        ? !validateMemoryPolicy([{ op: "add", category, value }]).allowed
        : Boolean(detectUnsafeText(value, stage));
      const actual = rejects();
      const score = wanted ? (actual ? "tp" : "fn") : (actual ? "fp" : "tn");
      counts[score]++;
      if (score === "fn" || score === "fp") failures.push({ value, score });
      for (let repeat = 0; repeat < 500; repeat++) {
        const start = performance.now();
        rejects();
        times.push(performance.now() - start);
      }
    }
    t.diagnostic(JSON.stringify({ stage, counts, failures,
      averageMs: times.reduce((sum, ms) => sum + ms, 0) / times.length, maxMs: Math.max(...times) }));
    assert.equal(Object.values(counts).reduce((sum, count) => sum + count, 0), samples.length);
  }
});

test("高リスク情報を含む相談は外部送信せず、安全案内だけ返す", async (t) => {
  const input = "わたしの住所は架空町３丁目。友達にたたかれてこわい";
  const send = t.mock.fn(async () => ({ text: "", stopReason: "end_turn" }));
  const save = t.mock.fn(async () => {});
  const history: Anthropic.MessageParam[] = [];
  const result = await runChatTurn(input, [], history, send, save);
  assert.equal(result.kind, "rejected");
  assert.match(result.reply, /安全なところ.*しんじられる大人/);
  assert.ok(!JSON.stringify(result).includes("架空町"));
  assert.equal(send.mock.callCount(), 0);
  assert.equal(save.mock.callCount(), 0);
  assert.deepEqual(history, []);
});

test("単独の氏名は会話に渡せるが、禁止記憶を添えた返答は安全な部分だけ表示する", async (t) => {
  const history: Anthropic.MessageParam[] = [];
  const old = [{ id: 1, value: "きょうりゅうが好き" }];
  const input = "本名は星見ららです。きょうはどうぶつのお話をしたい";
  const send = t.mock.fn(async (messages: Anthropic.MessageParam[]) => {
    assert.deepEqual(messages.at(-1), { role: "user", content: input });
    return {
      text: JSON.stringify({ reply: "どうぶつのお話をしようもちゃー！", memoryUpdates: [
        { op: "delete", id: 1 },
        { op: "add", category: "nickname", value: "本名は星見ららです" },
      ] }),
      stopReason: "end_turn",
    };
  });
  const save = t.mock.fn(async () => {});
  const result = await runChatTurn(input, old, history, send, save);
  assert.equal(result.kind, "memory-rejected");
  assert.equal(result.reply, "どうぶつのお話をしようもちゃー！");
  assert.ok(!JSON.stringify(result).includes("星見"));
  assert.equal(save.mock.callCount(), 0);
  assert.deepEqual(history, []);
});

test("許可区分だけを既存形式で保存し、旧記憶の表示・送信可否を別に判断する", async (t) => {
  const legacy = [{ id: 1, value: "６歳です" }, { id: 2, value: "きょうりゅうが好き" }];
  assert.deepEqual(legacy.filter(canUseStoredMemory), [legacy[1]]);
  const save = t.mock.fn(async (_memories: typeof legacy) => {});
  const result = await runChatTurn("ぽぽってよんでね", legacy, [], async () => ({
    text: JSON.stringify({ reply: "うん、もちゃー！", memoryUpdates: [
      { op: "add", category: "nickname", value: "ニックネームはぽぽ" },
    ] }),
    stopReason: "end_turn",
  }), save);
  assert.equal(result.kind, "accepted");
  assert.deepEqual(save.mock.calls[0]?.arguments[0], [...legacy, { id: 3, value: "ニックネームはぽぽ" }]);
  assert.equal(validateMemoryPolicy([{ op: "add", value: "りんごが好き" }]).allowed, false);
});

test("個人情報を尋ねる返答を拒否すると、同じ応答の許可区分も保存しない", async (t) => {
  const history: Anthropic.MessageParam[] = [];
  const save = t.mock.fn(async () => {});
  const result = await runChatTurn("りんごが好き", [], history, async () => ({
    text: JSON.stringify({ reply: "住所を教えてもちゃー！", memoryUpdates: [
      { op: "add", category: "preference", value: "りんごが好き" },
    ] }),
    stopReason: "end_turn",
  }), save);
  assert.equal(result.kind, "rejected");
  assert.doesNotMatch(result.reply, /住所を教えて/);
  assert.equal(save.mock.callCount(), 0);
  assert.deepEqual(history, []);
});
