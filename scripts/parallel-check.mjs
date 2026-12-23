#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { globToRegExp } from "./harness-check.mjs";

export const SERIAL_PATHS = [
  "AGENTS.md",
  "package.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "harness.config.json",
  "harness.banned-global.json",
  "harness-baseline.json",
  ".oxlintrc.json",
  ".github/**",
  "packages/db/drizzle/**",
];

function matcher(globs) {
  const patterns = globs.map((glob) => globToRegExp(glob));
  return (file) => patterns.some((pattern) => pattern.test(file));
}

function literalPrefix(glob) {
  const wildcard = glob.search(/[*?]/u);
  return (wildcard === -1 ? glob : glob.slice(0, wildcard)).replace(/\/+$/u, "");
}

function hasWildcard(glob) {
  return /[*?]/u.test(glob);
}

function prefixesOverlap(left, right) {
  const a = literalPrefix(left);
  const b = literalPrefix(right);
  if (a === "" || b === "") return true;
  if (hasWildcard(left) || hasWildcard(right)) return a.startsWith(b) || b.startsWith(a);
  return a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
}

export function checkParallel({ first, second, files }) {
  const problems = [];
  const isSerial = matcher(SERIAL_PATHS);
  for (const [label, globs] of [["A", first], ["B", second]]) {
    if (globs.length === 0) problems.push(`${label}: 変更予定パスが空。イシューに「変更予定パス」を書く。`);
    const matchSerial = matcher(globs);
    for (const glob of globs) {
      if (isSerial(glob)) problems.push(`${label}: ${glob} は直列にするパス。並列にしない。`);
    }
    for (const file of files.filter(matchSerial).filter(isSerial)) {
      problems.push(`${label}: ${file} は直列にするパスに当たる。並列にしない。`);
    }
  }
  const matchFirst = matcher(first);
  const matchSecond = matcher(second);
  for (const file of files.filter((file) => matchFirst(file) && matchSecond(file))) {
    problems.push(`A と B が同じファイル ${file} を変更する。`);
  }
  for (const left of first) {
    for (const right of second) {
      if (prefixesOverlap(left, right)) problems.push(`A の ${left} と B の ${right} が同じ場所を指す。`);
    }
  }
  return [...new Set(problems)];
}

function parseGlobs(value) {
  return (value ?? "").split(",").map((part) => part.trim()).filter(Boolean);
}

function trackedFiles() {
  return execFileSync("git", ["ls-files"], { encoding: "utf8" }).split("\n").filter(Boolean);
}

export function run(argv, log = console.log, files = trackedFiles()) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === "--a") options.first = parseGlobs(argv[(index += 1)]);
    else if (argv[index] === "--b") options.second = parseGlobs(argv[(index += 1)]);
    else throw new Error(`Unknown argument: ${argv[index]}`);
  }
  const problems = checkParallel({ first: options.first ?? [], second: options.second ?? [], files });
  if (problems.length === 0) {
    log("parallel-check: 重なりなし。2つのイシューを並列にしてよい。");
    return 0;
  }
  for (const problem of problems) log(`✖ ${problem}`);
  log("→ 重なるイシューは直列にする。手順は docs/harness/parallel-sessions.md。");
  return 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = run(process.argv.slice(2));
}
