#!/usr/bin/env node
import { pathToFileURL } from "node:url";
import ts from "typescript";
import { reportScenarioCheck } from "./drive-scenario-check.mjs";
import { SHORT_CIRCUIT_OPERATORS, bindingIdentifiers, isAssignmentOperator, isFunctionLike, lineOf, memberName, returnedExpressions, walk, withoutTransparentWrappers } from "./typescript-ast.mjs";

const CLOCK = "clock";
const DURATION = "duration";
const clockOwners = new Set(["performance", "Date"]);
const collectingMethods = new Set(["push", "unshift"]);
const sizeMembers = new Set(["length", "size"]);
const orderings = new Set([ts.SyntaxKind.LessThanToken, ts.SyntaxKind.LessThanEqualsToken, ts.SyntaxKind.GreaterThanToken, ts.SyntaxKind.GreaterThanEqualsToken]);
const contrasts = new Set([...orderings, ts.SyntaxKind.MinusToken, ts.SyntaxKind.SlashToken]);
const arithmetic = new Set([ts.SyntaxKind.PlusToken, ts.SyntaxKind.MinusToken, ts.SyntaxKind.AsteriskToken, ts.SyntaxKind.SlashToken]);

function bare(expression) {
  return withoutTransparentWrappers(expression, [ts.isAwaitExpression, ts.isSpreadElement]);
}

function readsClock(call) {
  const owner = memberName(call.expression) === "now" ? bare(call.expression.expression) : null;
  if (owner === null) return false;
  return clockOwners.has(ts.isIdentifier(owner) ? owner.text : memberName(owner));
}

function strongest(kinds) {
  if (kinds.includes(DURATION)) return DURATION;
  return kinds.includes(CLOCK) ? CLOCK : null;
}

export function timedComparisons(text, fileName = "scenario.mjs") {
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const names = new Map();
  const functions = new Map();
  let changed = true;

  const mark = (name, kind) => {
    if (name === null || kind === null || names.get(name) === DURATION || names.get(name) === kind) return;
    names.set(name, kind);
    changed = true;
  };

  const arithmeticKind = (operator, left, right) => {
    if (operator === ts.SyntaxKind.MinusToken && left === CLOCK) return right === CLOCK ? DURATION : CLOCK;
    if (left === CLOCK || right === CLOCK) return CLOCK;
    return strongest([left, right]);
  };

  const memberKind = (node) => {
    const name = memberName(node);
    if (name === null) return kindOf(node.expression);
    if (name === "timeStamp") return CLOCK;
    return sizeMembers.has(name) ? null : names.get(name) ?? null;
  };

  const callKind = (call) => {
    if (readsClock(call)) return CLOCK;
    const callee = bare(call.expression);
    const own = ts.isIdentifier(callee) ? names.get(callee.text) ?? null : null;
    const receiver = memberName(callee) === null ? null : kindOf(callee.expression);
    return strongest([own, receiver, ...call.arguments.map(kindOf)]);
  };

  const kindOf = (expression) => {
    const inner = bare(expression);
    if (ts.isIdentifier(inner)) return names.get(inner.text) ?? null;
    if (isFunctionLike(inner)) return strongest(returnedExpressions(inner).map(kindOf));
    if (ts.isCallExpression(inner)) return callKind(inner);
    if (ts.isPropertyAccessExpression(inner) || ts.isElementAccessExpression(inner)) return memberKind(inner);
    if (ts.isConditionalExpression(inner)) return strongest([kindOf(inner.whenTrue), kindOf(inner.whenFalse)]);
    if (ts.isArrayLiteralExpression(inner)) return strongest(inner.elements.map(kindOf));
    if (ts.isPrefixUnaryExpression(inner)) return inner.operator === ts.SyntaxKind.ExclamationToken ? null : kindOf(inner.operand);
    if (!ts.isBinaryExpression(inner)) return null;
    const operator = inner.operatorToken.kind;
    if (SHORT_CIRCUIT_OPERATORS.has(operator)) return strongest([kindOf(inner.left), kindOf(inner.right)]);
    return arithmetic.has(operator) ? arithmeticKind(operator, kindOf(inner.left), kindOf(inner.right)) : null;
  };

  const markTarget = (target, kind) => {
    const inner = bare(target);
    mark(ts.isIdentifier(inner) ? inner.text : memberName(inner), kind);
  };

  const markBinding = (name, initializer) => {
    const inner = bare(initializer);
    if (ts.isArrayBindingPattern(name) && ts.isArrayLiteralExpression(inner)) {
      for (const [index, element] of name.elements.entries()) {
        if (!ts.isOmittedExpression(element) && inner.elements[index] !== undefined) markBinding(element.name, inner.elements[index]);
      }
      return;
    }
    if (ts.isObjectBindingPattern(name)) {
      for (const element of name.elements) {
        if (element.propertyName !== undefined && ts.isIdentifier(element.propertyName) && ts.isIdentifier(element.name)) mark(element.name.text, names.get(element.propertyName.text) ?? null);
      }
      return;
    }
    for (const identifier of bindingIdentifiers(name)) mark(identifier.text, kindOf(initializer));
  };

  const markCall = (call) => {
    const callee = bare(call.expression);
    if (collectingMethods.has(memberName(callee))) markTarget(callee.expression, strongest(call.arguments.map(kindOf)));
    const fn = ts.isIdentifier(callee) ? functions.get(callee.text) : undefined;
    for (const [index, parameter] of (fn?.parameters ?? []).entries()) {
      if (call.arguments[index] !== undefined && ts.isIdentifier(parameter.name)) mark(parameter.name.text, kindOf(call.arguments[index]));
    }
  };

  const markNode = (node) => {
    if (ts.isFunctionDeclaration(node) && node.name !== undefined) {
      functions.set(node.name.text, node);
      mark(node.name.text, kindOf(node));
    } else if (ts.isVariableDeclaration(node) && node.initializer !== undefined) {
      if (ts.isIdentifier(node.name) && isFunctionLike(node.initializer)) functions.set(node.name.text, node.initializer);
      markBinding(node.name, node.initializer);
    } else if (ts.isPropertyAssignment(node)) mark(ts.isComputedPropertyName(node.name) ? null : node.name.text, kindOf(node.initializer));
    else if (ts.isBinaryExpression(node) && isAssignmentOperator(node.operatorToken.kind)) markTarget(node.left, kindOf(node.right));
    else if (ts.isForOfStatement(node) && ts.isVariableDeclarationList(node.initializer)) markBinding(node.initializer.declarations[0].name, node.expression);
    else if (ts.isCallExpression(node)) markCall(node);
  };

  while (changed) {
    changed = false;
    walk(source, markNode);
  }

  const found = [];
  walk(source, (node) => {
    if (!ts.isBinaryExpression(node) || !contrasts.has(node.operatorToken.kind)) return;
    if (kindOf(node.left) === DURATION && kindOf(node.right) === DURATION) found.push({ line: lineOf(source, node), expression: node.getText(source) });
  });
  return found;
}

export function describeTimedComparison(file, { line, expression }) {
  return `${file}:${line} が、測った経過時間どうしを比べている（${expression}）。どちらの時間も機械の速さと CPU の取り合いで別々に伸びるので、アプリが悪くなくても差が開き、CI でだけ落ちる。回数を増やして最短や中央値で比べても同じ（HIRANO-716、HIRANO-913）。「待たない」ことは、待ってはいけないものを止めたまま操作できるかで確かめる（動きなら support/motion.mjs の whileMotionHeld）。`;
}

export const timedComparisonCheck = Object.freeze({ find: timedComparisons, describe: describeTimedComparison });

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  await reportScenarioCheck(timedComparisonCheck, (files) => `drive-timed-comparison: シナリオ ${files} 本に、測った経過時間どうしの比較はない。`);
}
