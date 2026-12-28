#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { isRecord } from "../packages/contracts/src/record.ts";
import { isCli, isPythonCli, localImports } from "./cli-arguments.mjs";
import { CliInputError, optionalInput, requireInput } from "./cli-input.mjs";
import { manifestFile, manifestProblems, readerModule } from "./cli-inputs-manifest.mjs";
import { bindingIdentifiers, isFunctionLike, isTextLiteral, lineOf, memberName, moduleBindings, parseScript, singleFileChecker, walk, withoutTransparentWrappers } from "./typescript-ast.mjs";

export const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const USAGE_EXIT = 2;
const READ_CALLS = new Set([
  "access", "accessSync", "createReadStream", "lstat", "lstatSync", "open", "openSync", "opendir", "opendirSync",
  "readFile", "readFileSync", "readdir", "readdirSync", "readlink", "readlinkSync", "realpath", "realpathSync", "stat", "statSync",
  "readInput", "requireInput", "optionalInput",
]);
const EXISTS_CALLS = new Set(["existsSync", "exists"]);
const OUTCOME_CALLS = new Set(["readInput"]);
const FS_MODULES = new Set(["fs", "fs/promises", "node:fs", "node:fs/promises"]);
const MISSING_CODES = new Set(["ENOENT", "ENOTDIR"]);
const EMPTY_STRINGS = new Set(["", "null", "[]", "{}"]);
const EMPTY_CONSTRUCTORS = new Set(["Map", "Set", "Array", "Object", "String", "Number", "Boolean"]);
const TRANSPARENT_CALLS = new Set(["Object.freeze", "Promise.resolve", "Array.from"]);
const MUTATING_METHODS = new Set(["push", "unshift", "splice", "set", "add", "fill"]);
const RECORDING_METHODS = new Set(["push", "unshift", "add"]);
const PRINTING_CALLEES = /^(?:console\.\w+|process\.std(?:out|err)\.write)$/u;
const LOGICAL = new Set([ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken]);
const EXIT_ASSIGNMENTS = new Set([ts.SyntaxKind.EqualsToken, ts.SyntaxKind.BarBarEqualsToken, ts.SyntaxKind.QuestionQuestionEqualsToken]);
const NO_CONSTANTS = Object.freeze({ has: () => false });
const CONTINUES = "何も返さず続ける";

const operatorOf = (node) => (ts.isBinaryExpression(node) ? node.operatorToken.kind : null);
const isAssignment = (node) => operatorOf(node) === ts.SyntaxKind.EqualsToken;
const isLoop = (node) => ts.isIterationStatement(node, false);
const opposite = (side) => (side === "then" ? "else" : side === "else" ? "then" : null);

function unwrap(node) {
  let current = withoutTransparentWrappers(node);
  while (current !== undefined && ts.isAwaitExpression(current)) current = withoutTransparentWrappers(current.expression);
  return current;
}

function mentions(node, names) {
  let found = false;
  walk(node, (child) => {
    if (ts.isIdentifier(child) && names.has(child.text)) found = true;
  });
  return found;
}

function functionBodies(source) {
  const functions = new Map();
  const add = (key, value) => {
    const fn = unwrap(value);
    if (fn !== undefined && (isFunctionLike(fn) || ts.isMethodDeclaration(fn)) && fn.body) functions.set(key, fn);
  };
  walk(source, (node) => {
    if (ts.isFunctionDeclaration(node) && node.name) add(node.name.text, node);
    if (ts.isMethodDeclaration(node) && ts.isClassLike(node.parent)) add(`this.${node.name.getText()}`, node);
    if (!ts.isVariableDeclaration(node) || !ts.isIdentifier(node.name) || node.initializer === undefined) return;
    add(node.name.text, node.initializer);
    const table = unwrap(node.initializer);
    if (!ts.isObjectLiteralExpression(table)) return;
    for (const property of table.properties) if (property.name) add(`${node.name.text}.${property.name.getText()}`, ts.isPropertyAssignment(property) ? property.initializer : property);
  });
  return functions;
}

function callNames(source) {
  const { named, namespaces } = moduleBindings(source, FS_MODULES, new Set([...READ_CALLS, ...EXISTS_CALLS, "promises"]));
  const functions = functionBodies(source);
  const isFs = (node) => {
    const target = unwrap(node);
    if (ts.isIdentifier(target)) return namespaces.has(target.text) || named.get(target.text) === "promises";
    return memberName(target) === "promises" && isFs(target.expression);
  };
  const keyOf = (expression) => {
    const node = unwrap(expression);
    if (node === undefined) return null;
    if (ts.isIdentifier(node)) return node.text;
    const member = memberName(node);
    if (member === null) return null;
    if (isFs(node.expression)) return member;
    const owner = unwrap(node.expression);
    return ts.isIdentifier(owner) || owner.kind === ts.SyntaxKind.ThisKeyword ? `${owner.getText()}.${member}` : null;
  };
  const calledKey = (node) => {
    if (node === undefined || !ts.isCallExpression(node)) return null;
    const callee = unwrap(node.expression);
    return ["call", "apply"].includes(memberName(callee)) ? keyOf(callee.expression) : keyOf(callee);
  };
  const callsAny = (node, names) => {
    let calls = false;
    walk(node, (child) => {
      if (names.has(calledKey(child))) calls = true;
    });
    return calls;
  };
  const aliasesOf = (names, originals) => {
    const aliases = [];
    walk(source, (node) => {
      if (!ts.isVariableDeclaration(node) || node.initializer === undefined) return;
      if (ts.isIdentifier(node.name) && !ts.isCallExpression(unwrap(node.initializer)) && names.has(keyOf(node.initializer))) aliases.push(node.name.text);
      if (!ts.isObjectBindingPattern(node.name) || !isFs(node.initializer)) return;
      for (const { propertyName, name } of node.name.elements) if (originals.has((propertyName ?? name).text)) aliases.push(name.text);
    });
    return aliases;
  };
  const closed = (originals, followed) => {
    const names = new Set([...originals].filter((name) => !functions.has(name)));
    for (const [name, original] of named) if (originals.has(original)) names.add(name);
    let size = -1;
    while (size !== names.size) {
      size = names.size;
      for (const alias of aliasesOf(names, originals)) names.add(alias);
      for (const [name, fn] of followed) if (callsAny(fn.body, names)) names.add(name);
    }
    return names;
  };
  return { functions, keyOf, calledKey, callsAny, reads: closed(READ_CALLS, functions), exists: closed(EXISTS_CALLS, []), outcomes: closed(OUTCOME_CALLS, []) };
}

function symbolSet(checker, identifiers) {
  const symbols = new Set(identifiers.map((identifier) => checker.getSymbolAtLocation(identifier)));
  symbols.delete(undefined);
  return { has: (identifier) => symbols.has(checker.getSymbolAtLocation(identifier)) };
}

function variablesFrom(source, checker, accepts) {
  const identifiers = [];
  walk(source, (node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && accepts(unwrap(node.initializer))) identifiers.push(node.name);
    if (isAssignment(node) && ts.isIdentifier(node.left) && accepts(unwrap(node.right))) identifiers.push(node.left);
  });
  return symbolSet(checker, identifiers);
}

function emptyConstants(source, checker) {
  const mutated = [];
  const empty = [];
  walk(source, (node) => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && MUTATING_METHODS.has(node.expression.name.text)) mutated.push(node.expression.expression);
    if (ts.isCallExpression(node) && node.expression.getText() === "Object.assign") mutated.push(node.arguments[0]);
    if (isAssignment(node) && (ts.isPropertyAccessExpression(node.left) || ts.isElementAccessExpression(node.left))) mutated.push(node.left.expression);
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && node.parent.flags & ts.NodeFlags.Const && isEmptyValue(node.initializer)) empty.push(node.name);
  });
  const isMutated = symbolSet(checker, mutated.filter((node) => node !== undefined && ts.isIdentifier(node)));
  return symbolSet(checker, empty.filter((identifier) => !isMutated.has(identifier)));
}

function isEmptyCall(node, constants) {
  const args = node.arguments ?? [];
  const callee = node.expression.getText();
  if (EMPTY_CONSTRUCTORS.has(callee)) return args.length === 0 || (callee === "Array" && args.length === 1 && ts.isNumericLiteral(args[0]) && Number(args[0].text) === 0);
  if (callee === "Array.of") return args.length === 0;
  return TRANSPARENT_CALLS.has(callee) && isEmptyValue(args[0], constants);
}

export function isEmptyValue(expression, constants = NO_CONSTANTS) {
  const node = unwrap(expression);
  if (node === undefined) return true;
  if (ts.isArrayLiteralExpression(node)) return node.elements.length === 0;
  if (ts.isObjectLiteralExpression(node)) return node.properties.every((property) => ts.isPropertyAssignment(property) && isEmptyValue(property.initializer, constants));
  if (isTextLiteral(node)) return EMPTY_STRINGS.has(node.text);
  if (ts.isNumericLiteral(node)) return Number(node.text) === 0;
  if (ts.isIdentifier(node)) return node.text === "undefined" || constants.has(node);
  if (ts.isConditionalExpression(node)) return isEmptyValue(node.whenTrue, constants) || isEmptyValue(node.whenFalse, constants);
  if (ts.isNewExpression(node) || ts.isCallExpression(node)) return isEmptyCall(node, constants);
  const operator = operatorOf(node);
  if (operator === ts.SyntaxKind.CommaToken || LOGICAL.has(operator)) return isEmptyValue(node.right, constants);
  return ts.isVoidExpression(node) || node.kind === ts.SyntaxKind.NullKeyword || node.kind === ts.SyntaxKind.FalseKeyword;
}

const isMissingCode = (node) => isTextLiteral(node) && MISSING_CODES.has(node.text);
const isErrorCode = (node) => node !== undefined && memberName(node) === "code";

function missingSide(condition) {
  const node = unwrap(condition);
  if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken) return opposite(missingSide(node.operand));
  if (ts.isCallExpression(node) && memberName(node.expression) === "includes") {
    const codes = unwrap(node.expression.expression);
    return ts.isArrayLiteralExpression(codes) && codes.elements.length > 0 && codes.elements.every(isMissingCode) && isErrorCode(unwrap(node.arguments[0])) ? "then" : null;
  }
  if (!ts.isBinaryExpression(node)) return null;
  const sides = () => [missingSide(node.left), missingSide(node.right)];
  switch (operatorOf(node)) {
    case ts.SyntaxKind.BarBarToken: return sides().includes("else") ? "else" : sides().every((side) => side === "then") ? "then" : null;
    case ts.SyntaxKind.AmpersandAmpersandToken: return sides().includes("then") ? "then" : sides().every((side) => side === "else") ? "else" : null;
    default: break;
  }
  const operands = [unwrap(node.left), unwrap(node.right)];
  if (!operands.some(isMissingCode) || !operands.some(isErrorCode)) return null;
  if ([ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken].includes(operatorOf(node))) return "then";
  return [ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken].includes(operatorOf(node)) ? "else" : null;
}

function unguardedEmpty(expression, constants) {
  const node = unwrap(expression);
  const side = node !== undefined && ts.isConditionalExpression(node) ? missingSide(node.condition) : null;
  if (side === null) return isEmptyValue(node, constants);
  return unguardedEmpty(side === "then" ? node.whenFalse : node.whenTrue, constants);
}

function handlerFlow({ functions, keyOf }, constants) {
  const checking = new Set();
  const isPrinting = (node) => node !== undefined && PRINTING_CALLEES.test(node.getText());

  function alwaysFails(name) {
    const fn = functions.get(name);
    if (fn === undefined || !ts.isBlock(fn.body) || checking.has(name)) return false;
    checking.add(name);
    const trace = { errors: new Set() };
    const open = openAfter(fn.body.statements, trace);
    checking.delete(name);
    return !open && trace.left !== true;
  }

  function reports(expression, errors) {
    const node = unwrap(expression);
    if (node === undefined) return false;
    if (ts.isVoidExpression(node)) return reports(node.expression, errors);
    if (ts.isConditionalExpression(node)) return reports(node.condition, errors) || (reports(node.whenTrue, errors) && reports(node.whenFalse, errors));
    if (LOGICAL.has(operatorOf(node))) return reports(node.left, errors);
    if (operatorOf(node) === ts.SyntaxKind.CommaToken) return reports(node.left, errors) || reports(node.right, errors);
    if (EXIT_ASSIGNMENTS.has(operatorOf(node)) && node.left.getText() === "process.exitCode") return !isEmptyValue(node.right, constants);
    if (isAssignment(node)) return mentions(node.right, errors);
    if (!ts.isCallExpression(node) || isPrinting(node.expression)) return false;
    if (node.expression.getText() === "process.exit") return node.arguments.length > 0 && !isEmptyValue(node.arguments[0], constants);
    if (node.arguments.some((argument) => mentions(argument, errors))) return true;
    return (RECORDING_METHODS.has(memberName(node.expression)) && node.arguments.some((argument) => !isEmptyValue(argument, constants))) || alwaysFails(keyOf(node.expression));
  }

  function returned(expression, trace) {
    const node = unwrap(expression);
    trace.left = true;
    if (node !== undefined && ts.isVoidExpression(node) && reports(node, trace.errors)) return;
    const printed = node !== undefined && ts.isCallExpression(node) && isPrinting(node.expression);
    if (printed || unguardedEmpty(node, constants)) trace.returned ??= expression === undefined ? "return;" : expression.getText();
  }

  function openAfter(statements, trace) {
    return statements.every((statement) => openAfterStatement(statement, trace));
  }

  function openAfterStatement(node, trace) {
    if (ts.isBlock(node)) return openAfter(node.statements, trace);
    if (ts.isThrowStatement(node)) return false;
    if (ts.isReturnStatement(node)) {
      returned(node.expression, trace);
      return false;
    }
    if (ts.isBreakOrContinueStatement(node)) {
      if (trace.nested !== true) Object.assign(trace, { left: true, skipped: ts.isContinueStatement(node) ? "continue" : "break" });
      return trace.nested === true;
    }
    if (ts.isIfStatement(node)) {
      const side = missingSide(node.expression);
      const thenOpen = side !== "then" && openAfterStatement(node.thenStatement, trace);
      const elseOpen = side !== "else" && (node.elseStatement === undefined || openAfterStatement(node.elseStatement, trace));
      return thenOpen || elseOpen;
    }
    if (ts.isTryStatement(node)) {
      const bodyOpen = openAfter(node.tryBlock.statements, trace);
      const catchOpen = node.catchClause !== undefined && openAfter(node.catchClause.block.statements, trace);
      const open = bodyOpen || catchOpen;
      return node.finallyBlock === undefined ? open : openAfter(node.finallyBlock.statements, trace) && open;
    }
    if (isLoop(node) || ts.isSwitchStatement(node)) {
      const bodies = isLoop(node) ? [[node.statement]] : node.caseBlock.clauses.map((clause) => clause.statements);
      const inner = { errors: trace.errors, nested: true };
      const open = bodies.map((body) => openAfter(body, inner)).includes(true) || (ts.isSwitchStatement(node) && !node.caseBlock.clauses.some(ts.isDefaultClause));
      if (inner.returned !== undefined) trace.returned ??= inner.returned;
      if (inner.left === true) trace.left = true;
      return open;
    }
    if (ts.isVariableStatement(node)) {
      for (const { name, initializer } of node.declarationList.declarations) {
        if (initializer && mentions(initializer, trace.errors)) for (const identifier of bindingIdentifiers(name)) trace.errors.add(identifier.text);
      }
      return true;
    }
    if (!ts.isExpressionStatement(node)) return true;
    if (reports(node.expression, trace.errors)) return false;
    if (isAssignment(node.expression) && node.expression.left.getText() !== "process.exitCode" && isEmptyValue(node.expression.right, constants)) trace.assigned ??= node.expression.getText();
    return true;
  }

  const errorsOf = (binding) => new Set(binding === undefined ? [] : bindingIdentifiers(binding.name).map((identifier) => identifier.text));

  function blockFallback(block, binding) {
    const trace = { errors: errorsOf(binding) };
    const open = openAfter(block.statements, trace);
    return trace.returned ?? (open || trace.skipped !== undefined ? trace.assigned ?? CONTINUES : null);
  }

  function handlerFallback(handler) {
    const key = keyOf(handler);
    if (key !== null && isPrinting(unwrap(handler))) return handler.getText();
    const fn = functions.get(key) ?? unwrap(handler);
    if (fn === undefined || !(isFunctionLike(fn) || ts.isMethodDeclaration(fn)) || fn.body === undefined) return null;
    if (ts.isBlock(fn.body)) return blockFallback(fn.body, fn.parameters[0]);
    const trace = { errors: errorsOf(fn.parameters[0]) };
    returned(fn.body, trace);
    return trace.returned ?? null;
  }

  function exitsWithoutReport(statement) {
    const trace = { errors: new Set() };
    const open = openAfterStatement(statement, trace);
    return { open, fallback: trace.returned ?? trace.skipped ?? null };
  }

  return { blockFallback, handlerFallback, exitsWithoutReport };
}

function isCondition(node) {
  let current = node;
  while (ts.isParenthesizedExpression(current.parent) || ts.isPrefixUnaryExpression(current.parent) || LOGICAL.has(operatorOf(current.parent))) current = current.parent;
  const { parent } = current;
  return (ts.isIfStatement(parent) || ts.isWhileStatement(parent) || ts.isDoStatement(parent)) ? parent.expression === current : (ts.isConditionalExpression(parent) || ts.isForStatement(parent)) && parent.condition === current;
}

function existenceRules({ calledKey, callsAny, exists, reads }, checked, flow, constants) {
  function absentSide(condition) {
    const node = unwrap(condition);
    if (exists.has(calledKey(node)) || (ts.isIdentifier(node) && checked.has(node))) return "else";
    if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken) return opposite(absentSide(node.operand));
    return LOGICAL.has(operatorOf(node)) ? absentSide(node.left) ?? absentSide(node.right) : null;
  }

  function readsIntoVariable(statement) {
    let assigns = false;
    walk(statement, (node) => {
      if (isAssignment(node) && callsAny(node.right, reads)) assigns = true;
    });
    return assigns;
  }

  function ifFallback(node) {
    const side = callsAny(node.expression, reads) ? null : absentSide(node.expression);
    if (side === null) return null;
    const absent = side === "then" ? node.thenStatement : node.elseStatement;
    if (absent !== undefined) return flow.exitsWithoutReport(absent).fallback;
    if (readsIntoVariable(node.thenStatement)) return "代入しないまま";
    const siblings = node.parent.statements ?? [];
    const next = siblings[siblings.indexOf(node) + 1];
    if (flow.exitsWithoutReport(node.thenStatement).open || next === undefined || !ts.isReturnStatement(next)) return null;
    return isEmptyValue(next.expression, constants) ? flow.exitsWithoutReport(next).fallback : null;
  }

  return (node) => {
    if (ts.isIfStatement(node)) return ifFallback(node);
    if (ts.isConditionalExpression(node) && !callsAny(node.condition, reads)) {
      const side = absentSide(node.condition);
      const absent = side === "then" ? node.whenTrue : node.whenFalse;
      return side !== null && isEmptyValue(absent, constants) ? absent.getText() : null;
    }
    const isValue = operatorOf(node) === ts.SyntaxKind.AmpersandAmpersandToken && absentSide(node.left) === "else" && callsAny(node.right, reads) && !isCondition(node);
    return isValue ? `${node.left.getText()} && …（ないとき false）` : null;
  };
}

export function silentFallbacks(fileName, sourceText) {
  const source = parseScript(fileName, sourceText);
  const checker = singleFileChecker(source);
  const calls = callNames(source);
  const variablesOf = (names) => variablesFrom(source, checker, (value) => names.has(calls.calledKey(value)));
  const constants = emptyConstants(source, checker);
  const flow = handlerFlow(calls, constants);
  const readValues = variablesOf(calls.reads);
  const outcomes = variablesOf(calls.outcomes);
  const existenceFallback = existenceRules(calls, variablesOf(calls.exists), flow, constants);
  const consumesRead = (node) => {
    let consumes = calls.callsAny(node, calls.reads);
    walk(node, (child) => {
      if (!ts.isIdentifier(child) || !readValues.has(child)) return;
      const { parent } = child;
      if (ts.isAwaitExpression(parent) || (ts.isCallExpression(parent) && parent.arguments.includes(child) && /parse/iu.test(calls.keyOf(parent.expression) ?? ""))) consumes = true;
    });
    return consumes;
  };
  const isOutcome = (node) => calls.outcomes.has(calls.calledKey(node)) || (ts.isIdentifier(node) && outcomes.has(node));
  const findings = [];
  const report = (node, fallback, how) => {
    if (fallback !== null) findings.push({ file: fileName, line: lineOf(source, node), fallback, how });
  };
  walk(source, (node) => {
    if (ts.isTryStatement(node) && consumesRead(node.tryBlock)) {
      if (node.catchClause) report(node.catchClause, flow.blockFallback(node.catchClause.block, node.catchClause.variableDeclaration), "catch");
      if (node.finallyBlock) report(node.finallyBlock, flow.exitsWithoutReport(node.finallyBlock).fallback, "finally");
    }
    report(node, existenceFallback(node), "exists");
    if ([ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(operatorOf(node))) {
      const value = unwrap(node.left);
      if (memberName(value) === "value" && isOutcome(unwrap(value.expression))) report(node, node.right.getText(), "outcome");
    }
    if (!ts.isCallExpression(node)) return;
    const method = memberName(node.expression);
    const handler = method === "catch" ? node.arguments[0] : method === "then" ? node.arguments[1] : undefined;
    if (handler === undefined) return;
    const promise = unwrap(node.expression.expression);
    if (consumesRead(promise) || (ts.isIdentifier(promise) && readValues.has(promise))) report(node.expression.name ?? node, flow.handlerFallback(handler), "catch");
  });
  return findings;
}

export function explainSilentFallback(finding) {
  const what = {
    exists: `existsSync の結果だけで ${finding.fallback} にしている。存在の確認では「ない」と「読めない」を分けられず、権限のないパスも「ない」になる。`,
    finally: `読み取りを包む finally で ${finding.fallback} を返し、読み取りの失敗を打ち消している。`,
    outcome: `readInput の status を見ずに ${finding.fallback} で補っている。読めない入力も「ない」と同じ扱いになる。`,
    catch: `読み取りの失敗を ${finding.fallback} に置き換えている。「読めなかった」が「ない」と同じ扱いになり、打ち間違えたパスや壊れた入力でも成功に見える。`,
  }[finding.how];
  return `${finding.file}:${finding.line} ${what}${readerModule} の readInput（found・missing・unreadable）か requireInput・optionalInput で読み、missing と unreadable をそれぞれ扱う`;
}

function scriptSources(root) {
  const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", "scripts"], { cwd: root, encoding: "utf8" })
    .split("\0")
    .filter((file) => file.endsWith(".mjs") || file.endsWith(".py"));
  return new Map(files.flatMap((file) => {
    const source = optionalInput("git が列挙したファイル", path.join(root, file));
    return source === null ? [] : [[file, source]];
  }));
}

export function check(root = repositoryRoot) {
  let sources;
  let manifest;
  try {
    sources = scriptSources(root);
    manifest = requireInput("CLI の入力の台帳", path.join(root, manifestFile), { kind: "json" });
  } catch (error) {
    if (!(error instanceof CliInputError)) throw error;
    return { clis: [], manifest: {}, problems: [error.message] };
  }
  const clis = [...sources].filter(([file, source]) => (file.endsWith(".py") ? isPythonCli(source) : isCli(source, file))).map(([file]) => file).toSorted();
  const table = isRecord(manifest) ? manifest : {};
  const isExempt = (file) => isRecord(table[file]) && Object.hasOwn(table[file], "exempt");
  const program = { clis, sourceOf: (file) => sources.get(file), importsOf: (file) => (sources.has(file) ? localImports(file, sources.get(file)) : []) };
  const fallbacks = [...sources].filter(([file]) => file.endsWith(".mjs") && file !== readerModule && !isExempt(file)).flatMap(([file, source]) => silentFallbacks(file, source));
  return { clis, manifest: table, problems: [...manifestProblems(manifest, program), ...fallbacks.map(explainSilentFallback)] };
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
