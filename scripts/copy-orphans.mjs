#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";
import { walk } from "./typescript-ast.mjs";

const BASE_REF = "origin/main";
const MIN_LENGTH = 4;
const KEPT_FILE = "scripts/copy-orphans.kept.json";
const SOURCES = [
  ":(glob)apps/client/**/*.tsx",
  ":(glob)apps/client/**/*.ts",
  ":(glob)apps/api/src/**/*.ts",
  ":(glob)packages/*/src/**/*.ts",
];
const REFERENCES = [
  ".agents/skills/verify",
  "docs",
  "tests",
  ":(exclude)docs/harness/mistakes.md",
  ":(exclude)docs/verification/**",
  ":(exclude)docs/requirements/v0.6/**",
  ":(exclude,glob)docs/requirements/**/*change-log*",
  ":(exclude,glob)**/LICENSE*",
];
const VERIFY_DIRECTORY = ".agents/skills/verify/";
const JAPANESE = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u;
const PHRASE_DELIMITER = /([「」『』"'`“”|/^$\\*?+.[\]{}<>()（）:：›→←,、。=;!！?？])/u;
const OPENING_QUOTES = new Set(["「", "『"]);
const CLOSING_QUOTES = new Set(["」", "』"]);
const DISPLAYED_OPERATORS = new Set([
  ts.SyntaxKind.AmpersandAmpersandToken,
  ts.SyntaxKind.BarBarToken,
  ts.SyntaxKind.QuestionQuestionToken,
]);

function normalize(text) {
  return text.replace(/\s+/gu, " ").trim();
}

function compact(text) {
  return text.replace(/\s+/gu, "");
}

function withoutArrows(text) {
  return text.replace(/^[←→]+|[←→]+$/gu, "");
}

function isDisplayedLiteral(node) {
  const parent = node.parent;
  if (ts.isJsxExpression(parent) || ts.isParenthesizedExpression(parent)) return true;
  if (ts.isConditionalExpression(parent)) return parent.whenTrue === node || parent.whenFalse === node;
  if (ts.isBinaryExpression(parent)) return parent.right === node && DISPLAYED_OPERATORS.has(parent.operatorToken.kind);
  return false;
}

function childExpressionContext(node, inChildExpression) {
  if (ts.isJsxAttributes(node)) return false;
  if (ts.isJsxExpression(node) && (ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent))) return true;
  return inChildExpression;
}

function parse(source, fileName) {
  const kind = fileName.endsWith(".ts") ? ts.ScriptKind.TS : ts.ScriptKind.TSX;
  return ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, kind);
}

function isLongEnough(text) {
  return [...compact(text)].length >= MIN_LENGTH;
}

export function extractCopy(source, fileName) {
  const texts = [];
  const visit = (node, inChildExpression) => {
    if (ts.isJsxText(node)) texts.push(node.text);
    else if (inChildExpression && ts.isStringLiteralLike(node) && isDisplayedLiteral(node)) texts.push(node.text);
    const context = childExpressionContext(node, inChildExpression);
    ts.forEachChild(node, (child) => visit(child, context));
  };
  visit(parse(source, fileName), false);
  return texts.map(normalize).filter((text) => [...text].length >= MIN_LENGTH);
}

export function extractJapanese(source, fileName) {
  const texts = [];
  walk(parse(source, fileName), (node) => {
    if (ts.isJsxText(node) || ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node)) texts.push(node.text);
  });
  return texts.map(normalize).filter((text) => JAPANESE.test(text));
}

export function phrases(text) {
  const parts = text.split(PHRASE_DELIMITER);
  return parts
    .filter((_, index) => index % 2 === 0 && !CLOSING_QUOTES.has(parts[index - 1]) && !OPENING_QUOTES.has(parts[index + 1]))
    .map((part) => part.trim())
    .filter((part) => JAPANESE.test(part) && isLongEnough(part));
}

function linePhrases(file, line) {
  return phrases(file.endsWith(".md") ? line.replace(/`([^`]*)`/gu, "『$1』") : line);
}

export function shownIn(currentSources) {
  const texts = currentSources.map(({ file, content }) => extractJapanese(content, file).map(compact));
  const corpus = [...currentSources.map(({ content }) => compact(content)), ...texts.map((parts) => parts.join(""))].join("\n");
  const pieces = new Set(texts.flat().map(withoutArrows).filter((text) => [...text].length > 1));
  const isJoinedFromPieces = (text) => {
    const reachable = new Set([0]);
    for (let end = 2; end <= text.length; end += 1) {
      if ([...reachable].some((start) => pieces.has(text.slice(start, end)))) reachable.add(end);
    }
    return reachable.has(text.length);
  };
  return (text) => {
    const label = withoutArrows(compact(text));
    return corpus.includes(label) || isJoinedFromPieces(label);
  };
}

function longestOnly(texts) {
  const unique = [...new Map(texts.map((text) => [compact(text), text])).values()];
  return unique.filter((text) => !unique.some((other) => other !== text && compact(other).includes(compact(text))));
}

function collectRemoved({ previousSources, isShown }) {
  const removed = (texts) => [...new Set(texts)].filter((text) => !isShown(text));
  const japanese = previousSources.flatMap(({ file, content }) => extractJapanese(content, file));
  const previousText = japanese.map(compact).join("\n");
  return {
    displayed: removed(previousSources.filter(({ file }) => file.endsWith(".tsx")).flatMap(({ file, content }) => extractCopy(content, file))),
    japanese: removed([...japanese.filter(isLongEnough), ...japanese.flatMap(phrases)]),
    isRemoved: (text) => previousText.includes(compact(text)) && !isShown(text),
  };
}

export function findOrphans({ previousSources, references, isShown }) {
  const { displayed, japanese, isRemoved } = collectRemoved({ previousSources, isShown });
  const orphans = references.flatMap(({ file, lines }) => {
    const isVerify = file.startsWith(VERIFY_DIRECTORY);
    const removed = isVerify ? [...displayed, ...japanese] : displayed;
    return lines.flatMap((line, index) => {
      const compactLine = compact(line);
      const found = removed.filter((text) => compactLine.includes(compact(text)));
      const quoted = isVerify ? linePhrases(file, line).filter(isRemoved) : [];
      return longestOnly([...found, ...quoted]).map((text) => ({ text, file, line: index + 1 }));
    });
  });
  return { removed: longestOnly([...displayed, ...japanese]), orphans };
}

export function parseKept(source) {
  const entries = JSON.parse(source);
  if (!Array.isArray(entries)) throw new TypeError(`${KEPT_FILE} は配列で書く。`);
  for (const entry of entries) {
    const keys = Object.keys(entry ?? {}).toSorted().join(",");
    if (keys !== "file,reason,text" || !Object.values(entry).every((value) => typeof value === "string" && value.trim() !== "")) {
      throw new TypeError(`${KEPT_FILE} の項目は file・text・reason を空でない文字列で書く: ${JSON.stringify(entry)}`);
    }
  }
  return entries;
}

function checkKept({ kept, references, isShown }) {
  const contents = new Map(references.map(({ file, lines }) => [file, lines.map(compact)]));
  return kept.flatMap(({ file, text }) => {
    if (!contents.get(file)?.some((line) => line.includes(compact(text)))) return [`${KEPT_FILE} の『${text}』は ${file} にもう無い。項目を消す。`];
    if (isShown(text)) return [`${KEPT_FILE} の『${text}』は今の画面にある文言で、旧文言ではない。項目を消す。`];
    return [];
  });
}

class GitFailure extends Error {}

function gitIn(cwd) {
  return (...args) => {
    const result = spawnSync("git", args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    if (result.error || result.status !== 0) throw new GitFailure(`git ${args.join(" ")} が失敗した。${(result.stderr ?? "").trim()}`);
    return result.stdout;
  };
}

function readText(cwd, file) {
  const absolute = path.join(cwd, file);
  if (!existsSync(absolute)) return null;
  const content = readFileSync(absolute, "utf8");
  return content.includes("\u0000") ? null : content;
}

function collect(cwd) {
  const git = gitIn(cwd);
  const paths = (command, ...args) => git(command, "-z", ...args).split("\0").filter(Boolean);
  const files = (pathspecs) => paths("ls-files", "--cached", "--others", "--exclude-standard", "--", ...pathspecs)
    .flatMap((file) => {
      const content = readText(cwd, file);
      return content === null ? [] : [{ file, content }];
    });
  const mergeBase = git("merge-base", BASE_REF, "HEAD").trim();
  const changed = paths("diff", "--name-only", "--no-renames", "--diff-filter=MD", mergeBase, "--", ...SOURCES);
  return {
    previousSources: changed.map((file) => ({ file, content: git("show", `${mergeBase}:${file}`) })),
    currentSources: files(SOURCES),
    references: files(REFERENCES).map(({ file, content }) => ({ file, lines: content.split("\n") })),
    kept: parseKept(readText(cwd, KEPT_FILE) ?? "[]"),
  };
}

export function run({ cwd = process.cwd(), log = console.log } = {}) {
  let collected;
  try {
    collected = collect(cwd);
  } catch (error) {
    if (!(error instanceof GitFailure)) throw error;
    log(`copy-orphans: ${error.message} ${BASE_REF} が無いときは git fetch origin main を実行してから再実行する。`);
    return 1;
  }
  const { previousSources, currentSources, references, kept } = collected;
  const isShown = shownIn(currentSources);
  const { removed, orphans } = findOrphans({ previousSources, references, isShown });
  const isKept = (orphan) => kept.some(({ file, text }) => file === orphan.file && compact(text) === compact(orphan.text));
  const problems = [
    ...orphans.filter((orphan) => !isKept(orphan)).map(({ text, file, line }) => `古い文言『${text}』が ${file}:${line} に残っています。新しい文言に直してください`),
    ...checkKept({ kept, references, isShown }),
  ];
  if (problems.length === 0) {
    log(`copy-orphans: main から消えた画面文言${removed.length}件のうち、検証手順・docs・tests に残るものはない。`);
    return 0;
  }
  for (const problem of problems) log(problem);
  if (orphans.length > 0) log(`旧文言が画面に出ないことを確かめる行なら、${KEPT_FILE} に file・text・reason を書いて残す。`);
  return 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = run();
}
