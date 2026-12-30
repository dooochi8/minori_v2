import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { execFile } from "node:child_process";
import { UNSHALLOW_GUIDANCE } from "./check-history.mjs";
import { optionalInput } from "./cli-input.mjs";

const execFileAsync = promisify(execFile);
const allowedStates = new Set(["確認済み", "partial", "未実施", "未取得"]);
const allowedEnvironmentClasses = new Set([
  "document", "local", "synthetic", "mock", "simulator", "real_environment", "real_device",
]);
export const source08 = "docs/requirements/v0.7/08-phase0-test-plan.md";
const source11 = "docs/requirements/v0.7/11-requirements-traceability.md";

function tableRows(markdown) {
  return markdown
    .split("\n")
    .filter((line) => line.startsWith("| ") && !line.startsWith("|---"))
    .map((line) => line.split("|").slice(1, -1).map((cell) => cell.trim()));
}

function phase0Requirements(markdown) {
  return tableRows(markdown)
    .filter((row) => row[0].startsWith("REQ-") && (row[2].includes("P0") || row[0] === "REQ-GOV-01"))
    .map((row) => ({ requirementId: row[0], testId: row[5] }));
}

export function phase0AcceptanceTests(markdown) {
  return [...new Set(tableRows(markdown)
    .filter((row) => row[0].startsWith("T-"))
    .map((row) => row[0].replace(/追加$/, "")))];
}

function duplicates(values) {
  return [...new Set(values.filter((value, index) => values.indexOf(value) !== index))];
}

function referenceExists(repositoryRoot, reference) {
  if (reference.startsWith("https://")) return true;
  return optionalInput("証跡の参照", path.join(repositoryRoot, reference), { kind: "path-stats" }) !== null;
}

async function commitIsInBaseline(repositoryRoot, commit, baseline) {
  try {
    await execFileAsync("git", ["merge-base", "--is-ancestor", commit, baseline], {
      cwd: repositoryRoot,
    });
    return true;
  } catch {
    return false;
  }
}

async function commitExists(repositoryRoot, commit) {
  try {
    await execFileAsync("git", ["cat-file", "-e", `${commit}^{commit}`], {
      cwd: repositoryRoot,
    });
    return true;
  } catch {
    return false;
  }
}

async function repositoryIsShallow(repositoryRoot) {
  const { stdout } = await execFileAsync("git", ["rev-parse", "--is-shallow-repository"], {
    cwd: repositoryRoot,
  });
  return stdout.trim() === "true";
}

export async function validateEvidenceData(repositoryRoot, data) {
  const errors = [];
  const [plan, traceability, isShallow] = await Promise.all([
    readFile(path.join(repositoryRoot, source08), "utf8"),
    readFile(path.join(repositoryRoot, source11), "utf8"),
    repositoryIsShallow(repositoryRoot),
  ]);
  const expectedRequirements = phase0Requirements(traceability);
  const expectedPairs = expectedRequirements.map(({ requirementId, testId }) => `${requirementId}:${testId}`);
  const actualPairs = (data.records ?? []).map(({ requirementId, testId }) => `${requirementId}:${testId}`);
  const expectedAcceptance = phase0AcceptanceTests(plan);
  const actualTests = new Set((data.records ?? []).map(({ testId }) => testId));
  const sourceCommitHasValidFormat = /^[0-9a-f]{40}$/.test(data.sourceCommit ?? "");
  const sourceCommitExists = sourceCommitHasValidFormat
    ? await commitExists(repositoryRoot, data.sourceCommit)
    : false;
  const evidenceCommits = [...new Set((data.records ?? [])
    .flatMap((record) => record.evidence ?? [])
    .map((evidence) => evidence.commit)
    .filter((commit) => /^[0-9a-f]{40}$/.test(commit ?? "")))];
  const evidenceCommitExists = new Map(await Promise.all(evidenceCommits.map(async (commit) => [
    commit,
    await commitExists(repositoryRoot, commit),
  ])));
  const evidenceCommitIsInBaseline = !isShallow && sourceCommitExists
    ? new Map(await Promise.all(evidenceCommits
      .filter((commit) => evidenceCommitExists.get(commit))
      .map(async (commit) => [commit, await commitIsInBaseline(repositoryRoot, commit, data.sourceCommit)])))
    : new Map();

  const sourceCommitIsInMain = !isShallow && sourceCommitExists
    ? await commitIsInBaseline(repositoryRoot, data.sourceCommit, "origin/main")
    : null;

  if (data.decision !== "未判定") errors.push("Go/No-Goは未判定でなければなりません");
  if (!sourceCommitHasValidFormat) errors.push("sourceCommitは40桁commitで指定してください");
  if (isShallow) errors.push(`履歴不足: shallow repositoryでは基点祖先関係を検証できません。${UNSHALLOW_GUIDANCE}`);
  if (sourceCommitHasValidFormat && !sourceCommitExists) errors.push(`履歴不足: 基点commitを取得できません: ${data.sourceCommit}`);
  if (sourceCommitIsInMain === false) errors.push(`基点commitがorigin/mainの履歴にありません: ${data.sourceCommit}。squashマージで消えるPRのcommitは基点にできません。mainのcommitなのに出るときは git fetch origin main をしてからやり直します`);
  if (!Number.isSafeInteger(data.baselineMaxPrNumber) || data.baselineMaxPrNumber < 1) errors.push("基点PR番号が不正です");
  for (const duplicate of duplicates(actualPairs)) errors.push(`要件/Test IDが重複しています: ${duplicate}`);
  for (const pair of expectedPairs.filter((pair) => !actualPairs.includes(pair))) errors.push(`Phase 0対象が不足しています: ${pair}`);
  for (const pair of actualPairs.filter((pair) => !expectedPairs.includes(pair))) errors.push(`Phase 0対象外が混入しています: ${pair}`);
  for (const testId of expectedAcceptance.filter((testId) => !actualTests.has(testId))) errors.push(`08の対象Test IDが不足しています: ${testId}`);

  for (const record of data.records ?? []) {
    if (!allowedStates.has(record.status)) errors.push(`${record.requirementId}: 不正な状態 ${record.status}`);
    if (!allowedStates.has(record.acceptance?.status)) errors.push(`${record.requirementId}: 不正な受入状態`);
    const evidenceClasses = new Set((record.evidence ?? []).flatMap((evidence) => evidence.environmentClasses ?? []));
    if (record.acceptance?.quantitative && record.acceptance.status === "確認済み"
      && !evidenceClasses.has("real_environment") && !evidenceClasses.has("real_device")) {
      errors.push(`${record.testId}: 単体・合成試験を数値受入の代替にできません`);
    }
    if ((record.status === "partial" || record.status === "未実施" || record.status === "未取得") && !record.remaining) {
      errors.push(`${record.requirementId}: 未検証事項がありません`);
    }
    for (const evidence of record.evidence ?? []) {
      for (const field of ["environment", "commit", "measuredScope", "limitations"]) {
        if (!evidence[field]) errors.push(`${record.requirementId}: 証跡の${field}がありません`);
      }
      const evidenceCommitHasValidFormat = /^[0-9a-f]{40}$/.test(evidence.commit ?? "");
      if (evidence.commit && !evidenceCommitHasValidFormat) {
        errors.push(`${record.requirementId}: 証跡commitは40桁SHAで指定してください`);
      }
      if (!Array.isArray(evidence.environmentClasses) || evidence.environmentClasses.length === 0) {
        errors.push(`${record.requirementId}: 証跡の環境クラスがありません`);
      } else {
        for (const environmentClass of evidence.environmentClasses) {
          if (!allowedEnvironmentClasses.has(environmentClass)) errors.push(`${record.requirementId}: 不正な環境クラス ${environmentClass}`);
        }
      }
      const prMatch = /^https:\/\/github\.com\/dooochi8\/minori_v2\/pull\/(\d+)$/.exec(evidence.prUrl ?? "");
      if (!prMatch) {
        errors.push(`${record.requirementId}: PR参照がありません`);
      } else if (Number(prMatch[1]) > data.baselineMaxPrNumber) {
        errors.push(`${record.requirementId}: 基点外PRです: ${evidence.prUrl}`);
      }
      if (evidenceCommitHasValidFormat) {
        if (!evidenceCommitExists.get(evidence.commit)) {
          errors.push(`${record.requirementId}: 不明commitです: ${evidence.commit}`);
        } else if (!isShallow && sourceCommitExists
          && !evidenceCommitIsInBaseline.get(evidence.commit)) {
          errors.push(`${record.requirementId}: 基点外commitです: ${evidence.commit}`);
        }
      }
      for (const reference of evidence.references ?? []) {
        if (!referenceExists(repositoryRoot, reference)) errors.push(`${record.requirementId}: 参照切れ: ${reference}`);
      }
    }
  }

  if (data.gates?.actualCostStatus === "未取得" && data.gates.actualCostYen === 0) {
    errors.push("未取得情報から実費0円を推測できません");
  }
  if (data.gates?.knownMajorDefectsStatus === "未取得" && data.gates.knownMajorDefects === 0) {
    errors.push("未取得情報から重大欠陥0件を推測できません");
  }
  if (data.gates?.realProviderCallsStatus === "未取得" && data.gates.realProviderCalls === 0) {
    errors.push("未取得情報から実Provider呼出0回を推測できません");
  }
  for (const gate of data.remainingGates ?? []) {
    if (!allowedStates.has(gate.status) || !gate.issueUrl || !gate.environment || !gate.scope) {
      errors.push(`残Gateの状態・環境・範囲・担当Issueが不足しています: ${gate.id ?? "unknown"}`);
    }
  }
  return errors;
}

function validateSummaryMarkdown(markdown, data) {
  const errors = [];
  const expected = data.records.map(({ requirementId, testId, status }) => `${requirementId}:${testId}:${status}`);
  const actual = tableRows(markdown)
    .filter((row) => row[0].startsWith("REQ-"))
    .map((row) => `${row[0]}:${row[1]}:${row[2]}`);
  for (const duplicate of duplicates(actual)) errors.push(`Markdown対応表が重複しています: ${duplicate}`);
  for (const row of expected.filter((row) => !actual.includes(row))) errors.push(`Markdown対応表がJSONと不一致です: ${row}`);
  for (const row of actual.filter((row) => !expected.includes(row))) errors.push(`Markdown対応表にJSON外の行があります: ${row}`);
  return errors;
}

export async function loadAndValidateEvidence(repositoryRoot, evidencePath) {
  const data = JSON.parse(await readFile(evidencePath, "utf8"));
  const [dataErrors, plan, traceability, summaryMarkdown] = await Promise.all([
    validateEvidenceData(repositoryRoot, data),
    readFile(path.join(repositoryRoot, source08), "utf8"),
    readFile(path.join(repositoryRoot, source11), "utf8"),
    readFile(path.join(repositoryRoot, "docs/verification/phase0/README.md"), "utf8"),
  ]);
  const errors = [...dataErrors, ...validateSummaryMarkdown(summaryMarkdown, data)];
  return {
    errors,
    summary: {
      decision: data.decision,
      sourceCommit: data.sourceCommit,
      phase0RequirementCount: phase0Requirements(traceability).length,
      phase0AcceptanceTestCount: phase0AcceptanceTests(plan).length,
      states: Object.fromEntries([...allowedStates].map((state) => [state, data.records.filter((record) => record.status === state).length])),
    },
  };
}

async function main() {
  const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const evidencePath = path.join(repositoryRoot, "docs/verification/phase0/evidence-matrix.json");
  const result = await loadAndValidateEvidence(repositoryRoot, evidencePath);
  if (result.errors.length > 0) {
    console.error(result.errors.join("\n"));
    process.exitCode = 1;
    return;
  }
  console.log(JSON.stringify({ ok: true, ...result.summary }, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
