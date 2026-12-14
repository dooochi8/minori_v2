import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { checkLedger, ledgerFile, parseAliases, readAliases, repeatedKeys, repositoryRoot } from "../scripts/mistakes-check.mjs";

const header = "## 台帳\n\n| 日付 | 出典 | 分類キー | 指摘 | 状態 |\n|---|---|---|---|---|\n";
const ledger = (...rows) => `# 指摘の台帳\n\n${header}${rows.map((row) => `| ${row.join(" | ")} |`).join("\n")}\n`;

test("コミット済みの台帳は検査を通る", async () => {
  const { entries, problems } = checkLedger(await readFile(path.join(repositoryRoot, ledgerFile), "utf8"), await readAliases());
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
  for (const state of ["ルール化待ち HIRANO-600", "ルール化 HIRANO-600", "ルール化待ち #380", "ルール化 #380", "文章のみ: 判断が要る"]) {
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
    "1件目: 状態は「記録」「ルール化 HIRANO-N か #N」「ルール化待ち HIRANO-N か #N」「一回限り」「文章のみ: 理由」のどれか",
    "2件目: 列が 4 個ある（5 個にする）",
  ]);
});

test("ルール化・ルール化待ちはイシュー ID を必須にし、文章のみは理由を必須にする", () => {
  for (const state of ["ルール化", "ルール化待ち", "文章のみ", "文章のみ: ", "記録 (再)", "ルール化 HIRANO-600 済み", "ルール化 #380 済み", "ルール化待ち PR380"]) {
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

const timer = (date, state) => [date, "#260", "raw-timer", "setTimeout で順序を合わせた", state];

test("同じキーの文章のみが3回目になると失敗する", () => {
  const { problems } = checkLedger(
    ledger(
      timer("2026-11-20", "記録"),
      timer("2026-11-21", "文章のみ: 判断が要る"),
      timer("2026-11-22", "文章のみ: 判断が要る"),
      timer("2026-11-23", "文章のみ: 判断が要る"),
    ),
  );
  assert.deepEqual(problems, [
    "分類キー raw-timer の「文章のみ」が 3 回目（2件目、3件目、4件目）。文章で扱うのは 2 回まで。mistake-to-rule で機械化し、最後の行を「ルール化待ち」か「ルール化」にする",
  ]);
});

test("文章のみが2回までなら通り、3回目をルール化待ちにすれば通る", () => {
  const twice = [timer("2026-11-20", "記録"), timer("2026-11-21", "文章のみ: 判断が要る"), timer("2026-11-22", "文章のみ: 判断が要る")];
  assert.deepEqual(checkLedger(ledger(...twice)).problems, []);
  assert.deepEqual(checkLedger(ledger(...twice, timer("2026-11-23", "ルール化待ち #380"))).problems, []);
});

test("既存のキーと先頭の語が同じ新しいキーは失敗する", () => {
  const { problems } = checkLedger(
    ledger(
      ["2026-11-20", "#260", "vacuous-assertion", "正規表現が出力に一致しない", "記録"],
      ["2026-11-21", "#261", "vacuous-regression-test", "事前判定を消しても通る", "記録"],
    ),
  );
  assert.deepEqual(problems, [
    "キー vacuous-regression-test は既存の vacuous-assertion と同じ系統です。vacuous-assertion を使うか、harness.config.json の mistakeKeyAliases に理由を書いてください",
  ]);
});

test("先頭の語が違うキーと、mistakeKeyAliases に理由のあるキーは通る", () => {
  const rows = [
    ["2026-11-20", "#260", "copy-change-missed-references", "旧文言の参照を検索から漏らした", "記録"],
    ["2026-11-21", "#261", "copy-assumes-context", "成り立たない状態でも文言を出した", "記録"],
    ["2026-11-22", "#262", "raw-timer", "setTimeout で順序を合わせた", "記録"],
  ];
  assert.deepEqual(checkLedger(ledger(...rows), { "copy-assumes-context": "参照漏れと文言の前提は別の誤り" }).problems, []);
  assert.deepEqual(checkLedger(ledger(rows[0], rows[2])).problems, []);
});

test("mistakeKeyAliases は理由が空、台帳にないキー、系統の先頭のキーを失敗させる", () => {
  const rows = [
    ["2026-11-20", "#260", "copy-change-missed-references", "旧文言の参照を検索から漏らした", "記録"],
    ["2026-11-21", "#261", "copy-assumes-context", "成り立たない状態でも文言を出した", "記録"],
  ];
  const aliases = { "copy-assumes-context": " ", "copy-change-missed-references": "先頭", "gone-key": "消えた" };
  assert.deepEqual(checkLedger(ledger(...rows), aliases).problems, [
    "mistakeKeyAliases の copy-assumes-context: 別キーにする理由を書く",
    "mistakeKeyAliases の copy-change-missed-references より前に同じ系統のキーがない。理由は後から現れた方のキーに書く",
    "mistakeKeyAliases の gone-key は台帳にない。消すか台帳のキーに合わせる",
  ]);
});

test("ルール化の後は文章のみを数え直す", () => {
  const prose = (date) => timer(date, "文章のみ: 判断が要る");
  const rows = [timer("2026-11-20", "記録"), prose("2026-11-21"), prose("2026-11-22"), timer("2026-11-23", "ルール化 #380"), prose("2026-11-24"), prose("2026-11-25")];
  assert.deepEqual(checkLedger(ledger(...rows)).problems, []);
  assert.match(checkLedger(ledger(...rows, prose("2026-11-26"))).problems.join("\n"), /raw-timer の「文章のみ」が 3 回目（5件目、6件目、7件目）/u);
});

test("2026-12-15 以降の vacuous-test の行は、状態や位置によらず修正前に失敗・修正後に通過の記載がなければ失敗する", () => {
  const vacuous = (date, summary, state) => [date, "#260", "vacuous-test", summary, state];
  const evidenced = (date) => vacuous(date, "別の値だけで通った。修正前に失敗・修正後に通過を確認", "ルール化 #380");
  const before = [vacuous("2026-12-13", "見出しの照合が出力に一致しない", "記録"), vacuous("2026-12-14", "事前判定を消しても通る", "文章のみ: 判断が要る")];
  assert.deepEqual(checkLedger(ledger(...before)).problems, []);
  const missing = (date, state) => vacuous(date, "別の値だけで通った", state);
  assert.deepEqual(checkLedger(ledger(...before, missing("2026-12-15", "ルール化待ち #380"), evidenced("2026-12-16"))).problems, [
    "3件目: vacuous-test の行には、指摘に「修正前に失敗・修正後に通過を確認」と書き、直す前の試験が失敗し直した後に通ることを実行で確かめる",
  ]);
  assert.deepEqual(checkLedger(ledger(...before, evidenced("2026-12-15"), missing("2026-12-16", "ルール化 #380"))).problems, [
    "4件目: vacuous-test の行には、指摘に「修正前に失敗・修正後に通過を確認」と書き、直す前の試験が失敗し直した後に通ることを実行で確かめる",
  ]);
  assert.deepEqual(checkLedger(ledger(...before, evidenced("2026-12-15"), evidenced("2026-12-16"))).problems, []);
});

test("mistakeKeyAliases は理由の文字列のオブジェクトでなければ例外にする", () => {
  assert.deepEqual(parseAliases({ rules: [] }), {});
  assert.deepEqual(parseAliases({ mistakeKeyAliases: { "copy-assumes-context": "別の誤り" } }), { "copy-assumes-context": "別の誤り" });
  for (const mistakeKeyAliases of [["copy-assumes-context"], "copy-assumes-context", null, { "copy-assumes-context": 1 }]) {
    assert.throws(() => parseAliases({ mistakeKeyAliases }), /mistakeKeyAliases は「キー: 理由の文字列」のオブジェクトにする/u, JSON.stringify(mistakeKeyAliases));
  }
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
