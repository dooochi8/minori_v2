#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import path from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";
import { CliInputError, optionalInput } from "./cli-input.mjs";

const BASE_REF = "origin/main";
const MIN_LENGTH = 4;
const CHANGED_SOURCES = [":(glob)apps/client/**/*.tsx"];
const CURRENT_SOURCES = [":(glob)apps/client/**/*.tsx", ":(glob)apps/client/**/*.ts"];
const REFERENCES = [
  ".agents/skills/verify",
  "docs",
  "tests",
  ":(exclude)docs/harness/mistakes.md",
  ":(exclude)docs/verification/**",
  ":(exclude)docs/requirements/v0.6/**",
  ":(exclude,glob)docs/requirements/**/*change-log*",
];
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

export function findOrphans({ previousCopy, currentSources, references }) {
  const current = currentSources.map(normalize).join("\n");
  const removed = [...new Set(previousCopy)].filter((text) => !current.includes(text));
  const orphans = removed.flatMap((text) => references.flatMap(({ file, lines }) =>
    lines.flatMap((line, index) => (line.includes(text) ? [{ text, file, line: index + 1 }] : []))));
  return { removed, orphans };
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
  const bytes = optionalInput(file, path.join(cwd, file), { kind: "bytes", maxBytes: Number.POSITIVE_INFINITY });
  return bytes === null || bytes.includes(0) ? null : bytes.toString("utf8");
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
  const changed = paths("diff", "--name-only", "--no-renames", "--diff-filter=MD", mergeBase, "--", ...CHANGED_SOURCES);
  return {
    previousCopy: changed.flatMap((file) => extractCopy(git("show", `${mergeBase}:${file}`), file)),
    currentSources: files(CURRENT_SOURCES).map(({ content }) => content),
    references: files(REFERENCES).map(({ file, content }) => ({ file, lines: content.split("\n") })),
  };
}

export function run({ cwd = process.cwd(), log = console.log } = {}) {
  let collected;
  try {
    collected = collect(cwd);
  } catch (error) {
    if (error instanceof CliInputError) {
      log(`copy-orphans: ${error.message}`);
      return 1;
    }
    if (!(error instanceof GitFailure)) throw error;
    log(`copy-orphans: ${error.message} ${BASE_REF} が無いときは git fetch origin main を実行してから再実行する。`);
    return 1;
  }
  const { removed, orphans } = findOrphans(collected);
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
