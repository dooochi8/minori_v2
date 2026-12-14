#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";

const BASE_REF = "origin/main";
const MIN_LENGTH = 4;
const CLIENT_SOURCES = ":(glob)apps/client/**/*.tsx";
const REFERENCE_ROOTS = [".agents/skills/verify", "docs", "tests"];
const DISPLAYED_OPERATORS = new Set([
  ts.SyntaxKind.AmpersandAmpersandToken,
  ts.SyntaxKind.BarBarToken,
  ts.SyntaxKind.QuestionQuestionToken,
]);

function normalize(text) {
  return text.replace(/\s+/gu, " ").trim();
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

export function extractCopy(source, fileName) {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const texts = [];
  const visit = (node, inChildExpression) => {
    if (ts.isJsxText(node)) texts.push(node.text);
    else if (inChildExpression && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && isDisplayedLiteral(node)) texts.push(node.text);
    const context = childExpressionContext(node, inChildExpression);
    ts.forEachChild(node, (child) => visit(child, context));
  };
  visit(file, false);
  return texts.map(normalize).filter((text) => [...text].length >= MIN_LENGTH);
}

function findOrphans({ removed, references }) {
  return removed.flatMap((text) => references.flatMap(({ file, content }) =>
    content.split("\n").flatMap((line, index) => (line.includes(text) ? [{ text, file, line: index + 1 }] : []))));
}

function gitIn(cwd) {
  return (...args) => {
    const result = spawnSync("git", args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    return { ok: !result.error && result.status === 0, stdout: result.stdout ?? "" };
  };
}

function readText(cwd, file) {
  const absolute = path.join(cwd, file);
  if (!existsSync(absolute)) return null;
  const content = readFileSync(absolute, "utf8");
  return content.includes("\u0000") ? null : content;
}

export function run({ cwd = process.cwd(), log = console.log } = {}) {
  const git = gitIn(cwd);
  const base = git("merge-base", BASE_REF, "HEAD");
  if (!base.ok) {
    log(`copy-orphans: ${BASE_REF} との分岐点が分からない。git fetch origin main を実行してから再実行する。`);
    return 1;
  }
  const mergeBase = base.stdout.trim();
  const output = (...args) => {
    const { ok, stdout } = git(...args);
    if (!ok) throw new Error(`copy-orphans: git ${args.join(" ")} が失敗した。`);
    return stdout;
  };
  const lines = (...args) => output(...args).split("\n").filter(Boolean);
  const changed = lines("diff", "--name-only", "--no-renames", "--diff-filter=MD", mergeBase, "--", CLIENT_SOURCES);
  const tracked = (...pathspecs) => lines("ls-files", "--cached", "--others", "--exclude-standard", "--", ...pathspecs);
  const currentClientSource = tracked(CLIENT_SOURCES).map((file) => readText(cwd, file) ?? "").join("\n");
  const previousCopy = new Set(changed.flatMap((file) => extractCopy(output("show", `${mergeBase}:${file}`), file)));
  const removed = [...previousCopy].filter((text) => !currentClientSource.includes(text));
  const references = tracked(...REFERENCE_ROOTS).flatMap((file) => {
    const content = readText(cwd, file);
    return content === null ? [] : [{ file, content }];
  });
  const orphans = findOrphans({ removed, references });
  if (orphans.length === 0) {
    log(`copy-orphans: main から消えた画面文言${removed.length}件のうち、検証手順・docs・tests に残るものはない。`);
    return 0;
  }
  for (const { text, file, line } of orphans) log(`古い文言『${text}』が ${file}:${line} に残っています。新しい文言に直してください`);
  return 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = run();
}
