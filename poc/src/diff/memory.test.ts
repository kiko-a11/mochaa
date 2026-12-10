import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { applyMemoryUpdates, loadMemories, parseResponse, saveMemories } from "./memory.js";

const initial = [
  { id: 1, value: "りんごが好き" },
  { id: 2, value: "うさぎが好き" },
  { id: 3, value: "きょうりゅうが好き" },
];

test("追加・訂正・削除を適用し、無関係な記憶と既存IDを維持する", () => {
  const { reply, memoryUpdates } = parseResponse(JSON.stringify({
    reply: "わかったもちゃー！",
    memoryUpdates: [
      { op: "add", value: "ねこが好き" },
      { op: "update", id: 1, value: "いちごが好き" },
      { op: "delete", id: 2 },
    ],
  }), "end_turn");
  const next = applyMemoryUpdates(initial, memoryUpdates);
  assert.equal(reply, "わかったもちゃー！");
  assert.deepEqual(next.slice(0, 2), [
    { id: 1, value: "いちごが好き" },
    initial[2],
  ]);
  assert.equal(next[2]?.value, "ねこが好き");
  assert.ok(next[2]?.id && !initial.some(({ id }) => id === next[2]?.id));
  assert.deepEqual(applyMemoryUpdates(initial, []), initial);
});

test("不正な差分は一部も適用しない", () => {
  const before = structuredClone(initial);
  for (const invalid of [
    { op: "replace", id: 1, value: "いちご" },
    { op: "delete", id: 999 },
    { op: "delete", id: 2 },
    { op: "add", id: "model-id", value: "ねこ" },
    { op: "add", value: " " },
    { op: "add", value: "あ".repeat(101) },
    { op: "add", value: "りんごが好き" },
  ]) {
    assert.throws(() => applyMemoryUpdates(initial, [{ op: "delete", id: 2 }, invalid]));
    assert.deepEqual(initial, before);
  }
  assert.throws(() => applyMemoryUpdates(initial, undefined));
});

test("差分適用後の上限は20件", () => {
  const memories = Array.from({ length: 20 }, (_, index) => ({
    id: index + 1,
    value: `記憶${index}`,
  }));
  const add = { op: "add", value: "あ".repeat(100) };
  assert.throws(() => applyMemoryUpdates(memories, [add]));
  assert.equal(applyMemoryUpdates(memories, [add, { op: "delete", id: 1 }]).length, 20);
});

test("不正JSON、空の返答、出力打ち切りを拒否する", () => {
  assert.throws(() => parseResponse("{", "end_turn"));
  assert.throws(() => parseResponse('{"reply":" ","memoryUpdates":[]}', "end_turn"));
  assert.throws(() => parseResponse('{"reply":"もちゃー","memoryUpdates":[]}', "max_tokens"));
});

test("説明文付きの単一JSONコードブロックを受け入れ、複数候補は拒否する", () => {
  const body = '回答です。\n```json\n{"reply":"もちゃー","memoryUpdates":[]}\n```';
  assert.deepEqual(parseResponse(body, "end_turn").memoryUpdates, []);
  assert.throws(() => parseResponse(`${body}\n${body}`, "end_turn"));
});

test("旧文字列IDを読み込み時に変換し、数値IDと記憶本文を維持する", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "mochaa-legacy-"));
  t.after(() => rm(dir, { recursive: true }));
  const path = join(dir, "memory-diff.json");
  const legacy = JSON.stringify({ memories: [
    { id: "36f3f943-2776-4739-82d6-4952f5c6bb97", value: "りんごが好き" },
    { id: 1, value: "うさぎが好き" },
  ] });
  await writeFile(path, legacy);
  const migrated = await loadMemories(path);
  assert.deepEqual(migrated, [{ id: 2, value: "りんごが好き" }, { id: 1, value: "うさぎが好き" }]);
  assert.equal(await readFile(path, "utf8"), legacy);
  const next = applyMemoryUpdates(migrated, [
    { op: "delete", id: 2 }, { op: "add", value: "ねこが好き" }, { op: "add", value: "いぬが好き" },
  ]);
  assert.deepEqual(next.map(({ id }) => id), [1, 3, 4]);
  await saveMemories(next, path);
  assert.deepEqual(await loadMemories(path), next);
});

test("挨拶は空差分で維持し、削除は応答に含まれるIDの記憶だけを消す", () => {
  const greeting = parseResponse(
    '{"reply":"げんきでうれしいもちゃー！","memoryUpdates":[]}',
    "end_turn",
  );
  const unchanged = applyMemoryUpdates(initial, greeting.memoryUpdates);
  assert.deepEqual(unchanged, initial);

  const forget = parseResponse(
    '{"reply":"わかったもちゃー","memoryUpdates":[{"op":"delete","id":2}]}',
    "end_turn",
  );
  assert.deepEqual(applyMemoryUpdates(unchanged, forget.memoryUpdates), [initial[0], initial[2]]);
  assert.throws(() => applyMemoryUpdates(initial, undefined), /memoryUpdates が配列ではありません/);
  assert.throws(
    () => applyMemoryUpdates(initial, [{ op: "delete", id: 999 }]),
    /対象IDが見つかりません/,
  );
});

test("保存と再読込、破損ファイル、保存失敗を一時ディレクトリで確認する", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "mochaa-diff-"));
  t.after(() => rm(dir, { recursive: true }));
  const path = join(dir, "memory-diff.json");
  assert.deepEqual(await loadMemories(path), []);
  await saveMemories(initial, path);
  const next = applyMemoryUpdates(initial, [{ op: "delete", id: 2 }]);
  await saveMemories(next, path);
  assert.deepEqual(await loadMemories(path), next);

  const saved = await readFile(path, "utf8");
  await assert.rejects(saveMemories([initial[0]!, initial[0]!], path));
  assert.equal(await readFile(path, "utf8"), saved);

  const blocked = join(dir, "blocked");
  await mkdir(blocked);
  const existing = join(blocked, "existing");
  await writeFile(existing, saved);
  await assert.rejects(saveMemories(initial, blocked));
  assert.equal(await readFile(existing, "utf8"), saved);
  assert.deepEqual((await readdir(dir)).sort(), ["blocked", "memory-diff.json"]);

  await writeFile(path, "{");
  await assert.rejects(loadMemories(path));
  assert.equal(await readFile(path, "utf8"), "{");
});
