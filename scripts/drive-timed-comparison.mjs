#!/usr/bin/env node
import { pathToFileURL } from "node:url";
import ts from "typescript";
import { reportScenarioCheck } from "./drive-scenario-check.mjs";
import { COMPARISON_OPERATORS, bindingIdentifiers, isAssignmentOperator, isFunctionLike, isTextLiteral, lineOf, memberName, returnedExpressions, walk, withoutTransparentWrappers } from "./typescript-ast.mjs";

const CLOCK = "clock";
const DURATION = "duration";
const clockReads = /^(?:(?:globalThis|window)\.)?(?:performance|Date)\.now$/u;
const orderings = new Set([ts.SyntaxKind.LessThanToken, ts.SyntaxKind.LessThanEqualsToken, ts.SyntaxKind.GreaterThanToken, ts.SyntaxKind.GreaterThanEqualsToken]);
const contrasts = new Set([
  ...orderings,
  ts.SyntaxKind.MinusToken, ts.SyntaxKind.MinusEqualsToken, ts.SyntaxKind.SlashToken, ts.SyntaxKind.SlashEqualsToken,
]);
const counts = new Set(["length", "size", "indexOf", "lastIndexOf", "findIndex", "findLastIndex"]);
const elementCallbacks = new Map([["every", 1], ["some", 1], ["map", 1], ["flatMap", 1], ["forEach", 1], ["filter", 1], ["find", 1], ["findLast", 1], ["reduce", 2]]);
const pickers = new Set(["sort", "toSorted", "reduce"]);

function strongest(kinds) {
  if (kinds.includes(DURATION)) return DURATION;
  return kinds.includes(CLOCK) ? CLOCK : null;
}

function childrenOf(node) {
  const children = [];
  ts.forEachChild(node, (child) => { children.push(child); });
  return children;
}

function elementsOf(value) {
  const inner = withoutTransparentWrappers(value, [ts.isAwaitExpression]);
  if (ts.isArrayLiteralExpression(inner)) return inner.elements;
  return ts.isCallExpression(inner) && memberName(inner.expression) === "all" && inner.arguments.length === 1 ? elementsOf(inner.arguments[0]) : null;
}

export function timedComparisons(text, fileName = "scenario.mjs") {
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const names = new Map();
  const functions = new Map();
  const methods = new Map();
  const keyed = new Set();
  let changed = true;

  const mark = (name, kind) => {
    if (name === null || kind === null || names.get(name) === DURATION || names.get(name) === kind) return;
    names.set(name, kind);
    changed = true;
  };

  const differenceKind = (left, right) => {
    if (left === CLOCK) return right === CLOCK ? DURATION : CLOCK;
    return left;
  };

  const memberKind = (node) => {
    const name = memberName(node);
    if (name === "timeStamp") return CLOCK;
    if (counts.has(name)) return null;
    const own = names.get(name) ?? null;
    return own === null && (name === null || keyed.has(targetName(node.expression))) ? kindOf(node.expression) : own;
  };

  const declared = (callee) => (ts.isIdentifier(callee) ? functions.get(callee.text) : methods.get(memberName(callee)));

  const callKind = ({ expression: callee, arguments: passed }) => {
    if (clockReads.test(callee.getText(source))) return CLOCK;
    if (declared(callee) !== undefined) return names.get(targetName(callee)) ?? null;
    if (memberName(callee) === null) return strongest([callee, ...passed].map(kindOf));
    return counts.has(memberName(callee)) ? null : strongest([callee, callee.expression, ...passed].map(kindOf));
  };

  const kindOf = (node) => {
    if (ts.isIdentifier(node)) return names.get(node.text) ?? null;
    if (isFunctionLike(node) || ts.isMethodDeclaration(node)) return strongest(returnedExpressions(node).map(kindOf));
    if (ts.isObjectLiteralExpression(node) || ts.isTemplateExpression(node)) return null;
    if (ts.isNewExpression(node) && node.expression.getText(source) === "Date" && !node.arguments?.length) return CLOCK;
    if (ts.isCallExpression(node)) return callKind(node);
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) return memberKind(node);
    if (ts.isBinaryExpression(node)) {
      const operator = node.operatorToken.kind;
      if (orderings.has(operator) || COMPARISON_OPERATORS.has(operator)) return null;
      if (operator === ts.SyntaxKind.MinusToken) return differenceKind(kindOf(node.left), kindOf(node.right));
    }
    return strongest(childrenOf(node).map(kindOf));
  };

  const targetName = (target) => (ts.isIdentifier(target) ? target.text : memberName(target));

  const markTarget = (target, kind) => {
    const byKey = ts.isElementAccessExpression(target) && memberName(target) === null;
    if (byKey && kind !== null) keyed.add(targetName(target.expression));
    mark(targetName(byKey ? target.expression : target), kind);
  };

  const markBinding = (binding, value) => {
    if (ts.isIdentifier(binding)) mark(binding.text, kindOf(value));
    const elements = ts.isArrayBindingPattern(binding) ? elementsOf(value) : null;
    if (elements === null) return;
    for (const [index, element] of binding.elements.entries()) {
      if (ts.isBindingElement(element) && elements[index] !== undefined) markBinding(element.name, elements[index]);
    }
  };

  const markEach = (binding, rows) => {
    if (ts.isIdentifier(binding)) markBinding(binding, rows);
    else for (const row of elementsOf(rows) ?? []) markBinding(binding, row);
  };

  const markCall = (call) => {
    const method = memberName(call.expression);
    if (method === "push" || method === "unshift") mark(targetName(call.expression.expression), strongest(call.arguments.map(kindOf)));
    const [callback] = call.arguments;
    if (elementCallbacks.has(method) && callback !== undefined && isFunctionLike(callback)) {
      for (const { name } of callback.parameters.slice(0, elementCallbacks.get(method))) markEach(name, call.expression.expression);
    }
    const parameters = declared(call.expression)?.parameters ?? [];
    for (const [index, argument] of call.arguments.slice(0, parameters.length).entries()) markBinding(parameters[index].name, argument);
  };

  const markNamed = (table, name, value) => {
    if (isFunctionLike(value) || ts.isMethodDeclaration(value)) table.set(name, value);
    mark(name, kindOf(value));
  };

  const propertyName = (name) => (ts.isIdentifier(name) || isTextLiteral(name) ? name.text : null);

  const markNode = (node) => {
    if (ts.isFunctionDeclaration(node) && node.name !== undefined) markNamed(functions, node.name.text, node);
    else if (ts.isMethodDeclaration(node)) markNamed(methods, propertyName(node.name), node);
    else if (ts.isPropertyAssignment(node)) markNamed(methods, propertyName(node.name), node.initializer);
    else if (ts.isVariableDeclaration(node) && node.initializer !== undefined) {
      if (ts.isIdentifier(node.name)) markNamed(functions, node.name.text, node.initializer);
      else markBinding(node.name, node.initializer);
    } else if (ts.isBindingElement(node) && node.propertyName !== undefined) {
      for (const identifier of bindingIdentifiers(node.name)) mark(identifier.text, names.get(node.propertyName.text) ?? null);
    } else if (ts.isBinaryExpression(node) && isAssignmentOperator(node.operatorToken.kind)) markTarget(node.left, kindOf(node.right));
    else if (ts.isForOfStatement(node) && ts.isVariableDeclarationList(node.initializer)) markEach(node.initializer.declarations[0].name, node.expression);
    else if (ts.isCallExpression(node)) markCall(node);
  };

  while (changed) {
    changed = false;
    walk(source, markNode);
  }

  const found = [];
  const inspect = (node) => {
    if (ts.isCallExpression(node) && pickers.has(memberName(node.expression))) {
      inspect(node.expression);
      return;
    }
    if (ts.isBinaryExpression(node) && contrasts.has(node.operatorToken.kind) && kindOf(node.left) === DURATION && kindOf(node.right) === DURATION) {
      found.push({ line: lineOf(source, node), expression: node.getText(source) });
    }
    ts.forEachChild(node, inspect);
  };
  inspect(source);
  return found;
}

export function describeTimedComparison(file, { line, expression }) {
  return `${file}:${line} が、測った経過時間どうしを比べている（${expression}）。どちらの時間も機械の速さと CPU の取り合いで別々に伸びるので、アプリが悪くなくても差が開き、CI でだけ落ちる。回数を増やして最短や中央値で比べても同じ（HIRANO-716、HIRANO-913）。「待たない」ことは、待ってはいけないものを止めたまま操作できるかで確かめる（動きなら support/motion.mjs の whileMotionHeld）。`;
}

export const timedComparisonCheck = Object.freeze({ find: timedComparisons, describe: describeTimedComparison });

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  await reportScenarioCheck(timedComparisonCheck, (files) => `drive-timed-comparison: シナリオ ${files} 本に、測った経過時間どうしの比較はない。`);
}
