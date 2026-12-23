#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { CliInputError, readInputSync } from "./cli-input.mjs";

export const OUTPUT_DIRECTORY = ".artifacts/agent-text-inventory";
export const CLAIMS = "docs/harness/agent-claims.json";
export const ALWAYS_LOADED = Object.freeze(["AGENTS.md", "CLAUDE.md"]);
export const ENTRY_POINTS = Object.freeze([...ALWAYS_LOADED, "README.md"]);
const ROOT_FILES = new Set(["AGENTS.md", "CLAUDE.md", "README.md"]);
const SURFACE_PREFIXES = Object.freeze([".agents/skills/", ".cursor/skills/", ".github/ISSUE_TEMPLATE/", "templates/", "docs/"]);
const PATH_TOKEN = /(?:\]\(|`|\s|^|["'(])((?:\.{1,2}\/)?[\w@.-]+(?:\/[\w@.-]+)*\.(?:md|mdc|json|mjs|js|ts|py|sh|toml|ya?ml|txt|tla|cfg)|(?:\.{1,2}\/)?(?:[\w@.-]+\/)*(?:LICENSE|NOTICE|UPSTREAM)(?:\.\w+)?)(?=[)`\s"'#:,]|$)/gmu;

function trackedRegularFiles(root) {
  const output = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return [...new Set(output.split("\0").filter(Boolean))].filter((file) => {
    const entry = readInputSync(path.join(root, file), { kind: "entry" });
    if (entry.status === "unreadable") throw new CliInputError("git が列挙したファイル", entry);
    return entry.status === "found" && entry.value.isFile();
  });
}

export function isAgentFacing(file) {
  if (ROOT_FILES.has(file) || file === ".github/PULL_REQUEST_TEMPLATE.md") return true;
  return SURFACE_PREFIXES.some((prefix) => file.startsWith(prefix));
}

export function groupOf(file) {
  const parts = file.split("/");
  if (ROOT_FILES.has(file)) return file;
  if (parts[0] === ".agents" || parts[0] === ".cursor") return parts.length > 3 ? parts.slice(0, 3).join("/") : `${parts[0]}/${parts[1]}/*`;
  if (parts[0] === "docs") return parts.length > 2 ? `docs/${parts[1]}` : "docs/*";
  if (parts[0] === ".github") return ".github";
  return parts[0];
}

export function loadModeOf(file) {
  if (ALWAYS_LOADED.includes(file)) return "always";
  if (/^\.agents\/skills\/[^/]+\/SKILL\.md$/u.test(file)) return "listed";
  if (/^\.cursor\/skills\/[^/]+\/SKILL\.md$/u.test(file)) return "listed-cursor";
  return "on-demand";
}

export function descriptionOf(content) {
  const match = content.match(/^---\r?\n(?:[^\n]*\n)*?description:\s*(.+?)\r?\n/u);
  return match ? match[1].trim() : "";
}

function isText(buffer) {
  return !buffer.includes(0);
}

export function referencesOf(file, content, known) {
  const found = new Set();
  for (const match of content.matchAll(PATH_TOKEN)) {
    const token = match[1];
    for (const candidate of [path.posix.normalize(path.posix.join(path.posix.dirname(file), token)), path.posix.normalize(token)]) {
      if (known.has(candidate)) found.add(candidate);
    }
  }
  return found;
}

export function reachable(files, contents) {
  const known = new Set(files);
  const seeds = files.filter((file) => ENTRY_POINTS.includes(file) || loadModeOf(file) !== "on-demand");
  const seen = new Set(seeds);
  const queue = [...seeds];
  while (queue.length > 0) {
    const file = queue.shift();
    const content = contents.get(file);
    if (content === undefined) continue;
    for (const next of referencesOf(file, content, known)) {
      if (!seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return seen;
}

export function collect(root) {
  const all = trackedRegularFiles(root);
  const contents = new Map();
  const rows = [];
  for (const file of all) {
    const buffer = readFileSync(path.join(root, file));
    if (!isText(buffer)) continue;
    contents.set(file, buffer.toString("utf8"));
  }
  const reach = reachable([...contents.keys()], contents);
  for (const file of [...contents.keys()].filter(isAgentFacing).toSorted((a, b) => (a < b ? -1 : 1))) {
    const content = contents.get(file);
    const load = loadModeOf(file);
    rows.push({
      file,
      bytes: Buffer.byteLength(content),
      group: groupOf(file),
      load,
      descriptionBytes: load === "on-demand" || load === "always" ? 0 : Buffer.byteLength(descriptionOf(content)),
      reachable: reach.has(file),
    });
  }
  return rows;
}

function summarize(rows) {
  const groups = new Map();
  for (const row of rows) {
    const group = groups.get(row.group) ?? { group: row.group, files: 0, bytes: 0, unreachable: 0, unreachableBytes: 0 };
    group.files += 1;
    group.bytes += row.bytes;
    if (!row.reachable) {
      group.unreachable += 1;
      group.unreachableBytes += row.bytes;
    }
    groups.set(row.group, group);
  }
  return [...groups.values()].toSorted((a, b) => b.bytes - a.bytes || (a.group < b.group ? -1 : 1));
}

function sum(rows, select) {
  return rows.reduce((total, row) => total + select(row), 0);
}

export function renderTable(rows) {
  const lines = ["path\tbytes\tgroup\tload\tdescription_bytes\tstatically_reachable"];
  for (const row of rows) lines.push([row.file, row.bytes, row.group, row.load, row.descriptionBytes, row.reachable ? "yes" : "no"].join("\t"));
  return `${lines.join("\n")}\n`;
}

export function renderMarkdown(rows, claims) {
  const always = rows.filter((row) => row.load === "always");
  const listed = rows.filter((row) => row.load === "listed");
  const listedCursor = rows.filter((row) => row.load === "listed-cursor");
  const unreachable = rows.filter((row) => !row.reachable);
  const lines = [
    "# エージェント向け文書の棚卸し",
    "",
    `\`node scripts/agent-text-inventory.mjs\` が生成する。手で編集しない。ファイルごとの一覧は同じディレクトリの agent-text-inventory.tsv、AGENTS.md の主張の分類は docs/harness/agent-claims.json。`,
    "",
    "「静的に到達しない」は、AGENTS.md・CLAUDE.md・README.md と一覧に載るスキル（SKILL.md）から、文中のパス参照をたどって届かないファイルを指す。実行記録で開かれなかったことは意味しない。",
    "",
    "## 合計",
    "",
    "| 項目 | ファイル数 | バイト |",
    "| --- | ---: | ---: |",
    `| エージェント向けの文書・規則・スキル | ${rows.length} | ${sum(rows, (row) => row.bytes)} |`,
    `| 常に読み込まれる（${always.map((row) => row.file).join("・")}） | ${always.length} | ${sum(always, (row) => row.bytes)} |`,
    `| 一覧に説明が載るスキル（Claude Code） | ${listed.length} | 説明 ${sum(listed, (row) => row.descriptionBytes)} |`,
    `| 一覧に説明が載るスキル（Cursor のみ） | ${listedCursor.length} | 説明 ${sum(listedCursor, (row) => row.descriptionBytes)} |`,
    `| 静的に到達しない | ${unreachable.length} | ${sum(unreachable, (row) => row.bytes)} |`,
    "",
    "## グループ別",
    "",
    "| グループ | ファイル数 | バイト | 静的に到達しない | そのバイト |",
    "| --- | ---: | ---: | ---: | ---: |",
    ...summarize(rows).map((group) => `| \`${group.group}\` | ${group.files} | ${group.bytes} | ${group.unreachable} | ${group.unreachableBytes} |`),
    "",
    `## ${claims.document} の主張`,
    "",
    "| 分類 | 件数 | 扱い |",
    "| --- | ---: | --- |",
    ...Object.entries(claims.classes).map(([name, meaning]) => `| ${name} | ${claims.claims.filter((claim) => claim.class === name).length} | ${meaning} |`),
    "",
    "| ID | 分類 | 検査・出典 |",
    "| --- | --- | --- |",
    ...claims.claims.map((claim) => `| ${claim.id} | ${claim.class} | ${(claim.enforcedBy ?? (claim.source ? [claim.source] : [])).map((ref) => `\`${ref}\``).join("<br>")} |`),
    "",
  ];
  return lines.join("\n");
}

export function render(root) {
  const rows = collect(root);
  const claims = JSON.parse(readFileSync(path.join(root, CLAIMS), "utf8"));
  return { "agent-text-inventory.md": renderMarkdown(rows, claims), "agent-text-inventory.tsv": renderTable(rows) };
}

export function main({ root = process.cwd(), argv = process.argv.slice(2), log = console.log } = {}) {
  const outIndex = argv.indexOf("--out");
  const directory = path.resolve(root, outIndex === -1 ? OUTPUT_DIRECTORY : argv[outIndex + 1]);
  mkdirSync(directory, { recursive: true });
  for (const [file, content] of Object.entries(render(root))) writeFileSync(path.join(directory, file), content);
  log(`agent-text-inventory: ${path.relative(root, directory) || "."} に書いた。`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main();
}
