#!/usr/bin/env node
import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));
export const requirementsDirectory = path.join("docs", "requirements", "v0.7");
export const checksumFileName = "SHA256SUMS.txt";

const CHECKSUM_LINE = /^([0-9a-f]{64}) {2}(\S(?:.*\S)?)$/u;
const writeCommand = "node scripts/requirements-checksums.mjs --write";

function byCodePoint(left, right) {
  if (left < right) return -1;
  return left > right ? 1 : 0;
}

async function documentPaths(directory, prefix = "") {
  const entries = await readdir(path.join(directory, prefix), { withFileTypes: true });
  const nested = await Promise.all(entries.map((entry) => {
    const relative = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) return documentPaths(directory, relative);
    return entry.isFile() && relative !== checksumFileName ? [relative] : [];
  }));
  return nested.flat();
}

export async function computeChecksums(directory) {
  const paths = (await documentPaths(directory)).sort(byCodePoint);
  const sums = await Promise.all(paths.map(async (file) => ({
    file,
    sha256: createHash("sha256").update(await readFile(path.join(directory, file))).digest("hex"),
  })));
  return sums;
}

export function renderChecksums(sums) {
  return sums.map(({ sha256, file }) => `${sha256}  ${file}\n`).join("");
}

export function parseChecksums(text) {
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

export function compareChecksums(text, actual) {
  const { recorded, problems } = parseChecksums(text);
  const actualByFile = new Map(actual.map(({ file, sha256 }) => [file, sha256]));
  for (const { file, sha256 } of actual) {
    if (!recorded.has(file)) problems.push(`${file} が ${checksumFileName} にない。`);
    else if (recorded.get(file) !== sha256) problems.push(`${file} の sha256 が ${checksumFileName} と合わない（記録 ${recorded.get(file).slice(0, 12)}…、実物 ${sha256.slice(0, 12)}…）。`);
  }
  for (const file of recorded.keys()) {
    if (!actualByFile.has(file)) problems.push(`${checksumFileName} にある ${file} が実在しない。`);
  }
  if (problems.length === 0 && text !== renderChecksums(actual)) problems.push(`${checksumFileName} の並びか改行が生成結果と違う。`);
  return problems;
}

export async function checkRequirementsChecksums(root = repositoryRoot) {
  const directory = path.join(root, requirementsDirectory);
  const actual = await computeChecksums(directory);
  const text = await readFile(path.join(directory, checksumFileName), "utf8");
  return { files: actual.length, problems: compareChecksums(text, actual) };
}

export async function writeRequirementsChecksums(root = repositoryRoot) {
  const directory = path.join(root, requirementsDirectory);
  const actual = await computeChecksums(directory);
  await writeFile(path.join(directory, checksumFileName), renderChecksums(actual));
  return actual.length;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const mode = process.argv[2] ?? "--check";
  if (mode === "--write") {
    const files = await writeRequirementsChecksums();
    console.log(`requirements-checksums: ${requirementsDirectory}/${checksumFileName} を ${files} ファイル分で作り直した。`);
  } else if (mode === "--check") {
    const { files, problems } = await checkRequirementsChecksums();
    for (const problem of problems) console.error(`✖ ${problem}`);
    if (problems.length > 0) {
      console.error(`要件文書を変えたら \`${writeCommand}\` で作り直す。競合したときも手で直さず、このコマンドで作り直す。`);
      process.exit(1);
    }
    console.log(`requirements-checksums: ${files} ファイルの sha256 が ${checksumFileName} と一致した。`);
  } else {
    console.error(`使い方: node scripts/requirements-checksums.mjs [--check|--write]（受け取った引数: ${mode}）`);
    process.exit(2);
  }
}
