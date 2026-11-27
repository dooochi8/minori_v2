import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import { checkLedger, ledgerFile, repeatedKeys, repositoryRoot } from "../scripts/mistakes-check.mjs";

const header = "## 台帳\n\n| 日付 | 出典 | 分類キー | 指摘 | 状態 |\n|---|---|---|---|---|\n";
const ledger = (...rows) => `# 指摘の台帳\n\n${header}${rows.map((row) => `| ${row.join(" | ")} |`).join("\n")}\n`;

test("コミット済みの台帳は検査を通る", async () => {
  const { entries, problems } = checkLedger(await readFile(path.join(repositoryRoot, ledgerFile), "utf8"));
  assert.deepEqual(problems, []);
  assert.ok(entries.length > 0);
});

test("初回の記録だけなら通る", () => {
  assert.deepEqual(checkLedger(ledger(["2026-11-20", "#260", "raw-timer", "setTimeout で順序を合わせた", "記録"])).problems, []);
});

test("同じ分類キーの2回目を記録のまま書くと失敗する", () => {
  const { problems } = checkLedger(
    ledger(
      ["2026-11-20", "#260", "raw-timer", "setTimeout で順序を合わせた", "記録"],
      ["2026-11-22", "#262", "raw-timer", "requestAnimationFrame で描画を待った", "記録"],
    ),
  );
  assert.equal(problems.length, 1);
  assert.match(problems[0], /分類キー raw-timer が 2 回目.*mistake-to-rule/u);
});

test("2回目を一回限りにしても失敗する", () => {
  const { problems } = checkLedger(
    ledger(
      ["2026-11-20", "#260", "raw-timer", "setTimeout で順序を合わせた", "一回限り"],
      ["2026-11-22", "#262", "raw-timer", "requestAnimationFrame で描画を待った", "一回限り"],
    ),
  );
  assert.match(problems.join("\n"), /raw-timer が 2 回目/u);
});

test("2回目の最後の行をルール化待ち・ルール化・文章のみにすると通る", () => {
  for (const state of ["ルール化待ち HIRANO-600", "ルール化 HIRANO-600", "文章のみ: 判断が要る"]) {
    const result = checkLedger(
      ledger(
        ["2026-11-20", "#260", "raw-timer", "setTimeout で順序を合わせた", "記録"],
        ["2026-11-22", "#262", "raw-timer", "requestAnimationFrame で描画を待った", state],
      ),
    );
    assert.deepEqual(result.problems, [], state);
    assert.deepEqual(repeatedKeys(result.entries), [{ key: "raw-timer", count: 2, state }]);
  }
});

test("ルール化した後に3回目が記録のままなら失敗する", () => {
  const { problems } = checkLedger(
    ledger(
      ["2026-11-20", "#260", "raw-timer", "setTimeout で順序を合わせた", "記録"],
      ["2026-11-22", "#262", "raw-timer", "requestAnimationFrame で描画を待った", "ルール化 HIRANO-600"],
      ["2026-11-25", "#270", "raw-timer", "setInterval でポーリングした", "記録"],
    ),
  );
  assert.match(problems.join("\n"), /raw-timer が 3 回目/u);
});

test("形式の誤りを行番号つきで出す", () => {
  const { problems } = checkLedger(
    ledger(
      ["11/20", "Thermos", "Raw Timer", "", "未対応"],
      ["2026-11-21", "#261", "body-null", "列が足りない"],
    ),
  );
  assert.deepEqual(problems, [
    "1行目: 日付は YYYY-MM-DD（JST）で書く",
    "1行目: 出典に PR（#N）か Linear イシュー（HIRANO-N）を書く",
    "1行目: 分類キーは小文字英数字とハイフン（harness.config.json のルール ID か短い英語）",
    "1行目: 指摘の要約が空",
    "1行目: 状態は「記録」「ルール化 HIRANO-N」「ルール化待ち HIRANO-N」「一回限り」「文章のみ: 理由」のどれか",
    "2行目: 列が 4 個ある（5 個にする）",
  ]);
});

test("ルール化・ルール化待ちはイシュー ID を必須にし、文章のみは理由を必須にする", () => {
  for (const state of ["ルール化", "ルール化待ち", "文章のみ", "文章のみ: "]) {
    const { problems } = checkLedger(ledger(["2026-11-20", "#260", "raw-timer", "setTimeout で順序を合わせた", state]));
    assert.equal(problems.length, 1, state);
    assert.match(problems[0], /状態は/u);
  }
});

test("日付が古い順でなければ失敗する", () => {
  const { problems } = checkLedger(
    ledger(
      ["2026-11-22", "#262", "raw-timer", "requestAnimationFrame で描画を待った", "記録"],
      ["2026-11-20", "#260", "body-null", "body === null で判定した", "記録"],
    ),
  );
  assert.deepEqual(problems, ["2行目: 日付の古い順に並べる"]);
});

test("出典は別リポジトリの PR と Linear イシューも受け付ける", () => {
  const { problems } = checkLedger(
    ledger(
      ["2026-11-20", "dooochi8/dev-base#12", "raw-timer", "setTimeout で順序を合わせた", "記録"],
      ["2026-11-21", "HIRANO-521", "body-null", "body === null で判定した", "記録"],
    ),
  );
  assert.deepEqual(problems, []);
});

test("見出しや列の並びが違えば失敗する", () => {
  assert.deepEqual(checkLedger("# 台帳なし\n").problems, ["見出し「## 台帳」がない"]);
  assert.deepEqual(checkLedger("## 台帳\n\n| 日付 | 分類キー | 出典 | 指摘 | 状態 |\n|---|---|---|---|---|\n").problems, [
    "表の列は 日付 / 出典 / 分類キー / 指摘 / 状態 にする",
  ]);
});
