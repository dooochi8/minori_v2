#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));
export const indexPath = "docs/requirements/v0.7/requirements-index.json";
export const phase0EvidencePath = "docs/verification/phase0/evidence-matrix.json";
export const baselinePath = "req-trace-baseline.json";
export const scenarioDirectory = ".agents/skills/verify/scenarios";

const currentPhase = 1;
const testDirectories = ["tests", ":(glob)apps/*/tests/**", ":(glob)packages/*/tests/**"];
const priorities = new Set(["Must", "Should", "Could"]);
const usage = "使い方: node scripts/req-trace.mjs [--prune]";
const pruneCommand = "node scripts/req-trace.mjs --prune";
const TEST_ID_SHAPE = /^T-[A-Z]+-\d{2}$/u;
const TEST_ID = /\bT-[A-Z]+-\d{2}\b/gu;
export const TEST_FILE = /\.test\.[cm]?[jt]sx?$/u;
const TEST_NAME = /(?<![\w$.])(?:test|it|describe|suite|t\.test)\(\s*(["'`])((?:\\.|(?!\1)[\s\S])*?)\1/gu;
const SCENARIO_IDS = /^export const testIds = \[([^\]]*)\];?$/mu;
const ALL_PHASES = "全Phase";

export function earliestPhase(phase) {
  if (phase === ALL_PHASES) return 0;
  const numbers = [...phase.matchAll(/P(\d+)/gu)].map((match) => Number(match[1]));
  if (numbers.length === 0) throw new Error(`${indexPath} の phase「${phase}」から Phase の番号を読めない。P と数字か「${ALL_PHASES}」で書く。`);
  return Math.min(...numbers);
}

export function parseRequirements(requirements) {
  if (!Array.isArray(requirements)) throw new Error(`${indexPath} は要件の配列にする。`);
  const seen = new Set();
  for (const requirement of requirements) {
    const label = `${indexPath} の ${requirement?.id ?? "id のない要件"}`;
    if (!priorities.has(requirement?.priority)) throw new Error(`${label} の priority「${requirement?.priority}」は Must・Should・Could のどれかにする。`);
    if (typeof requirement.phase !== "string") throw new Error(`${label} に phase がない。`);
    earliestPhase(requirement.phase);
    if (!TEST_ID_SHAPE.test(requirement.test_id ?? "")) throw new Error(`${label} の test_id「${requirement.test_id}」は T-英大文字-2桁 の形にする。`);
    if (seen.has(requirement.test_id)) throw new Error(`${label} の test_id ${requirement.test_id} がほかの要件と重なる。`);
    seen.add(requirement.test_id);
  }
  return requirements;
}

export function parseBaseline(baseline) {
  const untraced = baseline?.untraced;
  if (!Array.isArray(untraced) || untraced.some((testId) => typeof testId !== "string") || new Set(untraced).size !== untraced.length) {
    throw new Error(`${baselinePath} は {"untraced": [重なりのない T-ID の文字列]} にする。`);
  }
  return untraced;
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

export function testIdsInScenario(source, file = "シナリオ") {
  const declared = SCENARIO_IDS.exec(source);
  if (declared !== null) return declared[1].match(TEST_ID) ?? [];
  if (/\btestIds\b/u.test(source)) throw new Error(`${file} の testIds を読めない。行頭から export const testIds = ["T-…"]; と書く。`);
  return [];
}

function listFiles(root, directories) {
  const listed = spawnSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", ...directories], { cwd: root, encoding: "utf8" });
  if (listed.status !== 0) throw new Error(`テストのファイルを git ls-files で集められなかった: ${listed.stderr.trim()}`);
  return listed.stdout.split("\0").filter((file) => file !== "" && existsSync(path.join(root, file))).toSorted();
}

function collectReferences(root) {
  const references = new Map();
  const add = (testId, file) => references.set(testId, new Set([...(references.get(testId) ?? []), file]));
  for (const file of listFiles(root, testDirectories).filter((file) => TEST_FILE.test(file))) {
    for (const testId of testIdsInTestNames(readFileSync(path.join(root, file), "utf8"))) add(testId, file);
  }
  for (const file of listFiles(root, [scenarioDirectory]).filter((file) => file.endsWith(".mjs"))) {
    for (const testId of testIdsInScenario(readFileSync(path.join(root, file), "utf8"), file)) add(testId, file);
  }
  return references;
}

function readJson(root, file) {
  return JSON.parse(readFileSync(path.join(root, file), "utf8"));
}

export function check(root = repositoryRoot) {
  const requirements = parseRequirements(readJson(root, indexPath));
  const phase0TestIds = new Set(readJson(root, phase0EvidencePath).records.map((record) => record.testId));
  const targets = selectTargets(requirements, phase0TestIds);
  const references = collectReferences(root);
  const baseline = parseBaseline(readJson(root, baselinePath));
  const known = new Set(requirements.map((requirement) => requirement.test_id));
  const targetIds = new Set(targets.map((target) => target.testId));
  const untraced = targets.filter((target) => !references.has(target.testId));
  const untracedIds = new Set(untraced.map((target) => target.testId));
  const added = untraced.filter((target) => !baseline.includes(target.testId));
  const resolved = baseline.filter((testId) => !untracedIds.has(testId));
  const problems = [
    ...[...references].filter(([testId]) => !known.has(testId)).map(([testId, files]) => `${testId} は ${indexPath} にない（${[...files].join("、")}）。打ち間違いでないか確かめる。`),
    ...added.map(({ requirementId, testId }) => `${testId}（${requirementId}）を参照するテスト名・シナリオがない。テスト名に「${testId}」を入れるか、シナリオに export const testIds を書く。${baselinePath} には足さない。`),
    ...resolved.map((testId) => targetIds.has(testId)
      ? `${testId} はテストから参照されるようになった。${pruneCommand} で ${baselinePath} から外す。`
      : `${testId} は対象（Must、P${currentPhase} まで、Phase 0 の証跡対象を除く）から外れた。${pruneCommand} で ${baselinePath} から外す。`),
  ];
  return { targets, untraced, added, problems };
}

function renderBaseline(untraced) {
  return `${JSON.stringify({ untraced: untraced.map((target) => target.testId).toSorted() }, null, 2)}\n`;
}

function report({ targets, untraced }) {
  return [
    `req-trace: 対象 ${targets.length} 件（Must、P${currentPhase} まで、Phase 0 の証跡対象を除く）、未対応 ${untraced.length} 件。`,
    ...untraced.map(({ requirementId, testId }) => `  - ${testId}（${requirementId}）`),
  ];
}

function prune(root, result, { log, error }) {
  if (result.added.length > 0) {
    for (const { testId } of result.added) error(`✖ ${testId} が新しく未対応になった。--prune では ${baselinePath} を増やさない。`);
    return 1;
  }
  const next = renderBaseline(result.untraced);
  if (readFileSync(path.join(root, baselinePath), "utf8") === next) {
    log(`req-trace: ${baselinePath} は変更なし。`);
    return 0;
  }
  writeFileSync(path.join(root, baselinePath), next);
  log(`req-trace: ${baselinePath} を未対応 ${result.untraced.length} 件に縮めた。`);
  return 0;
}

export function run(argv, { root = repositoryRoot, log = console.log, error = console.error } = {}) {
  const [mode, ...rest] = argv;
  if (rest.length > 0 || (mode !== undefined && mode !== "--prune")) {
    error(`${usage}（受け取った引数: ${argv.join(" ")}）`);
    return 2;
  }
  const result = check(root);
  for (const line of report(result)) log(line);
  if (mode === "--prune") return prune(root, result, { log, error });
  for (const problem of result.problems) error(`✖ ${problem}`);
  return result.problems.length === 0 ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = run(process.argv.slice(2));
}
