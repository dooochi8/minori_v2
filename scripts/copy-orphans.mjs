#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import path from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";
import { CliInputError, optionalInput, requireInput } from "./cli-input.mjs";
import { isNonBlankText } from "./text-value.mjs";
import { SHORT_CIRCUIT_OPERATORS, parseSource, walk } from "./typescript-ast.mjs";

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
const ENCLOSURES = [["「", "」"], ["『", "』"], ["（", "）"], ["(", ")"]];
const LITERAL_ENCLOSURES = [["\"", "\""], ["'", "'"], ["`", "`"], ["/", "/"]];
const LITERAL_MARKS = new Set([...LITERAL_ENCLOSURES.flat(), "|", "^", "$", "\\"]);
const OPENING_MARKS = new Set(ENCLOSURES.map(([open]) => open));
const CLOSING_MARKS = new Set(ENCLOSURES.map(([, close]) => close));
const OPENING_QUOTES = new Set(["「", "『"]);
const CLOSING_QUOTES = new Set(["」", "』"]);
const SEPARATORS = "“”*?+.[]{}<>:：›→←,、。=;&!！？";
const PHRASE_DELIMITER = new RegExp(`([${RegExp.escape([...ENCLOSURES.flat(), ...LITERAL_MARKS, SEPARATORS].join(""))}])`, "u");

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
  if (ts.isBinaryExpression(parent)) return parent.right === node && SHORT_CIRCUIT_OPERATORS.has(parent.operatorToken.kind);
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

function isPhrase(text) {
  return JAPANESE.test(text) && isLongEnough(text);
}

function splitPhrases(text, accepts) {
  const parts = text.split(PHRASE_DELIMITER);
  return parts
    .filter((_, index) => index % 2 === 0 && accepts(parts[index - 1], parts[index + 1]))
    .map((part) => part.trim())
    .filter(isPhrase);
}

export function copyPhrases(text) {
  return splitPhrases(text, (before, after) => !CLOSING_QUOTES.has(before) && !OPENING_QUOTES.has(after));
}

function enclosedTexts(line, [open, close]) {
  const [left, right] = [open, close].map(RegExp.escape);
  return [...line.matchAll(new RegExp(`${left}(?=([^${left}${right}]*)${right})`, "gu"))].map(([, text]) => text.trim()).filter(isPhrase);
}

export function quotedPhrases(line, file) {
  const isRecipe = file.endsWith(".md");
  const literalMarks = isRecipe ? new Set() : LITERAL_MARKS;
  const enclosures = isRecipe ? ENCLOSURES : [...ENCLOSURES, ...LITERAL_ENCLOSURES];
  const boundedFragments = splitPhrases(line, (before, after) =>
    (OPENING_MARKS.has(before) || literalMarks.has(before)) && (CLOSING_MARKS.has(after) || literalMarks.has(after)));
  return [...new Set([...boundedFragments, ...enclosures.flatMap((enclosure) => enclosedTexts(line, enclosure))])];
}

function pieces(content, file) {
  return extractJapanese(content, file).map((text) => withoutArrows(compact(text))).filter((text) => [...text].length > 1);
}

function piecesOf(sources, version) {
  return new Set(sources.flatMap((source) => (source[version] === null ? [] : pieces(source[version], source.file))));
}

function isAssembledWithNewPiece(label, { existing, current }) {
  const usesNewPieceUpTo = new Map([[0, false]]);
  for (let end = 2; end <= label.length; end += 1) {
    const routes = [...usesNewPieceUpTo].flatMap(([start, usesNewPiece]) => {
      const piece = label.slice(start, end);
      return current.has(piece) ? [usesNewPiece || !existing.has(piece)] : [];
    });
    if (routes.length > 0) usesNewPieceUpTo.set(end, routes.includes(true));
  }
  return usesNewPieceUpTo.get(label.length) === true;
}

function shownIn(sources) {
  const corpus = sources.map(({ after }) => compact(after ?? "")).join("\n");
  const known = { existing: piecesOf(sources, "before"), current: piecesOf(sources, "after") };
  return (text) => corpus.includes(compact(text)) || isAssembledWithNewPiece(withoutArrows(compact(text)), known);
}

function longestOnly(texts) {
  const unique = [...new Map(texts.map((text) => [compact(text), text])).values()];
  return unique.filter((text) => !unique.some((other) => other !== text && compact(other).includes(compact(text))));
}

function goneTexts(previous, isShown) {
  const isGone = (text) => !isShown(text);
  const whole = previous.flatMap(({ file, before }) => extractJapanese(before, file)).filter(isGone);
  const joined = whole.map(compact).join("\n");
  return {
    searchable: [...whole.filter(isLongEnough), ...whole.flatMap(copyPhrases).filter(isGone)],
    containsGonePart: (text) => joined.includes(compact(text)) && isGone(text),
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
  const previousScreen = screenSources(previous);
  const isOnScreen = shownIn(screenSources(sources));
  const displayed = previousScreen.flatMap(({ file, before }) => extractCopy(before, file)).filter((text) => !isOnScreen(text));
  const screen = goneTexts(previousScreen, isOnScreen);
  const api = goneTexts(previous.filter(isApi), shownIn(sources));
  const everyGone = [...displayed, ...screen.searchable, ...api.searchable];
  const orphans = references.flatMap(({ file, lines }) => {
    const isVerify = file.startsWith(VERIFY_DIRECTORY);
    const searched = isVerify ? everyGone : displayed;
    return lines.flatMap((line, index) => {
      const compactLine = compact(line);
      const found = searched.filter((text) => compactLine.includes(compact(text)));
      const quoted = isVerify ? quotedPhrases(line, file).filter((text) => screen.containsGonePart(text) || api.containsGonePart(text)) : [];
      return longestOnly([...found, ...quoted]).map((text) => ({ text, file, line: index + 1 }));
    });
  });
  return { removed: longestOnly(everyGone), orphans };
}

class CheckFailure extends Error {}

function readKeptJson(source) {
  try {
    return JSON.parse(source);
  } catch (error) {
    throw new CheckFailure(`${KEPT_FILE} を JSON として読めない。${error.message}`, { cause: error });
  }
}

export function parseKept(source) {
  const entries = readKeptJson(source);
  if (!Array.isArray(entries)) throw new CheckFailure(`${KEPT_FILE} は配列で書く。`);
  for (const entry of entries) {
    const isValid = Object.keys(entry ?? {}).toSorted().join(",") === "file,line,reason,text"
      && Object.values(entry).every(isNonBlankText);
    if (!isValid) throw new CheckFailure(`${KEPT_FILE} の項目は file・text・line・reason（どれも空でない文字列）で書く: ${JSON.stringify(entry)}`);
  }
  return entries;
}

function readableKept(source) {
  try {
    return parseKept(source);
  } catch (error) {
    if (!(error instanceof CheckFailure)) throw error;
    return [];
  }
}

function keptKey({ file, text, line, reason }) {
  return JSON.stringify([file, text, line, reason]);
}

export function applyKept({ orphans, references, kept, keptBefore }) {
  const trimmedLines = new Map(references.map(({ file, lines }) => [file, lines.map((line) => line.trim())]));
  const alreadyMerged = new Set(keptBefore.map(keptKey));
  const added = kept.filter((entry) => !alreadyMerged.has(keptKey(entry)));
  const isKept = (orphan) => added.some(({ file, text, line }) =>
    file === orphan.file && line === trimmedLines.get(file)[orphan.line - 1] && compact(text) === compact(orphan.text));
  return {
    unresolved: orphans.filter((orphan) => !isKept(orphan)),
    stale: kept.filter(({ file, line }) => !trimmedLines.get(file)?.includes(line)),
  };
}

function gitIn(cwd) {
  return (...args) => {
    const result = spawnSync("git", args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    if (result.error || result.status !== 0) {
      throw new CheckFailure(`git ${args.join(" ")} が失敗した。${(result.stderr ?? "").trim()} ${BASE_REF} が無いときは git fetch origin main を実行してから再実行する。`);
    }
    return result.stdout;
  };
}

function readText(cwd, file) {
  const absolute = path.join(cwd, file);
  if (!optionalInput(file, absolute, { kind: "link-stats" })?.isFile()) return null;
  const bytes = requireInput(file, absolute, { kind: "bytes", maxBytes: Number.POSITIVE_INFINITY });
  return bytes.includes(0) ? null : bytes.toString("utf8");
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
  const keptAtBase = git("ls-tree", "--name-only", mergeBase, "--", KEPT_FILE);
  const previous = new Map(changed("MD").map((file) => [file, git("show", `${mergeBase}:${file}`)]));
  return {
    sources: [...new Set([...current.keys(), ...previous.keys()])].map((file) => {
      const after = current.get(file) ?? null;
      return { file, before: previous.get(file) ?? (added.has(file) ? null : after), after };
    }),
    references: files(REFERENCES).map(({ file, content }) => ({ file, lines: content.split("\n") })),
    kept: parseKept(readText(cwd, KEPT_FILE) ?? "[]"),
    keptBefore: keptAtBase === "" ? [] : readableKept(git("show", `${mergeBase}:${KEPT_FILE}`)),
  };
}

export function run({ cwd = process.cwd(), log = console.log } = {}) {
  let collected;
  try {
    collected = collect(cwd);
  } catch (error) {
    if (!(error instanceof CheckFailure || error instanceof CliInputError)) throw error;
    log(`copy-orphans: ${error.message}`);
    return 1;
  }
  const { sources, references, kept, keptBefore } = collected;
  const { removed, orphans } = findOrphans({ sources, references });
  const { unresolved, stale } = applyKept({ orphans, references, kept, keptBefore });
  const problems = [
    ...unresolved.map(({ text, file, line }) => `古い文言『${text}』が ${file}:${line} に残っています。新しい文言に直してください`),
    ...stale.map(({ file, text, line }) => `${KEPT_FILE} の『${text}』の行が ${file} にない。項目を消すか、line を今の行に合わせる: ${line}`),
  ];
  if (problems.length === 0) {
    log(`copy-orphans: main から消えた画面文言${removed.length}件のうち、検証手順・docs・tests に残るものはない。`);
    return 0;
  }
  for (const problem of problems) log(problem);
  if (unresolved.length > 0) log(`直さなくてよい行は、${KEPT_FILE} に file・text・line（行の本文）・reason を書いて残せる。旧文言が画面に出ないことを確かめる行、API が同じ文言を返して表示し続ける行、前からある文字列で組み立て直しただけで表示が変わらない行が当たる。main に既にある項目は効かないので、同じ行を残すときは reason を今回の理由に書き直す。`);
  return 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = run();
}
