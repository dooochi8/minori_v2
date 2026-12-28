#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";
import { parseSource, walk } from "./typescript-ast.mjs";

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
const API_DIRECTORY = "apps/api/";
const VERIFY_DIRECTORY = ".agents/skills/verify/";
const JAPANESE = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u;
const PHRASE_DELIMITER = /([「」『』"'`“”|/^$\\*?+.[\]{}<>()（）:：›→←,、。=;!！?？])/u;
const OPENING_QUOTES = new Set(["「", "『"]);
const CLOSING_QUOTES = new Set(["」", "』"]);
const OPENING_MARKS = new Set([...OPENING_QUOTES, "（", "("]);
const CLOSING_MARKS = new Set([...CLOSING_QUOTES, "）", ")"]);
const LITERAL_MARKS = new Set(["\"", "'", "`", "/", "^", "$", "\\"]);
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
  visit(parseSource(fileName, source), false);
  return texts.map(normalize).filter(isLongEnough);
}

export function extractJapanese(source, fileName) {
  const texts = [];
  walk(parseSource(fileName, source), (node) => {
    if (ts.isJsxText(node) || ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node)) texts.push(node.text);
  });
  return texts.map(normalize).filter((text) => JAPANESE.test(text));
}

function splitPhrases(text, accepts) {
  const parts = text.split(PHRASE_DELIMITER);
  return parts
    .filter((_, index) => index % 2 === 0 && accepts(parts[index - 1], parts[index + 1]))
    .map((part) => part.trim())
    .filter((part) => JAPANESE.test(part) && isLongEnough(part));
}

export function copyPhrases(text) {
  return splitPhrases(text, (before, after) => !CLOSING_QUOTES.has(before) && !OPENING_QUOTES.has(after));
}

export function quotedPhrases(line, file) {
  const literalMarks = file.endsWith(".md") ? new Set() : LITERAL_MARKS;
  return splitPhrases(line, (before, after) =>
    (OPENING_MARKS.has(before) || literalMarks.has(before)) && (CLOSING_MARKS.has(after) || literalMarks.has(after)));
}

function pieces(content, file) {
  return extractJapanese(content, file).map((text) => withoutArrows(compact(text))).filter((text) => [...text].length > 1);
}

function newPieces({ file, before, after }) {
  if (before === after) return [];
  const existing = new Set(before === null ? [] : pieces(before, file));
  return pieces(after, file).filter((piece) => !existing.has(piece));
}

export function shownIn(sources) {
  const current = sources.filter(({ after }) => after !== null);
  const corpus = current.map(({ after }) => compact(after)).join("\n");
  const added = new Set(current.flatMap(newPieces));
  const all = new Set(current.flatMap(({ file, after }) => pieces(after, file)));
  const isNewlyAssembled = (label) => {
    const reachable = new Map([[0, false]]);
    for (let end = 2; end <= label.length; end += 1) {
      const usesAdded = [...reachable].flatMap(([start, used]) => {
        const piece = label.slice(start, end);
        return all.has(piece) ? [used || added.has(piece)] : [];
      });
      if (usesAdded.length > 0) reachable.set(end, usesAdded.includes(true));
    }
    return reachable.get(label.length) === true;
  };
  return (text) => corpus.includes(compact(text)) || isNewlyAssembled(withoutArrows(compact(text)));
}

function longestOnly(texts) {
  const unique = [...new Map(texts.map((text) => [compact(text), text])).values()];
  return unique.filter((text) => !unique.some((other) => other !== text && compact(other).includes(compact(text))));
}

function removedFrom(previous, isShown) {
  const isGone = (text) => !isShown(text);
  const japanese = previous.flatMap(({ file, before }) => extractJapanese(before, file)).filter(isGone);
  const joined = japanese.map(compact).join("\n");
  return {
    displayed: previous.flatMap(({ file, before }) => extractCopy(before, file)).filter(isGone),
    japanese: [...japanese.filter(isLongEnough), ...japanese.flatMap(copyPhrases).filter(isGone)],
    includes: (text) => joined.includes(compact(text)) && isGone(text),
  };
}

function isApi({ file }) {
  return file.startsWith(API_DIRECTORY);
}

function screenSources(sources) {
  return sources.filter((source) => !isApi(source));
}

export function findOrphans({ sources, references }) {
  const previous = sources.filter(({ before, after }) => before !== null && before !== after);
  const screen = removedFrom(screenSources(previous), shownIn(screenSources(sources)));
  const api = removedFrom(previous.filter(isApi), shownIn(sources));
  const everyRemoved = [...screen.displayed, ...screen.japanese, ...api.japanese];
  const orphans = references.flatMap(({ file, lines }) => {
    const isVerify = file.startsWith(VERIFY_DIRECTORY);
    const searched = isVerify ? everyRemoved : screen.displayed;
    return lines.flatMap((line, index) => {
      const compactLine = compact(line);
      const found = searched.filter((text) => compactLine.includes(compact(text)));
      const quoted = isVerify ? quotedPhrases(line, file).filter((text) => screen.includes(text) || api.includes(text)) : [];
      return longestOnly([...found, ...quoted]).map((text) => ({ text, file, line: index + 1 }));
    });
  });
  return { removed: longestOnly(everyRemoved), orphans };
}

function readKeptJson(source) {
  try {
    return JSON.parse(source);
  } catch (error) {
    throw new TypeError(`${KEPT_FILE} を JSON として読めない。${error.message}`, { cause: error });
  }
}

export function parseKept(source) {
  const entries = readKeptJson(source);
  if (!Array.isArray(entries)) throw new TypeError(`${KEPT_FILE} は配列で書く。`);
  for (const entry of entries) {
    const isValid = Object.keys(entry ?? {}).toSorted().join(",") === "file,lines,reason,text"
      && [entry.file, entry.text, entry.reason].every((value) => typeof value === "string" && value.trim() !== "")
      && Number.isInteger(entry.lines) && entry.lines > 0;
    if (!isValid) throw new TypeError(`${KEPT_FILE} の項目は file・text・reason（空でない文字列）と lines（1以上の行数）で書く: ${JSON.stringify(entry)}`);
  }
  return entries;
}

function checkKept({ kept, references, sources }) {
  const isShown = shownIn(screenSources(sources));
  const linesOf = new Map(references.map(({ file, lines }) => [file, lines.map(compact)]));
  return kept.flatMap(({ file, text, lines }) => {
    const count = (linesOf.get(file) ?? []).filter((line) => line.includes(compact(text))).length;
    if (count !== lines) return [`${KEPT_FILE} の『${text}』は ${file} に ${lines} 行と書いてあるが、${count} 行ある。増えた行を直すか、項目を今の行数に合わせる（0行なら消す）。`];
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
  const changed = (filter) => paths("diff", "--name-only", "--no-renames", `--diff-filter=${filter}`, mergeBase, "--", ...SOURCES);
  const current = new Map(files(SOURCES).map(({ file, content }) => [file, content]));
  const added = new Set([...changed("A"), ...paths("ls-files", "--others", "--exclude-standard", "--", ...SOURCES)]);
  const previous = new Map(changed("MD").map((file) => [file, git("show", `${mergeBase}:${file}`)]));
  return {
    sources: [...new Set([...current.keys(), ...previous.keys()])].map((file) => {
      const after = current.get(file) ?? null;
      return { file, before: previous.get(file) ?? (added.has(file) ? null : after), after };
    }),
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
  const { sources, references, kept } = collected;
  const { removed, orphans } = findOrphans({ sources, references });
  const isKept = (orphan) => kept.some(({ file, text }) => file === orphan.file && compact(text) === compact(orphan.text));
  const problems = [
    ...orphans.filter((orphan) => !isKept(orphan)).map(({ text, file, line }) => `古い文言『${text}』が ${file}:${line} に残っています。新しい文言に直してください`),
    ...checkKept({ kept, references, sources }),
  ];
  if (problems.length === 0) {
    log(`copy-orphans: main から消えた画面文言${removed.length}件のうち、検証手順・docs・tests に残るものはない。`);
    return 0;
  }
  for (const problem of problems) log(problem);
  if (orphans.length > 0) log(`旧文言が画面に出ないことを確かめる行なら、${KEPT_FILE} に file・text・lines・reason を書いて残す。`);
  return 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = run();
}
