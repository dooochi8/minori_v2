#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));
export const indexPath = "docs/requirements/v0.7/requirements-index.json";
export const phase0EvidencePath = "docs/verification/phase0/evidence-matrix.json";
export const baselinePath = "req-trace-baseline.json";
export const currentPhase = 1;
export const testDirectories = ["tests", ":(glob)apps/*/tests/**", ":(glob)packages/*/tests/**"];
export const scenarioDirectory = ".agents/skills/verify/scenarios";

const pruneCommand = "node scripts/req-trace.mjs --prune";
const TEST_ID = /\bT-[A-Z]+-\d{2}\b/gu;
const TEST_FILE = /\.test\.[cm]?[jt]sx?$/u;
const TEST_NAME = /\b(?:test|it|describe|suite)\(\s*(["'`])((?:\\.|(?!\1)[\s\S])*?)\1/gu;
const SCENARIO_IDS = /^export const testIds = \[([^\]]*)\];?$/mu;
const ALL_PHASES = "全Phase";

export function earliestPhase(phase) {
  if (phase === ALL_PHASES) return 0;
  const numbers = [...phase.matchAll(/P(\d)/gu)].map((match) => Number(match[1]));
  if (numbers.length === 0) throw new Error(`${indexPath} の phase「${phase}」から Phase の番号を読めない。P0〜P9 か「${ALL_PHASES}」で書く。`);
  return Math.min(...numbers);
}

export function selectTargets(requirements, phase0TestIds) {
  return requirements
    .filter((requirement) => requirement.priority === "Must")
    .filter((requirement) => earliestPhase(requirement.phase) <= currentPhase)
    .filter((requirement) => !phase0TestIds.has(requirement.test_id))
    .map((requirement) => ({ requirementId: requirement.id, testId: requirement.test_id }));
}

export function testIdsInTestNames(source) {
  return [...source.matchAll(TEST_NAME)].flatMap((match) => match[2].match(TEST_ID) ?? []);
}

export function testIdsInScenario(source) {
  const declared = SCENARIO_IDS.exec(source);
  if (declared === null) return [];
  return declared[1].match(TEST_ID) ?? [];
}

function listFiles(root, directories) {
  const listed = spawnSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", ...directories], { cwd: root, encoding: "utf8" });
  if (listed.status !== 0) throw new Error(`テストのファイルを git ls-files で集められなかった: ${listed.stderr.trim()}`);
  return [...new Set(listed.stdout.split("\0").filter((file) => file !== ""))].sort();
}

export function collectReferences(root) {
  const references = new Map();
  const add = (testId, file) => references.set(testId, [...new Set([...(references.get(testId) ?? []), file])]);
  for (const file of listFiles(root, testDirectories).filter((file) => TEST_FILE.test(file))) {
    for (const testId of testIdsInTestNames(readFileSync(path.join(root, file), "utf8"))) add(testId, file);
  }
  for (const file of listFiles(root, [scenarioDirectory]).filter((file) => file.endsWith(".mjs"))) {
    for (const testId of testIdsInScenario(readFileSync(path.join(root, file), "utf8"))) add(testId, file);
  }
  return references;
}

function readJson(root, file) {
  return JSON.parse(readFileSync(path.join(root, file), "utf8"));
}

export function trace(root = repositoryRoot) {
  const phase0TestIds = new Set(readJson(root, phase0EvidencePath).records.map((record) => record.testId));
  const targets = selectTargets(readJson(root, indexPath), phase0TestIds);
  const references = collectReferences(root);
  const untraced = targets.filter((target) => !references.has(target.testId));
  return { targets, references, untraced };
}

export function compareBaseline(untraced, baseline) {
  const allowed = new Set(baseline.untraced);
  const current = new Set(untraced.map((target) => target.testId));
  return {
    added: untraced.filter((target) => !allowed.has(target.testId)),
    resolved: baseline.untraced.filter((testId) => !current.has(testId)),
  };
}

export function renderBaseline(untraced) {
  return `${JSON.stringify({ untraced: untraced.map((target) => target.testId).toSorted() }, null, 2)}\n`;
}

export function check(root = repositoryRoot) {
  const { targets, untraced } = trace(root);
  const { added, resolved } = compareBaseline(untraced, readJson(root, baselinePath));
  const problems = [
    ...added.map(({ requirementId, testId }) => `${testId}（${requirementId}）を参照するテスト名・シナリオがない。テスト名に「${testId}」を入れるか、シナリオに export const testIds を書く。${baselinePath} には足さない。`),
    ...resolved.map((testId) => `${testId} はテストから参照されるようになった。${pruneCommand} で ${baselinePath} から外す。`),
  ];
  return { targets, untraced, problems };
}

function report({ targets, untraced, problems }) {
  const lines = [`req-trace: 対象 ${targets.length} 件（Must、P${currentPhase} まで、Phase 0 の証跡対象を除く）、未対応 ${untraced.length} 件。`];
  for (const { requirementId, testId } of untraced) lines.push(`  - ${testId}（${requirementId}）`);
  for (const problem of problems) lines.push(`✖ ${problem}`);
  return lines.join("\n");
}

export function run(argv, root = repositoryRoot) {
  if (argv.length > 1 || (argv.length === 1 && argv[0] !== "--prune")) throw new Error(`使い方: node scripts/req-trace.mjs [--prune]`);
  if (argv[0] === "--prune") {
    const traced = trace(root);
    const { untraced } = traced;
    const { added } = compareBaseline(untraced, readJson(root, baselinePath));
    if (added.length > 0) {
      process.stdout.write(`${report({ ...traced, problems: added.map(({ testId }) => `${testId} が新しく未対応になった。--prune では ${baselinePath} を増やさない。`) })}\n`);
      return 1;
    }
    writeFileSync(path.join(root, baselinePath), renderBaseline(untraced));
    process.stdout.write(`req-trace: ${baselinePath} を未対応 ${untraced.length} 件に縮めた。\n`);
    return 0;
  }
  const result = check(root);
  process.stdout.write(`${report(result)}\n`);
  return result.problems.length === 0 ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = run(process.argv.slice(2));
}
