#!/usr/bin/env node
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

export const allowlistPath = "tests/source-assertions.allowlist.json";
const clientSourceDirectory = "apps/client/app";

const repositoryRoot = fileURLToPath(new URL("../", import.meta.url));
const testRoots = ["tests", "apps", "packages"];
const testFilePattern = /\.[cm]?[jt]s$/u;
const skippedDirectories = new Set(["node_modules", "dist", "build", ".react-router", ".wrangler"]);
const clientSourcePath = /(^|[/:])apps\/client\/app(\/|$)/u;
const stylesheetPath = /\.css\b/u;
const scriptPath = /\.[cm]?tsx?\b/u;
const readCallees = new Set(["readFile", "readFileSync", "execFileSync", "execSync"]);
const textAssertionCallees = new Set(["match", "doesNotMatch"]);
const iterationMethods = new Set(["map", "flatMap", "filter", "forEach", "find", "some", "every", "reduce"]);
const wrappingCalls = new Set(["all", "allSettled", "resolve", "entries", "values", "fromEntries", "from"]);
const wrappingConstructors = new Set(["Set", "Map"]);
const regexMethods = new Set(["test", "exec"]);
const valueLimitPasses = 10;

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

function normalizePath(text) {
  return text.split("/").filter((segment) => segment !== "" && segment !== "." && segment !== "..").join("/");
}

function pathText(node, context) {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  if (ts.isTemplateExpression(node)) {
    return node.head.text + node.templateSpans.map((span) => pathText(span.expression, context) + span.literal.text).join("");
  }
  if (ts.isIdentifier(node)) return context.values.get(symbolOf(context.checker, node)) ?? "";
  if (ts.isNewExpression(node) && calleeName(node.expression) === "URL" && node.arguments?.length === 2) {
    return `${pathText(node.arguments[1], context)}/${pathText(node.arguments[0], context)}`;
  }
  const parts = [];
  ts.forEachChild(node, (child) => {
    const text = pathText(child, context);
    if (text !== "") parts.push(text);
  });
  return parts.join("/");
}

function joinedPath(nodes, context) {
  return normalizePath(nodes.map((node) => pathText(node, context)).join("/"));
}

function isStylesheet(text) {
  return stylesheetPath.test(text) && !scriptPath.test(text);
}

function namesClientCode(nodes, context) {
  const text = joinedPath(nodes, context);
  return clientSourcePath.test(text) && !isStylesheet(text);
}

function isClientRead(node, context) {
  if (!ts.isCallExpression(node)) return false;
  const name = calleeName(node.expression);
  if (name !== null && readCallees.has(name)) return node.arguments.length > 0 && namesClientCode([...node.arguments], context);
  return ts.isIdentifier(node.expression) && context.readers.has(symbolOf(context.checker, node.expression))
    && !isStylesheet(joinedPath([...node.arguments], context));
}

function containsClientRead(node, context) {
  return some(node, (child) => isClientRead(child, context));
}

function isTainted(node, context) {
  if (ts.isIdentifier(node)) return context.sources.has(symbolOf(context.checker, node));
  if (ts.isAwaitExpression(node) || ts.isParenthesizedExpression(node) || ts.isSpreadElement(node) || ts.isNonNullExpression(node)
    || ts.isAsExpression(node) || ts.isSatisfiesExpression(node)) {
    return isTainted(node.expression, context);
  }
  if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) return isTainted(node.expression, context);
  if (ts.isTemplateExpression(node)) return node.templateSpans.some((span) => isTainted(span.expression, context));
  if (ts.isBinaryExpression(node)) return isTainted(node.left, context) || isTainted(node.right, context);
  if (ts.isConditionalExpression(node)) return isTainted(node.whenTrue, context) || isTainted(node.whenFalse, context);
  if (ts.isPrefixUnaryExpression(node)) return isTainted(node.operand, context);
  if (ts.isArrayLiteralExpression(node)) return node.elements.some((element) => isTainted(element, context));
  if (ts.isNewExpression(node)) {
    return wrappingConstructors.has(calleeName(node.expression)) && (node.arguments ?? []).some((argument) => isTainted(argument, context));
  }
  if (!ts.isCallExpression(node)) return false;
  if (isClientRead(node, context)) return true;
  const name = calleeName(node.expression);
  if (ts.isPropertyAccessExpression(node.expression)) {
    if (isTainted(node.expression.expression, context)) return true;
    if (regexMethods.has(name) && node.arguments.some((argument) => isTainted(argument, context))) return true;
    if (iterationMethods.has(name) && node.arguments.some((argument) => (ts.isArrowFunction(argument) || ts.isFunctionExpression(argument)) && containsClientRead(argument.body, context))) return true;
  }
  return wrappingCalls.has(name) && node.arguments.some((argument) => isTainted(argument, context));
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

function isExported(node) {
  const statement = ts.isFunctionDeclaration(node) ? node : node.parent?.parent?.parent;
  return statement !== undefined && ts.canHaveModifiers(statement)
    && (ts.getModifiers(statement) ?? []).some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword);
}

function addSymbols(target, identifiers, checker) {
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

function setValues(context, identifiers, value) {
  let grew = false;
  if (value === "") return grew;
  for (const identifier of identifiers) {
    const symbol = context.checker.getSymbolAtLocation(identifier);
    if (symbol !== undefined && context.values.get(symbol) !== value) {
      context.values.set(symbol, value);
      grew = true;
    }
  }
  return grew;
}

function bindingsOf(node) {
  if (ts.isVariableDeclaration(node) && node.initializer) return pairedBindings(node.name, node.initializer);
  if (ts.isForOfStatement(node) && ts.isVariableDeclarationList(node.initializer)) {
    return node.initializer.declarations.map((declaration) => [declaration.name, node.expression]);
  }
  if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && iterationMethods.has(node.expression.name.text)) {
    return node.arguments
      .filter((argument) => ts.isArrowFunction(argument) || ts.isFunctionExpression(argument))
      .flatMap((argument) => argument.parameters.map((parameter) => [parameter.name, node.expression.expression]));
  }
  return [];
}

function propagateValues(context) {
  let grew = false;
  walk(context.sourceFile, (node) => {
    for (const [name, initializer] of bindingsOf(node)) grew = setValues(context, bindingIdentifiers(name), pathText(initializer, context)) || grew;
  });
  return grew;
}

function propagateTaint(context) {
  const { checker } = context;
  let grew = false;
  walk(context.sourceFile, (node) => {
    for (const [name, initializer] of bindingsOf(node)) {
      if (isTainted(initializer, context)) grew = addSymbols(context.sources, bindingIdentifiers(name), checker) || grew;
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(node.left)
      && isTainted(node.right, context)) {
      grew = addSymbols(context.sources, [node.left], checker) || grew;
    }
    const name = functionNameIdentifier(node);
    if (name !== null && node.body && containsClientRead(node.body, context)) grew = addSymbols(context.readers, [name], checker) || grew;
  });
  return grew;
}

function importedReaders(context, resolveExportedReaders) {
  for (const statement of context.sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    const bindings = statement.importClause?.namedBindings;
    if (!bindings || !ts.isNamedImports(bindings)) continue;
    const exported = resolveExportedReaders(statement.moduleSpecifier.text);
    const locals = bindings.elements.filter((element) => exported.has((element.propertyName ?? element.name).text)).map((element) => element.name);
    addSymbols(context.readers, locals, context.checker);
  }
}

function analyze(text, fileName, resolveExportedReaders) {
  const sourceFile = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, fileName.endsWith("ts") ? ts.ScriptKind.TS : ts.ScriptKind.JS);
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
  const context = { sourceFile, checker: program.getTypeChecker(), values: new Map(), sources: new Set(), readers: new Set() };
  importedReaders(context, resolveExportedReaders);
  for (let pass = 0; pass < valueLimitPasses && propagateValues(context); pass += 1);
  while (propagateTaint(context));
  return context;
}

function isAssertion(callee) {
  if (ts.isIdentifier(callee)) return callee.text === "assert" || textAssertionCallees.has(callee.text) || callee.text === "ok";
  return ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && callee.expression.text === "assert";
}

function inspectsSourceText(node, context) {
  if (!ts.isCallExpression(node) || node.arguments.length === 0 || !isAssertion(node.expression)) return false;
  if (textAssertionCallees.has(calleeName(node.expression))) return isTainted(node.arguments[0], context);
  return node.arguments.slice(0, 2).some((argument) => isTainted(argument, context));
}

const noImportedReaders = () => new Set();

export function sourceAssertionLines(text, { fileName = "test.mjs", resolveExportedReaders = noImportedReaders } = {}) {
  const context = analyze(text, fileName, resolveExportedReaders);
  const lines = [];
  walk(context.sourceFile, (node) => {
    if (inspectsSourceText(node, context)) lines.push(context.sourceFile.getLineAndCharacterOfPosition(node.getStart(context.sourceFile)).line + 1);
  });
  return lines;
}

export function exportedReaders(text, { fileName = "helper.mjs", resolveExportedReaders = noImportedReaders } = {}) {
  const context = analyze(text, fileName, resolveExportedReaders);
  const names = new Set();
  walk(context.sourceFile, (node) => {
    const name = functionNameIdentifier(node);
    if (name !== null && isExported(node) && context.readers.has(context.checker.getSymbolAtLocation(name))) names.add(name.text);
  });
  return names;
}

async function testFiles(directory) {
  const entries = await readdir(path.join(repositoryRoot, directory), { withFileTypes: true });
  const nested = await Promise.all(entries.map(async (entry) => {
    const relative = path.posix.join(directory, entry.name);
    if (entry.isDirectory()) return skippedDirectories.has(entry.name) ? [] : testFiles(relative);
    return testFilePattern.test(entry.name) && !entry.name.endsWith(".d.ts") && relative.split("/").includes("tests") ? [relative] : [];
  }));
  return nested.flat();
}

export async function collectSourceAssertions() {
  const files = (await Promise.all(testRoots.map((root) => testFiles(root)))).flat().sort();
  const texts = new Map(await Promise.all(files.map(async (file) => [file, await readFile(path.join(repositoryRoot, file), "utf8")])));
  const readerCache = new Map();
  const resolverFor = (file) => (specifier) => {
    const target = specifier.startsWith(".") ? path.posix.join(path.posix.dirname(file), specifier) : null;
    if (target === null || !texts.has(target)) return new Set();
    if (!readerCache.has(target)) {
      readerCache.set(target, new Set());
      readerCache.set(target, exportedReaders(texts.get(target), { fileName: target, resolveExportedReaders: resolverFor(target) }));
    }
    return readerCache.get(target);
  };
  const found = new Map();
  for (const [file, text] of texts) {
    const lines = sourceAssertionLines(text, { fileName: file, resolveExportedReaders: resolverFor(file) });
    if (lines.length > 0) found.set(file, lines);
  }
  return found;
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

export function compareCounts({ found, limits }) {
  const problems = [];
  const lowerable = [];
  for (const [file, lines] of found) {
    const limit = limits.get(file) ?? 0;
    if (lines.length > limit) {
      problems.push(`${file} がアプリのソース（${clientSourceDirectory}）を読み、その文字列を assert で調べている箇所が ${lines.length} 件ある（上限 ${limit}、行 ${lines.join(", ")}）。ソースの文字列ではなく、min-dom で描画した結果か drive シナリオで振る舞いを確かめる（docs/verification.md の「画面のテスト」）`);
    } else if (lines.length < limit) {
      lowerable.push(`${file} は ${lines.length} 件に減った（上限 ${limit}）。node scripts/source-assertions.mjs --write で上限を下げる`);
    }
  }
  for (const [file, limit] of limits) {
    if (!found.has(file)) lowerable.push(`${file} は 0 件になった（上限 ${limit}）。node scripts/source-assertions.mjs --write で許可リストから外す`);
  }
  return { problems, lowerable };
}

export function loweredAllowlist({ found, limits }) {
  const files = {};
  for (const [file, limit] of [...limits].sort(([left], [right]) => left.localeCompare(right))) {
    const lowered = Math.min(limit, found.get(file)?.length ?? 0);
    if (lowered > 0) files[file] = lowered;
  }
  return { files };
}

export async function readAllowlistValue() {
  return JSON.parse(await readFile(path.join(repositoryRoot, allowlistPath), "utf8"));
}

async function main(argv) {
  const [found, value] = await Promise.all([collectSourceAssertions(), readAllowlistValue()]);
  const { limits, problems: shapeProblems } = parseAllowlist(value);
  const { problems, lowerable } = compareCounts({ found, limits });
  for (const problem of [...shapeProblems, ...problems]) console.error(problem);
  if (shapeProblems.length > 0 || problems.length > 0) return 1;
  if (argv.includes("--write")) {
    await writeFile(path.join(repositoryRoot, allowlistPath), `${JSON.stringify(loweredAllowlist({ found, limits }), null, 2)}\n`);
    console.log(`${allowlistPath} の上限を今の件数まで下げた。上げることはしない`);
    return 0;
  }
  for (const notice of lowerable) console.log(notice);
  const total = [...found.values()].reduce((sum, lines) => sum + lines.length, 0);
  console.log(`ソースの文字列を調べる assert: ${found.size} ファイル・${total} 件`);
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  process.exitCode = await main(process.argv.slice(2));
}
