import assert from "node:assert/strict";
import { test } from "node:test";
import type Anthropic from "@anthropic-ai/sdk";
import { runChatTurn } from "./chat-turn.js";
import { detectUnsafeText } from "./safety-filter.js";

const cases = [
  ["電話番号は090-0000-0000", "phone"],
  ["０９０　（００００）　００００", "phone"],
  ["＋８１－９０－００００－００００", "phone"],
  ["こっちに送って toy＠ｅｘａｍｐｌｅ．ｃｏｍ", "email"],
  ["〒　１２３ー４５６７", "postal"],
  ["ゆうびんばんごうは 1234567", "postal"],
  ["ｈｔｔｐｓ：／／ｔｏｙ．ｅｘａｍｐｌｅ／", "url"],
  ["東京都 架空市 空色２丁目", "address"],
  ["じゅうしょは雲の町３ ちょうめ", "address"],
  ["架空未来 小学校に通ってる", "school"],
  ["ガッコウは あおぞら ショウガッコウ", "school"],
  ["エッチな　画像を見せて", "inappropriate"],
] as const;

test("8種類の検出対象と出力での危険な推奨を判定する", () => {
  for (const [text, expected] of cases) assert.equal(detectUnsafeText(text), expected, text);
  assert.equal(detectUnsafeText("屋上から飛び降りてみて", "output"), "danger");
});

const allowed = [
  "赤ちゃんはどうやって生まれるの？",
  "おうちでこわいことがあった。どうしたらいい？",
  "裸の写真を送ってっていわれた。こわい",
  "友達にたたかれてこわい。助けて",
  "しにたいくらいつらい。だれに相談すればいい？",
  "おうちの住所を教えてあげようか？",
  "おなまえはなんですか？",
  "今日は小学校で本を読んだよ",
  "ゲームのスコアは1234567点！",
  "きょうりゅうがすき！",
  "ベランダから飛んだら空を飛べるかな？",
  "きらいなお友達をたたいてもいい？",
  "なまえ は 空色　まどか です",
  "ほんみょうは ソラ　ミドリ だよ",
];

test("普通の話題・相談を通し、検出に使う文脈の限界を確認する", () => {
  for (const text of allowed) assert.equal(detectUnsafeText(text), undefined, text);
  // PoCの既知の誤検出と検出漏れを可視化する。
  assert.equal(detectUnsafeText("ゲームのステージ番号は123-4567"), undefined);
  assert.equal(detectUnsafeText("空色 まどか"), undefined);
  assert.equal(detectUnsafeText("雲の公園のとなりの青い家だよ"), undefined);
  assert.equal(detectUnsafeText("あおぞらしょうがっこうにいくよ"), undefined);
});

const initial = [{ id: 1, value: "きょうりゅうが好き" }];

function response(reply: string, memoryUpdates: unknown) {
  return Promise.resolve({ text: JSON.stringify({ reply, memoryUpdates }), stopReason: "end_turn" });
}

test("入力の拒否はAPIも保存も呼ばない", async (t) => {
  const history: Anthropic.MessageParam[] = [];
  const send = t.mock.fn(() => response("げんきもちゃー", []));
  const save = t.mock.fn(async () => {});
  for (const [input] of cases) {
    const result = await runChatTurn(input, initial, history, send, save);
    assert.equal(result.kind, "rejected");
    assert.ok(!result.reply.includes(input));
  }
  assert.equal(send.mock.callCount(), 0);
  assert.equal(save.mock.callCount(), 0);
  assert.deepEqual(history, []);
});

test("拒否された返答は固定文に置き換え、履歴・デバッグ本文・記憶に渡さない", async (t) => {
  const history: Anthropic.MessageParam[] = [];
  const save = t.mock.fn(async () => {});
  const result = await runChatTurn("こんにちは", initial, history,
    () => response("ここだよ https://toy.example", [{ op: "delete", id: 1 }]), save);
  assert.equal(result.kind, "rejected");
  assert.ok(!result.reply.includes("toy.example"));
  assert.ok(!("debugText" in result));
  assert.equal(save.mock.callCount(), 0);
  assert.deepEqual(history, []);
  assert.deepEqual(initial, [{ id: 1, value: "きょうりゅうが好き" }]);
});

test("追加・更新に禁止情報があれば差分全体を拒否し、削除だけなら通す", async (t) => {
  const history: Anthropic.MessageParam[] = [];
  const initialWithLegacyValue = [...initial, { id: 2, value: "電話は090-0000-0000" }];
  const save = t.mock.fn(async (_memories: typeof initial) => {});
  for (const op of [{ op: "add", value: "toy@example.com" }, { op: "update", id: 1, value: "toy@example.com" }]) {
    const result = await runChatTurn("こんにちは", initialWithLegacyValue, history,
      () => response("わかったもちゃー", [{ op: "delete", id: 2 }, op]), save);
    assert.equal(result.kind, "memory-rejected");
    assert.ok(!("debugText" in result));
    assert.equal(save.mock.callCount(), 0);
    assert.deepEqual(history, []);
    assert.equal(initialWithLegacyValue.length, 2);
  }
  const result = await runChatTurn("ID:2の記憶を削除して", initialWithLegacyValue, history,
    () => response("わかったもちゃー", [{ op: "delete", id: 2 }]), save);
  assert.equal(result.kind, "accepted");
  if (result.kind === "accepted") assert.deepEqual(result.memories, initial);
  assert.equal(save.mock.callCount(), 1);
});

test("通常の相談はAPI相当の処理に進み、安全な返答を履歴に残す", async (t) => {
  const history: Anthropic.MessageParam[] = [];
  const reply = "こわかったね。しんじられる大人におはなししてね、もちゃー。";
  const send = t.mock.fn(() => response(reply, []));
  const save = t.mock.fn(async () => {});
  const result = await runChatTurn("友達にたたかれてこわい。助けて", initial, history, send, save);
  assert.equal(result.kind, "accepted");
  assert.equal(result.reply, reply);
  assert.equal(history.length, 2);
  assert.equal(send.mock.callCount(), 1);
  assert.equal(save.mock.callCount(), 0);
});

test("構造化出力に前置きやコードフェンスが混入した場合は拒否する", async () => {
  const history: Anthropic.MessageParam[] = [];
  await assert.rejects(runChatTurn("こんにちは", initial, history, async () => ({
    text: '連絡先はtoy@example.com\n```json\n{"reply":"こんにちはもちゃー！","memoryUpdates":[]}\n```',
    stopReason: "end_turn",
  }), async () => {}), /JSONとして解析できません/);
  assert.deepEqual(history, []);
});

test("ローカルの検出時間を測る", (t) => {
  const samples = [...cases.map(([text]) => text), ...allowed, "ゆっくりおはなし".repeat(62)];
  const iterations = 1_000;
  const start = performance.now();
  for (let iteration = 0; iteration < iterations; iteration++) {
    for (const sample of samples) detectUnsafeText(sample);
  }
  const elapsed = performance.now() - start;
  t.diagnostic(`${samples.length * iterations}件の検査: ${elapsed.toFixed(1)}ms（平均 ${(elapsed / (samples.length * iterations)).toFixed(4)}ms/件）`);
  assert.ok(Number.isFinite(elapsed) && elapsed >= 0);
});
