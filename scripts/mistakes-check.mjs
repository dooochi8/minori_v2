import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const ledgerFile = "docs/harness/mistakes.md";
export const ledgerHeading = "## 台帳";
export const ledgerColumns = ["日付", "出典", "分類キー", "指摘", "状態"];

const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const KEY = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const SOURCE = /(?:dooochi8\/[\w.-]+#\d+|(?<![\w/])#\d+|HIRANO-\d+)/u;
const STATES = [
  { kind: "recorded", pattern: /^記録$/u },
  { kind: "encoded", pattern: /^ルール化 HIRANO-\d+$/u },
  { kind: "pending", pattern: /^ルール化待ち HIRANO-\d+$/u },
  { kind: "once", pattern: /^一回限り$/u },
  { kind: "prose", pattern: /^文章のみ: \S.*$/u },
];
const RESOLVED_ON_REPEAT = new Set(["encoded", "pending", "prose"]);

function splitRow(line) {
  return line
    .trim()
    .replace(/^\|/u, "")
    .replace(/\|$/u, "")
    .split("|")
    .map((cell) => cell.trim());
}

function stateKind(state) {
  return STATES.find(({ pattern }) => pattern.test(state))?.kind ?? null;
}

export function parseLedger(markdown) {
  const lines = markdown.split("\n");
  const start = lines.findIndex((line) => line.trim() === ledgerHeading);
  if (start === -1) return { entries: [], problems: [`見出し「${ledgerHeading}」がない`] };
  const tableLines = [];
  for (const line of lines.slice(start + 1)) {
    if (line.startsWith("## ")) break;
    if (line.trim().startsWith("|")) tableLines.push(line);
    else if (tableLines.length > 0 && line.trim() !== "") break;
  }
  const [header, separator, ...rows] = tableLines;
  if (!header || splitRow(header).join("|") !== ledgerColumns.join("|")) {
    return { entries: [], problems: [`表の列は ${ledgerColumns.join(" / ")} にする`] };
  }
  if (!separator || !splitRow(separator).every((cell) => /^:?-+:?$/u.test(cell))) {
    return { entries: [], problems: ["表の2行目に区切り行がない"] };
  }
  const problems = [];
  const entries = rows.map((line, index) => {
    const cells = splitRow(line);
    const row = index + 1;
    if (cells.length !== ledgerColumns.length) {
      problems.push(`${row}行目: 列が ${cells.length} 個ある（${ledgerColumns.length} 個にする）`);
      return null;
    }
    const [date, source, key, summary, state] = cells;
    if (!DATE.test(date)) problems.push(`${row}行目: 日付は YYYY-MM-DD（JST）で書く`);
    if (!SOURCE.test(source)) problems.push(`${row}行目: 出典に PR（#N）か Linear イシュー（HIRANO-N）を書く`);
    if (!KEY.test(key)) problems.push(`${row}行目: 分類キーは小文字英数字とハイフン（harness.config.json のルール ID か短い英語）`);
    if (summary === "") problems.push(`${row}行目: 指摘の要約が空`);
    const kind = stateKind(state);
    if (kind === null) {
      problems.push(`${row}行目: 状態は「記録」「ルール化 HIRANO-N」「ルール化待ち HIRANO-N」「一回限り」「文章のみ: 理由」のどれか`);
    }
    return { row, date, source, key, summary, state, kind };
  });
  return { entries: entries.filter((entry) => entry !== null), problems };
}

export function repeatProblems(entries) {
  const problems = [];
  for (let index = 1; index < entries.length; index += 1) {
    if (entries[index].date < entries[index - 1].date) {
      problems.push(`${entries[index].row}行目: 日付の古い順に並べる`);
    }
  }
  const byKey = Map.groupBy(entries, (entry) => entry.key);
  for (const [key, group] of byKey) {
    if (group.length < 2) continue;
    const latest = group.at(-1);
    if (!RESOLVED_ON_REPEAT.has(latest.kind)) {
      problems.push(
        `分類キー ${key} が ${group.length} 回目（${group.map((entry) => `${entry.row}行目`).join("、")}）。mistake-to-rule を起動し、最後の行の状態を「ルール化待ち HIRANO-N」「ルール化 HIRANO-N」「文章のみ: 理由」のどれかにする`,
      );
    }
  }
  return problems;
}

export function checkLedger(markdown) {
  const { entries, problems } = parseLedger(markdown);
  return { entries, problems: [...problems, ...repeatProblems(entries)] };
}

export function repeatedKeys(entries) {
  return [...Map.groupBy(entries, (entry) => entry.key)]
    .filter(([, group]) => group.length >= 2)
    .map(([key, group]) => ({ key, count: group.length, state: group.at(-1).state }));
}

async function main() {
  const markdown = await readFile(path.join(repositoryRoot, ledgerFile), "utf8");
  const { entries, problems } = checkLedger(markdown);
  if (problems.length > 0) {
    console.error(`${ledgerFile} に問題がある:\n${problems.map((problem) => `- ${problem}`).join("\n")}`);
    process.exitCode = 1;
    return;
  }
  const repeated = repeatedKeys(entries);
  console.log(`指摘の台帳: ${entries.length} 件、繰り返した分類キー ${repeated.length} 件`);
  for (const { key, count, state } of repeated) console.log(`- ${key}: ${count} 回（${state}）`);
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
