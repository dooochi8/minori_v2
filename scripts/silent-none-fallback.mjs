#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { CliInputError, requireInputSync } from "./cli-input.mjs";
import { calleeName, isFunctionLike, walk, withoutTransparentWrappers } from "./typescript-ast.mjs";

export const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const manifestFile = "scripts/cli-inputs.json";
export const readerModule = "scripts/cli-input.mjs";
export const PLACEHOLDERS = Object.freeze({ missing: "{missing}", unreadable: "{unreadable}", tmp: "{tmp}" });
const CASES = Object.freeze(["missing", "unreadable"]);
const ENTRY_KINDS = Object.freeze(["inputs", "none", "exempt"]);
const INPUT_KEYS = new Set(["argument", "missing", "unreadable", "fixture", "prepare"]);
const READ_CALLS = new Set([
  "access", "accessSync", "createReadStream", "lstat", "lstatSync", "open", "openSync", "opendir", "opendirSync",
  "readFile", "readFileSync", "readdir", "readdirSync", "readlink", "readlinkSync", "realpath", "realpathSync", "stat", "statSync",
]);
const EMPTY_STRINGS = new Set(["", "null", "[]", "{}"]);
const EMPTY_CONSTRUCTORS = new Set(["Map", "Set", "Array", "Object"]);

const sourceOf = (fileName, sourceText) => ts.createSourceFile(fileName, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
const lineOf = (source, node) => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;

function isJsonParse(node) {
  const callee = withoutTransparentWrappers(node);
  return ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && callee.expression.text === "JSON" && callee.name.text === "parse";
}

const FS_MODULES = new Set(["fs", "fs/promises", "node:fs", "node:fs/promises"]);

function importedReadNames(source) {
  const names = new Set(READ_CALLS);
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier) || !FS_MODULES.has(statement.moduleSpecifier.text)) continue;
    const bindings = statement.importClause?.namedBindings;
    if (bindings === undefined || !ts.isNamedImports(bindings)) continue;
    for (const element of bindings.elements) if (READ_CALLS.has((element.propertyName ?? element.name).text)) names.add(element.name.text);
  }
  return names;
}

function callsAny(node, names) {
  let reads = false;
  walk(node, (child) => {
    if (isJsonParse(child)) reads = true;
    if (ts.isCallExpression(child) && names.has(calleeName(withoutTransparentWrappers(child.expression)))) reads = true;
  });
  return reads;
}

function localFunctions(source) {
  const functions = new Map();
  walk(source, (node) => {
    if (ts.isFunctionDeclaration(node) && node.name && node.body) functions.set(node.name.text, node.body);
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      const initializer = withoutTransparentWrappers(node.initializer);
      if (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer)) functions.set(node.name.text, initializer.body);
    }
  });
  return functions;
}

function readingNames(source) {
  const names = importedReadNames(source);
  const functions = localFunctions(source);
  let grew = true;
  while (grew) {
    grew = false;
    for (const [name, body] of functions) {
      if (!names.has(name) && callsAny(body, names)) {
        names.add(name);
        grew = true;
      }
    }
  }
  return names;
}

export function isEmptyValue(expression) {
  const node = withoutTransparentWrappers(expression);
  if (node === undefined) return true;
  if (ts.isArrayLiteralExpression(node)) return node.elements.length === 0;
  if (ts.isObjectLiteralExpression(node)) return node.properties.length === 0;
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return EMPTY_STRINGS.has(node.text);
  if (ts.isVoidExpression(node)) return true;
  if (ts.isIdentifier(node)) return node.text === "undefined";
  if (ts.isNewExpression(node) || ts.isCallExpression(node)) {
    return ts.isIdentifier(node.expression) && EMPTY_CONSTRUCTORS.has(node.expression.text) && (node.arguments ?? []).length === 0;
  }
  return node.kind === ts.SyntaxKind.NullKeyword || node.kind === ts.SyntaxKind.FalseKeyword;
}

function ownStatements(block, visit) {
  const step = (node) => {
    visit(node);
    if (!isFunctionLike(node)) ts.forEachChild(node, step);
  };
  ts.forEachChild(block, step);
}

function isProcessMember(node, member) {
  const target = withoutTransparentWrappers(node);
  return ts.isPropertyAccessExpression(target) && ts.isIdentifier(target.expression) && target.expression.text === "process" && target.name.text === member;
}

function failsProcess(node) {
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && isProcessMember(node.left, "exitCode")) {
    return !(ts.isNumericLiteral(node.right) && node.right.text === "0");
  }
  return ts.isCallExpression(node) && isProcessMember(node.expression, "exit");
}

function blockFallback(block) {
  let fallback = null;
  let exits = false;
  ownStatements(block, (node) => {
    if (ts.isThrowStatement(node) || failsProcess(node)) exits = true;
    if (ts.isReturnStatement(node)) {
      exits = true;
      if (fallback === null && isEmptyValue(node.expression)) fallback = node.expression === undefined ? "return;" : node.expression.getText();
    }
    if (fallback === null && ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && isEmptyValue(node.right)) {
      fallback = `${node.left.getText()} = ${node.right.getText()}`;
    }
  });
  if (fallback !== null) return fallback;
  return exits ? null : "何も返さず続ける";
}

function handlerFallback(handler) {
  const fn = withoutTransparentWrappers(handler);
  if (fn === undefined || !(ts.isArrowFunction(fn) || ts.isFunctionExpression(fn))) return null;
  if (!ts.isBlock(fn.body)) return isEmptyValue(fn.body) ? fn.body.getText() : null;
  return blockFallback(fn.body);
}

export function silentFallbacks(fileName, sourceText) {
  const source = sourceOf(fileName, sourceText);
  const names = readingNames(source);
  const readsInput = (node) => callsAny(node, names);
  const findings = [];
  walk(source, (node) => {
    if (ts.isTryStatement(node) && node.catchClause && readsInput(node.tryBlock)) {
      const fallback = blockFallback(node.catchClause.block);
      if (fallback !== null) findings.push({ file: fileName, line: lineOf(source, node.catchClause), fallback });
    }
    if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return;
    const method = node.expression.name.text;
    const handler = method === "catch" ? node.arguments[0] : method === "then" ? node.arguments[1] : undefined;
    if (handler === undefined || !readsInput(node.expression.expression)) return;
    const fallback = handlerFallback(handler);
    if (fallback !== null) findings.push({ file: fileName, line: lineOf(source, node.expression.name), fallback });
  });
  return findings;
}

export function explainSilentFallback(finding) {
  return `${finding.file}:${finding.line} 読み取りの失敗を ${finding.fallback} に置き換えている。「読めなかった」が「ない」と同じ扱いになり、打ち間違えたパスや壊れた入力でも成功に見える。` +
    `${readerModule} の readInput（found・missing・unreadable）か requireInput で読み、missing と unreadable をそれぞれ扱う`;
}

export function isCli(sourceText, fileName = "cli.mjs") {
  let cli = false;
  walk(sourceOf(fileName, sourceText), (node) => {
    if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "process" && node.name.text === "argv") cli = true;
  });
  return cli;
}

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

export function reaches(start, target, importsOf) {
  const seen = new Set();
  const pending = [start];
  while (pending.length > 0) {
    const file = pending.pop();
    if (file === target) return true;
    if (seen.has(file)) continue;
    seen.add(file);
    pending.push(...importsOf(file));
  }
  return false;
}

const isText = (value) => typeof value === "string" && value.trim() !== "";
const isTextList = (value) => Array.isArray(value) && value.every((item) => typeof item === "string");
const isFileMap = (value) => typeof value === "object" && value !== null && !Array.isArray(value) &&
  Object.keys(value).length > 0 && Object.entries(value).every(([name, content]) => isText(name) && !path.isAbsolute(name) && !name.split("/").includes("..") && typeof content === "string");

function fixtureProblems(where, fixture) {
  if (typeof fixture !== "object" || fixture === null || Array.isArray(fixture)) return [`${where}: fixture に読めない形の入力（name と file か directory）を書く`];
  const problems = [];
  if (!isText(fixture.name) || fixture.name.includes("/")) problems.push(`${where}: fixture.name は / を含まないファイル名にする`);
  const hasFile = Object.hasOwn(fixture, "file");
  const hasDirectory = Object.hasOwn(fixture, "directory");
  if (hasFile === hasDirectory) problems.push(`${where}: fixture は file（中身の文字列）か directory（相対パスと中身の表）のどちらか1つを書く`);
  if (hasFile && typeof fixture.file !== "string") problems.push(`${where}: fixture.file は中身の文字列にする`);
  if (hasDirectory && !isFileMap(fixture.directory)) problems.push(`${where}: fixture.directory は空でない「相対パス: 中身」の表にする`);
  return problems;
}

function inputProblems(file, input, index) {
  const where = `${file} の inputs[${index}]`;
  if (typeof input !== "object" || input === null || Array.isArray(input)) return [`${where}: 入力は argument・missing・unreadable・fixture を持つ表にする`];
  const problems = Object.keys(input).filter((key) => !INPUT_KEYS.has(key)).map((key) => `${where}: 知らない項目 ${key}`);
  if (!isText(input.argument)) problems.push(`${where}: argument に引数の名前を書く`);
  for (const kind of CASES) {
    if (!isTextList(input[kind])) problems.push(`${where}: ${kind} は CLI に渡す引数の配列にする`);
    else if (!input[kind].some((argument) => argument.includes(PLACEHOLDERS[kind]))) problems.push(`${where}: ${kind} の引数に ${PLACEHOLDERS[kind]} を入れる（試験がそこへ${kind === "missing" ? "ないパス" : "読めない形の入力"}を入れる）`);
  }
  problems.push(...fixtureProblems(where, input.fixture));
  if (Object.hasOwn(input, "prepare") && !isFileMap(input.prepare)) problems.push(`${where}: prepare は空でない「{tmp} からの相対パス: 中身」の表にする`);
  return problems;
}

export function manifestProblems(manifest, clis, importsOf) {
  if (typeof manifest !== "object" || manifest === null || Array.isArray(manifest)) return [`${manifestFile} は「CLI のパス: 扱い」の表にする`];
  const problems = [];
  for (const file of clis) {
    if (!Object.hasOwn(manifest, file)) {
      problems.push(`${file} は process.argv を読む CLI だが ${manifestFile} にない。パスや証跡を引数に取るなら inputs に、ないパスと読めない形の入力の2つの試験を書く。取らないなら none に理由を書く`);
    }
  }
  for (const [file, entry] of Object.entries(manifest)) {
    if (!clis.includes(file)) {
      problems.push(`${manifestFile} の ${file} は scripts/ の process.argv を読む CLI ではない（消したか名前を変えたなら台帳も直す）`);
      continue;
    }
    const kinds = typeof entry === "object" && entry !== null ? ENTRY_KINDS.filter((kind) => Object.hasOwn(entry, kind)) : [];
    if (kinds.length !== 1 || Object.keys(entry).length !== 1) {
      problems.push(`${file}: 扱いは inputs（試験の配列）・none（パスを取らない理由）・exempt（対象外の理由）のどれか1つだけを書く`);
      continue;
    }
    const [kind] = kinds;
    if (kind !== "inputs") {
      if (!isText(entry[kind])) problems.push(`${file}: ${kind} に理由を書く`);
      continue;
    }
    if (!Array.isArray(entry.inputs) || entry.inputs.length === 0) {
      problems.push(`${file}: inputs は空でない配列にする。パスを取らないなら none に理由を書く`);
      continue;
    }
    entry.inputs.forEach((input, index) => problems.push(...inputProblems(file, input, index)));
    if (!reaches(file, readerModule, importsOf)) problems.push(`${file}: 入力を ${readerModule} の readInput・requireInput で読んでいない（import をたどって届かない）`);
  }
  return problems;
}

function trackedScripts(root) {
  return execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", "scripts"], { cwd: root, encoding: "utf8" })
    .split("\0")
    .filter((file) => file.endsWith(".mjs"));
}

export function check(root = repositoryRoot) {
  const files = trackedScripts(root);
  const sources = new Map(files.map((file) => [file, readFileSync(path.join(root, file), "utf8")]));
  const importsOf = (file) => (sources.has(file) ? localImports(file, sources.get(file)) : []);
  const clis = files.filter((file) => isCli(sources.get(file), file));
  const fallbacks = files.filter((file) => file !== readerModule).flatMap((file) => silentFallbacks(file, sources.get(file)));
  let manifest;
  try {
    manifest = requireInputSync(manifestFile, path.join(root, manifestFile), { kind: "json" });
  } catch (error) {
    if (!(error instanceof CliInputError)) throw error;
    return { clis, manifest: {}, problems: [error.message, ...fallbacks.map(explainSilentFallback)] };
  }
  return { clis, manifest, problems: [...manifestProblems(manifest, clis, importsOf), ...fallbacks.map(explainSilentFallback)] };
}

export function summary({ clis, manifest }) {
  const entries = Object.values(manifest);
  const cases = entries.reduce((sum, entry) => sum + (entry.inputs?.length ?? 0) * CASES.length, 0);
  const count = (kind) => entries.filter((entry) => Object.hasOwn(entry, kind)).length;
  return `silent-none-fallback: CLI ${clis.length} 本（入力の試験 ${cases} 件を持つ ${count("inputs")} 本、パスを取らない ${count("none")} 本、対象外 ${count("exempt")} 本）。読み取りの失敗を空の値に置き換える catch はない。`;
}

export function run({ root = repositoryRoot, log = console.log, error = console.error } = {}) {
  const result = check(root);
  for (const problem of result.problems) error(`✖ ${problem}`);
  if (result.problems.length > 0) return 1;
  log(summary(result));
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = run();
}
