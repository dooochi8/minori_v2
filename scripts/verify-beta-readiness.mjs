import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { phase0AcceptanceTests, source08 } from "./verify-phase0-evidence.mjs";

export const readinessPath = "docs/beta-readiness.md";

const ROW_ID = /^BR-\d{2}$/u;
const TEST_ID = /\bT-[A-Z]+-\d{2}\b/gu;
const ISSUE_ID = /\bHIRANO-\d+\b/u;
const PULL_REQUEST = /\]\(https:\/\/github\.com\/dooochi8\/minori_v2\/pull\/\d+\)/u;
const REPOSITORY_PATH = /^[\w.-]+(?:\/[\w.@-]+)+\/?$/u;
const STEP_HEADING = /^### (BR-\d{2})\b/u;
const NUMBERED_STEP = /^\d+\. \S/u;
const states = new Set(["済", "未", "対象外"]);
const checkers = new Set(["自動", "inner", "本人"]);
const columns = ["ID", "確認すること", "根拠", "状態", "証跡・追跡先", "誰"];

function cells(line) {
  return line.split("|").slice(1, -1).map((cell) => cell.trim());
}

export function parseRows(markdown) {
  const rows = [];
  for (const line of markdown.split("\n")) {
    if (!line.startsWith("| BR-")) continue;
    const [id, subject, basis, state, evidence, checker, ...rest] = cells(line);
    rows.push({ id, subject, basis, state, evidence, checker, extraCells: rest.length });
  }
  return rows;
}

export function parseStepSections(markdown) {
  const sections = new Map();
  let current;
  for (const line of markdown.split("\n")) {
    const heading = STEP_HEADING.exec(line);
    if (heading !== null) {
      current = heading[1];
      sections.set(current, sections.get(current) ?? 0);
      continue;
    }
    if (line.startsWith("#")) {
      current = undefined;
      continue;
    }
    if (current !== undefined && NUMBERED_STEP.test(line)) sections.set(current, sections.get(current) + 1);
  }
  return sections;
}

function backtickedPaths(text) {
  return [...text.matchAll(/`([^`]+)`/gu)].map((match) => match[1]).filter((value) => REPOSITORY_PATH.test(value));
}

function headerMatches(markdown) {
  const header = markdown.split("\n").find((line) => line.startsWith("| ID |"));
  return header !== undefined && cells(header).join("|") === columns.join("|");
}

export async function validateReadiness(markdown, { requiredTestIds, pathExists }) {
  const errors = [];
  const rows = parseRows(markdown);
  const steps = parseStepSections(markdown);
  if (!headerMatches(markdown)) errors.push(`表の見出しは「${columns.join(" | ")}」にする`);
  if (rows.length === 0) errors.push("BR- で始まる行がない");

  const seen = new Set();
  const covered = new Set();
  for (const row of rows) {
    const label = row.id;
    if (!ROW_ID.test(row.id)) errors.push(`${label}: ID は BR- と2桁の数字にする`);
    if (seen.has(row.id)) errors.push(`${label}: ID が重なっている`);
    seen.add(row.id);
    if (row.extraCells !== 0 || row.checker === undefined) errors.push(`${label}: 列の数が見出しと合わない`);
    if (!row.subject) errors.push(`${label}: 確認することが空`);
    if (!row.basis) errors.push(`${label}: 根拠が空`);
    for (const testId of row.basis?.match(TEST_ID) ?? []) covered.add(testId);
    if (!states.has(row.state)) errors.push(`${label}: 状態「${row.state}」は 済・未・対象外 のどれかにする`);
    if (!checkers.has(row.checker)) errors.push(`${label}: 誰「${row.checker}」は 自動・inner・本人 のどれかにする`);
    const evidence = row.evidence ?? "";
    const paths = backtickedPaths(evidence);
    for (const reference of paths) {
      if (!await pathExists(reference)) errors.push(`${label}: 参照切れ: ${reference}`);
    }
    if (row.state === "済" && !PULL_REQUEST.test(evidence) && paths.length === 0) {
      errors.push(`${label}: 済の行に証跡（PR のリンクかリポジトリのファイル）がない`);
    }
    if (row.state === "未" && !ISSUE_ID.test(evidence)) errors.push(`${label}: 未の行に追跡先のイシュー（HIRANO-N）がない`);
    if (row.state === "対象外" && evidence === "") errors.push(`${label}: 対象外の理由がない`);
    if (row.checker === "本人" && row.state === "未" && !(steps.get(row.id) > 0)) {
      errors.push(`${label}: 本人が確かめる行に手順（### ${row.id} の下の番号つきの行）がない`);
    }
  }
  for (const [id, count] of steps) {
    const row = rows.find((candidate) => candidate.id === id);
    if (row === undefined || row.checker !== "本人") errors.push(`${id}: 手順があるのに本人の行がない`);
    if (count === 0) errors.push(`${id}: 手順に番号つきの行がない`);
  }
  for (const testId of requiredTestIds) {
    if (!covered.has(testId)) errors.push(`${testId}: Phase 0 の Test ID が根拠のどの行にもない`);
  }
  const counts = Object.fromEntries([...states].map((state) => [state, rows.filter((row) => row.state === state).length]));
  return { errors, summary: { rows: rows.length, ...counts } };
}

export async function loadAndValidateReadiness(repositoryRoot) {
  const [markdown, plan] = await Promise.all([
    readFile(path.join(repositoryRoot, readinessPath), "utf8"),
    readFile(path.join(repositoryRoot, source08), "utf8"),
  ]);
  const pathExists = async (reference) => {
    try {
      await access(path.join(repositoryRoot, reference));
      return true;
    } catch {
      return false;
    }
  };
  return validateReadiness(markdown, { requiredTestIds: phase0AcceptanceTests(plan), pathExists });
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
