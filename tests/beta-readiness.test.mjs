import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";

import {
  loadAndValidateReadiness,
  validateReadiness,
} from "../scripts/verify-beta-readiness.mjs";

const repositoryRoot = path.resolve(import.meta.dirname, "..");
const header = "| ID | 確認すること | 根拠 | 状態 | 証跡・追跡先 | 誰 |\n|---|---|---|---|---|---|";
const existing = new Set(["tests/present.test.mjs"]);
const options = {
  requiredTestIds: ["T-AAA-01", "T-BBB-01"],
  pathExists: async (reference) => existing.has(reference),
};

function document(rows, steps = "") {
  return `# 表\n\n${header}\n${rows.join("\n")}\n\n## 本人が確かめる手順\n\n${steps}`;
}

const doneRow = "| BR-01 | 局所の確認 | REQ-A / T-AAA-01 | 済 | `tests/present.test.mjs` | 自動 |";
const openRow = "| BR-02 | 実機の確認 | REQ-B / T-BBB-01 | 未 | HIRANO-1 | 本人 |";
const openSteps = "### BR-02\n\n1. 実機で開く。\n";

test("外部ベータ前の確認表が、Phase 0 の26件を網羅し、形・証跡・追跡先・手順の決まりを満たす", async () => {
  const result = await loadAndValidateReadiness(repositoryRoot);

  assert.deepEqual(result.errors, []);
  assert.equal(result.summary.rows, result.summary.済 + result.summary.未 + result.summary.対象外);
  assert.ok(result.summary.rows > 26);
});

test("決まりどおりの最小の表は通る", async () => {
  const result = await validateReadiness(document([doneRow, openRow], openSteps), options);

  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.summary, { rows: 2, 済: 1, 未: 1, 対象外: 0 });
});

test("済の行に証跡が無い・参照切れなら落とす", async () => {
  const noEvidence = "| BR-01 | 局所の確認 | T-AAA-01 | 済 | 試験で確認した | 自動 |";
  const missingFile = "| BR-03 | 別の確認 | T-AAA-01 | 済 | `tests/absent.test.mjs` | 自動 |";
  const result = await validateReadiness(document([noEvidence, openRow, missingFile], openSteps), options);

  assert.ok(result.errors.some((error) => error.startsWith("BR-01: 済の行に証跡")));
  assert.ok(result.errors.some((error) => error === "BR-03: 参照切れ: tests/absent.test.mjs"));
});

test("PR のリンクだけでも済の証跡として認める", async () => {
  const prRow = "| BR-01 | 局所の確認 | T-AAA-01 | 済 | [PR #12](https://github.com/dooochi8/minori_v2/pull/12) | 自動 |";
  const result = await validateReadiness(document([prRow, openRow], openSteps), options);

  assert.deepEqual(result.errors, []);
});

test("未の行に追跡先のイシューが無ければ落とす", async () => {
  const untracked = "| BR-02 | 実機の確認 | T-BBB-01 | 未 | あとで | inner |";
  const result = await validateReadiness(document([doneRow, untracked]), options);

  assert.ok(result.errors.some((error) => error.startsWith("BR-02: 未の行に追跡先")));
});

test("本人の未の行に番号つきの手順が無ければ落とし、本人でない行の手順も落とす", async () => {
  const automatic = "| BR-03 | 自動の確認 | T-AAA-01 | 未 | HIRANO-2 | inner |";
  const steps = "### BR-02\n\n本文だけで番号がない。\n\n### BR-03\n\n1. 手で確かめる。\n";
  const result = await validateReadiness(document([doneRow, openRow, automatic], steps), options);

  assert.ok(result.errors.some((error) => error.startsWith("BR-02: 本人が確かめる行に手順")));
  assert.ok(result.errors.some((error) => error === "BR-02: 手順に番号つきの行がない"));
  assert.ok(result.errors.some((error) => error === "BR-03: 手順があるのに本人の行がない"));
});

test("Phase 0 の Test ID がどの行の根拠にも無ければ落とす", async () => {
  const result = await validateReadiness(document([doneRow]), options);

  assert.ok(result.errors.includes("T-BBB-01: Phase 0 の Test ID が根拠のどの行にもない"));
});

test("状態・誰の語彙、ID の重なり・形、列の数、見出しを確かめる", async () => {
  const badVocabulary = "| BR-01 | 確認 | T-AAA-01 | 済み | `tests/present.test.mjs` | 誰か |";
  const duplicate = "| BR-01 | 確認 | T-BBB-01 | 対象外 | 理由 | 本人 |";
  const badShape = "| BR-1 | 確認 | T-BBB-01 | 対象外 | 理由 | 本人 | 余り |";
  const withoutHeader = document([badVocabulary, duplicate, badShape]).replace(header.split("\n")[0], "| 番号 | 内容 |");
  const result = await validateReadiness(withoutHeader, options);

  assert.ok(result.errors.some((error) => error.startsWith("表の見出しは")));
  assert.ok(result.errors.some((error) => error.startsWith("BR-01: 状態「済み」")));
  assert.ok(result.errors.some((error) => error.startsWith("BR-01: 誰「誰か」")));
  assert.ok(result.errors.includes("BR-01: ID が重なっている"));
  assert.ok(result.errors.includes("BR-1: ID は BR- と2桁の数字にする"));
  assert.ok(result.errors.includes("BR-1: 列の数が見出しと合わない"));
});

test("対象外の行に理由が無ければ落とす", async () => {
  const noReason = "| BR-03 | 確認 | T-AAA-01 | 対象外 |  | 本人 |";
  const result = await validateReadiness(document([doneRow, openRow, noReason], openSteps), options);

  assert.ok(result.errors.includes("BR-03: 対象外の理由がない"));
});

