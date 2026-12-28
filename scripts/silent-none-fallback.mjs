#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { isRecord } from "../packages/contracts/src/record.ts";
import { isCli, isPythonCli, localImports } from "./cli-arguments.mjs";
import { CliInputError, optionalInput, requireInput } from "./cli-input.mjs";
import { manifestFile, manifestProblems, readerModule } from "./cli-inputs-manifest.mjs";
import { bindingIdentifiers, constInitializer, isFunctionLike, isTextLiteral, lineOf, memberName, moduleBindings, parseScript, singleFileChecker, walk, withoutTransparentWrappers } from "./typescript-ast.mjs";

export const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const USAGE_EXIT = 2;
const READ_CALLS = new Set([
  "access", "accessSync", "createReadStream", "lstat", "lstatSync", "open", "openSync", "opendir", "opendirSync",
  "readFile", "readFileSync", "readdir", "readdirSync", "readlink", "readlinkSync", "realpath", "realpathSync", "stat", "statSync",
  "readInput", "requireInput", "optionalInput",
]);
const EXISTS_CALLS = new Set(["existsSync"]);
const OUTCOME_CALLS = new Set(["readInput"]);
const READING_MODULES = Object.freeze({ has: (specifier) => /^(?:node:)?fs(?:\/promises)?$|(?:^|\/)cli-input\.mjs$/u.test(specifier) });
const MISSING_CODES = new Set(["ENOENT", "ENOTDIR"]);
const EMPTY_STRINGS = new Set(["", "null", "[]", "{}"]);
const EMPTY_CONSTRUCTORS = new Set(["Map", "Set", "Array", "Object", "String", "Number", "Boolean"]);
const TRANSPARENT_CALLS = new Set(["Object.freeze", "Promise.resolve", "Array.from"]);
const MUTATING_METHODS = new Set(["push", "unshift", "splice", "set", "add", "fill"]);
const RECORDING_METHODS = new Set(["push", "unshift", "add"]);
const PRINTING_CALLEE = /(?:^|\.)(?:(?:console|log|logger)\.\w+|std(?:out|err)\.write|log|warn|info|debug|trace)$/u;
const LOGICAL = new Set([ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken]);
const EQUAL = new Set([ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken]);
const UNEQUAL = new Set([ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken]);
const NO_CONSTANTS = Object.freeze({ has: () => false });
const CONTINUES = "何も返さず続ける";
const THROUGH = Object.freeze({ how: "through" });
const TOLD = Object.freeze({ how: "told" });
const VALUE = Object.freeze({ how: "value" });
const NO_ERRORS = Object.freeze({ names: new Set(), locals: new Set() });

const operatorOf = (node) => (ts.isBinaryExpression(node) ? node.operatorToken.kind : null);
const isAssignment = (node) => operatorOf(node) === ts.SyntaxKind.EqualsToken;
const isAnyAssignment = (node) => operatorOf(node) >= ts.SyntaxKind.FirstAssignment && operatorOf(node) <= ts.SyntaxKind.LastAssignment;
const isThrough = ({ how }) => how === "through";
const isLoopExit = ({ how }) => how === "break" || how === "continue";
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

const moduleKey = (name) => `module:${name}`;
const hasDefault = (node) => (ts.isVariableDeclaration(node) || ts.isParameter(node) || ts.isBindingElement(node)) && node.initializer !== undefined;

function callNames(source) {
  const { named, namespaces } = moduleBindings(source, READING_MODULES, new Set([...READ_CALLS, ...EXISTS_CALLS, "promises"]));
  const functions = functionBodies(source);
  const isReadingModule = (node) => {
    const target = unwrap(node);
    if (ts.isIdentifier(target)) return namespaces.has(target.text) || named.get(target.text) === "promises";
    return memberName(target) === "promises" && isReadingModule(target.expression);
  };
  const keyOf = (expression) => {
    const node = unwrap(expression);
    if (node === undefined) return null;
    if (ts.isIdentifier(node)) return node.text;
    const member = memberName(node);
    if (member === null) return null;
    if (isReadingModule(node.expression)) return moduleKey(member);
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
      if (!hasDefault(node)) return;
      if (ts.isIdentifier(node.name) && names.has(keyOf(node.initializer))) aliases.push(node.name.text);
      if (!ts.isObjectBindingPattern(node.name) || !isReadingModule(node.initializer)) return;
      for (const { propertyName, name } of node.name.elements) if (originals.has((propertyName ?? name).text)) aliases.push(name.text);
    });
    return aliases;
  };
  const closed = (originals, wraps) => {
    const names = new Set([...originals].map(moduleKey));
    for (const [name, original] of named) if (originals.has(original)) names.add(name);
    let size = -1;
    while (size !== names.size) {
      size = names.size;
      for (const alias of aliasesOf(names, originals)) names.add(alias);
      for (const [name, fn] of functions) if (wraps(fn, names)) names.add(name);
    }
    return names;
  };
  const returnsCall = (fn, names) => names.has(calledKey(unwrap(fn.body)));
  return {
    functions, keyOf, calledKey, callsAny,
    reads: closed(READ_CALLS, (fn, names) => callsAny(fn.body, names)),
    exists: closed(EXISTS_CALLS, returnsCall),
    outcomes: closed(OUTCOME_CALLS, returnsCall),
  };
}

function printingNames(source) {
  const names = new Set();
  walk(source, (node) => {
    if (!hasDefault(node)) return;
    const from = node.initializer.getText();
    if (ts.isIdentifier(node.name) && PRINTING_CALLEE.test(from)) names.add(node.name.text);
    if (ts.isObjectBindingPattern(node.name) && from === "console") for (const { text } of bindingIdentifiers(node.name)) names.add(text);
  });
  return names;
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
const isErrorCode = (node) => node !== undefined && (memberName(node) === "code" || (ts.isIdentifier(node) && node.text === "code"));

function missingRules(checker, constants) {
  function isMissingCodes(expression) {
    const node = unwrap(expression);
    if (ts.isIdentifier(node)) {
      const initializer = constInitializer(checker, node);
      return initializer !== undefined && isMissingCodes(initializer);
    }
    if (ts.isNewExpression(node)) return node.expression.getText() === "Set" && node.arguments?.length === 1 && isMissingCodes(node.arguments[0]);
    return ts.isArrayLiteralExpression(node) && node.elements.length > 0 && node.elements.every(isMissingCode);
  }

  function missingSide(condition) {
    const node = unwrap(condition);
    if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken) return opposite(missingSide(node.operand));
    if (ts.isCallExpression(node) && ["includes", "has"].includes(memberName(node.expression))) {
      return isErrorCode(unwrap(node.arguments[0])) && isMissingCodes(node.expression.expression) ? "then" : null;
    }
    if (!ts.isBinaryExpression(node)) return null;
    const operator = operatorOf(node);
    if (LOGICAL.has(operator)) {
      const sides = [missingSide(node.left), missingSide(node.right)];
      const [either, both] = operator === ts.SyntaxKind.AmpersandAmpersandToken ? ["then", "else"] : ["else", "then"];
      return sides.includes(either) ? either : sides.every((side) => side === both) ? both : null;
    }
    const operands = [unwrap(node.left), unwrap(node.right)];
    if (!operands.some(isMissingCode) || !operands.some(isErrorCode)) return null;
    return EQUAL.has(operator) ? "then" : UNEQUAL.has(operator) ? "else" : null;
  }

  function unguardedEmpty(expression) {
    const node = unwrap(expression);
    const side = node !== undefined && ts.isConditionalExpression(node) ? missingSide(node.condition) : null;
    if (side === null) return isEmptyValue(node, constants);
    return unguardedEmpty(side === "then" ? node.whenFalse : node.whenTrue);
  }

  return { missingSide, unguardedEmpty };
}

function errorScope(body, parameters) {
  const names = new Set(parameters.flatMap(({ name }) => bindingIdentifiers(name)).map(({ text }) => text));
  const locals = new Set();
  walk(body, (node) => {
    if (ts.isVariableDeclaration(node)) for (const { text } of bindingIdentifiers(node.name)) locals.add(text);
  });
  let size = -1;
  while (size !== names.size) {
    size = names.size;
    walk(body, (node) => {
      if (isAnyAssignment(node) && ts.isIdentifier(node.left) && locals.has(node.left.text) && mentions(node.right, names)) names.add(node.left.text);
      if (!ts.isVariableDeclaration(node)) return;
      const loop = node.parent.parent;
      const from = node.initializer ?? (ts.isForOfStatement(loop) ? loop.expression : undefined);
      if (from !== undefined && mentions(from, names)) for (const { text } of bindingIdentifiers(node.name)) names.add(text);
    });
  }
  return { names, locals };
}

function pathEndings(source, { functions, keyOf }, { missingSide, unguardedEmpty }, constants) {
  const printers = printingNames(source);
  const entered = new Set();
  const isPrinting = (callee) => PRINTING_CALLEE.test(callee.getText()) || (ts.isIdentifier(callee) && printers.has(callee.text));
  const isPrintingCall = (node) => ts.isCallExpression(node) && !functions.has(keyOf(node.expression)) && isPrinting(node.expression);

  function functionEndings(fn, receivesError) {
    if (entered.has(fn)) return [THROUGH];
    entered.add(fn);
    const scope = errorScope(fn.body, receivesError ? fn.parameters : []);
    const endings = ts.isBlock(fn.body) ? endingsOf(fn.body.statements, scope) : tells(fn.body, scope) ? [TOLD] : returnEndings(fn.body, scope);
    entered.delete(fn);
    return endings;
  }

  function localCallEndings(node, scope) {
    const fn = ts.isCallExpression(node) ? functions.get(keyOf(node.expression)) : undefined;
    return fn === undefined ? null : functionEndings(fn, node.arguments.some((argument) => mentions(argument, scope.names)));
  }

  function tells(expression, scope) {
    const node = unwrap(expression);
    if (ts.isVoidExpression(node)) return tells(node.expression, scope);
    if (ts.isConditionalExpression(node)) return tells(node.whenTrue, scope) && tells(node.whenFalse, scope);
    if (operatorOf(node) === ts.SyntaxKind.CommaToken) return tells(node.left, scope) || tells(node.right, scope);
    if (isAnyAssignment(node)) {
      if (node.left.getText() === "process.exitCode") return !isEmptyValue(node.right, constants);
      return mentions(node.right, scope.names) && !(ts.isIdentifier(node.left) && scope.locals.has(node.left.text));
    }
    if (!ts.isCallExpression(node) || isPrintingCall(node)) return false;
    if (node.expression.getText() === "process.exit") return node.arguments.length > 0 && !isEmptyValue(node.arguments[0], constants);
    const local = localCallEndings(node, scope);
    if (local !== null) return local.every(({ how }) => how === "told");
    if (node.arguments.some((argument) => mentions(argument, scope.names))) return true;
    return RECORDING_METHODS.has(memberName(node.expression)) && node.arguments.some((argument) => !isEmptyValue(argument, constants));
  }

  function returnEndings(expression, scope) {
    const node = unwrap(expression);
    const empty = [{ how: "empty", text: expression === undefined ? "return;" : expression.getText() }];
    if (node === undefined) return empty;
    if (ts.isVoidExpression(node) && tells(node, scope)) return [TOLD];
    if (isPrintingCall(node) || unguardedEmpty(node)) return empty;
    return localCallEndings(node, scope)?.some(({ how }) => how === "empty" || how === "through") ? empty : [VALUE];
  }

  function endingsOf(statements, scope) {
    const endings = [];
    for (const statement of statements) {
      const next = statementEndings(statement, scope);
      endings.push(...next.filter((ending) => !isThrough(ending)));
      if (!next.some(isThrough)) return endings;
    }
    return [...endings, THROUGH];
  }

  const leavingLoop = (endings) => endings.map((ending) => (isLoopExit(ending) ? THROUGH : ending));

  function switchEndings(node, scope) {
    const { clauses } = node.caseBlock;
    const onCode = isErrorCode(unwrap(node.expression));
    const endings = clauses.flatMap((clause, index) => {
      if (onCode && ts.isCaseClause(clause) && isMissingCode(unwrap(clause.expression))) return [];
      return endingsOf(clauses.slice(index).flatMap(({ statements }) => [...statements]), scope).map((ending) => (ending.how === "break" ? THROUGH : ending));
    });
    return clauses.some(ts.isDefaultClause) ? endings : [...endings, THROUGH];
  }

  function tryEndings(node, scope) {
    const attempted = [...endingsOf(node.tryBlock.statements, scope), ...(node.catchClause ? endingsOf(node.catchClause.block.statements, scope) : [])];
    if (node.finallyBlock === undefined) return attempted;
    const last = endingsOf(node.finallyBlock.statements, scope);
    return last.some(isThrough) ? [...attempted, ...last.filter((ending) => !isThrough(ending))] : last;
  }

  function statementEndings(node, scope) {
    if (ts.isBlock(node)) return endingsOf(node.statements, scope);
    if (ts.isThrowStatement(node)) return [TOLD];
    if (ts.isReturnStatement(node)) return returnEndings(node.expression, scope);
    if (ts.isBreakStatement(node)) return [{ how: "break" }];
    if (ts.isContinueStatement(node)) return [{ how: "continue" }];
    if (ts.isTryStatement(node)) return tryEndings(node, scope);
    if (ts.isSwitchStatement(node)) return switchEndings(node, scope);
    if (ts.isExpressionStatement(node)) return [tells(node.expression, scope) ? TOLD : THROUGH];
    if (ts.isIfStatement(node)) {
      const missing = missingSide(node.expression);
      const whenTrue = missing === "then" ? [] : statementEndings(node.thenStatement, scope);
      const whenFalse = missing === "else" ? [] : node.elseStatement === undefined ? [THROUGH] : statementEndings(node.elseStatement, scope);
      return [...whenTrue, ...whenFalse];
    }
    if (!ts.isIterationStatement(node, false)) return [THROUGH];
    const entersOnce = ts.isDoStatement(node) || (ts.isForOfStatement(node) && mentions(node.expression, scope.names));
    const body = leavingLoop(statementEndings(node.statement, scope));
    return entersOnce ? body : [...body, THROUGH];
  }

  function emptyAssignment(...bodies) {
    let assigned = null;
    for (const body of bodies) walk(body, (node) => {
      if (ts.isExpressionStatement(node) && isAssignment(node.expression) && node.expression.left.getText() !== "process.exitCode" && isEmptyValue(node.expression.right, constants)) assigned ??= node.expression.getText();
    });
    return assigned;
  }

  function handledFallback(endings, body) {
    const empty = endings.find(({ how }) => how === "empty");
    if (empty !== undefined) return empty.text;
    return endings.some((ending) => isThrough(ending) || isLoopExit(ending)) ? emptyAssignment(body) ?? CONTINUES : null;
  }

  const catchFallback = ({ block, variableDeclaration }) => handledFallback(endingsOf(block.statements, errorScope(block, variableDeclaration ? [variableDeclaration] : [])), block);

  function handlerFallback(handler) {
    const node = unwrap(handler);
    const fn = functions.get(keyOf(handler)) ?? node;
    if (isFunctionLike(fn) || ts.isMethodDeclaration(fn)) return handledFallback(functionEndings(fn, true), fn.body);
    return isPrinting(node) ? handler.getText() : null;
  }

  function leavingFallback(...statements) {
    const endings = endingsOf(statements, NO_ERRORS);
    const left = endings.find((ending) => ending.how === "empty" || isLoopExit(ending));
    if (left !== undefined) return left.text ?? left.how;
    return endings.some(isThrough) ? emptyAssignment(...statements) : null;
  }

  return {
    catchFallback, handlerFallback, leavingFallback,
    leaves: (statement) => !statementEndings(statement, NO_ERRORS).some(isThrough),
  };
}

function isCondition(node) {
  let current = node;
  while (ts.isParenthesizedExpression(current.parent) || ts.isPrefixUnaryExpression(current.parent) || LOGICAL.has(operatorOf(current.parent))) current = current.parent;
  const { parent } = current;
  return (ts.isIfStatement(parent) || ts.isWhileStatement(parent) || ts.isDoStatement(parent)) ? parent.expression === current : (ts.isConditionalExpression(parent) || ts.isForStatement(parent)) && parent.condition === current;
}

const isLiteral = (node) => ts.isStringLiteralLike(node) || ts.isTemplateExpression(node) || ts.isNumericLiteral(node) || node.kind === ts.SyntaxKind.TrueKeyword;

function existenceRules(checker, { calledKey, callsAny, exists, reads }, flow, constants) {
  function absentSide(condition) {
    const node = unwrap(condition);
    if (exists.has(calledKey(node))) return "else";
    if (ts.isIdentifier(node)) {
      const initializer = constInitializer(checker, node);
      return initializer === undefined ? null : absentSide(initializer);
    }
    if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken) return opposite(absentSide(node.operand));
    return LOGICAL.has(operatorOf(node)) ? absentSide(node.left) ?? absentSide(node.right) : null;
  }

  function storesRead(statement) {
    let stores = false;
    walk(statement, (node) => {
      const stored = isAssignment(node) ? [node.right] : ts.isCallExpression(node) && MUTATING_METHODS.has(memberName(node.expression)) ? node.arguments : [];
      if (stored.some((value) => callsAny(value, reads))) stores = true;
    });
    return stores;
  }

  function passesOnPresent(statement) {
    if (callsAny(statement, reads)) return true;
    const last = ts.isBlock(statement) ? statement.statements.at(-1) : statement;
    return last !== undefined && ts.isReturnStatement(last) && last.expression !== undefined && !isLiteral(unwrap(last.expression));
  }

  function ifFallback(node) {
    const side = absentSide(node.expression);
    if (side === null) return null;
    const absent = side === "then" ? node.thenStatement : node.elseStatement;
    if (absent !== undefined) return flow.leavingFallback(absent);
    if (storesRead(node.thenStatement)) return "代入しないまま";
    if (!flow.leaves(node.thenStatement) || !passesOnPresent(node.thenStatement)) return null;
    const siblings = node.parent.statements ?? [];
    const following = siblings.slice(siblings.indexOf(node) + 1);
    const end = following.findIndex((statement) => !ts.isExpressionStatement(statement));
    return end >= 0 && ts.isReturnStatement(following[end]) ? flow.leavingFallback(...following.slice(0, end + 1)) : null;
  }

  return (node) => {
    if (ts.isIfStatement(node)) return ifFallback(node);
    if (ts.isConditionalExpression(node)) {
      const side = absentSide(node.condition);
      const [present, absent] = side === "then" ? [node.whenFalse, node.whenTrue] : [node.whenTrue, node.whenFalse];
      return side !== null && !isLiteral(unwrap(present)) && isEmptyValue(absent, constants) ? absent.getText() : null;
    }
    const isValue = operatorOf(node) === ts.SyntaxKind.AmpersandAmpersandToken && absentSide(node.left) === "else" && callsAny(node.right, reads) && !isCondition(node);
    return isValue ? `${node.left.getText()} && …（ないとき false）` : null;
  };
}

function outcomeRules(source, checker, { calledKey, outcomes }) {
  const held = variablesFrom(source, checker, (value) => outcomes.has(calledKey(value)));
  const isOutcome = (node) => outcomes.has(calledKey(node)) || (ts.isIdentifier(node) && held.has(node));
  const isValueElement = (node) => ts.isBindingElement(node) && (node.propertyName ?? node.name).getText() === "value" && ts.isVariableDeclaration(node.parent.parent) && node.parent.parent.initializer !== undefined && isOutcome(unwrap(node.parent.parent.initializer));
  const taken = [];
  walk(source, (node) => {
    if (isValueElement(node) && ts.isIdentifier(node.name)) taken.push(node.name);
  });
  const values = symbolSet(checker, taken);
  return (node) => {
    if (isValueElement(node)) return node.initializer?.getText() ?? null;
    if (![ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(operatorOf(node)) || ts.isCallExpression(unwrap(node.right))) return null;
    const value = unwrap(node.left);
    const isTaken = ts.isIdentifier(value) ? values.has(value) : memberName(value) === "value" && isOutcome(unwrap(value.expression));
    return isTaken ? node.right.getText() : null;
  };
}

export function silentFallbacks(fileName, sourceText) {
  const source = parseScript(fileName, sourceText);
  const checker = singleFileChecker(source);
  const calls = callNames(source);
  const constants = emptyConstants(source, checker);
  const flow = pathEndings(source, calls, missingRules(checker, constants), constants);
  const readValues = variablesFrom(source, checker, (value) => calls.reads.has(calls.calledKey(value)));
  const existenceFallback = existenceRules(checker, calls, flow, constants);
  const outcomeFallback = outcomeRules(source, checker, calls);
  const consumesRead = (node) => {
    let consumes = calls.callsAny(node, calls.reads);
    walk(node, (child) => {
      if (!ts.isIdentifier(child) || !readValues.has(child)) return;
      const { parent } = child;
      if (ts.isAwaitExpression(parent) || (ts.isCallExpression(parent) && parent.arguments.includes(child) && /parse/iu.test(calls.keyOf(parent.expression) ?? ""))) consumes = true;
    });
    return consumes;
  };
  const findings = [];
  const report = (node, fallback, how) => {
    if (fallback !== null) findings.push({ file: fileName, line: lineOf(source, node), fallback, how });
  };
  walk(source, (node) => {
    if (ts.isTryStatement(node) && consumesRead(node.tryBlock)) {
      if (node.catchClause) report(node.catchClause, flow.catchFallback(node.catchClause), "catch");
      if (node.finallyBlock) report(node.finallyBlock, flow.leavingFallback(node.finallyBlock), "finally");
    }
    report(node, existenceFallback(node), "exists");
    report(node, outcomeFallback(node), "outcome");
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
    outcome: `readInput の value を ${finding.fallback} で補っている。読めない入力も「ない」と同じ扱いになる。`,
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
  const clis = [...sources].filter(([file, source]) => (file.endsWith(".py") ? isPythonCli(source) : isCli(file, source))).map(([file]) => file).toSorted();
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
