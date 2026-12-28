#!/usr/bin/env node
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { MODULE_START, listDecisions } from "./branch-decisions.mjs";
import { matchDecisions } from "./branch-match.mjs";
import { CoverageFailure, writeRecord } from "./branch-records.mjs";
import { parseShardSpec } from "./shard-spec.mjs";

export const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));
const MEASURED = [/^apps\/api\/src\/.+(?<!\.d)\.tsx?$/u, /^packages\/[^/]+\/src\/.+(?<!\.d)\.tsx?$/u, /^apps\/client\/app\/.+(?<!\.d)\.tsx?$/u, /^scripts\/.+\.mjs$/u];
const COMPILED = [
  { compiled: /^(apps\/api|packages\/[^/]+)\/dist\/(.+)\.js$/u, source: "$1/src/$2" },
  { compiled: /^apps\/client\/dist\/types\/app\/(.+)\.js$/u, source: "apps/client/app/$1" },
];
const SUITE_NAME = /^[a-z][a-z0-9-]*$/u;

export const isMeasured = (file) => MEASURED.some((pattern) => pattern.test(file));

export function sourceOf(executed, exists) {
  if (isMeasured(executed)) return executed;
  const directory = COMPILED.find(({ compiled }) => compiled.test(executed));
  if (directory === undefined) return null;
  const stem = executed.replace(directory.compiled, directory.source);
  return [`${stem}.ts`, `${stem}.tsx`].find(exists) ?? null;
}

const spanOf = ({ startOffset, endOffset }) => endOffset - startOffset;
const contains = ({ startOffset, endOffset }, offset) => startOffset <= offset && offset < endOffset;

function smallestContaining(ranges, offset) {
  let smallest = null;
  for (const range of ranges) {
    if (contains(range, offset) && (smallest === null || spanOf(range) <= spanOf(smallest))) smallest = range;
  }
  return smallest;
}

function moduleCount(functions) {
  const [root] = functions.map(({ ranges }) => ranges[0]).filter(({ startOffset }) => startOffset === MODULE_START).toSorted((a, b) => spanOf(b) - spanOf(a));
  return root === undefined ? 0 : root.count;
}

export function countAt(functions) {
  return (offset) => {
    if (offset === MODULE_START) return moduleCount(functions);
    let innermost = null;
    for (const { ranges } of functions) {
      const [root] = ranges;
      if (contains(root, offset) && root.startOffset !== offset && (innermost === null || spanOf(root) <= spanOf(innermost[0]))) innermost = ranges;
    }
    return innermost === null ? 0 : smallestContaining(innermost, offset).count;
  };
}

function reachedArms(source, matched, functions) {
  const count = countAt(functions);
  const total = (offsets) => offsets.reduce((sum, offset) => sum + count(offset), 0);
  const isReached = ({ from, minus, after }) => total(from) > (minus === null ? 0 : count(minus)) && (after === null || count(after) > 0);
  return source.map(({ arms }, index) => arms.map((_, armIndex) => matched[index] !== null && isReached(matched[index].arms[armIndex])));
}

function rawFiles(directory) {
  if (!existsSync(directory)) throw new CoverageFailure(`網羅率の記録の置き場 ${directory} がない。NODE_V8_COVERAGE を付けて試験を回したか確かめる。`);
  const names = readdirSync(directory).filter((name) => name.endsWith(".json")).toSorted();
  if (names.length === 0) throw new CoverageFailure(`${directory} に網羅率の記録がない。NODE_V8_COVERAGE を付けて試験を回したか確かめる。`);
  return names;
}

function parseRaw(text) {
  try {
    const { result } = JSON.parse(text);
    return Array.isArray(result) ? result : null;
  } catch {
    return null;
  }
}

function repositoryPath(url, root) {
  if (!url.startsWith("file:")) return null;
  const relative = path.relative(root, fileURLToPath(url)).split(path.sep).join("/");
  return relative.startsWith("..") || relative.includes("node_modules/") ? null : relative;
}

function sourceReader(root) {
  const sources = new Map();
  return (file) => {
    if (!sources.has(file)) {
      const text = readFileSync(path.join(root, file), "utf8");
      sources.set(file, { text, decisions: listDecisions(text, file), reached: null, matches: new Map(), unmatched: new Set() });
    }
    return sources.get(file);
  };
}

function matchExecuted(source, file, executed, executedText) {
  if (!source.matches.has(executedText)) {
    const matched = executed === file && executedText === source.text
      ? source.decisions
      : matchDecisions(source.decisions, listDecisions(executedText, "executed.js"), executedText);
    if (matched === null) throw new CoverageFailure(`${executed} の分岐の並びが ${file} と合わない。ビルド結果が古ければ、pnpm exec tsc -b --force で作り直してから試験を回す。作り直しても出るなら、変換で順番の変わる書き方を scripts/branch-decisions.mjs が知らない。`);
    for (const [index, decision] of matched.entries()) if (decision === null) source.unmatched.add(source.decisions[index]);
    source.matches.set(executedText, matched);
  }
  return source.matches.get(executedText);
}

export function collect({ root = repositoryRoot, raw }) {
  const readSource = sourceReader(root);
  const executedTexts = new Map();
  const textOf = (executed) => {
    if (!executedTexts.has(executed)) executedTexts.set(executed, readFileSync(path.join(root, executed), "utf8"));
    return executedTexts.get(executed);
  };
  const files = new Map();
  let unreadable = 0;
  for (const name of rawFiles(raw)) {
    const result = parseRaw(readFileSync(path.join(raw, name), "utf8"));
    if (result === null) unreadable += 1;
    for (const { url, functions, source: servedText } of result ?? []) {
      const executed = repositoryPath(url, root);
      const file = executed === null ? null : sourceOf(executed, (candidate) => existsSync(path.join(root, candidate)));
      if (file === null || !existsSync(path.join(root, executed))) continue;
      const source = readSource(file);
      const reached = reachedArms(source.decisions, matchExecuted(source, file, executed, servedText ?? textOf(executed)), functions);
      source.reached = source.reached === null ? reached : source.reached.map((arms, index) => arms.map((hit, armIndex) => hit || reached[index][armIndex]));
      files.set(file, source);
    }
  }
  return { files, unreadable };
}

const USAGE = "使い方: node scripts/branch-coverage.mjs <suite> --raw <NODE_V8_COVERAGE のディレクトリ> --out <記録を書くディレクトリ> [--shard <番号>/<総数>]";

export function run(argv, { root = repositoryRoot, log = console.log } = {}) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, allowPositionals: true, options: { raw: { type: "string" }, out: { type: "string" }, shard: { type: "string", default: "1/1" } } });
  } catch (error) {
    log(`${error.message}\n${USAGE}`);
    return 2;
  }
  const { positionals: [suite, ...rest], values: { raw, out, shard } } = parsed;
  const part = parseShardSpec(shard);
  if (suite === undefined || !SUITE_NAME.test(suite) || rest.length > 0 || raw === undefined || out === undefined || part === null) {
    log(USAGE);
    return 2;
  }
  let collected;
  try {
    collected = collect({ root, raw });
  } catch (error) {
    if (!(error instanceof CoverageFailure)) throw error;
    log(`✖ branch-coverage: ${error.message}`);
    return 1;
  }
  const { files, unreadable } = collected;
  const recordFile = writeRecord(out, { suite, shard: part }, files);
  const sources = [...files.values()];
  const arms = sources.reduce((sum, { reached }) => sum + reached.flat().length, 0);
  const hits = sources.reduce((sum, { reached }) => sum + reached.flat().filter(Boolean).length, 0);
  log(`branch-coverage: ${suite}（${shard}）が読み込んだ ${files.size} ファイルの分岐 ${arms} 件のうち ${hits} 件に届いた。${recordFile} に書いた。`);
  if (unreadable > 0) log(`branch-coverage: 途中で終わったプロセスの読めない記録 ${unreadable} 件は数えなかった。`);
  for (const [file, { unmatched }] of files) if (unmatched.size > 0) log(`branch-coverage: ${file} の分岐 ${unmatched.size} 件を、実行されたコードと対応づけられなかった（届いていない扱い）。`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = run(process.argv.slice(2));
}
