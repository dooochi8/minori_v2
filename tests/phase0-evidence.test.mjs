import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import {
  loadAndValidateEvidence,
  validateEvidenceData,
} from "../scripts/verify-phase0-evidence.mjs";

const repositoryRoot = path.resolve(import.meta.dirname, "..");
const evidencePath = path.join(
  repositoryRoot,
  "docs/verification/phase0/evidence-matrix.json",
);

test("Phase 0対象を重複なく網羅し、参照と証跡境界が有効である", async () => {
  const result = await loadAndValidateEvidence(repositoryRoot, evidencePath);

  assert.equal(result.errors.length, 0, result.errors.join("\n"));
  assert.equal(result.summary.decision, "未判定");
  assert.equal(result.summary.phase0RequirementCount, 26);
  assert.equal(result.summary.phase0AcceptanceTestCount, 8);
});

test("重複、参照切れ、ローカル試験による数値基準代替を拒否する", async () => {
  const original = JSON.parse(await readFile(evidencePath, "utf8"));
  const broken = structuredClone(original);
  broken.records.push(structuredClone(broken.records[0]));
  broken.records[0].evidence[0].references.push("docs/does-not-exist.md");
  broken.records.find((record) => record.testId === "T-AUTH-01")
    .acceptance.status = "確認済み";

  const errors = await validateEvidenceData(repositoryRoot, broken);

  assert.ok(errors.some((error) => error.includes("重複")));
  assert.ok(errors.some((error) => error.includes("参照切れ")));
  assert.ok(errors.some((error) => error.includes("数値受入")));
});

test("未取得の実費や重大欠陥数を0として補完した資料を拒否する", async () => {
  const original = JSON.parse(await readFile(evidencePath, "utf8"));
  const broken = structuredClone(original);
  broken.gates.actualCostYen = 0;
  broken.gates.knownMajorDefects = 0;

  const errors = await validateEvidenceData(repositoryRoot, broken);

  assert.ok(errors.some((error) => error.includes("実費0円")));
  assert.ok(errors.some((error) => error.includes("重大欠陥0件")));
});

test("基点より後のPRを証跡へ混入できない", async () => {
  const original = JSON.parse(await readFile(evidencePath, "utf8"));
  const broken = structuredClone(original);
  broken.records[0].evidence[0].prUrl = "https://github.com/dooochi8/minori_v2/pull/26";

  const errors = await validateEvidenceData(repositoryRoot, broken);

  assert.ok(errors.some((error) => error.includes("基点外PR")));
});

test("CLIは検査済みJSONの要約を出力できる", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "phase0-evidence-"));
  const copyPath = path.join(directory, "matrix.json");
  await writeFile(copyPath, await readFile(evidencePath));
  const result = await loadAndValidateEvidence(repositoryRoot, copyPath);

  assert.deepEqual(result.errors, []);
  assert.equal(result.summary.sourceCommit.length, 40);
});
