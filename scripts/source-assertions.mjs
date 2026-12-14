#!/usr/bin/env node
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

export const allowlistPath = "tests/source-assertions.allowlist.json";
const clientSourceDirectory = "apps/client/app";
const testRoots = ["tests", "apps", "packages"];

const repositoryRoot = fileURLToPath(new URL("../", import.meta.url));
const readCallees = new Set(["readFile", "readFileSync"]);
const assertionCallees = new Set(["match", "doesNotMatch"]);
const stylesheetPath = /\.css\b/u;
const skippedDirectories = new Set(["node_modules", "dist", "build", ".react-router", ".wrangler"]);

function calleeName(expression) {
  if (ts.isIdentifier(expression)) return expression.text;
  if (ts.isPropertyAccessExpression(expression)) return expression.name.text;
  return null;
}

function walk(node, visit) {
  visit(node);
  ts.forEachChild(node, (child) => walk(child, visit));
}

function some(node, predicate) {
  if (predicate(node)) return true;
  return ts.forEachChild(node, (child) => some(child, predicate)) === true;
}

function bindingIdentifiers(name) {
  if (ts.isIdentifier(name)) return [name];
  return name.elements.flatMap((element) => (ts.isOmittedExpression(element) ? [] : bindingIdentifiers(element.name)));
}

function symbolOf(checker, identifier) {
  if (ts.isShorthandPropertyAssignment(identifier.parent) && identifier.parent.name === identifier) {
    return checker.getShorthandAssignmentValueSymbol(identifier.parent);
  }
  return checker.getSymbolAtLocation(identifier);
}

function referencesAny(node, symbols, checker) {
  return some(node, (child) => ts.isIdentifier(child) && symbols.has(symbolOf(checker, child)));
}

function mentionsClientSource(node, context) {
  return node.getText(context.sourceFile).includes(clientSourceDirectory) || referencesAny(node, context.clientPaths, context.checker);
}

function readsClientSource(node, context) {
  return some(node, (child) => {
    if (ts.isIdentifier(child)) {
      const symbol = symbolOf(context.checker, child);
      return symbol !== undefined && (context.sources.has(symbol) || context.readers.has(symbol));
    }
    if (!ts.isCallExpression(child)) return false;
    const name = calleeName(child.expression);
    if (name === null || !readCallees.has(name) || child.arguments.length === 0) return false;
    const target = child.arguments[0];
    return !stylesheetPath.test(target.getText(context.sourceFile)) && mentionsClientSource(target, context);
  });
}

function arrayElements(expression) {
  let inner = expression;
  while (ts.isAwaitExpression(inner) || ts.isParenthesizedExpression(inner)) inner = inner.expression;
  if (ts.isCallExpression(inner) && calleeName(inner.expression) === "all" && inner.arguments.length === 1) inner = inner.arguments[0];
  if (!ts.isArrayLiteralExpression(inner) || inner.elements.some((element) => ts.isSpreadElement(element))) return null;
  return inner.elements;
}

function pairedBindings(name, initializer) {
  const elements = ts.isArrayBindingPattern(name) ? arrayElements(initializer) : null;
  if (elements === null) return [[name, initializer]];
  return name.elements.flatMap((element, index) => (
    ts.isOmittedExpression(element) || element.dotDotDotToken || index >= elements.length ? [] : [[element.name, elements[index]]]
  ));
}

function functionNameIdentifier(node) {
  if (ts.isFunctionDeclaration(node) && node.name) return node.name;
  if ((ts.isArrowFunction(node) || ts.isFunctionExpression(node))
    && ts.isVariableDeclaration(node.parent) && ts.isIdentifier(node.parent.name)) return node.parent.name;
  return null;
}

function addAll(target, identifiers, checker) {
  let grew = false;
  for (const identifier of identifiers) {
    const symbol = checker.getSymbolAtLocation(identifier);
    if (symbol !== undefined && !target.has(symbol)) {
      target.add(symbol);
      grew = true;
    }
  }
  return grew;
}

function propagate(context) {
  const { checker } = context;
  let grew = false;
  walk(context.sourceFile, (node) => {
    if (ts.isVariableDeclaration(node) && node.initializer) {
      for (const [name, initializer] of pairedBindings(node.name, node.initializer)) {
        const names = bindingIdentifiers(name);
        if (mentionsClientSource(initializer, context)) grew = addAll(context.clientPaths, names, checker) || grew;
        if (readsClientSource(initializer, context)) grew = addAll(context.sources, names, checker) || grew;
      }
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(node.left)
      && readsClientSource(node.right, context)) {
      grew = addAll(context.sources, [node.left], checker) || grew;
    }
    if (ts.isForOfStatement(node) && ts.isVariableDeclarationList(node.initializer) && readsClientSource(node.expression, context)) {
      grew = addAll(context.sources, node.initializer.declarations.flatMap((declaration) => bindingIdentifiers(declaration.name)), checker) || grew;
    }
    const name = functionNameIdentifier(node);
    if (name !== null && node.body && readsClientSource(node.body, context)) grew = addAll(context.readers, [name], checker) || grew;
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && readsClientSource(node.expression.expression, context)) {
      for (const argument of node.arguments) {
        if (ts.isArrowFunction(argument) || ts.isFunctionExpression(argument)) {
          grew = addAll(context.sources, argument.parameters.flatMap((parameter) => bindingIdentifiers(parameter.name)), checker) || grew;
        }
      }
    }
  });
  return grew;
}

function analyze(text, fileName) {
  const sourceFile = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const host = {
    fileExists: (name) => name === fileName,
    getCanonicalFileName: (name) => name,
    getCurrentDirectory: () => "",
    getDefaultLibFileName: () => "lib.d.ts",
    getNewLine: () => "\n",
    getSourceFile: (name) => (name === fileName ? sourceFile : undefined),
    readFile: () => undefined,
    useCaseSensitiveFileNames: () => true,
    writeFile: () => undefined,
  };
  const program = ts.createProgram({ rootNames: [fileName], options: { allowJs: true, noLib: true, noResolve: true, types: [] }, host });
  return { sourceFile, checker: program.getTypeChecker(), clientPaths: new Set(), sources: new Set(), readers: new Set() };
}

export function countSourceAssertions(text, fileName = "test.mjs") {
  const context = analyze(text, fileName);
  while (propagate(context));
  let count = 0;
  walk(context.sourceFile, (node) => {
    if (!ts.isCallExpression(node) || node.arguments.length === 0) return;
    const name = calleeName(node.expression);
    if (name === null || !assertionCallees.has(name)) return;
    if (readsClientSource(node.arguments[0], context)) count += 1;
  });
  return count;
}

async function testFiles(directory) {
  const entries = await readdir(path.join(repositoryRoot, directory), { withFileTypes: true });
  const nested = await Promise.all(entries.map(async (entry) => {
    const relative = path.posix.join(directory, entry.name);
    if (entry.isDirectory()) return skippedDirectories.has(entry.name) ? [] : testFiles(relative);
    return entry.name.endsWith(".mjs") && relative.split("/").includes("tests") ? [relative] : [];
  }));
  return nested.flat();
}

export async function collectCounts() {
  const files = (await Promise.all(testRoots.map((root) => testFiles(root)))).flat().sort();
  const counts = new Map();
  for (const file of files) {
    const count = countSourceAssertions(await readFile(path.join(repositoryRoot, file), "utf8"), file);
    if (count > 0) counts.set(file, count);
  }
  return counts;
}

export function parseAllowlist(value) {
  const problems = [];
  const limits = new Map();
  if (value === null || typeof value !== "object" || Array.isArray(value) || typeof value.files !== "object" || value.files === null || Array.isArray(value.files)) {
    return { limits, problems: [`${allowlistPath} は { "files": { "<パス>": <件数> } } の形にする`] };
  }
  for (const [file, limit] of Object.entries(value.files)) {
    if (Number.isInteger(limit) && limit > 0) limits.set(file, limit);
    else problems.push(`${allowlistPath} の ${file} の件数 ${JSON.stringify(limit)} は1以上の整数にする`);
  }
  return { limits, problems };
}

export function compareCounts({ counts, limits }) {
  const problems = [];
  const lowerable = [];
  for (const [file, count] of counts) {
    const limit = limits.get(file) ?? 0;
    if (count > limit) {
      problems.push(`${file} がアプリのソース（${clientSourceDirectory}）を読んで assert.match / doesNotMatch で調べる箇所が ${count} 件ある（上限 ${limit}）。ソースの文字列ではなく、min-dom で描画した結果か drive シナリオで振る舞いを確かめる（docs/verification.md の「画面のテスト」）`);
    } else if (count < limit) {
      lowerable.push(`${file} は ${count} 件に減った（上限 ${limit}）。node scripts/source-assertions.mjs --write で上限を下げる`);
    }
  }
  for (const [file, limit] of limits) {
    if (!counts.has(file)) lowerable.push(`${file} は 0 件になった（上限 ${limit}）。node scripts/source-assertions.mjs --write で許可リストから外す`);
  }
  return { problems, lowerable };
}

export function loweredAllowlist({ counts, limits }) {
  const files = {};
  for (const [file, limit] of [...limits].sort(([left], [right]) => left.localeCompare(right))) {
    const lowered = Math.min(limit, counts.get(file) ?? 0);
    if (lowered > 0) files[file] = lowered;
  }
  return { files };
}

export async function readAllowlistValue() {
  return JSON.parse(await readFile(path.join(repositoryRoot, allowlistPath), "utf8"));
}

async function main(argv) {
  const [counts, value] = await Promise.all([collectCounts(), readAllowlistValue()]);
  const { limits, problems: shapeProblems } = parseAllowlist(value);
  if (shapeProblems.length > 0) {
    for (const problem of shapeProblems) console.error(problem);
    return 1;
  }
  if (argv.includes("--write")) {
    await writeFile(path.join(repositoryRoot, allowlistPath), `${JSON.stringify(loweredAllowlist({ counts, limits }), null, 2)}\n`);
    console.log(`${allowlistPath} の上限を今の件数まで下げた。上げることはしない`);
    return 0;
  }
  const { problems, lowerable } = compareCounts({ counts, limits });
  for (const notice of lowerable) console.log(notice);
  for (const problem of problems) console.error(problem);
  const total = [...counts.values()].reduce((sum, count) => sum + count, 0);
  console.log(`ソースを読んで文字列で調べる assert: ${counts.size} ファイル・${total} 件`);
  return problems.length > 0 ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  process.exitCode = await main(process.argv.slice(2));
}
