import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { requireInput } from "./cli-input.mjs";

export const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const ledgerFile = "docs/harness/mistakes.md";
export const ledgerHeading = "## 台帳";
export const ledgerColumns = ["日付", "出典", "分類キー", "指摘", "状態"];
export const configFile = "harness.config.json";
export const proseLimit = 2;
export const evidenceByKey = new Map([["vacuous-test", { since: "2026-12-15", phrase: "修正前に失敗・修正後に通過を確認" }]]);

const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const KEY = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const SOURCE = /^(?:dooochi8\/[\w.-]+#\d+|#\d+|HIRANO-\d+)$/u;
const STATES = [
  { kind: "recorded", pattern: /^記録$/u },
  { kind: "encoded", pattern: /^ルール化 (?:HIRANO-\d+|#\d+)$/u },
  { kind: "pending", pattern: /^ルール化待ち (?:HIRANO-\d+|#\d+)$/u },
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

function isCalendarDate(date) {
  if (!DATE.test(date)) return false;
  const parsed = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

function stateKind(state) {
  return STATES.find(({ pattern }) => pattern.test(state))?.kind ?? null;
}

export function parseLedger(markdown) {
  const lines = markdown.split("\n");
  const start = lines.findIndex((line) => line.trim() === ledgerHeading);
  if (start === -1) return { entries: [], problems: [`見出し「${ledgerHeading}」がない`] };
  const isRow = (line) => line.trim().startsWith("|") || line.split("|").length >= ledgerColumns.length;
  const first = lines.findIndex((line, index) => index > start && line.trim() !== "");
  const tableStart = first !== -1 && isRow(lines[first]) ? first : lines.length;
  const afterTable = lines.findIndex((line, index) => index >= tableStart && !isRow(line));
  const tableEnd = afterTable === -1 ? lines.length : afterTable;
  const [header, separator, ...rows] = lines.slice(tableStart, tableEnd);
  const unpiped = rows.findIndex((line) => !line.trim().startsWith("|"));
  if (unpiped !== -1) return { entries: [], problems: [`${unpiped + 1}件目: 行は | で始める`] };
  if (!header || splitRow(header).join("|") !== ledgerColumns.join("|")) {
    return { entries: [], problems: [`表の列は ${ledgerColumns.join(" / ")} にする`] };
  }
  if (!separator || !splitRow(separator).every((cell) => /^:?-+:?$/u.test(cell))) {
    return { entries: [], problems: ["表の2行目に区切り行がない"] };
  }
  const problems = lines.flatMap((line, index) =>
    isRow(line) && (index < tableStart || index >= tableEnd)
      ? [`ファイルの${index + 1}行目: 台帳の表の外に表の行がある。行は「${ledgerHeading}」の表の末尾に足す`]
      : [],
  );
  const entries = rows.map((line, index) => {
    const cells = splitRow(line);
    const row = index + 1;
    if (cells.length !== ledgerColumns.length) {
      problems.push(`${row}件目: 列が ${cells.length} 個ある（${ledgerColumns.length} 個にする）`);
      return null;
    }
    const [date, source, key, summary, state] = cells;
    if (!isCalendarDate(date)) problems.push(`${row}件目: 日付は実在する日を YYYY-MM-DD（JST）で書く`);
    if (!SOURCE.test(source)) problems.push(`${row}件目: 出典は PR（#N、別リポジトリは dooochi8/名前#N）か Linear イシュー（HIRANO-N）だけを書く`);
    if (!KEY.test(key)) problems.push(`${row}件目: 分類キーは小文字英数字とハイフン（harness.config.json のルール ID か短い英語）`);
    if (summary === "") problems.push(`${row}件目: 指摘の要約が空`);
    const kind = stateKind(state);
    if (kind === null) {
      problems.push(`${row}件目: 状態は「記録」「ルール化 HIRANO-N か #N」「ルール化待ち HIRANO-N か #N」「一回限り」「文章のみ: 理由」のどれか`);
    }
    return { row, date, source, key, summary, state, kind };
  });
  return { entries: entries.filter((entry) => entry !== null), problems };
}

export function repeatProblems(entries) {
  const problems = [];
  for (let index = 1; index < entries.length; index += 1) {
    if (entries[index].date < entries[index - 1].date) {
      problems.push(`${entries[index].row}件目: 日付の古い順に並べる`);
    }
  }
  const byKey = Map.groupBy(entries, (entry) => entry.key);
  for (const [key, group] of byKey) {
    if (group.length < 2) continue;
    const latest = group.at(-1);
    if (!RESOLVED_ON_REPEAT.has(latest.kind)) {
      problems.push(
        `分類キー ${key} が ${group.length} 回目（${group.map((entry) => `${entry.row}件目`).join("、")}）。mistake-to-rule を起動し、最後の行の状態を「ルール化待ち」「ルール化」「文章のみ: 理由」のどれかにする`,
      );
    }
    const lastRule = group.findLastIndex((entry) => entry.kind === "encoded" || entry.kind === "pending");
    const prose = group.slice(lastRule + 1).filter((entry) => entry.kind === "prose");
    if (prose.length > proseLimit) {
      problems.push(
        `分類キー ${key} の「文章のみ」が ${prose.length} 回目（${prose.map((entry) => `${entry.row}件目`).join("、")}）。文章で扱うのは ${proseLimit} 回まで。mistake-to-rule で機械化し、最後の行を「ルール化待ち」か「ルール化」にする`,
      );
    }
  }
  return problems;
}

const family = (key) => key.split("-")[0];

export function familyProblems(entries, aliases) {
  const problems = [];
  const seen = [];
  for (const { key } of entries) {
    if (seen.includes(key)) continue;
    const sibling = seen.find((existing) => family(existing) === family(key));
    if (sibling !== undefined && !Object.hasOwn(aliases, key)) {
      problems.push(`キー ${key} は既存の ${sibling} と同じ系統です。${sibling} を使うか、${configFile} の mistakeKeyAliases に理由を書いてください`);
    }
    seen.push(key);
  }
  for (const [key, reason] of Object.entries(aliases)) {
    if (reason.trim() === "") problems.push(`mistakeKeyAliases の ${key}: 別キーにする理由を書く`);
    const first = seen.indexOf(key);
    if (first === -1) problems.push(`mistakeKeyAliases の ${key} は台帳にない。消すか台帳のキーに合わせる`);
    else if (!seen.slice(0, first).some((existing) => family(existing) === family(key))) {
      problems.push(`mistakeKeyAliases の ${key} より前に同じ系統のキーがない。理由は後から現れた方のキーに書く`);
    }
  }
  return problems;
}

export function evidenceProblems(entries) {
  const problems = [];
  for (const [key, { since, phrase }] of evidenceByKey) {
    for (const entry of entries.filter((candidate) => candidate.key === key && candidate.date >= since)) {
      if (!entry.summary.includes(phrase)) {
        problems.push(`${entry.row}件目: ${key} の行には、指摘に「${phrase}」と書き、直す前の試験が失敗し直した後に通ることを実行で確かめる`);
      }
    }
  }
  return problems;
}

export function checkLedger(markdown, aliases = {}) {
  const { entries, problems } = parseLedger(markdown);
  return {
    entries,
    problems: [...problems, ...repeatProblems(entries), ...familyProblems(entries, aliases), ...evidenceProblems(entries)],
  };
}

export function parseAliases(config) {
  const aliases = Object.hasOwn(config, "mistakeKeyAliases") ? config.mistakeKeyAliases : {};
  const isStringRecord =
    typeof aliases === "object" && aliases !== null && !Array.isArray(aliases) && Object.values(aliases).every((reason) => typeof reason === "string");
  if (!isStringRecord) throw new Error(`${configFile} の mistakeKeyAliases は「キー: 理由の文字列」のオブジェクトにする`);
  return aliases;
}

export async function readAliases(file = path.join(repositoryRoot, configFile)) {
  return requireInput("harness の設定", file, { kind: "json", parse: parseAliases });
}

export function requireLedgerHeading(markdown) {
  if (!markdown.split("\n").some((line) => line.trim() === ledgerHeading)) throw new Error(`見出し「${ledgerHeading}」がない`);
  return markdown;
}

export function repeatedKeys(entries) {
  return [...Map.groupBy(entries, (entry) => entry.key)]
    .filter(([, group]) => group.length >= 2)
    .map(([key, group]) => ({ key, count: group.length, state: group.at(-1).state }));
}

async function main() {
  const file = process.argv[2] ?? path.join(repositoryRoot, ledgerFile);
  const markdown = await requireInput("指摘の台帳", file, { kind: "text", parse: requireLedgerHeading });
  const { entries, problems } = checkLedger(markdown, await readAliases(process.argv[3]));
  if (problems.length > 0) {
    console.error(`${path.relative(repositoryRoot, file)} に問題がある:\n${problems.map((problem) => `- ${problem}`).join("\n")}`);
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
