#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));
export const requirementsRoot = "docs/requirements";
export const checksumFileName = "SHA256SUMS.txt";

const writeCommand = "node scripts/requirements-checksums.mjs --write";
const CHECKSUM_LINE = /^([0-9a-f]{64}) {2}(.+)$/u;

async function versionDirectories(root) {
  const entries = await readdir(path.join(root, requirementsRoot), { withFileTypes: true });
  const versions = await Promise.all(entries.filter((entry) => entry.isDirectory()).map(async (entry) => {
    const checksums = await lstat(path.join(root, requirementsRoot, entry.name, checksumFileName)).catch(() => null);
    return checksums === null ? [] : [`${requirementsRoot}/${entry.name}`];
  }));
  return versions.flat().sort();
}

function listedFiles(root, directory) {
  const listed = spawnSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", "."], { cwd: path.join(root, directory), encoding: "utf8" });
  if (listed.status !== 0) throw new Error(`${directory} のファイルを git ls-files で集められなかった: ${listed.stderr.trim()}`);
  return [...new Set(listed.stdout.split("\0").filter((file) => file !== "" && file !== checksumFileName))].sort();
}

export async function computeChecksums(root, directory) {
  const sums = [];
  const irregular = [];
  for (const file of listedFiles(root, directory)) {
    const absolute = path.join(root, directory, file);
    const stat = await lstat(absolute).catch(() => null);
    if (stat === null) continue;
    if (!stat.isFile()) {
      irregular.push(file);
      continue;
    }
    sums.push({ file, sha256: createHash("sha256").update(await readFile(absolute)).digest("hex") });
  }
  return { sums, irregular };
}

export function renderChecksums(sums) {
  return sums.map(({ sha256, file }) => `${sha256}  ${file}\n`).join("");
}

function irregularProblems(directory, irregular) {
  return irregular.map((file) => `${directory}/${file} は通常のファイルでない（シンボリックリンクなど）。要件文書は通常のファイルで置く。`);
}

export function compareChecksums(directory, text, { sums, irregular }) {
  const problems = irregularProblems(directory, irregular);
  if (text === renderChecksums(sums)) return problems;
  const recorded = new Map();
  for (const line of text.replace(/^﻿/u, "").split(/\r?\n/u)) {
    const match = CHECKSUM_LINE.exec(line);
    if (match !== null) recorded.set(match[2], match[1]);
  }
  const listing = `${directory}/${checksumFileName}`;
  const actual = new Map(sums.map(({ file, sha256 }) => [file, sha256]));
  const fileProblems = [
    ...sums.flatMap(({ file, sha256 }) => {
      if (!recorded.has(file)) return [`${directory}/${file} が ${listing} にない。`];
      return recorded.get(file) === sha256 ? [] : [`${directory}/${file} の sha256 が ${listing} と合わない（記録 ${recorded.get(file).slice(0, 12)}…、実物 ${sha256.slice(0, 12)}…）。`];
    }),
    ...[...recorded.keys()].filter((file) => !actual.has(file)).map((file) => `${listing} にある ${file} が実在しない。`),
  ];
  return [...problems, ...(fileProblems.length > 0 ? fileProblems : [`${listing} が生成結果と違う（並び、行の形、重複、改行コード CRLF、BOM のどれか）。`])];
}

export async function checkRequirementsChecksums(root = repositoryRoot) {
  const directories = await versionDirectories(root);
  const problems = [];
  let files = 0;
  for (const directory of directories) {
    const actual = await computeChecksums(root, directory);
    files += actual.sums.length;
    const text = await readFile(path.join(root, directory, checksumFileName), "utf8");
    problems.push(...compareChecksums(directory, text, actual));
  }
  return { versions: directories, files, problems };
}

export async function writeRequirementsChecksums(directory, root = repositoryRoot) {
  const { sums, irregular } = await computeChecksums(root, directory);
  if (irregular.length > 0) return { written: false, problems: irregularProblems(directory, irregular) };
  await writeFile(path.join(root, directory, checksumFileName), renderChecksums(sums));
  return { written: true, files: sums.length };
}

const usage = `使い方: node scripts/requirements-checksums.mjs [--check] [リポジトリの root] ／ node scripts/requirements-checksums.mjs --write <版のディレクトリ（例 ${requirementsRoot}/v0.7）> [リポジトリの root]`;
const hint = `要件文書を変えたら、手で直さず \`${writeCommand} <版のディレクトリ>\` で作り直す。git の core.autocrlf が true の環境は、false にして checkout し直してから作り直す（CRLF のまま作ると CI で全件ずれる）。`;

async function main([mode = "--check", ...rest]) {
  if (mode === "--write" && rest[0] !== undefined) {
    const [directory, root = repositoryRoot] = rest;
    const outcome = await writeRequirementsChecksums(directory.replace(/\/+$/u, ""), root);
    if (!outcome.written) {
      for (const problem of outcome.problems) console.error(`✖ ${problem}`);
      return 1;
    }
    console.log(`requirements-checksums: ${directory}/${checksumFileName} を ${outcome.files} ファイル分で作り直した。`);
    return 0;
  }
  if (mode === "--check") {
    const { versions, files, problems } = await checkRequirementsChecksums(rest[0]);
    for (const problem of problems) console.error(`✖ ${problem}`);
    if (problems.length > 0) {
      console.error(hint);
      return 1;
    }
    console.log(`requirements-checksums: ${versions.join("、")} の ${files} ファイルの sha256 が ${checksumFileName} と一致した。`);
    return 0;
  }
  console.error(`${usage}（受け取った引数: ${[mode, ...rest].join(" ")}）`);
  return 2;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  process.exitCode = await main(process.argv.slice(2));
}
