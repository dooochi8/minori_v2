import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";

import {
  loadAndValidateEvidence,
  validateEvidenceData,
} from "../scripts/verify-phase0-evidence.mjs";

const repositoryRoot = path.resolve(import.meta.dirname, "..");
const execFileAsync = promisify(execFile);
const evidencePath = path.join(
  repositoryRoot,
  "docs/verification/phase0/evidence-matrix.json",
);

test("Phase 0対象を重複なく網羅し、参照と証跡境界が有効である", async () => {
  const result = await loadAndValidateEvidence(repositoryRoot, evidencePath);

  assert.equal(result.errors.length, 0, result.errors.join("\n"));
  assert.equal(result.summary.decision, "未判定");
  assert.equal(result.summary.phase0RequirementCount, 26);
  assert.equal(result.summary.phase0AcceptanceTestCount, 26);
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

test("未取得の実費・重大欠陥・実Provider呼出数を0として補完した資料を拒否する", async () => {
  const original = JSON.parse(await readFile(evidencePath, "utf8"));
  const broken = structuredClone(original);
  broken.gates.actualCostYen = 0;
  broken.gates.knownMajorDefects = 0;
  broken.gates.realProviderCalls = 0;

  const errors = await validateEvidenceData(repositoryRoot, broken);

  assert.ok(errors.some((error) => error.includes("実費0円")));
  assert.ok(errors.some((error) => error.includes("重大欠陥0件")));
  assert.ok(errors.some((error) => error.includes("実Provider呼出0回")));
});

test("基点より後のPRを証跡へ混入できない", async () => {
  const original = JSON.parse(await readFile(evidencePath, "utf8"));
  const broken = structuredClone(original);
  broken.records[0].evidence[0].prUrl = "https://github.com/dooochi8/minori_v2/pull/40";

  const errors = await validateEvidenceData(repositoryRoot, broken);

  assert.ok(errors.some((error) => error.includes("基点外PR")));
});

test("完全履歴では基点後commitと存在しないcommitを拒否する", async () => {
  const original = JSON.parse(await readFile(evidencePath, "utf8"));
  const afterBaseline = structuredClone(original);
  const unknown = structuredClone(original);
  const { stdout } = await execFileAsync("git", ["rev-parse", "HEAD"], { cwd: repositoryRoot });
  afterBaseline.sourceCommit = "7c46ba7b7c71732278bf9404816d17c9b3da2b28";
  afterBaseline.records[0].evidence[0].commit = stdout.trim();
  unknown.records[0].evidence[0].commit = "f".repeat(40);

  const [afterErrors, unknownErrors] = await Promise.all([
    validateEvidenceData(repositoryRoot, afterBaseline),
    validateEvidenceData(repositoryRoot, unknown),
  ]);

  assert.ok(afterErrors.some((error) => error.includes("基点外commit")));
  assert.ok(unknownErrors.some((error) => error.includes("不明commit")));
});

test("mainの履歴にないPRのcommitを基点にできない", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "phase0-branch-commit-"));
  const clone = path.join(directory, "repository");
  const git = async (...args) => (await execFileAsync("git", args, { cwd: clone })).stdout.trim();
  try {
    await execFileAsync("git", ["clone", "--quiet", "--shared", repositoryRoot, clone]);
    const original = JSON.parse(await readFile(evidencePath, "utf8"));
    await git("update-ref", "refs/remotes/origin/main", original.sourceCommit);
    const branchCommit = await git("-c", "user.name=test", "-c", "user.email=test@example.com", "commit-tree", "-p", original.sourceCommit, "-m", "PRのcommit", `${original.sourceCommit}^{tree}`);

    assert.deepEqual(await validateEvidenceData(clone, original), []);
    const errors = await validateEvidenceData(clone, { ...original, sourceCommit: branchCommit });
    assert.deepEqual(errors, [`基点commitがorigin/mainの履歴にありません: ${branchCommit}。squashマージで消えるPRのcommitは基点にできません。mainのcommitなのに出るときは git fetch origin main をしてからやり直します`]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("depth=1 cloneでは履歴不足・基点後候補・存在しないcommitをfail closedにする", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "phase0-shallow-"));
  const shallowRoot = path.join(directory, "repository");
  try {
    await execFileAsync("git", ["clone", "--quiet", "--depth", "1", `file://${repositoryRoot}`, shallowRoot]);
    const original = JSON.parse(await readFile(evidencePath, "utf8"));
    const afterBaseline = structuredClone(original);
    const unknown = structuredClone(original);
    const { stdout } = await execFileAsync("git", ["rev-parse", "HEAD"], { cwd: shallowRoot });
    afterBaseline.records[0].evidence[0].commit = stdout.trim();
    unknown.records[0].evidence[0].commit = "f".repeat(40);

    const [historyErrors, afterErrors, unknownErrors] = await Promise.all([
      validateEvidenceData(shallowRoot, original),
      validateEvidenceData(shallowRoot, afterBaseline),
      validateEvidenceData(shallowRoot, unknown),
    ]);

    assert.ok(historyErrors.some((error) => error.includes("履歴不足")));
    assert.ok(historyErrors.some((error) => error.includes("git fetch --unshallow")));
    assert.ok(afterErrors.length > 0);
    assert.ok(afterErrors.some((error) => error.includes("履歴不足")));
    assert.ok(unknownErrors.some((error) => error.includes("不明commit")));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("CI checkoutはcommit祖先検査用の完全履歴を取得する", async () => {
  const workflow = await readFile(path.join(repositoryRoot, ".github/workflows/ci.yml"), "utf8");

  assert.match(workflow, /name: Check out repository[\s\S]*?with:\s*\n\s+fetch-depth: 0/);
});

test("CLIは検査済みJSONの要約を出力できる", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "phase0-evidence-"));
  const copyPath = path.join(directory, "matrix.json");
  await writeFile(copyPath, await readFile(evidencePath));
  const result = await loadAndValidateEvidence(repositoryRoot, copyPath);

  assert.deepEqual(result.errors, []);
  assert.equal(result.summary.sourceCommit.length, 40);
});
