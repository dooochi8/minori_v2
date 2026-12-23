#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { CliInputError, requireInputSync } from "./cli-input.mjs";
import { manifestFile, manifestProblems, readerModule } from "./cli-inputs-manifest.mjs";
import { calleeName, isFunctionLike, walk, withoutTransparentWrappers } from "./typescript-ast.mjs";

export const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const USAGE_EXIT = 2;
const READ_CALLS = new Set([
  "access", "accessSync", "createReadStream", "lstat", "lstatSync", "open", "openSync", "opendir", "opendirSync",
  "readFile", "readFileSync", "readdir", "readdirSync", "readlink", "readlinkSync", "realpath", "realpathSync", "stat", "statSync",
  "readInput", "readInputSync", "requireInput", "requireInputSync", "optionalInput", "optionalInputSync",
]);
const EXISTS_CALLS = new Set(["existsSync", "exists"]);
const FS_MODULES = new Set(["fs", "fs/promises", "node:fs", "node:fs/promises"]);
const PROCESS_MODULES = new Set(["process", "node:process"]);
const UTIL_MODULES = new Set(["util", "node:util"]);
const MISSING_CODES = new Set(["ENOENT", "ENOTDIR"]);
const EMPTY_STRINGS = new Set(["", "null", "[]", "{}"]);
const EMPTY_CONSTRUCTORS = new Set(["Map", "Set", "Array", "Object"]);

const sourceOf = (fileName, sourceText) => ts.createSourceFile(fileName, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
const lineOf = (source, node) => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
const isString = (node) => ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node);

function importedNames(source, modules, wanted) {
  const names = new Map();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier) || !modules.has(statement.moduleSpecifier.text)) continue;
    const bindings = statement.importClause?.namedBindings;
    if (bindings === undefined || !ts.isNamedImports(bindings)) continue;
    for (const element of bindings.elements) {
      const original = (element.propertyName ?? element.name).text;
      if (wanted.has(original)) names.set(element.name.text, original);
    }
  }
  return names;
}

function calledName(node) {
  return ts.isCallExpression(node) ? calleeName(withoutTransparentWrappers(node.expression)) : null;
}

function callsAny(node, names) {
  let reads = false;
  walk(node, (child) => {
    if (names.has(calledName(child))) reads = true;
  });
  return reads;
}

function functionBodies(source) {
  const functions = new Map();
  walk(source, (node) => {
    if (ts.isFunctionDeclaration(node) && node.name && node.body) functions.set(node.name.text, node);
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      const initializer = withoutTransparentWrappers(node.initializer);
      if (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer)) functions.set(node.name.text, initializer);
    }
  });
  return functions;
}

function aliasesOf(source, names) {
  const aliases = [];
  walk(source, (node) => {
    if (!ts.isVariableDeclaration(node) || node.initializer === undefined) return;
    const initializer = withoutTransparentWrappers(node.initializer);
    if (ts.isIdentifier(node.name) && names.has(calleeName(initializer))) aliases.push(node.name.text);
    if (ts.isObjectBindingPattern(node.name)) {
      for (const element of node.name.elements) {
        const original = element.propertyName ?? element.name;
        if (ts.isIdentifier(original) && READ_CALLS.has(original.text) && ts.isIdentifier(element.name)) aliases.push(element.name.text);
      }
    }
  });
  return aliases;
}

function readingNames(source, functions) {
  const names = new Set([...READ_CALLS, ...importedNames(source, FS_MODULES, READ_CALLS).keys()]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const name of aliasesOf(source, names)) {
      if (names.has(name)) continue;
      names.add(name);
      grew = true;
    }
    for (const [name, fn] of functions) {
      if (!names.has(name) && fn.body && callsAny(fn.body, names)) {
        names.add(name);
        grew = true;
      }
    }
  }
  return names;
}

function pendingReads(source, names) {
  const values = new Set();
  walk(source, (node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && names.has(calledName(withoutTransparentWrappers(node.initializer)))) {
      values.add(node.name.text);
    }
  });
  return values;
}

function emptyConstants(source) {
  const names = new Set();
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement) || !(statement.declarationList.flags & ts.NodeFlags.Const)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (ts.isIdentifier(declaration.name) && declaration.initializer && isEmptyValue(declaration.initializer)) names.add(declaration.name.text);
    }
  }
  return names;
}

function isFrozen(node) {
  return ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && ts.isIdentifier(node.expression.expression) &&
    node.expression.expression.text === "Object" && node.expression.name.text === "freeze" && node.arguments.length === 1;
}

function isEmptyCall(node) {
  if (!ts.isNewExpression(node) && !ts.isCallExpression(node)) return false;
  if ((node.arguments ?? []).length > 0) return false;
  const callee = node.expression;
  if (ts.isIdentifier(callee)) return EMPTY_CONSTRUCTORS.has(callee.text);
  return ts.isCallExpression(node) && ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && callee.expression.text === "Array" && callee.name.text === "of";
}

export function isEmptyValue(expression, constants = new Set()) {
  const node = withoutTransparentWrappers(expression);
  if (node === undefined) return true;
  if (ts.isArrayLiteralExpression(node)) return node.elements.length === 0;
  if (ts.isObjectLiteralExpression(node)) return node.properties.length === 0;
  if (isString(node)) return EMPTY_STRINGS.has(node.text);
  if (ts.isNumericLiteral(node)) return Number(node.text) === 0;
  if (ts.isVoidExpression(node)) return true;
  if (ts.isIdentifier(node)) return node.text === "undefined" || constants.has(node.text);
  if (ts.isConditionalExpression(node)) return isEmptyValue(node.whenTrue, constants) || isEmptyValue(node.whenFalse, constants);
  if (isFrozen(node)) return isEmptyValue(node.arguments[0], constants);
  if (isEmptyCall(node)) return true;
  return node.kind === ts.SyntaxKind.NullKeyword || node.kind === ts.SyntaxKind.FalseKeyword;
}

function ownNodes(block, visit) {
  const step = (node, guarded) => {
    visit(node, guarded);
    if (isFunctionLike(node)) return;
    if (ts.isIfStatement(node) && testsMissingCode(node.expression)) {
      step(node.expression, guarded);
      step(node.thenStatement, true);
      if (node.elseStatement) step(node.elseStatement, guarded);
      return;
    }
    if (ts.isConditionalExpression(node) && testsMissingCode(node.condition)) {
      step(node.condition, guarded);
      step(node.whenTrue, true);
      step(node.whenFalse, guarded);
      return;
    }
    ts.forEachChild(node, (child) => step(child, guarded));
  };
  ts.forEachChild(block, (child) => step(child, false));
}

function testsMissingCode(condition) {
  let tests = false;
  walk(condition, (node) => {
    if (isString(node) && MISSING_CODES.has(node.text)) tests = true;
  });
  return tests;
}

function isProcessMember(node, member) {
  const target = withoutTransparentWrappers(node);
  return ts.isPropertyAccessExpression(target) && ts.isIdentifier(target.expression) && target.expression.text === "process" && target.name.text === member;
}

function failsProcess(node) {
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && isProcessMember(node.left, "exitCode")) {
    return !isEmptyValue(node.right);
  }
  return ts.isCallExpression(node) && isProcessMember(node.expression, "exit") && node.arguments.length > 0 && !isEmptyValue(node.arguments[0]);
}

function unguardedEmpty(expression, constants) {
  const node = withoutTransparentWrappers(expression);
  if (node !== undefined && ts.isConditionalExpression(node) && testsMissingCode(node.condition)) return unguardedEmpty(node.whenFalse, constants);
  return isEmptyValue(node, constants);
}

function blockFallback(block, constants) {
  let fallback = null;
  let exits = false;
  let fails = false;
  ownNodes(block, (node, guarded) => {
    if (ts.isThrowStatement(node)) exits = true;
    if (failsProcess(node)) fails = true;
    if (ts.isReturnStatement(node) && !guarded) {
      exits = true;
      if (fallback === null && unguardedEmpty(node.expression, constants)) fallback = node.expression === undefined ? "return;" : node.expression.getText();
    }
    if (!guarded && fallback === null && ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      !isProcessMember(node.left, "exitCode") && isEmptyValue(node.right, constants)) {
      fallback = `${node.left.getText()} = ${node.right.getText()}`;
    }
  });
  if (fails) return null;
  if (fallback !== null) return fallback;
  return exits ? null : "何も返さず続ける";
}

function handlerFallback(handler, functions, constants) {
  const unwrapped = withoutTransparentWrappers(handler);
  const fn = unwrapped !== undefined && ts.isIdentifier(unwrapped) ? functions.get(unwrapped.text) : unwrapped;
  if (fn === undefined || !(ts.isArrowFunction(fn) || ts.isFunctionExpression(fn) || ts.isFunctionDeclaration(fn)) || fn.body === undefined) return null;
  if (!ts.isBlock(fn.body)) return isEmptyValue(fn.body, constants) ? fn.body.getText() : null;
  return blockFallback(fn.body, constants);
}

function checksExistence(node, names) {
  let checks = false;
  walk(node, (child) => {
    if (EXISTS_CALLS.has(calledName(child))) checks = true;
  });
  return checks && !callsAny(node, names);
}

function existenceFallback(node, names, constants) {
  if (ts.isConditionalExpression(node) && checksExistence(node.condition, names)) {
    const empty = [node.whenTrue, node.whenFalse].find((branch) => isEmptyValue(branch, constants));
    return empty === undefined ? null : empty.getText();
  }
  if (!ts.isIfStatement(node) || !checksExistence(node.expression, names)) return null;
  const statements = ts.isBlock(node.thenStatement) ? node.thenStatement.statements : [node.thenStatement];
  const returned = statements.find((statement) => ts.isReturnStatement(statement));
  return returned !== undefined && isEmptyValue(returned.expression, constants) ? (returned.expression?.getText() ?? "return;") : null;
}

export function silentFallbacks(fileName, sourceText) {
  const source = sourceOf(fileName, sourceText);
  const functions = functionBodies(source);
  const names = readingNames(source, functions);
  const pending = pendingReads(source, names);
  const constants = emptyConstants(source);
  const readsInput = (node) => callsAny(node, names) || (ts.isIdentifier(node) && pending.has(node.text));
  const findings = [];
  const report = (node, fallback, how) => findings.push({ file: fileName, line: lineOf(source, node), fallback, how });
  walk(source, (node) => {
    if (ts.isTryStatement(node) && node.catchClause && readsInput(node.tryBlock)) {
      const fallback = blockFallback(node.catchClause.block, constants);
      if (fallback !== null) report(node.catchClause, fallback, "catch");
    }
    const existence = existenceFallback(node, names, constants);
    if (existence !== null) report(node, existence, "exists");
    if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return;
    const method = node.expression.name.text;
    const handler = method === "catch" ? node.arguments[0] : method === "then" ? node.arguments[1] : undefined;
    if (handler === undefined || !readsInput(withoutTransparentWrappers(node.expression.expression))) return;
    const fallback = handlerFallback(handler, functions, constants);
    if (fallback !== null) report(node.expression.name, fallback, "catch");
  });
  return findings;
}

export function explainSilentFallback(finding) {
  const what = finding.how === "exists"
    ? `existsSync の結果だけで ${finding.fallback} を返している。存在の確認では「ない」と「読めない」を分けられず、権限のないパスも「ない」になる。`
    : `読み取りの失敗を ${finding.fallback} に置き換えている。「読めなかった」が「ない」と同じ扱いになり、打ち間違えたパスや壊れた入力でも成功に見える。`;
  return `${finding.file}:${finding.line} ${what}${readerModule} の readInput（found・missing・unreadable）か requireInput・optionalInput で読み、missing と unreadable をそれぞれ扱う`;
}

function parseArgsReadsArgv(node, parseArgsNames) {
  if (!parseArgsNames.has(calledName(node))) return false;
  const [config] = node.arguments;
  if (config === undefined) return true;
  const options = withoutTransparentWrappers(config);
  return ts.isObjectLiteralExpression(options) && !options.properties.some((property) => property.name && ts.isIdentifier(property.name) && property.name.text === "args");
}

export function isCli(sourceText, fileName = "cli.mjs") {
  if (sourceText.startsWith("#!")) return true;
  const source = sourceOf(fileName, sourceText);
  if (importedNames(source, PROCESS_MODULES, new Set(["argv"])).size > 0) return true;
  const parseArgsNames = new Set(importedNames(source, UTIL_MODULES, new Set(["parseArgs"])).keys());
  let cli = false;
  walk(source, (node) => {
    if (isProcessMember(node, "argv")) cli = true;
    if (ts.isElementAccessExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "process" && isString(node.argumentExpression) && node.argumentExpression.text === "argv") cli = true;
    if (ts.isVariableDeclaration(node) && ts.isObjectBindingPattern(node.name) && node.initializer && ts.isIdentifier(node.initializer) && node.initializer.text === "process" &&
      node.name.elements.some((element) => (element.propertyName ?? element.name).getText() === "argv")) cli = true;
    if (parseArgsReadsArgv(node, parseArgsNames)) cli = true;
  });
  return cli;
}

const PYTHON_CLI = /\bsys\.argv\b|\bimport argparse\b|\bfrom argparse\b/u;
export const isPythonCli = (sourceText) => PYTHON_CLI.test(sourceText);

export function localImports(fileName, sourceText) {
  const imports = [];
  walk(sourceOf(fileName, sourceText), (node) => {
    const specifier = ts.isImportDeclaration(node) || ts.isExportDeclaration(node)
      ? node.moduleSpecifier
      : ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword ? node.arguments[0] : undefined;
    if (specifier !== undefined && ts.isStringLiteral(specifier) && specifier.text.startsWith(".")) {
      imports.push(path.posix.normalize(path.posix.join(path.posix.dirname(fileName), specifier.text)));
    }
  });
  return imports;
}

function trackedScripts(root) {
  return execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", "scripts"], { cwd: root, encoding: "utf8" })
    .split("\0")
    .filter((file) => file.endsWith(".mjs") || file.endsWith(".py"));
}

export function check(root = repositoryRoot) {
  const files = trackedScripts(root);
  const sources = new Map(files.map((file) => [file, readFileSync(path.join(root, file), "utf8")]));
  const scripts = files.filter((file) => file.endsWith(".mjs"));
  const clis = [...scripts.filter((file) => isCli(sources.get(file), file)), ...files.filter((file) => file.endsWith(".py") && isPythonCli(sources.get(file)))].toSorted();
  let manifest;
  try {
    manifest = requireInputSync(manifestFile, path.join(root, manifestFile), { kind: "json" });
  } catch (error) {
    if (!(error instanceof CliInputError)) throw error;
    return { clis, manifest: {}, problems: [error.message] };
  }
  const exempt = new Set(Object.entries(manifest).filter(([, entry]) => Object.hasOwn(entry ?? {}, "exempt")).map(([file]) => file));
  const fallbacks = scripts.filter((file) => file !== readerModule && !exempt.has(file)).flatMap((file) => silentFallbacks(file, sources.get(file)));
  const program = {
    clis,
    sourceOf: (file) => sources.get(file),
    importsOf: (file) => (sources.has(file) ? localImports(file, sources.get(file)) : []),
  };
  return { clis, manifest, problems: [...manifestProblems(manifest, program), ...fallbacks.map(explainSilentFallback)] };
}

export function summary({ clis, manifest }) {
  const entries = Object.values(manifest);
  const inputs = entries.reduce((sum, entry) => sum + (entry.inputs?.length ?? 0), 0);
  const count = (kind) => entries.filter((entry) => Object.hasOwn(entry, kind)).length;
  return `silent-none-fallback: CLI ${clis.length} 本（入力 ${inputs} 個・試験 ${inputs * 2} 件を持つ ${count("inputs")} 本、パスを取らない ${count("none")} 本、対象外 ${count("exempt")} 本）。読み取りの失敗を空の値に置き換える箇所はない。`;
}

export function run({ argv = [], root = repositoryRoot, log = console.log, error = console.error } = {}) {
  if (argv.length > 0) {
    error(`✖ silent-none-fallback は引数を取らない: ${argv.join(" ")}。harness-check の --prune などは \`node scripts/harness-check.mjs ${argv.join(" ")}\` で直接実行する（\`pnpm check:harness\` に付けた引数は最後のこの検査に渡る）`);
    return USAGE_EXIT;
  }
  const result = check(root);
  for (const problem of result.problems) error(`✖ ${problem}`);
  if (result.problems.length > 0) return 1;
  log(summary(result));
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = run({ argv: process.argv.slice(2) });
}
