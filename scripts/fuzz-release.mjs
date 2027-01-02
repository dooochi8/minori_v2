#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import { parseFingerprint, parseKnownFailures } from "../apps/api/tests/helpers/fuzz-core.mjs";
import { requireInput } from "./cli-input.mjs";
import { globToRegExp } from "./harness-check.mjs";
import { recordOf } from "./json-shape.mjs";
import { DECREASE_TRAILER, parseDecreases } from "./test-floor.mjs";
import { isNonBlankText } from "./text-value.mjs";

export const FILING_LIMIT = 10;
export const RECURRENCE_STOP = 2;
export const FUZZ_PARENT = "HIRANO-542";
export const EXIT = Object.freeze({ ok: 0, stop: 1, input: 2 });
const MATCH_STATES = Object.freeze(["open", "done", "canceled"]);
const ORIGIN = /^(?:gate-\S+|起点なし main [0-9a-f]{7,40})$/u;
const KNOWN_FAILURES = "apps/api/tests/api-fuzz-known.json";
const TEST_CODE = [/(?:^|\/)tests?\//u, /\.(?:test|spec)\.[cm]?[jt]sx?$/u, globToRegExp(".agents/skills/verify/scenarios/**")];
export const GUARD_FILES = [".github/workflows/ci.yml", "docs/harness/feature-map.json", "harness.config.json", "harness.banned-global.json", "harness-baseline.json", "package.json", "scripts/ci-result.mjs", "scripts/ci-reuse.mjs", "scripts/test-floor.mjs"];
const NUM_RUNS = /\bnumRuns\s*:\s*([\d_]+)(?![\w.])/u;

function isSeed(value) {
  return Number.isSafeInteger(value) || (typeof value === "string" && /^-?\d+$/u.test(value));
}

function matchProblems(matches, at) {
  const problems = [];
  const ids = new Set();
  for (const [position, match] of matches.entries()) {
    const where = `${at}.matches[${position}]`;
    if (typeof match?.id !== "string" || !/^HIRANO-\d+$/u.test(match.id)) problems.push(`${where}.id: HIRANO-123 の形で書く。`);
    else if (ids.has(match.id)) problems.push(`${where}.id: ${match.id} が2回ある。重複先へ書き直した結果が重なったら1つにする。`);
    ids.add(match?.id);
    if (match?.state === "duplicate") problems.push(`${where}: Duplicate は重複先のイシューを読み、その ID と状態で書き直す。`);
    else if (!MATCH_STATES.includes(match?.state)) problems.push(`${where}.state: ${MATCH_STATES.join("・")} のどれか。`);
  }
  return problems;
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
    if (!isNonBlankText(finding?.[key])) problems.push(`${at}.${key}: 必須の項目がない。`);
  }
  if (!isSeed(finding?.seed)) problems.push(`${at}.seed: 整数か、整数を表す文字列で書く。`);
  if (!Array.isArray(finding?.matches)) {
    problems.push(`${at}.matches: Linear を fingerprint で検索した結果（一致なしなら []）を書く。検索できなかったら起票せずに止める。`);
    return problems;
  }
  return [...problems, ...matchProblems(finding.matches, at)];
}

export function validateRun(input) {
  const problems = [];
  if (typeof input?.origin !== "string" || !ORIGIN.test(input.origin)) problems.push("origin: 起点の gate-* タグか、「起点なし main <コミット>」で書く。");
  if (!Array.isArray(input?.findings) || input.findings.length === 0) {
    problems.push("findings: 反例を1つ以上書く。");
    return problems;
  }
  const seen = new Set();
  for (const [index, finding] of input.findings.entries()) {
    problems.push(...findingProblems(finding, index));
    if (seen.has(finding?.fingerprint)) problems.push(`findings[${index}].fingerprint: 同じ fingerprint が2つある。1つの反例にまとめる。`);
    seen.add(finding?.fingerprint);
  }
  return problems;
}

function idsIn(matches, state) {
  return matches.filter((match) => match.state === state).map((match) => match.id);
}

function decide(finding) {
  const open = idsIn(finding.matches, "open");
  if (open.length > 0) return { finding, kind: "comment", issues: open };
  const done = idsIn(finding.matches, "done");
  if (done.length > 0) return { finding, kind: "recurrence", done, related: done, fix: done.length < RECURRENCE_STOP };
  return { finding, kind: "new", done: [], related: idsIn(finding.matches, "canceled"), fix: true };
}

export function triage(input) {
  const decisions = [];
  let stop = null;
  let filings = 0;
  for (const finding of input.findings) {
    if (stop !== null) {
      decisions.push({ finding, kind: "skipped" });
      continue;
    }
    const decision = decide(finding);
    if (decision.kind !== "comment") filings += 1;
    if (filings > FILING_LIMIT) {
      stop = `新しく作るイシューが ${FILING_LIMIT + 1} 件目に達した。ファジングの設定か生成器の誤りを疑い、ここから先は起票もコメントもしない。`;
      decisions.push({ finding, kind: "skipped" });
      continue;
    }
    if (decision.kind === "recurrence" && !decision.fix) stop = `${finding.fingerprint} は再発 ${decision.done.length} 回目。この起票は行うが修正には進まず、後ろの反例は起票もコメントもしない。`;
    decisions.push(decision);
  }
  return { decisions, stop };
}

export function issueTitle(finding) {
  return `[FUZZ] ${finding.fingerprint}`;
}

function fenced(text, language) {
  const longest = Math.max(2, ...[...text.matchAll(/`+/gu)].map((run) => run[0].length));
  const marker = "`".repeat(longest + 1);
  return [`${marker}${language}`, text, marker].join("\n");
}

function originLine(origin) {
  const none = /^起点なし main (\S+)$/u.exec(origin);
  return none === null ? `\`${origin}\`` : `起点なし（main \`${none[1]}\`）`;
}

export function issueBody(finding, { origin, done }) {
  const { token } = parseFingerprint(finding.fingerprint);
  const again = done.length === 0 ? "なし" : `再発 ${done.length} 回目（元: ${done.join("、")}）`;
  return [
    "## 目的",
    "",
    `ファジングで見つかった反例 \`${finding.fingerprint}\` を、再現テスト付きで直す。`,
    "",
    "## 範囲",
    "",
    isNonBlankText(finding.scope) ? finding.scope : "調査から",
    "",
    "## 反例",
    "",
    `- fingerprint: \`${finding.fingerprint}\``,
    `- 起点: ${originLine(origin)}`,
    `- 失敗のトークン: \`${token}\``,
    `- seed: \`${finding.seed}\``,
    `- 反例のパス: \`${finding.path}\``,
    `- 再発: ${again}`,
    `- 関連要件ID / Test ID: ${isNonBlankText(finding.requirements) ? finding.requirements : "なし"}`,
    `- 依存・親: ${FUZZ_PARENT}`,
    "",
    "## 最小化した入力",
    "",
    fenced(finding.input, "text"),
    "",
    "## 観測",
    "",
    finding.observed,
    "",
    "再生:",
    "",
    fenced(finding.replay, "bash"),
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
  if (decision.kind === "skipped") return "起票もコメントもしない（止める条件）";
  const relate = decision.related.length === 0 ? "" : `。${decision.related.join("、")} と関連付ける`;
  if (decision.kind === "new") return `新しく起票する${relate}`;
  return `再発 ${decision.done.length} 回目として起票する${relate}${decision.fix ? "" : "。修正に進まない"}`;
}

export function renderTriage(input, { decisions, stop }) {
  const rows = decisions.map((decision, index) => `| ${index + 1} | \`${cell(decision.finding.fingerprint)}\` | ${cell(handling(decision))} |`);
  const sections = [
    `# 反例の扱い（起点 ${input.origin}）`,
    ["| # | fingerprint | 扱い |", "|---|---|---|", ...rows].join("\n"),
  ];
  if (stop !== null) {
    sections.push(["## 止める条件", "", `✖ ${stop}`, "", `理由と起点・fingerprint を ${FUZZ_PARENT} にコメントし、人の判断を待つ。`].join("\n"));
  }
  for (const [index, decision] of decisions.entries()) {
    if (decision.kind !== "new" && decision.kind !== "recurrence") continue;
    const body = issueBody(decision.finding, { origin: input.origin, done: decision.done });
    sections.push([
      `## 起票の文案 ${index + 1}`,
      "",
      `タイトル: ${issueTitle(decision.finding)}`,
      `親: ${FUZZ_PARENT}${decision.related.length === 0 ? "" : `、関連: ${decision.related.join("、")}`}`,
      "",
      fenced(body, "markdown"),
    ].join("\n"));
  }
  return `${sections.join("\n\n")}\n`;
}

function gitIn(cwd) {
  return (args) => execFileSync("git", ["-c", "core.quotePath=false", ...args], { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
}

function changedFiles(git, from, to) {
  const fields = git(["diff", "--name-status", "-z", "-M", from, to]).split("\0").filter((field) => field !== "");
  const files = [];
  for (let index = 0; index < fields.length;) {
    const status = fields[index];
    const moved = status.startsWith("R") || status.startsWith("C");
    const before = fields[index + 1];
    files.push({ status: status[0], before, after: moved ? fields[index + 2] : before });
    index += moved ? 3 : 2;
  }
  return files;
}

function changedLines(git, from, to, file) {
  const paths = file.before === file.after ? [file.after] : [file.before, file.after];
  const diff = git(["diff", "--no-color", "--no-ext-diff", "--no-textconv", "-M", "--unified=0", from, to, "--", ...paths]);
  const removed = [];
  const added = [];
  let inHunk = false;
  for (const line of diff.split("\n")) {
    if (line.startsWith("@@ ")) inHunk = true;
    else if (inHunk && line.startsWith("-")) removed.push(line.slice(1));
    else if (inHunk && line.startsWith("+")) added.push(line.slice(1));
  }
  return { removed, added };
}

function runsOf(text) {
  const match = NUM_RUNS.exec(text);
  return match === null ? null : Number(match[1].replaceAll("_", ""));
}

function lineKey(line) {
  return line.trim().replace(NUM_RUNS, "numRuns: N");
}

function isTestCode(file) {
  return file !== KNOWN_FAILURES && TEST_CODE.some((pattern) => pattern.test(file));
}

function lineProblems(file, removed, added) {
  const pending = new Map();
  for (const line of added) pending.set(lineKey(line), [...(pending.get(lineKey(line)) ?? []), line]);
  const problems = [];
  for (const line of removed) {
    const counterpart = pending.get(lineKey(line))?.shift();
    if (counterpart === undefined) {
      if (line.trim() !== "") problems.push(`${file}: 既存の行を消した・変えた（${line.trim()}）。`);
    } else if (runsOf(counterpart) < runsOf(line)) {
      problems.push(`${file}: numRuns を減らした（${line.trim()} → ${counterpart.trim()}）。`);
    }
  }
  return problems;
}

function testCodeProblems(git, from, to, files) {
  const problems = [];
  for (const file of files.filter((entry) => isTestCode(entry.before) || isTestCode(entry.after))) {
    if (file.status === "D" || !isTestCode(file.after)) {
      problems.push(`${file.before}: テストのファイルを削除した、またはテストの外へ移した。`);
      continue;
    }
    const { removed, added } = changedLines(git, from, to, file);
    problems.push(...lineProblems(file.after, removed, added));
  }
  return problems;
}

function knownProblems(before, after) {
  if (after === null) return [];
  const previous = before === null ? new Map() : parseKnownFailures(JSON.parse(before));
  return [...parseKnownFailures(JSON.parse(after)).entries()]
    .filter(([key]) => !previous.has(key))
    .map(([, entry]) => `${KNOWN_FAILURES}: 既知の失敗を足した（${entry.fingerprint}、${entry.detail}）。失敗を既知にせず直す。`);
}

function decreaseProblems(git, from, to) {
  return git(["log", "--format=%h%x00%B%x1e", `${from}..${to}`])
    .split("\x1e")
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "")
    .flatMap((entry) => {
      const [commit, message] = entry.split("\0");
      const { allowances, invalid } = parseDecreases([message]);
      const declared = Object.entries(allowances).map(([suite, count]) => `${suite} ${count} 件`);
      return [...declared, ...invalid].length === 0 ? [] : [`${commit}: ${DECREASE_TRAILER} でテスト件数の下限を下げる宣言をした（${[...declared, ...invalid].join("、")}）。`];
    });
}

export function checkWeakening({ cwd = process.cwd(), base = "origin/main" } = {}) {
  const git = gitIn(cwd);
  const from = git(["merge-base", base, "HEAD"]).trim();
  const at = (revision, file) => {
    try {
      return git(["show", `${revision}:${file}`]);
    } catch {
      return null;
    }
  };
  const files = changedFiles(git, from, "HEAD");
  const touched = new Set(files.flatMap((file) => [file.before, file.after]));
  return [
    ...testCodeProblems(git, from, "HEAD", files),
    ...knownProblems(at(from, KNOWN_FAILURES), at("HEAD", KNOWN_FAILURES)),
    ...decreaseProblems(git, from, "HEAD"),
    ...GUARD_FILES.filter((file) => touched.has(file)).map((file) => `${file}: 検査の範囲を決めるファイルを変えた。`),
  ];
}

const USAGE = [
  "使い方:",
  "  node scripts/fuzz-release.mjs triage <反例と検索結果の JSON>   起票・コメントの扱いと止める条件を判定し、起票の文案を出す",
  "  node scripts/fuzz-release.mjs weaken [--base origin/main]      コミット済みの修正が既存のテストを弱めていないかを確かめる",
].join("\n");

function triageCommand(args, { log, error, readRun }) {
  if (args.length !== 1) throw new Error(USAGE);
  const input = readRun(args[0]);
  const problems = validateRun(input);
  if (problems.length > 0) {
    for (const problem of problems) error(`✖ ${problem}`);
    return EXIT.input;
  }
  const result = triage(input);
  log(renderTriage(input, result));
  return result.stop === null ? EXIT.ok : EXIT.stop;
}

function weakenCommand(args, { log, error, cwd }) {
  const { values } = parseArgs({ args, strict: true, options: { base: { type: "string", default: "origin/main" } } });
  const problems = checkWeakening({ cwd, base: values.base });
  if (problems.length === 0) {
    log(`既存のテストを弱める候補はない（${values.base} との merge-base から HEAD まで）。`);
    return EXIT.ok;
  }
  for (const problem of problems) error(`✖ ${problem}`);
  error("→ 既存のテストを弱めている候補がある。各行がなぜ弱めていないかを PR に書き、マージせずに人の判断を待つ。");
  return EXIT.stop;
}

const COMMANDS = Object.freeze({ triage: triageCommand, weaken: weakenCommand });

export function run(argv, { log = console.log, error = console.error, readRun = (file) => requireInput("反例と検索結果の JSON", file, { kind: "json", parse: recordOf("origin と findings を持つ表") }), cwd = process.cwd() } = {}) {
  const [command, ...rest] = argv;
  if (!Object.hasOwn(COMMANDS, command)) {
    error(USAGE);
    return EXIT.input;
  }
  try {
    return COMMANDS[command](rest, { log, error, readRun, cwd });
  } catch (failure) {
    error(`✖ ${failure instanceof Error ? failure.message.trim() : String(failure)}`);
    return EXIT.input;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = run(process.argv.slice(2));
}
