#!/usr/bin/env node
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

export const allowlistPath = "tests/source-assertions.allowlist.json";

const clientSourceDirectory = "apps/client/app";
const clientSourcePath = new RegExp(`(^|[/:\\s"'])${clientSourceDirectory.replaceAll("/", "\\/")}(/|$)`, "u");
const contentCommand = /^(git[/\s]+show|cat)[/\s]/u;
const stylesheetPath = /\.css$/u;
const repositoryRoot = fileURLToPath(new URL("../", import.meta.url));
const testRoots = ["tests", "apps", "packages"];
const testFilePattern = /\.[cm]?[jt]s$/u;
const typeScriptFilePattern = /\.[cm]?ts$/u;
const skippedDirectories = new Set(["node_modules", "dist", "build", ".react-router", ".wrangler"]);
const assertModules = new Set(["assert", "assert/strict", "node:assert", "node:assert/strict"]);
const readCallees = new Set(["readFile", "readFileSync"]);
const commandCallees = new Set(["execFileSync", "execSync"]);
const pathJoinCallees = new Set(["join", "resolve"]);
const textAssertions = new Set(["match", "doesNotMatch"]);
const iterationMethods = new Set(["map", "flatMap", "filter", "forEach", "find", "some", "every", "reduce"]);
const taintPreservingCalls = new Set(["all", "allSettled", "resolve", "entries", "values", "fromEntries", "from"]);
const taintPreservingConstructors = new Set(["Set", "Map"]);
const regexMethods = new Set(["test", "exec"]);
const passThroughExpressions = [
  ts.isAwaitExpression,
  ts.isParenthesizedExpression,
  ts.isSpreadElement,
  ts.isNonNullExpression,
  ts.isAsExpression,
  ts.isSatisfiesExpression,
  ts.isPropertyAccessExpression,
  ts.isElementAccessExpression,
];

function calleeName(expression) {
  if (ts.isIdentifier(expression)) return expression.text;
  if (ts.isPropertyAccessExpression(expression)) return expression.name.text;
  return null;
}

function walk(node, visit) {
  visit(node);
  ts.forEachChild(node, (child) => walk(child, visit));
}

function isFunctionLike(node) {
  return ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isFunctionDeclaration(node);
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

function stripRelativeSegments(text) {
  return text.split("/").filter((segment) => segment !== "" && segment !== "." && segment !== "..").join("/");
}

function joinHints(nodes, context) {
  return nodes.map((node) => pathHint(node, context)).filter((hint) => hint !== "").join("/");
}

function filterSuffix(call) {
  const [predicate] = call.arguments;
  if (predicate === undefined || !isFunctionLike(predicate) || !ts.isCallExpression(predicate.body)) return "";
  const { body } = predicate;
  return calleeName(body.expression) === "endsWith" && body.arguments.length === 1 && ts.isStringLiteral(body.arguments[0])
    ? `/*${body.arguments[0].text}`
    : "";
}

function pathHint(node, context) {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  if (ts.isTemplateExpression(node)) {
    return node.head.text + node.templateSpans.map((span) => pathHint(span.expression, context) + span.literal.text).join("");
  }
  if (ts.isIdentifier(node)) return context.pathHints.get(symbolOf(context.checker, node)) ?? "";
  if (ts.isAwaitExpression(node) || ts.isParenthesizedExpression(node)) return pathHint(node.expression, context);
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    return pathHint(node.left, context) + pathHint(node.right, context);
  }
  if (ts.isArrayLiteralExpression(node)) return joinHints([...node.elements], context);
  if (ts.isNewExpression(node) && calleeName(node.expression) === "URL" && node.arguments?.length === 2) {
    return joinHints([node.arguments[1], node.arguments[0]], context);
  }
  if (!ts.isCallExpression(node)) return "";
  const name = calleeName(node.expression);
  if (pathJoinCallees.has(name)) return joinHints([...node.arguments], context);
  if (name === "readdir" && node.arguments.length > 0) return pathHint(node.arguments[0], context);
  if (name === "filter" && ts.isPropertyAccessExpression(node.expression)) {
    return pathHint(node.expression.expression, context) + filterSuffix(node);
  }
  return "";
}

function readTarget(node, context) {
  if (!ts.isCallExpression(node) || node.arguments.length === 0) return null;
  const name = calleeName(node.expression);
  if (readCallees.has(name)) return stripRelativeSegments(pathHint(node.arguments[0], context));
  if (commandCallees.has(name)) {
    const command = joinHints([...node.arguments], context);
    return contentCommand.test(command) ? stripRelativeSegments(command) : null;
  }
  return null;
}

function isDirectClientRead(node, context) {
  const target = readTarget(node, context);
  return target !== null && clientSourcePath.test(target) && !stylesheetPath.test(target);
}

function isReaderCall(node, context) {
  if (!ts.isCallExpression(node)) return false;
  const { expression } = node;
  const isReader = ts.isIdentifier(expression)
    ? context.readers.has(symbolOf(context.checker, expression))
    : ts.isPropertyAccessExpression(expression) && ts.isIdentifier(expression.expression)
      && (context.namespaceReaders.get(symbolOf(context.checker, expression.expression))?.has(expression.name.text) ?? false);
  return isReader && !stylesheetPath.test(stripRelativeSegments(joinHints([...node.arguments], context)));
}

function returnedExpressions(fn) {
  if (!fn.body) return [];
  if (!ts.isBlock(fn.body)) return [fn.body];
  const returned = [];
  const visit = (node) => {
    if (ts.isReturnStatement(node) && node.expression) returned.push(node.expression);
    if (!isFunctionLike(node)) ts.forEachChild(node, visit);
  };
  ts.forEachChild(fn.body, visit);
  return returned;
}

function declaredInside(symbol, fn) {
  return (symbol.declarations ?? []).some((declaration) => declaration.getSourceFile() === fn.getSourceFile()
    && declaration.pos >= fn.pos && declaration.end <= fn.end);
}

function returnsSource(fn, context) {
  if (!fn.body) return false;
  const sources = new Set([...context.sources].filter((symbol) => !declaredInside(symbol, fn)));
  const local = { ...context, sources };
  let grew = true;
  while (grew) {
    grew = false;
    walk(fn.body, (node) => {
      for (const { name, initializer, carriesPath } of bindingsOf(node, context.checker)) {
        if (carriesPath && isTainted(initializer, local)) grew = addSymbols(sources, bindingIdentifiers(name), context.checker) || grew;
      }
    });
  }
  return returnedExpressions(fn).some((expression) => isTainted(expression, local));
}

function isTaintedCall(node, context) {
  if (isDirectClientRead(node, context) || isReaderCall(node, context)) return true;
  const name = calleeName(node.expression);
  const { arguments: args } = node;
  if (ts.isPropertyAccessExpression(node.expression)) {
    if (isTainted(node.expression.expression, context)) return true;
    if (regexMethods.has(name) && args.some((argument) => isTainted(argument, context))) return true;
    if (iterationMethods.has(name) && args.some((argument) => isFunctionLike(argument) && returnsSource(argument, context))) return true;
  }
  return taintPreservingCalls.has(name) && args.some((argument) => isTainted(argument, context));
}

function objectLiteralProperty(node, checker) {
  if (!ts.isPropertyAccessExpression(node) || !ts.isIdentifier(node.expression)) return null;
  const declaration = symbolOf(checker, node.expression)?.valueDeclaration;
  if (declaration === undefined || !ts.isVariableDeclaration(declaration) || !declaration.initializer
    || !ts.isObjectLiteralExpression(declaration.initializer)) return null;
  const property = declaration.initializer.properties.find((candidate) => candidate.name && ts.isIdentifier(candidate.name) && candidate.name.text === node.name.text);
  if (property === undefined) return null;
  if (ts.isPropertyAssignment(property)) return property.initializer;
  return ts.isShorthandPropertyAssignment(property) ? property.name : null;
}

function isTainted(node, context) {
  if (ts.isIdentifier(node)) return context.sources.has(symbolOf(context.checker, node));
  const property = objectLiteralProperty(node, context.checker);
  if (property !== null) return isTainted(property, context);
  if (passThroughExpressions.some((guard) => guard(node))) return isTainted(node.expression, context);
  if (ts.isPrefixUnaryExpression(node)) return isTainted(node.operand, context);
  if (ts.isTemplateExpression(node)) return node.templateSpans.some((span) => isTainted(span.expression, context));
  if (ts.isBinaryExpression(node)) return isTainted(node.left, context) || isTainted(node.right, context);
  if (ts.isConditionalExpression(node)) return isTainted(node.whenTrue, context) || isTainted(node.whenFalse, context);
  if (ts.isArrayLiteralExpression(node)) return node.elements.some((element) => isTainted(element, context));
  if (ts.isObjectLiteralExpression(node)) {
    return node.properties.some((property) => (ts.isPropertyAssignment(property) && isTainted(property.initializer, context))
      || (ts.isShorthandPropertyAssignment(property) && isTainted(property.name, context)));
  }
  if (ts.isNewExpression(node)) {
    return taintPreservingConstructors.has(calleeName(node.expression)) && (node.arguments ?? []).some((argument) => isTainted(argument, context));
  }
  return ts.isCallExpression(node) && isTaintedCall(node, context);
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
  if (elements === null) return [{ name, initializer, carriesPath: true }];
  return name.elements.flatMap((element, index) => (
    ts.isOmittedExpression(element) || element.dotDotDotToken || index >= elements.length
      ? []
      : [{ name: element.name, initializer: elements[index], carriesPath: true }]
  ));
}

function declaredFunction(identifier, checker) {
  const declaration = symbolOf(checker, identifier)?.valueDeclaration;
  if (declaration === undefined) return null;
  if (ts.isFunctionDeclaration(declaration)) return declaration;
  return ts.isVariableDeclaration(declaration) && declaration.initializer && isFunctionLike(declaration.initializer) ? declaration.initializer : null;
}

function isAssignment(node) {
  return ts.isBinaryExpression(node) && ts.isIdentifier(node.left)
    && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment;
}

function bindingsOf(node, checker) {
  if (ts.isVariableDeclaration(node) && node.initializer) return pairedBindings(node.name, node.initializer);
  if (isAssignment(node)) return [{ name: node.left, initializer: node.right, carriesPath: true }];
  if (ts.isForOfStatement(node) && ts.isVariableDeclarationList(node.initializer)) {
    const rows = ts.isArrayLiteralExpression(node.expression) && node.expression.elements.every(ts.isArrayLiteralExpression)
      ? node.expression.elements
      : null;
    return node.initializer.declarations.flatMap((declaration) => (
      rows !== null && ts.isArrayBindingPattern(declaration.name)
        ? rows.flatMap((row) => pairedBindings(declaration.name, row))
        : [{ name: declaration.name, initializer: node.expression, carriesPath: true }]
    ));
  }
  if (!ts.isCallExpression(node)) return [];
  if (ts.isPropertyAccessExpression(node.expression) && iterationMethods.has(node.expression.name.text)) {
    return node.arguments.filter(isFunctionLike).flatMap((argument) => argument.parameters.map((parameter) => (
      { name: parameter.name, initializer: node.expression.expression, carriesPath: true }
    )));
  }
  const fn = ts.isIdentifier(node.expression) ? declaredFunction(node.expression, checker) : null;
  if (fn === null) return [];
  return fn.parameters.flatMap((parameter, index) => (
    index < node.arguments.length ? [{ name: parameter.name, initializer: node.arguments[index], carriesPath: false }] : []
  ));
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

function addPathHints(context, identifiers, hint) {
  let grew = false;
  if (hint === "") return grew;
  for (const identifier of identifiers) {
    const symbol = context.checker.getSymbolAtLocation(identifier);
    if (symbol !== undefined && !context.pathHints.has(symbol)) {
      context.pathHints.set(symbol, hint);
      grew = true;
    }
  }
  return grew;
}

function propagatePathHints(context) {
  let grew = false;
  walk(context.sourceFile, (node) => {
    for (const { name, initializer, carriesPath } of bindingsOf(node, context.checker)) {
      if (carriesPath) grew = addPathHints(context, bindingIdentifiers(name), pathHint(initializer, context)) || grew;
    }
  });
  return grew;
}

function functionNameIdentifier(node) {
  if (ts.isFunctionDeclaration(node) && node.name) return node.name;
  if ((ts.isArrowFunction(node) || ts.isFunctionExpression(node))
    && ts.isVariableDeclaration(node.parent) && ts.isIdentifier(node.parent.name)) return node.parent.name;
  return null;
}

function propagateTaint(context) {
  const { checker } = context;
  let grew = false;
  walk(context.sourceFile, (node) => {
    for (const { name, initializer } of bindingsOf(node, checker)) {
      if (isTainted(initializer, context)) grew = addSymbols(context.sources, bindingIdentifiers(name), checker) || grew;
    }
    const name = functionNameIdentifier(node);
    if (name !== null && returnsSource(node, context)) grew = addSymbols(context.readers, [name], checker) || grew;
  });
  return grew;
}

function addImports(context, resolveExportedReaders) {
  for (const statement of context.sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    const specifier = statement.moduleSpecifier.text;
    const clause = statement.importClause;
    if (!clause) continue;
    const named = clause.namedBindings && ts.isNamedImports(clause.namedBindings) ? clause.namedBindings.elements : [];
    const namespace = clause.namedBindings && ts.isNamespaceImport(clause.namedBindings) ? clause.namedBindings.name : null;
    if (assertModules.has(specifier)) {
      for (const identifier of [clause.name, namespace].filter(Boolean)) context.assertNames.set(symbolOf(context.checker, identifier), null);
      for (const element of named) context.assertNames.set(symbolOf(context.checker, element.name), (element.propertyName ?? element.name).text);
      continue;
    }
    const exported = resolveExportedReaders(specifier);
    if (exported.size === 0) continue;
    addSymbols(context.readers, named.filter((element) => exported.has((element.propertyName ?? element.name).text)).map((element) => element.name), context.checker);
    if (namespace !== null) context.namespaceReaders.set(symbolOf(context.checker, namespace), exported);
  }
}

function requiredAssertModule(initializer) {
  return ts.isCallExpression(initializer) && /^require$|Require$/u.test(calleeName(initializer.expression) ?? "")
    && initializer.arguments.length === 1 && ts.isStringLiteral(initializer.arguments[0]) && assertModules.has(initializer.arguments[0].text);
}

function addRequiredAsserts(context) {
  walk(context.sourceFile, (node) => {
    if (!ts.isVariableDeclaration(node) || !node.initializer || !requiredAssertModule(node.initializer)) return;
    if (ts.isIdentifier(node.name)) {
      context.assertNames.set(symbolOf(context.checker, node.name), null);
      return;
    }
    if (!ts.isObjectBindingPattern(node.name)) return;
    for (const element of node.name.elements) {
      if (!ts.isIdentifier(element.name)) continue;
      const imported = element.propertyName && ts.isIdentifier(element.propertyName) ? element.propertyName.text : element.name.text;
      context.assertNames.set(symbolOf(context.checker, element.name), imported === "strict" || imported === "default" ? null : imported);
    }
  });
}

function singleFileChecker(sourceFile) {
  const fileName = sourceFile.fileName;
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
  return ts.createProgram({ rootNames: [fileName], options: { allowJs: true, noLib: true, noResolve: true, types: [] }, host }).getTypeChecker();
}

function analyze(text, fileName, resolveExportedReaders) {
  const scriptKind = typeScriptFilePattern.test(fileName) ? ts.ScriptKind.TS : ts.ScriptKind.JS;
  const sourceFile = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, scriptKind);
  const context = {
    sourceFile,
    checker: singleFileChecker(sourceFile),
    pathHints: new Map(),
    sources: new Set(),
    readers: new Set(),
    namespaceReaders: new Map(),
    assertNames: new Map(),
  };
  addImports(context, resolveExportedReaders);
  addRequiredAsserts(context);
  while (propagatePathHints(context));
  while (propagateTaint(context));
  return context;
}

function assertionMethod(callee, context) {
  if (ts.isIdentifier(callee)) {
    const symbol = symbolOf(context.checker, callee);
    if (!context.assertNames.has(symbol)) return null;
    return context.assertNames.get(symbol) ?? "ok";
  }
  if (!ts.isPropertyAccessExpression(callee)) return null;
  const receiver = callee.expression;
  const isAssertReceiver = ts.isIdentifier(receiver)
    ? context.assertNames.has(symbolOf(context.checker, receiver))
    : ts.isPropertyAccessExpression(receiver) && receiver.name.text === "assert";
  return isAssertReceiver ? callee.name.text : null;
}

function inspectsSourceText(node, context) {
  if (!ts.isCallExpression(node) || node.arguments.length === 0) return false;
  const method = assertionMethod(node.expression, context);
  if (method === null) return false;
  if (textAssertions.has(method)) return isTainted(node.arguments[0], context);
  const comparedArguments = node.arguments.slice(0, 2);
  return comparedArguments.some((argument) => isTainted(argument, context));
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
  const moduleSymbol = context.checker.getSymbolAtLocation(context.sourceFile);
  if (moduleSymbol === undefined) return new Set();
  const readerDeclarations = new Set([...context.readers].flatMap((symbol) => symbol.declarations ?? []));
  const names = new Set();
  for (const exported of context.checker.getExportsOfModule(moduleSymbol)) {
    const target = exported.flags & ts.SymbolFlags.Alias ? context.checker.getAliasedSymbol(exported) : exported;
    if ((target.declarations ?? []).some((declaration) => readerDeclarations.has(declaration))) names.add(exported.name);
  }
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

async function collectSourceAssertions() {
  const files = (await Promise.all(testRoots.map((root) => testFiles(root)))).flat().sort();
  const texts = new Map(await Promise.all(files.map(async (file) => [file, await readFile(path.join(repositoryRoot, file), "utf8")])));
  const exportedReadersByFile = new Map();
  const resolving = new Set();
  const exportedReadersOf = (file) => {
    if (resolving.has(file) || !texts.has(file)) return new Set();
    if (!exportedReadersByFile.has(file)) {
      resolving.add(file);
      exportedReadersByFile.set(file, exportedReaders(texts.get(file), { fileName: file, resolveExportedReaders: resolverFor(file) }));
      resolving.delete(file);
    }
    return exportedReadersByFile.get(file);
  };
  const resolverFor = (file) => (specifier) => (
    specifier.startsWith(".") ? exportedReadersOf(path.posix.join(path.posix.dirname(file), specifier)) : new Set()
  );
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

async function readAllowlistValue() {
  return JSON.parse(await readFile(path.join(repositoryRoot, allowlistPath), "utf8"));
}

export async function checkRepository() {
  const [found, value] = await Promise.all([collectSourceAssertions(), readAllowlistValue()]);
  const { limits, problems: shapeProblems } = parseAllowlist(value);
  const { problems, lowerable } = compareCounts({ found, limits });
  return { found, limits, problems: [...shapeProblems, ...problems], lowerable };
}

async function main(argv) {
  const { found, limits, problems, lowerable } = await checkRepository();
  for (const problem of problems) console.error(problem);
  if (problems.length > 0) return 1;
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
