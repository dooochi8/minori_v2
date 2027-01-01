#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { isRecord } from "../packages/contracts/src/record.ts";
import { isCli, isPythonCli, localImports } from "./cli-arguments.mjs";
import { CliInputError, optionalInput, requireInput } from "./cli-input.mjs";
import { manifestFile, manifestProblems, parseManifest, readerModule } from "./cli-inputs-manifest.mjs";
import { unshapedJsonReads } from "./json-shape-rules.mjs";
import { silentFallbacks } from "./silent-fallback-rules.mjs";
import { repositoryRootFromModule } from "./workspace-boundaries.mjs";

export const repositoryRoot = repositoryRootFromModule(import.meta.url);
export const USAGE_EXIT = 2;

export function explainSilentFallback(finding) {
  const what = {
    exists: `existsSync の結果だけで ${finding.fallback} にしている。存在の確認では「ない」と「読めない」を分けられず、権限のないパスも「ない」になる。`,
    finally: `読み取りを包む finally で ${finding.fallback} で抜け、読み取りの失敗を打ち消している。`,
    outcome: `readInput の value を ${finding.fallback} で補っている。読めない入力も「ない」と同じ扱いになる。`,
    catch: `読み取りの失敗を ${finding.fallback} に置き換えている。「読めなかった」が「ない」と同じ扱いになり、打ち間違えたパスや壊れた入力でも成功に見える。`,
  }[finding.how];
  return `${finding.file}:${finding.line} ${what}${readerModule} の readInput（found・missing・unreadable）か requireInput・optionalInput で読み、missing と unreadable をそれぞれ扱う`;
}

export function explainUnshapedJson({ file, line, reader, how }) {
  const what = {
    absent: `${reader} が JSON を parse なしで読んでいる。JSON として読めれば、どんな形でもそのまま通る。`,
    unchecked: `${reader} の parse が何も確かめずに値を返している。JSON として読めれば、どんな形でもそのまま通る。`,
    untraceable: `${reader} に渡す kind・parse をこの呼び出しから読み取れないので、JSON の形を確かめているか分からない。呼び出しに { kind: "json", parse } を直接書くか、同じファイルの const の表に書く。`,
  }[how];
  return `${file}:${line} ${what}形を確かめて、違えば理由を投げる関数を parse に渡す`;
}

function scriptSources(root) {
  const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", "scripts"], { cwd: root, encoding: "utf8" })
    .split("\0")
    .filter((file) => file.endsWith(".mjs") || file.endsWith(".py"));
  return new Map(files.flatMap((file) => {
    const source = optionalInput("git が列挙したファイル", path.join(root, file));
    return source === null ? [] : [[file, source]];
  }));
}

export function check(root = repositoryRoot) {
  let sources;
  let manifest;
  try {
    sources = scriptSources(root);
    manifest = requireInput("CLI の入力の台帳", path.join(root, manifestFile), { kind: "json", parse: parseManifest });
  } catch (error) {
    if (!(error instanceof CliInputError)) throw error;
    return { clis: [], manifest: {}, problems: [error.message] };
  }
  const clis = [...sources].filter(([file, source]) => (file.endsWith(".py") ? isPythonCli(source) : isCli(file, source))).map(([file]) => file).toSorted();
  const isExempt = (file) => isRecord(manifest[file]) && Object.hasOwn(manifest[file], "exempt");
  const program = { clis, sourceOf: (file) => sources.get(file), importsOf: (file) => (sources.has(file) ? localImports(file, sources.get(file)) : []) };
  const checked = [...sources].filter(([file]) => file.endsWith(".mjs") && file !== readerModule && !isExempt(file));
  const fallbacks = checked.flatMap(([file, source]) => silentFallbacks(file, source));
  const unshaped = checked.flatMap(([file, source]) => unshapedJsonReads(file, source, readerModule));
  return { clis, manifest, problems: [...manifestProblems(manifest, program), ...fallbacks.map(explainSilentFallback), ...unshaped.map(explainUnshapedJson)] };
}

export function summary({ clis, manifest }) {
  const entries = Object.values(manifest);
  const inputs = entries.reduce((sum, entry) => sum + (entry.inputs?.length ?? 0), 0);
  const count = (kind) => entries.filter((entry) => Object.hasOwn(entry, kind)).length;
  return `silent-none-fallback: CLI ${clis.length} 本（入力 ${inputs} 個・試験 ${inputs * 2} 件を持つ ${count("inputs")} 本、パスを取らない ${count("none")} 本、対象外 ${count("exempt")} 本）。` +
    "この検査が見る書き方（docs/verification.md）で、読み取りの失敗を空の値に置き換える箇所と、形を確かめない JSON の読み取りはない。";
}

export function run({ argv = [], root = repositoryRoot, log = console.log, error = console.error } = {}) {
  if (argv.length > 0) {
    error(`✖ silent-none-fallback は引数を取らない: ${argv.join(" ")}。harness-check の --prune などは \`node scripts/harness-check.mjs ${argv.join(" ")}\` で直接実行する（\`pnpm check:harness\` に付けた引数は最後のこの検査に渡る）`);
    return USAGE_EXIT;
  }
  const result = check(root);
  for (const problem of result.problems) error(`✖ ${problem}`);
  if (result.problems.length > 0) return 1;
  log(summary(result));
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = run({ argv: process.argv.slice(2) });
}
