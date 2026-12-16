#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FONT_DIRECTORY = "apps/client/app/fonts";
const MANIFEST = `${FONT_DIRECTORY}/manifest.json`;
const SOURCE_ROOTS = ["apps/client/app", "packages/contracts/src", "packages/features/src"];
const SOURCE_EXTENSIONS = /\.(?:ts|tsx)$/u;
const GOOGLE_FONTS_COMMIT = "99c71a05dd6b9e1224bd42d3ecef52ad91f72f65";
const TOOLS = "pip install fonttools==4.69.1 brotli==1.2.1";

export const FONTS = [
  {
    output: "zen-kaku-gothic-new-900.woff2",
    source: "ofl/zenkakugothicnew/ZenKakuGothicNew-Black.ttf",
    sha256: "795819a979184981842994d8f4eb9e14ce443d687bd5e731d6ca67ded8f92261",
  },
  {
    output: "outfit-latin.woff2",
    source: "ofl/outfit/Outfit[wght].ttf",
    sha256: "fc7287273e66929776e2ba54f144fe699080bec29f61bf649d70d871468aeade",
    unicodes: "U+0020-007E,U+00A0-00FF,U+2013-2014,U+2018-201D,U+2026,U+2212",
  },
];

const range = (first, last) => Array.from({ length: last - first + 1 }, (_, index) => String.fromCodePoint(first + index));
const BASE_CHARACTERS = [...range(0x20, 0x7e), ...range(0x3041, 0x3096), ...range(0x30a1, 0x30fc)];

function sourceFiles() {
  const listed = spawnSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", ...SOURCE_ROOTS], { cwd: ROOT, encoding: "utf8" });
  if (listed.status !== 0) throw new Error(`git ls-files failed: ${listed.stderr}`);
  return listed.stdout.split("\0").filter((file) => SOURCE_EXTENSIONS.test(file));
}

const TEXT_KINDS = new Set([
  ts.SyntaxKind.StringLiteral,
  ts.SyntaxKind.NoSubstitutionTemplateLiteral,
  ts.SyntaxKind.TemplateHead,
  ts.SyntaxKind.TemplateMiddle,
  ts.SyntaxKind.TemplateTail,
  ts.SyntaxKind.JsxText,
]);

export function displayedText(fileName, source) {
  const parts = [];
  const visit = (node) => {
    if (TEXT_KINDS.has(node.kind)) parts.push(node.text);
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, false, fileName.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS));
  return parts.join("");
}

export function headingCharacters() {
  const characters = new Set(BASE_CHARACTERS);
  for (const file of sourceFiles()) {
    for (const character of displayedText(file, readFileSync(path.join(ROOT, file), "utf8"))) {
      if (character.codePointAt(0) > 0x7f) characters.add(character);
    }
  }
  return [...characters].toSorted((first, second) => first.codePointAt(0) - second.codePointAt(0)).join("");
}

export function readManifest() {
  return JSON.parse(readFileSync(path.join(ROOT, MANIFEST), "utf8"));
}

export function fileDigest(output) {
  return sha256(path.join(ROOT, FONT_DIRECTORY, output));
}

export function missingCharacters(expected, built) {
  const available = new Set(built);
  return [...expected].filter((character) => !available.has(character));
}

function sha256(file) {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

async function download(font, directory) {
  const url = `https://raw.githubusercontent.com/google/fonts/${GOOGLE_FONTS_COMMIT}/${font.source.replace("[", "%5B").replace("]", "%5D")}`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  const file = path.join(directory, path.basename(font.source));
  writeFileSync(file, Buffer.from(await response.arrayBuffer()));
  if (sha256(file) !== font.sha256) throw new Error(`${font.source}: sha256 が固定値と違う`);
  return file;
}

function subset(font, sourceFile, textFile) {
  const selection = font.unicodes ? `--unicodes=${font.unicodes}` : `--text-file=${textFile}`;
  const result = spawnSync("pyftsubset", [sourceFile, selection, "--flavor=woff2", "--layout-features=*", "--no-hinting", "--desubroutinize", `--output-file=${path.join(ROOT, FONT_DIRECTORY, font.output)}`], { encoding: "utf8" });
  if (result.error) throw new Error(`pyftsubset が見つからない。${TOOLS} を入れてから再実行する。`);
  if (result.status !== 0) throw new Error(`pyftsubset failed: ${result.stderr}`);
}

async function build() {
  const text = headingCharacters();
  const directory = mkdtempSync(path.join(tmpdir(), "minori-fonts-"));
  try {
    const textFile = path.join(directory, "text.txt");
    writeFileSync(textFile, text);
    for (const font of FONTS) subset(font, await download(font, directory), textFile);
    const files = Object.fromEntries(FONTS.map((font) => [font.output, fileDigest(font.output)]));
    writeFileSync(path.join(ROOT, MANIFEST), `${JSON.stringify({ characters: text, files }, null, 2)}\n`);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
  console.log(`fonts: ${text.length} 文字で ${FONTS.map((font) => font.output).join("、")} を作った。`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await build();
