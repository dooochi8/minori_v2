#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { CliInputError, requireInput } from "./cli-input.mjs";
import { manifestFile, manifestProblems, readerModule } from "./cli-inputs-manifest.mjs";
import { isFunctionLike, isMemberOf, moduleBindings, singleFileChecker, walk, withoutTransparentWrappers } from "./typescript-ast.mjs";

export const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const USAGE_EXIT = 2;
const READ_CALLS = new Set([
  "access", "accessSync", "createReadStream", "lstat", "lstatSync", "open", "openSync", "opendir", "opendirSync",
  "readFile", "readFileSync", "readdir", "readdirSync", "readlink", "readlinkSync", "realpath", "realpathSync", "stat", "statSync",
  "readInput", "requireInput", "optionalInput",
]);
const EXISTS_CALLS = new Set(["existsSync", "exists"]);
const FS_MODULES = new Set(["fs", "fs/promises", "node:fs", "node:fs/promises"]);
const PROCESS_MODULES = new Set(["process", "node:process"]);
const UTIL_MODULES = new Set(["util", "node:util"]);
const MISSING_CODES = new Set(["ENOENT", "ENOTDIR"]);
const EMPTY_STRINGS = new Set(["", "null", "[]", "{}"]);
const EMPTY_CONSTRUCTORS = new Set(["Map", "Set", "Array", "Object", "String", "Number", "Boolean"]);
const MUTATING_METHODS = new Set(["push", "unshift", "splice", "set", "add", "fill", "assign"]);

const sourceOf = (fileName, sourceText) => ts.createSourceFile(fileName, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
const lineOf = (source, node) => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
const isString = (node) => ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node);
const unwrap = (node) => {
  let current = withoutTransparentWrappers(node);
  while (current !== undefined && ts.isAwaitExpression(current)) current = withoutTransparentWrappers(current.expression);
  return current;
};

function nameOf(expression) {
  const node = unwrap(expression);
  if (node === undefined) return null;
  if (ts.isIdentifier(node)) return node.text;
  if (ts.isPropertyAccessExpression(node)) return node.name.text;
  if (ts.isElementAccessExpression(node) && isString(node.argumentExpression)) return node.argumentExpression.text;
  return null;
}

function calledName(node) {
  if (!ts.isCallExpression(node)) return null;
  const callee = unwrap(node.expression);
  if (ts.isPropertyAccessExpression(callee) && (callee.name.text === "call" || callee.name.text === "apply")) return nameOf(callee.expression);
  return nameOf(callee);
}

function callsAny(node, names, values = null) {
  let reads = false;
  walk(node, (child) => {
    if (names.has(calledName(child)) || (values !== null && ts.isIdentifier(child) && values.has(child))) reads = true;
  });
  return reads;
}

function functionBodies(source) {
  const functions = new Map();
  walk(source, (node) => {
    if (ts.isFunctionDeclaration(node) && node.name && node.body) functions.set(node.name.text, node);
    if (!ts.isVariableDeclaration(node) || !ts.isIdentifier(node.name) || node.initializer === undefined) return;
    const initializer = unwrap(node.initializer);
    if (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer)) functions.set(node.name.text, initializer);
    if (!ts.isObjectLiteralExpression(initializer)) return;
    for (const property of initializer.properties) {
      if (!property.name || !ts.isIdentifier(property.name)) continue;
      const value = ts.isMethodDeclaration(property) ? property : ts.isPropertyAssignment(property) ? unwrap(property.initializer) : undefined;
      if (value !== undefined && (ts.isMethodDeclaration(value) || ts.isArrowFunction(value) || ts.isFunctionExpression(value))) functions.set(`${node.name.text}.${property.name.text}`, value);
    }
  });
  return functions;
}

function aliasesOf(source, names, originals) {
  const aliases = [];
  walk(source, (node) => {
    if (!ts.isVariableDeclaration(node) || node.initializer === undefined) return;
    const initializer = unwrap(node.initializer);
    const isReference = ts.isIdentifier(initializer) || ts.isPropertyAccessExpression(initializer) || ts.isElementAccessExpression(initializer);
    if (ts.isIdentifier(node.name) && isReference && names.has(nameOf(initializer))) aliases.push(node.name.text);
    if (!ts.isObjectBindingPattern(node.name)) return;
    for (const element of node.name.elements) {
      const original = element.propertyName ?? element.name;
      if (ts.isIdentifier(original) && originals.has(original.text) && ts.isIdentifier(element.name)) aliases.push(element.name.text);
    }
  });
  return aliases;
}

function closedNames(source, originals, functions) {
  const names = new Set([...originals, ...moduleBindings(source, FS_MODULES, originals).named.keys()]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const name of aliasesOf(source, names, originals)) {
      if (names.has(name)) continue;
      names.add(name);
      grew = true;
    }
    for (const [name, fn] of functions ?? []) {
      if (!names.has(name) && fn.body && callsAny(fn.body, names)) {
        names.add(name);
        grew = true;
      }
    }
  }
  return names;
}

function readValues(source, names) {
  const checker = singleFileChecker(source);
  const symbols = new Set();
  walk(source, (node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && names.has(calledName(unwrap(node.initializer)))) symbols.add(checker.getSymbolAtLocation(node.name));
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(node.left) && names.has(calledName(unwrap(node.right)))) {
      symbols.add(checker.getSymbolAtLocation(node.left));
    }
  });
  symbols.delete(undefined);
  return { has: (identifier) => symbols.has(checker.getSymbolAtLocation(identifier)) };
}

function mutatedNames(source) {
  const names = new Set();
  walk(source, (node) => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && ts.isIdentifier(node.expression.expression) && MUTATING_METHODS.has(node.expression.name.text)) {
      names.add(node.expression.expression.text);
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && (ts.isPropertyAccessExpression(node.left) || ts.isElementAccessExpression(node.left)) &&
      ts.isIdentifier(node.left.expression)) names.add(node.left.expression.text);
  });
  return names;
}

function emptyConstants(source) {
  const mutated = mutatedNames(source);
  const names = new Set();
  walk(source, (node) => {
    if (!ts.isVariableDeclaration(node) || !ts.isIdentifier(node.name) || node.initializer === undefined) return;
    if (!(node.parent.flags & ts.NodeFlags.Const) || mutated.has(node.name.text)) return;
    if (isEmptyValue(node.initializer)) names.add(node.name.text);
  });
  return names;
}

function isStaticCall(node, owner, method) {
  return ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && ts.isIdentifier(node.expression.expression) &&
    node.expression.expression.text === owner && node.expression.name.text === method;
}

function isEmptyCall(node, constants) {
  if (!ts.isNewExpression(node) && !ts.isCallExpression(node)) return false;
  const args = node.arguments ?? [];
  if (ts.isIdentifier(node.expression) && EMPTY_CONSTRUCTORS.has(node.expression.text)) {
    return args.length === 0 || (node.expression.text === "Array" && args.length === 1 && ts.isNumericLiteral(args[0]) && Number(args[0].text) === 0);
  }
  if (isStaticCall(node, "Array", "of")) return args.length === 0;
  if (isStaticCall(node, "Object", "freeze") || isStaticCall(node, "Promise", "resolve") || isStaticCall(node, "Array", "from")) {
    return args.length === 0 || isEmptyValue(args[0], constants);
  }
  return false;
}

export function isEmptyValue(expression, constants = new Set()) {
  const node = unwrap(expression);
  if (node === undefined) return true;
  if (ts.isArrayLiteralExpression(node)) return node.elements.length === 0;
  if (ts.isObjectLiteralExpression(node)) return node.properties.every((property) => ts.isPropertyAssignment(property) && isEmptyValue(property.initializer, constants));
  if (isString(node)) return EMPTY_STRINGS.has(node.text);
  if (ts.isNumericLiteral(node)) return Number(node.text) === 0;
  if (ts.isVoidExpression(node)) return true;
  if (ts.isIdentifier(node)) return node.text === "undefined" || constants.has(node.text);
  if (ts.isConditionalExpression(node)) return isEmptyValue(node.whenTrue, constants) || isEmptyValue(node.whenFalse, constants);
  if (ts.isBinaryExpression(node)) {
    const operator = node.operatorToken.kind;
    if (operator === ts.SyntaxKind.CommaToken) return isEmptyValue(node.right, constants);
    if ([ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.AmpersandAmpersandToken].includes(operator)) return isEmptyValue(node.right, constants);
  }
  if (isEmptyCall(node, constants)) return true;
  return node.kind === ts.SyntaxKind.NullKeyword || node.kind === ts.SyntaxKind.FalseKeyword;
}

function isMissingGuard(condition) {
  const node = unwrap(condition);
  if (node === undefined || !ts.isBinaryExpression(node)) return false;
  const operator = node.operatorToken.kind;
  if (operator === ts.SyntaxKind.BarBarToken) return isMissingGuard(node.left) && isMissingGuard(node.right);
  if (operator !== ts.SyntaxKind.EqualsEqualsEqualsToken && operator !== ts.SyntaxKind.EqualsEqualsToken) return false;
  const [code, literal] = isString(unwrap(node.right)) ? [unwrap(node.left), unwrap(node.right)] : [unwrap(node.right), unwrap(node.left)];
  return isString(literal) && MISSING_CODES.has(literal.text) && code !== undefined && ts.isPropertyAccessExpression(code) && code.name.text === "code";
}

function ownNodes(block, visit) {
  const step = (node, guarded) => {
    visit(node, guarded);
    if (isFunctionLike(node)) return;
    if (ts.isIfStatement(node) && isMissingGuard(node.expression)) {
      step(node.expression, guarded);
      step(node.thenStatement, true);
      if (node.elseStatement) step(node.elseStatement, guarded);
      return;
    }
    ts.forEachChild(node, (child) => step(child, guarded));
  };
  ts.forEachChild(block, (child) => step(child, false));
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
  const node = unwrap(expression);
  if (node !== undefined && ts.isConditionalExpression(node) && isMissingGuard(node.condition)) return unguardedEmpty(node.whenFalse, constants);
  return isEmptyValue(node, constants);
}

function mentions(node, name) {
  let found = false;
  walk(node, (child) => {
    if (ts.isIdentifier(child) && child.text === name) found = true;
  });
  return found;
}

function isConsoleCall(node) {
  const callee = unwrap(node.expression);
  return ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && callee.expression.text === "console";
}

function handsOffError(node, errorName) {
  if (errorName === null) return false;
  if (ts.isCallExpression(node)) return !isConsoleCall(node) && node.arguments.some((argument) => mentions(argument, errorName));
  return ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && mentions(node.right, errorName);
}

function blockFallback(block, constants, errorName = null) {
  let returned = null;
  let assigned = null;
  let exits = false;
  let fails = false;
  ownNodes(block, (node, guarded) => {
    if (ts.isThrowStatement(node) || handsOffError(node, errorName)) exits = true;
    if (failsProcess(node)) fails = true;
    if (ts.isReturnStatement(node) && !guarded) {
      exits = true;
      if (returned === null && unguardedEmpty(node.expression, constants)) returned = node.expression === undefined ? "return;" : node.expression.getText();
    }
    if (!guarded && assigned === null && ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      !isProcessMember(node.left, "exitCode") && isEmptyValue(node.right, constants)) {
      assigned = `${node.left.getText()} = ${node.right.getText()}`;
    }
  });
  if (fails) return null;
  if (returned !== null) return returned;
  if (exits) return null;
  return assigned ?? "何も返さず続ける";
}

function catchFallback(clause, constants) {
  const binding = clause.variableDeclaration?.name;
  return blockFallback(clause.block, constants, binding !== undefined && ts.isIdentifier(binding) ? binding.text : null);
}

function finallyFallback(block, constants) {
  let fallback = null;
  ownNodes(block, (node) => {
    if (fallback === null && ts.isReturnStatement(node) && isEmptyValue(node.expression, constants)) fallback = node.expression?.getText() ?? "return;";
  });
  return fallback;
}

function handlerFallback(handler, functions, constants) {
  const unwrapped = unwrap(handler);
  const key = unwrapped === undefined ? null : ts.isIdentifier(unwrapped) ? unwrapped.text
    : ts.isPropertyAccessExpression(unwrapped) && ts.isIdentifier(unwrapped.expression) ? `${unwrapped.expression.text}.${unwrapped.name.text}` : null;
  const fn = key === null ? unwrapped : functions.get(key);
  if (fn === undefined || !(isFunctionLike(fn) || ts.isMethodDeclaration(fn)) || fn.body === undefined) return null;
  const [parameter] = fn.parameters;
  if (!ts.isBlock(fn.body)) return isEmptyValue(fn.body, constants) ? fn.body.getText() : null;
  return blockFallback(fn.body, constants, parameter !== undefined && ts.isIdentifier(parameter.name) ? parameter.name.text : null);
}

function existenceCheck(node, exists, reads) {
  let checks = false;
  walk(node, (child) => {
    if (exists.has(calledName(child))) checks = true;
  });
  return checks && !callsAny(node, reads);
}

function statementsOf(statement) {
  return ts.isBlock(statement) ? [...statement.statements] : [statement];
}

function emptyExit(statements, constants) {
  const exit = statements.find((statement) => ts.isReturnStatement(statement) || ts.isContinueStatement(statement));
  if (exit === undefined) return null;
  if (ts.isContinueStatement(exit)) return "continue";
  return isEmptyValue(exit.expression, constants) ? (exit.expression?.getText() ?? "return;") : null;
}

function existenceFallback(node, exists, reads, constants) {
  if (ts.isConditionalExpression(node) && existenceCheck(node.condition, exists, reads)) {
    const empty = [node.whenTrue, node.whenFalse].find((branch) => isEmptyValue(branch, constants));
    return empty === undefined ? null : empty.getText();
  }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && existenceCheck(node.left, exists, reads) && callsAny(node.right, reads)) {
    return `${node.left.getText()} && …（ないとき false）`;
  }
  if (!ts.isIfStatement(node) || !existenceCheck(node.expression, exists, reads)) return null;
  const direct = emptyExit(statementsOf(node.thenStatement), constants);
  if (direct !== null) return direct;
  if (node.elseStatement) return emptyExit(statementsOf(node.elseStatement), constants);
  const siblings = ts.isBlock(node.parent) || ts.isSourceFile(node.parent) ? [...node.parent.statements] : [];
  const after = siblings.slice(siblings.indexOf(node) + 1);
  return after.length > 0 && ts.isReturnStatement(after[0]) && isEmptyValue(after[0].expression, constants) ? (after[0].expression?.getText() ?? "return;") : null;
}

export function silentFallbacks(fileName, sourceText) {
  const source = sourceOf(fileName, sourceText);
  const functions = functionBodies(source);
  const reads = closedNames(source, READ_CALLS, functions);
  const exists = closedNames(source, EXISTS_CALLS);
  const values = readValues(source, reads);
  const constants = emptyConstants(source);
  const readsInput = (node) => callsAny(node, reads, values);
  const findings = [];
  const report = (node, fallback, how) => findings.push({ file: fileName, line: lineOf(source, node), fallback, how });
  walk(source, (node) => {
    if (ts.isTryStatement(node) && readsInput(node.tryBlock)) {
      const fallback = node.catchClause ? catchFallback(node.catchClause, constants) : null;
      if (fallback !== null) report(node.catchClause, fallback, "catch");
      const final = node.finallyBlock ? finallyFallback(node.finallyBlock, constants) : null;
      if (final !== null) report(node.finallyBlock, final, "finally");
    }
    const existence = existenceFallback(node, exists, reads, constants);
    if (existence !== null) report(node, existence, "exists");
    if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return;
    const method = node.expression.name.text;
    const handler = method === "catch" ? node.arguments[0] : method === "then" ? node.arguments[1] : undefined;
    if (handler === undefined || !readsInput(unwrap(node.expression.expression))) return;
    const fallback = handlerFallback(handler, functions, constants);
    if (fallback !== null) report(node.expression.name, fallback, "catch");
  });
  return findings;
}

export function explainSilentFallback(finding) {
  const what = {
    exists: `existsSync の結果だけで ${finding.fallback} にしている。存在の確認では「ない」と「読めない」を分けられず、権限のないパスも「ない」になる。`,
    finally: `読み取りを包む finally で ${finding.fallback} を返し、読み取りの失敗を打ち消している。`,
    catch: `読み取りの失敗を ${finding.fallback} に置き換えている。「読めなかった」が「ない」と同じ扱いになり、打ち間違えたパスや壊れた入力でも成功に見える。`,
  }[finding.how];
  return `${finding.file}:${finding.line} ${what}${readerModule} の readInput（found・missing・unreadable）か requireInput・optionalInput で読み、missing と unreadable をそれぞれ扱う`;
}

function parseArgsReadsArgv(node, parseArgs) {
  if (!ts.isCallExpression(node)) return false;
  const callee = unwrap(node.expression);
  if (!(ts.isIdentifier(callee) && parseArgs.named.has(callee.text)) && !isMemberOf(callee, parseArgs.namespaces, "parseArgs")) return false;
  const [config] = node.arguments;
  if (config === undefined) return true;
  const options = unwrap(config);
  return ts.isObjectLiteralExpression(options) && !options.properties.some((property) => property.name && ts.isIdentifier(property.name) && property.name.text === "args");
}

function readsArgv(node, processes) {
  const target = unwrap(node);
  if (ts.isPropertyAccessExpression(target) && target.name.text === "argv") {
    const owner = unwrap(target.expression);
    if (ts.isIdentifier(owner) && processes.has(owner.text)) return true;
    if (ts.isPropertyAccessExpression(owner) && owner.name.text === "process" && ts.isIdentifier(owner.expression) && owner.expression.text === "globalThis") return true;
  }
  return ts.isElementAccessExpression(target) && ts.isIdentifier(target.expression) && processes.has(target.expression.text) && isString(target.argumentExpression) && target.argumentExpression.text === "argv";
}

export function isCli(sourceText, fileName = "cli.mjs") {
  if (sourceText.startsWith("#!")) return true;
  const source = sourceOf(fileName, sourceText);
  const processModule = moduleBindings(source, PROCESS_MODULES, new Set(["argv"]));
  if (processModule.named.size > 0) return true;
  const processes = new Set(["process", ...processModule.namespaces]);
  const parseArgs = moduleBindings(source, UTIL_MODULES, new Set(["parseArgs"]));
  let cli = false;
  walk(source, (node) => {
    if (readsArgv(node, processes) || parseArgsReadsArgv(node, parseArgs)) cli = true;
    if (ts.isVariableDeclaration(node) && ts.isObjectBindingPattern(node.name) && node.initializer && ts.isIdentifier(unwrap(node.initializer)) && processes.has(unwrap(node.initializer).text) &&
      node.name.elements.some((element) => (element.propertyName ?? element.name).getText() === "argv")) cli = true;
  });
  return cli;
}

const PYTHON_CLI = /\bsys\.argv\b|^\s*(?:import|from)\s[^\n]*\bargparse\b/mu;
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

const isTable = (value) => typeof value === "object" && value !== null && !Array.isArray(value);

export function check(root = repositoryRoot) {
  const files = trackedScripts(root);
  const sources = new Map(files.map((file) => [file, readFileSync(path.join(root, file), "utf8")]));
  const scripts = files.filter((file) => file.endsWith(".mjs"));
  const clis = [...scripts.filter((file) => isCli(sources.get(file), file)), ...files.filter((file) => file.endsWith(".py") && isPythonCli(sources.get(file)))].toSorted();
  let manifest;
  try {
    manifest = requireInput(manifestFile, path.join(root, manifestFile), { kind: "json" });
  } catch (error) {
    if (!(error instanceof CliInputError)) throw error;
    return { clis, manifest: {}, problems: [error.message] };
  }
  const exempt = new Set(isTable(manifest) ? Object.entries(manifest).filter(([, entry]) => isTable(entry) && Object.hasOwn(entry, "exempt")).map(([file]) => file) : []);
  const fallbacks = scripts.filter((file) => file !== readerModule && !exempt.has(file)).flatMap((file) => silentFallbacks(file, sources.get(file)));
  const program = {
    clis,
    sourceOf: (file) => sources.get(file),
    importsOf: (file) => (sources.has(file) ? localImports(file, sources.get(file)) : []),
  };
  return { clis, manifest: isTable(manifest) ? manifest : {}, problems: [...manifestProblems(manifest, program), ...fallbacks.map(explainSilentFallback)] };
}

export function summary({ clis, manifest }) {
  const entries = Object.values(manifest);
  const inputs = entries.reduce((sum, entry) => sum + (entry.inputs?.length ?? 0), 0);
  const count = (kind) => entries.filter((entry) => Object.hasOwn(entry, kind)).length;
  return `silent-none-fallback: CLI ${clis.length} 本（入力 ${inputs} 個・試験 ${inputs * 2} 件を持つ ${count("inputs")} 本、パスを取らない ${count("none")} 本、対象外 ${count("exempt")} 本）。` +
    "この検査が見る書き方（docs/verification.md）で、読み取りの失敗を空の値に置き換える箇所はない。";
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
