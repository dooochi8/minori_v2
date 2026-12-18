import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";

import { loadAndValidateReadiness, repositoryFileChecker, validateReadiness } from "../scripts/verify-beta-readiness.mjs";

const repositoryRoot = path.resolve(import.meta.dirname, "..");
const header = "| ID | 確認すること | 根拠 | 状態 | 証跡・追跡先 | 誰 |\n|---|---|---|---|---|---|";
const files = new Set(["tests/present.test.mjs", "../../etc/passwd"]);
const options = {
  requiredTestIds: ["T-AAA-01", "T-BBB-01"],
  knownTestIds: new Set(["T-AAA-01", "T-BBB-01", "T-CCC-01"]),
  isFile: async (reference) => files.has(reference),
};

const doneRow = "| BR-01 | 局所の確認 | REQ-A / T-AAA-01 | 済 | `tests/present.test.mjs` | 自動 |";
const openRow = "| BR-02 | 実機の確認 | REQ-B / T-BBB-01 | 未 | HIRANO-1 | 本人 |";
const openSteps = "### BR-02\n\n1. 実機で開く。\n";

function document(rows, steps = openSteps, tables = []) {
  const extra = tables.map((rowsOfTable) => `\n## 別の表\n\n${header}\n${rowsOfTable.join("\n")}\n`).join("");
  return `# 表\n\n${header}\n${rows.join("\n")}\n${extra}\n## 本人が確かめる手順\n\n${steps}\n## 実行記録\n\n| 記録 | 対象 |\n|---|---|\n| R-01 | 何でも |\n`;
}

async function errorsOf(markdown) {
  return (await validateReadiness(markdown, options)).errors;
}

test("リポジトリの外部ベータ前の確認表が、Phase 0 の26件の網羅、形、証跡、追跡先、手順の決まりを満たす", async () => {
  const result = await loadAndValidateReadiness(repositoryRoot);

  assert.deepEqual(result.errors, []);
});

test("決まりどおりの最小の表は通り、表ごとの行を数える", async () => {
  const result = await validateReadiness(document([doneRow], openSteps, [[openRow]]), options);

  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.summary, { rows: 2, 済: 1, 未: 1, 対象外: 0 });
});

test("済の行に証跡が無いと落とす", async () => {
  const noEvidence = "| BR-01 | 局所の確認 | T-AAA-01 | 済 | 試験で確認した | 自動 |";

  assert.ok((await errorsOf(document([noEvidence, openRow]))).some((error) => error.startsWith("BR-01: 済の行に証跡")));
});

test("証跡のパスは実在するリポジトリ内のファイルだけを認め、未の行のパスも確かめる", async () => {
  const outside = "| BR-01 | 確認 | T-AAA-01 | 済 | `../../etc/passwd` | 自動 |";
  const missing = "| BR-03 | 確認 | T-CCC-01 | 未 | HIRANO-2、`tests/absent.test.mjs` | inner |";
  const errors = await errorsOf(document([outside, openRow, missing]));

  assert.ok(errors.includes("BR-01: 参照切れ: ../../etc/passwd"));
  assert.ok(errors.includes("BR-03: 参照切れ: tests/absent.test.mjs"));
});

test("実在の確認はファイルだけを認め、ディレクトリと無いパスを認めない", async () => {
  const isFile = repositoryFileChecker(repositoryRoot);

  assert.equal(await isFile("docs/release.md"), true);
  assert.equal(await isFile("docs"), false);
  assert.equal(await isFile("docs/does-not-exist.md"), false);
});

test("PR のリンクは証跡になり、表示と URL の番号が違えば落とす", async () => {
  const pr = "| BR-01 | 確認 | T-AAA-01 | 済 | [PR #12](https://github.com/dooochi8/minori_v2/pull/12) | 自動 |";
  const mismatched = "| BR-03 | 確認 | T-CCC-01 | 済 | [PR #12](https://github.com/dooochi8/minori_v2/pull/999) | 自動 |";

  assert.deepEqual(await errorsOf(document([pr, openRow])), []);
  assert.ok((await errorsOf(document([pr, openRow, mismatched]))).includes("BR-03: PR のリンクの表示 #12 と URL の番号 999 が違う"));
});

test("本人の済の行は、イシューと日付の記録を証跡として認め、日付が無ければ落とす", async () => {
  const recorded = "| BR-03 | 本番で確認 | T-CCC-01 | 済 | HIRANO-9 のコメント（2026-12-17 11:44 JST） | 本人 |";
  const undated = "| BR-04 | 本番で確認 | T-CCC-01 | 済 | HIRANO-9 のコメント | 本人 |";
  const automatic = "| BR-05 | 自動の確認 | T-CCC-01 | 済 | HIRANO-9 のコメント（2026-12-17） | 自動 |";
  const errors = await errorsOf(document([doneRow, openRow, recorded, undated, automatic]));

  assert.ok(!errors.some((error) => error.startsWith("BR-03:")));
  assert.ok(errors.some((error) => error.startsWith("BR-04: 済の行に証跡")));
  assert.ok(errors.some((error) => error.startsWith("BR-05: 済の行に証跡")));
});

test("未の行に追跡先のイシューが無ければ落とす", async () => {
  const untracked = "| BR-02 | 実機の確認 | T-BBB-01 | 未 | あとで | inner |";

  assert.ok((await errorsOf(document([doneRow, untracked], ""))).some((error) => error.startsWith("BR-02: 未の行に追跡先")));
});

test("本人の未の行に、手順の節の番号つきの行が無ければ落とす", async () => {
  const outsideSection = `${document([doneRow, openRow], "")}\n### BR-02\n\n1. 節の外に書いた手順。\n`;
  const insideCode = document([doneRow, openRow], "### BR-02\n\n```\n1. コードの中の行。\n```\n");

  assert.ok((await errorsOf(outsideSection)).some((error) => error.startsWith("BR-02: 本人が確かめる行に手順")));
  assert.ok((await errorsOf(insideCode)).some((error) => error.startsWith("BR-02: 本人が確かめる行に手順")));
});

test("手順の中のコードブロックの # で手順の節を切らない", async () => {
  const steps = "### BR-02\n\n```bash\n# 開発\nnode x.mjs\n```\n\n1. 結果を書く。\n";

  assert.deepEqual(await errorsOf(document([doneRow, openRow], steps)), []);
});

test("手順の見出しの重なり、形の違う見出し、本人でない行の手順を落とす", async () => {
  const automatic = "| BR-03 | 自動の確認 | T-CCC-01 | 未 | HIRANO-2 | inner |";
  const steps = `${openSteps}\n### BR-02\n\n1. もう一度。\n\n### BR-02 と BR-03\n\n1. まとめた手順。\n\n### BR-03\n\n1. 手で確かめる。\n`;
  const errors = await errorsOf(document([doneRow, openRow, automatic], steps));

  assert.ok(errors.includes("BR-02: 手順の見出しが重なっている"));
  assert.ok(errors.includes("手順の見出し「### BR-02 と BR-03」は「### BR-NN」だけにする"));
  assert.ok(errors.includes("BR-03: 手順があるのに本人の行がない"));
});

test("Phase 0 の Test ID が対象外の行にしか無ければ網羅として数えない", async () => {
  const outOfScope = "| BR-02 | 確認 | T-BBB-01 | 対象外 | 本人が判定する | 本人 |";

  assert.ok((await errorsOf(document([doneRow, outOfScope], ""))).includes("T-BBB-01: Phase 0 の Test ID が済か未の行の根拠にない"));
});

test("要件に無い Test ID を根拠に書いたら落とす", async () => {
  const typo = "| BR-03 | 確認 | T-ZZZ-99 | 未 | HIRANO-3 | inner |";

  assert.ok((await errorsOf(document([doneRow, openRow, typo]))).includes("BR-03: 要件に無い Test ID T-ZZZ-99"));
});

test("表の中の行は ID の形が違っても読み飛ばさない", async () => {
  const fullWidthHyphen = "| BR‐03 | 確認 | T-CCC-01 | なし | 理由 | 誰か |";
  const lowerCase = "  | br-04 | 確認 | T-CCC-01 | 未 | HIRANO-4 | inner |";
  const errors = await errorsOf(document([doneRow, openRow, fullWidthHyphen, lowerCase]));

  assert.ok(errors.includes("BR‐03: ID は BR- と2桁の数字にする"));
  assert.ok(errors.includes("BR‐03: 状態「なし」は 済・未・対象外 のどれかにする"));
  assert.ok(errors.includes("BR‐03: 誰「誰か」は 自動・inner・本人 のどれかにする"));
  assert.ok(errors.includes("br-04: ID は BR- と2桁の数字にする"));
});

test("列の数が合わない行は1件だけ報告し、ID の重なりを落とす", async () => {
  const short = "| BR-03 | 確認 | T-CCC-01 | 未 |";
  const duplicate = "| BR-01 | 確認 | T-CCC-01 | 対象外 | 理由 | 本人 |";
  const errors = await errorsOf(document([doneRow, openRow, short, duplicate]));

  assert.deepEqual(errors.filter((error) => error.startsWith("BR-03")), ["BR-03: 列の数が見出しと合わない"]);
  assert.ok(errors.includes("BR-01: ID が重なっている"));
});

test("2つめ以降の表の見出しも照合する", async () => {
  const swapped = document([doneRow], openSteps, [[openRow]]).replace(
    /(## 別の表\n\n)\| ID \| 確認すること \| 根拠 \|/u,
    "$1| ID | 根拠 | 確認すること |",
  );

  assert.ok((await errorsOf(swapped)).some((error) => error.startsWith("表の見出し「ID | 根拠 | 確認すること")));
});

test("対象外の行に理由が無ければ落とす", async () => {
  const noReason = "| BR-03 | 確認 | T-CCC-01 | 対象外 |  | 本人 |";

  assert.ok((await errorsOf(document([doneRow, openRow, noReason]))).includes("BR-03: 対象外の理由がない"));
});
