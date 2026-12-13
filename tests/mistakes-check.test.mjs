import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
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
    "1件目: 日付は実在する日を YYYY-MM-DD（JST）で書く",
    "1件目: 出典は PR（#N、別リポジトリは dooochi8/名前#N）か Linear イシュー（HIRANO-N）だけを書く",
    "1件目: 分類キーは小文字英数字とハイフン（harness.config.json のルール ID か短い英語）",
    "1件目: 指摘の要約が空",
    "1件目: 状態は「記録」「ルール化 HIRANO-N」「ルール化待ち HIRANO-N」「一回限り」「文章のみ: 理由」のどれか",
    "2件目: 列が 4 個ある（5 個にする）",
  ]);
});

test("ルール化・ルール化待ちはイシュー ID を必須にし、文章のみは理由を必須にする", () => {
  for (const state of ["ルール化", "ルール化待ち", "文章のみ", "文章のみ: ", "記録 (再)", "ルール化 HIRANO-600 済み"]) {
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
  assert.deepEqual(problems, ["2件目: 日付の古い順に並べる"]);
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

test("区切り行のない表は失敗する", () => {
  assert.deepEqual(checkLedger("## 台帳\n\n| 日付 | 出典 | 分類キー | 指摘 | 状態 |\n| 2026-11-20 | #260 | raw-timer | 順序を合わせた | 記録 |\n").problems, [
    "表の2行目に区切り行がない",
  ]);
});

test("表の後ろの節に足した行は読み飛ばさず失敗する", () => {
  const first = ["2026-11-20", "#260", "raw-timer", "setTimeout で順序を合わせた", "記録"];
  const { problems } = checkLedger(`${ledger(first)}\n## 集計できていない範囲\n\n本文。\n| 2026-11-22 | #262 | raw-timer | 描画を待った | 記録 |\n`);
  assert.deepEqual(problems, ["ファイルの12行目: 台帳の表の外に表の行がある。行は「## 台帳」の表の末尾に足す"]);
});

test("表の途中に文章や空行を挟んだ後ろの行は読み飛ばさず失敗する", () => {
  const first = ["2026-11-20", "#260", "raw-timer", "setTimeout で順序を合わせた", "記録"];
  const second = "| 2026-11-22 | #262 | raw-timer | 描画を待った | 記録 |";
  for (const between of ["注記", ""]) {
    const { problems } = checkLedger(`${ledger(first)}${between}\n${second}\n`);
    assert.deepEqual(problems, ["ファイルの9行目: 台帳の表の外に表の行がある。行は「## 台帳」の表の末尾に足す"], between);
  }
});

test("先頭の | を省いた行は表の中でも外でも失敗する", () => {
  const first = ["2026-11-20", "#260", "raw-timer", "setTimeout で順序を合わせた", "記録"];
  const second = "2026-11-22 | #262 | raw-timer | 描画を待った | 記録";
  assert.deepEqual(checkLedger(`${ledger(first)}${second}\n`).problems, ["2件目: 行は | で始める"]);
  assert.deepEqual(checkLedger(`${ledger(first)}\n${second} |\n`).problems, [
    "ファイルの9行目: 台帳の表の外に表の行がある。行は「## 台帳」の表の末尾に足す",
  ]);
});

test("見出しより前にある表の行も失敗する", () => {
  const { problems } = checkLedger(`| 2026-11-19 | #259 | raw-timer | 先頭に書いた | 記録 |\n\n${header}`);
  assert.deepEqual(problems, ["ファイルの1行目: 台帳の表の外に表の行がある。行は「## 台帳」の表の末尾に足す"]);
});

test("出典は前後に別の文字があると失敗する", () => {
  for (const source of ["Thermos 指摘 XHIRANO-1", "#260 の指摘", "other/repo#12"]) {
    const { problems } = checkLedger(ledger(["2026-11-20", source, "raw-timer", "setTimeout で順序を合わせた", "記録"]));
    assert.equal(problems.length, 1, source);
    assert.match(problems[0], /出典は/u);
  }
});

test("実在しない日付は失敗する", () => {
  for (const date of ["2026-13-45", "2026-02-30", "2026-00-10"]) {
    const { problems } = checkLedger(ledger([date, "#260", "raw-timer", "setTimeout で順序を合わせた", "記録"]));
    assert.deepEqual(problems, ["1件目: 日付は実在する日を YYYY-MM-DD（JST）で書く"], date);
  }
});

test("指摘の中の | は列の数の誤りとして失敗する", () => {
  const { problems } = checkLedger(ledger(["2026-11-20", "#260", "raw-timer", "a \\| b を使った", "記録"]));
  assert.deepEqual(problems, ["1件目: 列が 6 個ある（5 個にする）"]);
});

test("CLI は台帳に問題がなければ 0、問題があれば 1 で終わる", async () => {
  const script = path.join(repositoryRoot, "scripts/mistakes-check.mjs");
  const committed = spawnSync(process.execPath, [script], { encoding: "utf8" });
  assert.equal(committed.status, 0, committed.stderr);
  assert.match(committed.stdout, /指摘の台帳: \d+ 件/u);
  const directory = await mkdtemp(path.join(tmpdir(), "mistakes-check-"));
  try {
    const file = path.join(directory, "mistakes.md");
    const row = ["2026-11-20", "#260", "raw-timer", "setTimeout で順序を合わせた", "記録"];
    await writeFile(file, ledger(row, row));
    const repeated = spawnSync(process.execPath, [script, file], { encoding: "utf8" });
    assert.equal(repeated.status, 1);
    assert.match(repeated.stderr, /raw-timer が 2 回目/u);
    const missing = spawnSync(process.execPath, [script, path.join(directory, "none.md")], { encoding: "utf8" });
    assert.equal(missing.status, 1);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
