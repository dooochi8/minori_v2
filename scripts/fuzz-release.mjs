#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import { parseFingerprint } from "../apps/api/tests/helpers/fuzz-core.mjs";

export const FILING_LIMIT = 10;
export const RECURRENCE_STOP = 2;
export const FUZZ_PARENT = "HIRANO-542";
const MATCH_STATES = Object.freeze(["open", "done", "canceled"]);
const KNOWN_FAILURES = "apps/api/tests/api-fuzz-known.json";
const TEST_FLOOR = "test-floor.json";
const TEST_CODE = /(?:^|\/)tests?\/.*\.[cm]?[jt]sx?$|\.(?:test|spec)\.[cm]?[jt]sx?$/u;
const CHECK_LINE = /\b(?:assert(?:\.\w+)?|expect|test|it|describe)\s*\(|\bassert\.\w+/u;
const NUM_RUNS = /\bnumRuns\s*:\s*([\d_]+)/u;

function isText(value) {
  return typeof value === "string" && value.trim() !== "";
}

function findingProblems(finding, index) {
  const at = `findings[${index}]`;
  const problems = [];
  try {
    parseFingerprint(finding?.fingerprint);
  } catch (error) {
    problems.push(`${at}.fingerprint: ${error.message}`);
  }
  for (const key of ["path", "input", "observed", "replay"]) {
    if (!isText(finding?.[key])) problems.push(`${at}.${key}: 必須の項目がない。`);
  }
  if (!isText(String(finding?.seed ?? ""))) problems.push(`${at}.seed: 必須の項目がない。`);
  if (!Array.isArray(finding?.matches)) {
    problems.push(`${at}.matches: Linear を fingerprint で検索した結果（一致なしなら []）を書く。検索できなかったら起票せずに止める。`);
    return problems;
  }
  for (const [position, match] of finding.matches.entries()) {
    if (typeof match?.id !== "string" || !/^HIRANO-\d+$/u.test(match.id)) problems.push(`${at}.matches[${position}].id: HIRANO-123 の形で書く。`);
    if (match?.state === "duplicate") problems.push(`${at}.matches[${position}]: Duplicate は重複先のイシューを読み、その ID と状態で書き直す。`);
    else if (!MATCH_STATES.includes(match?.state)) problems.push(`${at}.matches[${position}].state: ${MATCH_STATES.join("・")} のどれか。`);
  }
  return problems;
}

export function validateRun(run) {
  const problems = [];
  if (!isText(run?.origin)) problems.push("origin: 起点の gate-* タグ、または「起点なし main <コミット>」を書く。");
  if (!Array.isArray(run?.findings) || run.findings.length === 0) {
    problems.push("findings: 反例を1つ以上書く。");
    return problems;
  }
  const seen = new Set();
  for (const [index, finding] of run.findings.entries()) {
    problems.push(...findingProblems(finding, index));
    if (seen.has(finding?.fingerprint)) problems.push(`findings[${index}].fingerprint: 同じ fingerprint が2つある。1つの反例にまとめる。`);
    seen.add(finding?.fingerprint);
  }
  return problems;
}

function idsIn(matches, state) {
  return matches.filter((match) => match.state === state).map((match) => match.id);
}

export function triage(run) {
  const decisions = [];
  const stops = [];
  let filings = 0;
  for (const finding of run.findings) {
    const open = idsIn(finding.matches, "open");
    if (open.length > 0) {
      decisions.push({ finding, kind: "comment", issues: open });
      continue;
    }
    filings += 1;
    if (filings > FILING_LIMIT) {
      if (!stops.some((stop) => stop.kind === "limit")) {
        stops.push({ kind: "limit", message: `新しく作るイシューが ${FILING_LIMIT + 1} 件目に達した。ファジングの設定か生成器の誤りを疑い、ここから先は起票しない。` });
      }
      decisions.push({ finding, kind: "skipped" });
      continue;
    }
    const done = idsIn(finding.matches, "done");
    const canceled = idsIn(finding.matches, "canceled");
    if (done.length === 0) {
      decisions.push({ finding, kind: "new", related: canceled, recurrence: 0, fix: true });
      continue;
    }
    const fix = done.length < RECURRENCE_STOP;
    if (!fix) stops.push({ kind: "recurrence", message: `${finding.fingerprint} は再発 ${done.length} 回目。起票はするが、修正には進まない。` });
    decisions.push({ finding, kind: "recurrence", related: [...done, ...canceled], recurrence: done.length, fix });
  }
  return { decisions, stops };
}

export function issueTitle(finding) {
  return `[FUZZ] ${finding.fingerprint}`;
}

export function issueBody(finding, { origin, recurrence, related }) {
  const { token } = parseFingerprint(finding.fingerprint);
  const again = recurrence === 0 ? "なし" : `再発 ${recurrence} 回目（元: ${related.slice(0, recurrence).join("、")}）`;
  return [
    "## 目的",
    "",
    `ファジングで見つかった反例 \`${finding.fingerprint}\` を、再現テスト付きで直す。`,
    "",
    "## 範囲",
    "",
    isText(finding.scope) ? finding.scope : "調査から",
    "",
    "## 反例",
    "",
    `- fingerprint: \`${finding.fingerprint}\``,
    `- 起点: \`${origin}\``,
    `- 失敗のトークン: \`${token}\``,
    `- seed: \`${finding.seed}\``,
    `- 反例のパス: \`${finding.path}\``,
    `- 再発: ${again}`,
    `- 関連要件ID / Test ID: ${isText(finding.requirements) ? finding.requirements : "なし"}`,
    `- 依存・親: ${FUZZ_PARENT}`,
    "",
    "## 最小化した入力",
    "",
    "```text",
    finding.input,
    "```",
    "",
    "## 観測",
    "",
    finding.observed,
    "",
    `再生: \`${finding.replay}\``,
    "",
    "## 受け入れ条件",
    "",
    "- [ ] 反例を最小の再現テストにし、修正前に失敗することを示した。",
    "- [ ] 修正後に再現テストと `pnpm verify` が成功した。",
    "- [ ] 既存のテストを弱めていない。",
  ].join("\n");
}

function cell(text) {
  return String(text).replaceAll("|", "\\|");
}

function handling(decision) {
  if (decision.kind === "comment") return `起票しない。${decision.issues.join("、")} に起点・seed・日時をコメントする`;
  if (decision.kind === "skipped") return "起票しない（止める条件）";
  const relate = decision.related.length === 0 ? "" : `。${decision.related.join("、")} と関連付ける`;
  const fix = decision.fix ? "" : "。修正に進まない";
  return decision.kind === "new" ? `新しく起票する${relate}` : `再発 ${decision.recurrence} 回目として起票する${relate}${fix}`;
}

export function renderTriage(run, { decisions, stops }) {
  const rows = decisions.map((decision, index) => `| ${index + 1} | \`${cell(decision.finding.fingerprint)}\` | ${cell(handling(decision))} |`);
  const sections = [
    `# 反例の扱い（起点 ${run.origin}）`,
    ["| # | fingerprint | 扱い |", "|---|---|---|", ...rows].join("\n"),
  ];
  if (stops.length > 0) {
    sections.push(["## 止める条件", "", ...stops.map((stop) => `✖ ${stop.message}`), "", `理由と起点・fingerprint を ${FUZZ_PARENT} にコメントし、人の判断を待つ。`].join("\n"));
  }
  for (const [index, decision] of decisions.entries()) {
    if (decision.kind !== "new" && decision.kind !== "recurrence") continue;
    sections.push([
      `## 起票の文案 ${index + 1}`,
      "",
      `タイトル: ${issueTitle(decision.finding)}`,
      `親: ${FUZZ_PARENT}${decision.related.length === 0 ? "" : `、関連: ${decision.related.join("、")}`}`,
      "",
      "````markdown",
      issueBody(decision.finding, { origin: run.origin, recurrence: decision.recurrence, related: decision.related }),
      "````",
    ].join("\n"));
  }
  return `${sections.join("\n\n")}\n`;
}

function parseDiff(text) {
  const files = new Map();
  let current = null;
  let inHunk = false;
  for (const line of text.split("\n")) {
    const header = /^diff --git a\/(.+) b\/(.+)$/u.exec(line);
    if (header !== null) {
      current = { path: header[2], deleted: false, removed: [], added: [] };
      files.set(current.path, current);
      inHunk = false;
      continue;
    }
    if (current === null) continue;
    if (!inHunk && line.startsWith("deleted file mode")) current.deleted = true;
    if (line.startsWith("@@ ")) {
      inHunk = true;
      continue;
    }
    if (!inHunk) continue;
    if (line.startsWith("-")) current.removed.push(line.slice(1));
    else if (line.startsWith("+")) current.added.push(line.slice(1));
  }
  return [...files.values()];
}

function runsOf(text) {
  const match = NUM_RUNS.exec(text);
  return match === null ? null : Number(match[1].replaceAll("_", ""));
}

function testCodeProblems(files) {
  const problems = [];
  const addedEverywhere = new Set(files.flatMap((file) => file.added.map((text) => text.trim())));
  for (const file of files.filter((entry) => TEST_CODE.test(entry.path))) {
    if (file.deleted) {
      problems.push(`${file.path}: テストのファイルを削除した。`);
      continue;
    }
    const addedRuns = file.added.map(runsOf).filter((runs) => runs !== null);
    for (const removed of file.removed) {
      const trimmed = removed.trim();
      if (trimmed === "" || addedEverywhere.has(trimmed)) continue;
      const runs = runsOf(removed);
      if (runs !== null && !addedRuns.some((added) => added >= runs)) problems.push(`${file.path}: 実行回数を減らした（${trimmed}）。`);
      else if (runs === null && CHECK_LINE.test(removed)) problems.push(`${file.path}: 検査を削除・変更した（${trimmed}）。`);
    }
  }
  return problems;
}

function knownKeys(text) {
  return new Set(JSON.parse(text).map((entry) => `${entry.fingerprint}\n${entry.detail}`));
}

function knownProblems(before, after) {
  if (after === null) return [];
  const previous = before === null ? new Set() : knownKeys(before);
  return [...knownKeys(after)].filter((key) => !previous.has(key)).map((key) => `${KNOWN_FAILURES}: 既知の失敗を足した（${key.replace("\n", "、")}）。失敗を既知にせず直す。`);
}

function floorProblems(before, after) {
  if (before === null || after === null) return [];
  const previous = JSON.parse(before);
  const next = JSON.parse(after);
  return Object.keys(previous).filter((key) => (next[key] ?? 0) < previous[key]).map((key) => `${TEST_FLOOR}: ${key} のテスト件数の下限を ${previous[key]} から ${next[key] ?? 0} に下げた。`);
}

function gitIn(cwd) {
  return (args) => execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
}

export function checkWeakening({ cwd = process.cwd(), base = "origin/main" } = {}) {
  const git = gitIn(cwd);
  const mergeBase = git(["merge-base", base, "HEAD"]).trim();
  const diff = git(["diff", "--no-renames", "--no-color", "--unified=0", mergeBase]);
  const atBase = (file) => {
    try {
      return git(["show", `${mergeBase}:${file}`]);
    } catch {
      return null;
    }
  };
  const now = (file) => {
    const absolute = path.join(cwd, file);
    return existsSync(absolute) ? readFileSync(absolute, "utf8") : null;
  };
  return [
    ...testCodeProblems(parseDiff(diff)),
    ...knownProblems(atBase(KNOWN_FAILURES), now(KNOWN_FAILURES)),
    ...floorProblems(atBase(TEST_FLOOR), now(TEST_FLOOR)),
  ];
}

const USAGE = [
  "使い方:",
  "  node scripts/fuzz-release.mjs triage <反例と検索結果の JSON>   起票・コメントの扱いと止める条件を判定し、起票の文案を出す",
  "  node scripts/fuzz-release.mjs weaken [--base origin/main]      修正の差分が既存のテストを弱めていないかを確かめる",
].join("\n");

export function run(argv, { log = console.log, error = console.error, readRun = (file) => JSON.parse(readFileSync(file, "utf8")), cwd = process.cwd() } = {}) {
  const [command, ...rest] = argv;
  if (command === "triage" && rest.length === 1) {
    const input = readRun(rest[0]);
    const problems = validateRun(input);
    if (problems.length > 0) {
      for (const problem of problems) error(`✖ ${problem}`);
      return 2;
    }
    const result = triage(input);
    log(renderTriage(input, result));
    return result.stops.length === 0 ? 0 : 1;
  }
  if (command === "weaken") {
    const { values } = parseArgs({ args: rest, strict: true, options: { base: { type: "string", default: "origin/main" } } });
    const problems = checkWeakening({ cwd, base: values.base });
    if (problems.length === 0) {
      log(`既存のテストを弱める差分はない（${values.base} との merge-base から作業ツリーまで）。`);
      return 0;
    }
    for (const problem of problems) error(`✖ ${problem}`);
    error("→ 既存のテストを弱める修正はマージしない。理由と起点・fingerprint を親イシューにコメントし、人の判断を待つ。");
    return 1;
  }
  error(USAGE);
  return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = run(process.argv.slice(2));
}
