#!/usr/bin/env node
import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));
export const requirementsDirectory = path.join("docs", "requirements", "v0.7");
export const checksumFileName = "SHA256SUMS.txt";

const CHECKSUM_LINE = /^([0-9a-f]{64}) {2}(\S(?:.*\S)?)$/u;
const writeCommand = "node scripts/requirements-checksums.mjs --write";

async function walkDocuments(directory, prefix = "") {
  const entries = await readdir(path.join(directory, prefix), { withFileTypes: true });
  const nested = await Promise.all(entries.map(async (entry) => {
    const relative = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) return walkDocuments(directory, relative);
    if (entry.isFile()) return relative === checksumFileName ? [] : [{ file: relative }];
    return [{ irregular: relative }];
  }));
  return nested.flat();
}

export async function computeChecksums(directory) {
  const found = await walkDocuments(directory);
  const irregular = found.flatMap((entry) => ("irregular" in entry ? [entry.irregular] : [])).sort();
  const files = found.flatMap((entry) => ("file" in entry ? [entry.file] : [])).sort();
  const sums = await Promise.all(files.map(async (file) => ({
    file,
    sha256: createHash("sha256").update(await readFile(path.join(directory, file))).digest("hex"),
  })));
  return { sums, irregular };
}

export function renderChecksums(sums) {
  return sums.map(({ sha256, file }) => `${sha256}  ${file}\n`).join("");
}

function parseChecksums(text) {
  const recorded = new Map();
  const problems = [];
  text.split("\n").forEach((line, index) => {
    if (line === "") return;
    const match = CHECKSUM_LINE.exec(line);
    if (match === null) {
      problems.push(`${checksumFileName}:${index + 1} が「64桁の小文字 sha256、空白2つ、パス」の形ではない。`);
      return;
    }
    const [, sha256, file] = match;
    if (recorded.has(file)) problems.push(`${checksumFileName}:${index + 1} の ${file} が2回書かれている。`);
    recorded.set(file, sha256);
  });
  return { recorded, problems };
}

export function compareChecksums(text, { sums, irregular = [] }) {
  const problems = irregular.map((file) => `${file} は通常のファイルでない（シンボリックリンクなど）。要件文書は通常のファイルで置く。`);
  if (text.includes("\r") || text.startsWith("﻿")) {
    return [...problems, `${checksumFileName} が CRLF の改行か BOM を含む。git の core.autocrlf を確かめ、\`${writeCommand}\` で作り直す。`];
  }
  const parsed = parseChecksums(text);
  problems.push(...parsed.problems);
  const { recorded } = parsed;
  const actualFiles = new Set(sums.map(({ file }) => file));
  for (const { file, sha256 } of sums) {
    if (!recorded.has(file)) problems.push(`${file} が ${checksumFileName} にない。`);
    else if (recorded.get(file) !== sha256) problems.push(`${file} の sha256 が ${checksumFileName} と合わない（記録 ${recorded.get(file).slice(0, 12)}…、実物 ${sha256.slice(0, 12)}…）。`);
  }
  for (const file of recorded.keys()) {
    if (!actualFiles.has(file)) problems.push(`${checksumFileName} にある ${file} が実在しない。`);
  }
  if (problems.length === 0 && text !== renderChecksums(sums)) problems.push(`${checksumFileName} の並びか改行が生成結果と違う。`);
  return problems;
}

async function readChecksumFile(file) {
  try {
    return await readFile(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

export async function checkRequirementsChecksums(root = repositoryRoot) {
  const directory = path.join(root, requirementsDirectory);
  const actual = await computeChecksums(directory);
  const text = await readChecksumFile(path.join(directory, checksumFileName));
  if (text === null) return { files: actual.sums.length, problems: [`${path.join(requirementsDirectory, checksumFileName)} がない。\`${writeCommand}\` で作る。`] };
  return { files: actual.sums.length, problems: compareChecksums(text, actual) };
}

export async function writeRequirementsChecksums(root = repositoryRoot) {
  const directory = path.join(root, requirementsDirectory);
  const { sums, irregular } = await computeChecksums(directory);
  if (irregular.length > 0) throw new Error(`通常のファイルでないものがある: ${irregular.join("、")}`);
  await writeFile(path.join(directory, checksumFileName), renderChecksums(sums));
  return sums.length;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [mode = "--check", root = repositoryRoot] = process.argv.slice(2);
  if (mode === "--write") {
    const files = await writeRequirementsChecksums(root);
    console.log(`requirements-checksums: ${requirementsDirectory}/${checksumFileName} を ${files} ファイル分で作り直した。`);
  } else if (mode === "--check") {
    const { files, problems } = await checkRequirementsChecksums(root);
    for (const problem of problems) console.error(`✖ ${problem}`);
    if (problems.length > 0) {
      console.error(`要件文書を変えたら \`${writeCommand}\` で作り直す。競合したときも手で直さず、このコマンドで作り直す。`);
      process.exit(1);
    }
    console.log(`requirements-checksums: ${files} ファイルの sha256 が ${checksumFileName} と一致した。`);
  } else {
    console.error(`使い方: node scripts/requirements-checksums.mjs [--check|--write] [リポジトリの root]（受け取った引数: ${mode}）`);
    process.exit(2);
  }
}
