import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CliInputError, readInput } from "./cli-input.mjs";
import { phase0AcceptanceTests, source08 } from "./verify-phase0-evidence.mjs";

export const readinessPath = "docs/beta-readiness.md";
const requirementsIndexPath = "docs/requirements/v0.7/requirements-index.json";

const ROW_ID = /^BR-\d{2}$/u;
const TEST_ID = /\bT-[A-Z]+-\d{2}\b/gu;
const ISSUE_ID = /\bHIRANO-\d+\b/u;
const JST_DATE = /\b\d{4}-\d{2}-\d{2}\b/u;
const PULL_REQUEST = /\[PR #\d+\]\(https:\/\/github\.com\/dooochi8\/minori_v2\/pull\/\d+\)/u;
const PULL_REQUEST_NUMBERS = /\[PR #(\d+)\]\(https:\/\/github\.com\/dooochi8\/minori_v2\/pull\/(\d+)\)/gu;
const REPOSITORY_PATH = /^[\w.-]+(?:\/[\w.@-]+)+$/u;
const STEPS_SECTION = "## 本人が確かめる手順";
const STEP_HEADING = /^### (BR-\d{2})$/u;
const NUMBERED_STEP = /^\d+\. \S/u;
const SEPARATOR = /^\|(?:\s*:?-+:?\s*\|)+$/u;
const states = new Set(["済", "未", "対象外"]);
const checkers = new Set(["自動", "inner", "本人"]);
const columns = ["ID", "確認すること", "根拠", "状態", "証跡・追跡先", "誰"];

function cells(line) {
  return line.split("|").slice(1, -1).map((cell) => cell.trim());
}

function linesOutsideCode(markdown) {
  const lines = [];
  let inCode = false;
  for (const line of markdown.split(/\r?\n/u)) {
    if (line.trimStart().startsWith("```")) {
      inCode = !inCode;
      continue;
    }
    if (!inCode) lines.push(line.trim());
  }
  return lines;
}

export function parseTables(markdown) {
  const tables = [];
  let current;
  for (const line of linesOutsideCode(markdown)) {
    if (!line.startsWith("|")) {
      current = undefined;
      continue;
    }
    if (current === undefined) {
      current = { header: cells(line), rows: [] };
      tables.push(current);
      continue;
    }
    if (!SEPARATOR.test(line)) current.rows.push(cells(line));
  }
  return tables.filter((table) => table.header[0] === "ID");
}

export function parseSteps(markdown) {
  const counts = new Map();
  const errors = [];
  let inSection = false;
  let current;
  for (const line of linesOutsideCode(markdown)) {
    if (line.startsWith("## ")) {
      inSection = line === STEPS_SECTION;
      current = undefined;
      continue;
    }
    if (!inSection) continue;
    if (line.startsWith("### ")) {
      const heading = STEP_HEADING.exec(line);
      current = heading?.[1];
      if (current === undefined) errors.push(`手順の見出し「${line}」は「### BR-NN」だけにする`);
      else if (counts.has(current)) errors.push(`${current}: 手順の見出しが重なっている`);
      else counts.set(current, 0);
      continue;
    }
    if (current !== undefined && NUMBERED_STEP.test(line)) counts.set(current, counts.get(current) + 1);
  }
  return { counts, errors };
}

function backtickedPaths(text) {
  return [...text.matchAll(/`([^`]+)`/gu)].map((match) => match[1]).filter((value) => REPOSITORY_PATH.test(value));
}

function hasEvidence(row, paths) {
  if (PULL_REQUEST.test(row.evidence) || paths.length > 0) return true;
  return row.checker === "本人" && ISSUE_ID.test(row.evidence) && JST_DATE.test(row.evidence);
}

async function rowErrors(row, isFile) {
  const errors = [];
  const { id, subject, basis, state, evidence, checker } = row;
  if (!ROW_ID.test(id)) errors.push(`${id}: ID は BR- と2桁の数字にする`);
  if (!subject) errors.push(`${id}: 確認することが空`);
  if (!basis) errors.push(`${id}: 根拠が空`);
  if (!states.has(state)) errors.push(`${id}: 状態「${state}」は 済・未・対象外 のどれかにする`);
  if (!checkers.has(checker)) errors.push(`${id}: 誰「${checker}」は 自動・inner・本人 のどれかにする`);
  const paths = backtickedPaths(evidence);
  for (const reference of paths) {
    if (reference.split("/").includes("..") || !await isFile(reference)) errors.push(`${id}: 参照切れ: ${reference}`);
  }
  for (const [, shown, linked] of evidence.matchAll(PULL_REQUEST_NUMBERS)) {
    if (shown !== linked) errors.push(`${id}: PR のリンクの表示 #${shown} と URL の番号 ${linked} が違う`);
  }
  if (state === "済" && !hasEvidence(row, paths)) {
    errors.push(`${id}: 済の行に証跡（PR のリンク、リポジトリのファイル、本人の行は HIRANO-N と日付）がない`);
  }
  if (state === "未" && !ISSUE_ID.test(evidence)) errors.push(`${id}: 未の行に追跡先のイシュー（HIRANO-N）がない`);
  if (state === "対象外" && evidence.length < 2) errors.push(`${id}: 対象外の理由がない`);
  return errors;
}

function collectRows(tables, errors) {
  const rows = [];
  for (const table of tables) {
    if (table.header.join("|") !== columns.join("|")) errors.push(`表の見出し「${table.header.join(" | ")}」は「${columns.join(" | ")}」にする`);
    for (const rowCells of table.rows) {
      if (rowCells.length !== columns.length) {
        errors.push(`${rowCells[0] || "空の行"}: 列の数が見出しと合わない`);
        continue;
      }
      const [id, subject, basis, state, evidence, checker] = rowCells;
      rows.push({ id, subject, basis, state, evidence, checker });
    }
  }
  return rows;
}

export async function validateReadiness(markdown, { requiredTestIds, knownTestIds, isFile }) {
  const errors = [];
  const tables = parseTables(markdown);
  if (tables.length === 0) errors.push("「| ID |」で始まる表がない");
  const rows = collectRows(tables, errors);

  const byId = new Map();
  const covered = new Set();
  for (const row of rows) {
    if (byId.has(row.id)) errors.push(`${row.id}: ID が重なっている`);
    byId.set(row.id, row);
    errors.push(...await rowErrors(row, isFile));
    for (const testId of row.basis.match(TEST_ID) ?? []) {
      if (!knownTestIds.has(testId)) errors.push(`${row.id}: 要件に無い Test ID ${testId}`);
      if (row.state !== "対象外") covered.add(testId);
    }
  }

  const steps = parseSteps(markdown);
  errors.push(...steps.errors);
  for (const row of rows) {
    if (row.checker === "本人" && row.state === "未" && (steps.counts.get(row.id) ?? 0) === 0) {
      errors.push(`${row.id}: 本人が確かめる行に手順（「${STEPS_SECTION}」の ### ${row.id} の下の番号つきの行）がない`);
    }
  }
  for (const [id, count] of steps.counts) {
    const row = byId.get(id);
    if (row?.checker !== "本人") errors.push(`${id}: 手順があるのに本人の行がない`);
    else if (count === 0 && row.state !== "未") errors.push(`${id}: 手順に番号つきの行がない`);
  }
  for (const testId of requiredTestIds) {
    if (!covered.has(testId)) errors.push(`${testId}: Phase 0 の Test ID が済か未の行の根拠にない`);
  }
  const counts = Object.fromEntries([...states].map((state) => [state, rows.filter((row) => row.state === state).length]));
  return { errors, summary: { rows: rows.length, ...counts } };
}

export function repositoryFileChecker(repositoryRoot) {
  return async (reference) => {
    const target = await readInput(path.join(repositoryRoot, reference), { kind: "path" });
    if (target.status === "unreadable") throw new CliInputError("確認表の参照", target);
    return target.status === "found" && target.value.isFile();
  };
}

export async function loadAndValidateReadiness(repositoryRoot) {
  const [markdown, plan, index] = await Promise.all([
    readFile(path.join(repositoryRoot, readinessPath), "utf8"),
    readFile(path.join(repositoryRoot, source08), "utf8"),
    readFile(path.join(repositoryRoot, requirementsIndexPath), "utf8"),
  ]);
  const knownTestIds = new Set([
    ...JSON.parse(index).map((requirement) => requirement.test_id),
    ...(plan.match(TEST_ID) ?? []),
  ]);
  return validateReadiness(markdown, { requiredTestIds: phase0AcceptanceTests(plan), knownTestIds, isFile: repositoryFileChecker(repositoryRoot) });
}

async function main() {
  const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const result = await loadAndValidateReadiness(repositoryRoot);
  if (result.errors.length > 0) {
    console.error(result.errors.join("\n"));
    process.exitCode = 1;
    return;
  }
  console.log(JSON.stringify({ ok: true, ...result.summary }, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
