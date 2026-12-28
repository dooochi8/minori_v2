#!/usr/bin/env node
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { SourceMap } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { listDecisions } from "./branch-decisions.mjs";

export const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));
export const RECORD_VERSION = 1;
const COMPILED_DIRECTORIES = [
  { source: "apps/api/src/", compiled: "apps/api/dist/" },
  { source: "packages/contracts/src/", compiled: "packages/contracts/dist/" },
  { source: "packages/db/src/", compiled: "packages/db/dist/" },
  { source: "packages/features/src/", compiled: "packages/features/dist/" },
  { source: "apps/client/app/", compiled: "apps/client/dist/types/app/" },
];
const PLAIN_DIRECTORIES = ["scripts/"];
const TYPESCRIPT = /(?<!\.d)\.tsx?$/u;
const PLAIN_MODULE = /\.mjs$/u;
const INLINE_SOURCE_MAP = /\/\/# sourceMappingURL=data:application\/json;(?:charset=[\w-]+;)?base64,([A-Za-z0-9+/=]+)\s*$/u;
const SUITE_NAME = /^[a-z][a-z0-9-]*$/u;
const SHARD_SPEC = /^([1-9]\d*)\/([1-9]\d*)$/u;

export class CoverageFailure extends Error {}

export function isMeasured(file) {
  if (PLAIN_DIRECTORIES.some((directory) => file.startsWith(directory))) return PLAIN_MODULE.test(file);
  return TYPESCRIPT.test(file) && COMPILED_DIRECTORIES.some(({ source }) => file.startsWith(source));
}

export function sourceOf(executed, exists) {
  if (isMeasured(executed)) return executed;
  const directory = COMPILED_DIRECTORIES.find(({ compiled }) => executed.startsWith(compiled));
  if (directory === undefined || !executed.endsWith(".js")) return null;
  const stem = `${directory.source}${executed.slice(directory.compiled.length, -".js".length)}`;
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

export function countAt(functions) {
  return (offset) => {
    let innermost = null;
    for (const { ranges } of functions) {
      const [root] = ranges;
      const startsHere = root.startOffset === offset && offset !== 0;
      if (contains(root, offset) && !startsHere && (innermost === null || spanOf(root) <= spanOf(innermost[0]))) innermost = ranges;
    }
    return innermost === null ? 0 : smallestContaining(innermost, offset).count;
  };
}

const sameKinds = (first, second) => first.length === second.length && first.every(({ kind }, index) => kind === second[index].kind);

function inlineSourceLine(text) {
  const encoded = INLINE_SOURCE_MAP.exec(text);
  if (encoded === null) return null;
  const map = new SourceMap(JSON.parse(Buffer.from(encoded[1], "base64").toString("utf8")));
  const lineStarts = [0, ...Array.from(text.matchAll(/\n/gu), ({ index }) => index + 1)];
  return (offset) => {
    const line = lineStarts.findLastIndex((start) => start <= offset);
    const { originalLine } = map.findEntry(line, offset - lineStarts[line]);
    return originalLine === undefined ? null : originalLine + 1;
  };
}

function keyed(decisions, lineOf) {
  const seen = new Map();
  return decisions.map((decision) => {
    const place = `${lineOf(decision)}:${decision.kind}`;
    seen.set(place, (seen.get(place) ?? 0) + 1);
    return [`${place}:${seen.get(place)}`, decision];
  });
}

export function matchDecisions(source, executed, { sourceText, executedText }) {
  if (sameKinds(source, executed)) return executed;
  const sourceLine = inlineSourceLine(executedText);
  if (sourceLine === null) return null;
  const mapped = executed.filter(({ anchor }) => sourceLine(anchor) !== null);
  if (sameKinds(source, mapped)) return mapped;
  const byPlace = new Map(keyed(mapped, ({ anchor }) => sourceLine(anchor)));
  const newlinesBefore = (offset) => sourceText.slice(0, offset).split("\n").length;
  return keyed(source, ({ anchor }) => newlinesBefore(anchor)).map(([place]) => byPlace.get(place) ?? null);
}

export const digest = (text) => createHash("sha256").update(text).digest("hex");

function reachedArms(source, matched, functions) {
  const count = countAt(functions);
  return source.flatMap(({ arms }, index) => arms.map((_, armIndex) => {
    const arm = matched[index]?.arms[armIndex];
    return arm !== undefined && count(arm.at) > (arm.minus === null ? 0 : count(arm.minus));
  }));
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
      : matchDecisions(source.decisions, listDecisions(executedText, "executed.js"), { sourceText: source.text, executedText });
    if (matched === null) throw new CoverageFailure(`${executed} の分岐の並びが ${file} と合わない。ビルド結果が古い。pnpm exec tsc -b --force で作り直してから試験を回す。`);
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
      source.reached = source.reached === null ? reached : source.reached.map((hit, index) => hit || reached[index]);
      files.set(file, source);
    }
  }
  return { files, unreadable };
}

const encodeReached = (reached) => reached.map((hit) => (hit ? "1" : "0")).join("");

export function toRecord({ suite, shard }, files) {
  return {
    version: RECORD_VERSION,
    suite,
    shard,
    files: Object.fromEntries([...files.keys()].toSorted().map((file) => {
      const { text, reached } = files.get(file);
      return [file, { digest: digest(text), reached: encodeReached(reached) }];
    })),
  };
}

export function parseShard(spec) {
  const match = SHARD_SPEC.exec(spec);
  if (match === null) return null;
  const [index, total] = [Number(match[1]), Number(match[2])];
  return index <= total ? { index, total } : null;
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
  const part = parseShard(shard);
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
  const recordFile = path.join(out, `${suite}-${part.index}-of-${part.total}.json`);
  mkdirSync(out, { recursive: true });
  writeFileSync(recordFile, `${JSON.stringify(toRecord({ suite, shard }, files))}\n`);
  const sources = [...files.values()];
  const arms = sources.reduce((sum, { reached }) => sum + reached.length, 0);
  const hits = sources.reduce((sum, { reached }) => sum + reached.filter(Boolean).length, 0);
  log(`branch-coverage: ${suite}（${shard}）が読み込んだ ${files.size} ファイルの分岐 ${arms} 件のうち ${hits} 件に届いた。${recordFile} に書いた。`);
  if (unreadable > 0) log(`branch-coverage: 途中で終わったプロセスの読めない記録 ${unreadable} 件は数えなかった。`);
  for (const [file, { unmatched }] of files) if (unmatched.size > 0) log(`branch-coverage: ${file} の分岐 ${unmatched.size} 件を、実行されたコードと対応づけられなかった（届いていない扱い）。`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = run(process.argv.slice(2));
}
