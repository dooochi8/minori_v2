#!/usr/bin/env node
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";
import { bindingIdentifiers, calleeName, isFunctionLike, returnedExpressions, singleFileChecker, walk } from "./typescript-ast.mjs";
import { repositoryRoot, scenariosDirectory } from "./verify-app.mjs";

const listenerMethods = new Set(["on", "once", "addListener", "prependListener"]);
const eventKinds = new Map([["response", "response"], ["request", "request"], ["requestfinished", "request"], ["requestfailed", "request"]]);
const waitKinds = new Map([["waitForResponse", "response"], ["waitForRequest", "request"]]);
const promiseCollections = new Set(["all"]);
const promiseWinners = new Set(["race", "any"]);
const settledMethods = new Set(["catch", "finally"]);
const collectingMethods = new Set(["push", "unshift"]);
const passingOperators = new Set([ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.AmpersandAmpersandToken]);


const completionRemedy = "取得の完了は requestfinished で待たず、画面に出る結果（見出し・リンクの有無・ナビの aria-busy=\"false\" など）を Locator で待つ";
const responseOrigins = "waitForResponse・waitForEvent(\"response\")・on(\"response\")・request.response() で受けた応答";
const bodyHazard = Object.freeze({
  verb: "読んでいる",
  cause: "画面が遷移すると、その応答の本文は「Response body is not available for a response that was navigated away from.」で読めなくなり、シナリオがタイミング次第で落ちる（HIRANO-537、HIRANO-649）",
  remedy: "状態コードは response.status() で確かめる。本文が要るときは page.evaluate 内の fetch で取り直すか、page.route の route.fetch() で受ける。取り直した本文は別の応答なので、そう分かる名前と文言にする",
});
const unboundedWaitHazard = Object.freeze({
  verb: "待っている",
  cause: "Response.finished() は requestfinished でだけ解決し、時間切れもない。requestfinished が来ない取得（画面による中断、Chromium が ERR_ABORTED と報告した取得）では、シナリオが止まる（HIRANO-761、HIRANO-764）",
  remedy: completionRemedy,
});
const completionWaitHazard = Object.freeze({
  verb: "待っている",
  cause: "CI では、画面が本文を読み終えて使った園一覧の取得でも Chromium が requestfailed（net::ERR_ABORTED）を出し、requestfinished が来ないことがあった。前後に AbortController.abort() の呼び出しはなく、仕組みは未特定。シナリオは30秒の時間切れで落ちた（HIRANO-764）",
  remedy: completionRemedy,
});
const responseHazards = new Map([["json", bodyHazard], ["text", bodyHazard], ["body", bodyHazard], ["finished", unboundedWaitHazard]]);
const eventWaitHazards = new Map([["requestfinished", completionWaitHazard]]);
const hazards = new Map([...responseHazards, ["waitForEvent", completionWaitHazard]]);

function eventKind(node) {
  return node !== undefined && ts.isStringLiteralLike(node) ? eventKinds.get(node.text) ?? null : null;
}

function predicateOf(options) {
  if (options === undefined || !ts.isObjectLiteralExpression(options)) return options;
  const predicate = options.properties.find((property) => property.name !== undefined && ts.isIdentifier(property.name) && property.name.text === "predicate");
  if (predicate === undefined) return undefined;
  if (ts.isPropertyAssignment(predicate)) return predicate.initializer;
  return ts.isShorthandPropertyAssignment(predicate) ? predicate.name : undefined;
}

function sourceKind(call) {
  const name = calleeName(call.expression);
  if (waitKinds.has(name)) return waitKinds.get(name);
  return name === "waitForEvent" ? eventKind(call.arguments[0]) : null;
}

function handlersOf(call) {
  const name = calleeName(call.expression);
  if (waitKinds.has(name)) return [{ handler: call.arguments[0], kind: waitKinds.get(name) }];
  const kind = eventKind(call.arguments[0]);
  if (kind === null) return [];
  if (name === "waitForEvent") return [{ handler: predicateOf(call.arguments[1]), kind }];
  return listenerMethods.has(name) ? [{ handler: call.arguments[1], kind }] : [];
}

function unwrap(expression) {
  let inner = expression;
  while (ts.isParenthesizedExpression(inner) || ts.isAwaitExpression(inner)) inner = inner.expression;
  return inner;
}

function readerName(callee) {
  if (ts.isPropertyAccessExpression(callee)) return callee.name.text;
  if (ts.isElementAccessExpression(callee) && ts.isStringLiteralLike(callee.argumentExpression)) return callee.argumentExpression.text;
  return null;
}

function promiseCombination(call) {
  const callee = call.expression;
  if (!ts.isPropertyAccessExpression(callee)) return null;
  const [values] = call.arguments;
  if (values === undefined || !ts.isArrayLiteralExpression(values)) return null;
  const method = callee.name.text;
  if (promiseCollections.has(method)) return { collects: true, elements: values.elements };
  return promiseWinners.has(method) ? { collects: false, elements: values.elements } : null;
}

export function pageResponseHazards(text, fileName = "scenario.mjs") {
  const sourceFile = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const checker = singleFileChecker(sourceFile);
  const values = new Map();
  const factories = new Map();
  const following = new Set();
  const symbolOf = (identifier) => checker.getSymbolAtLocation(identifier);

  const functionOf = (node) => {
    if (node === undefined) return null;
    if (isFunctionLike(node)) return node;
    if (!ts.isIdentifier(node)) return null;
    const symbol = ts.isShorthandPropertyAssignment(node.parent) ? checker.getShorthandAssignmentValueSymbol(node.parent) : symbolOf(node);
    const declaration = symbol?.valueDeclaration;
    if (declaration === undefined) return null;
    if (ts.isFunctionDeclaration(declaration)) return declaration;
    return ts.isVariableDeclaration(declaration) && declaration.initializer !== undefined && isFunctionLike(declaration.initializer)
      ? declaration.initializer
      : null;
  };

  const returnedKind = (fn) => {
    if (fn === null || following.has(fn)) return null;
    following.add(fn);
    const kinds = returnedExpressions(fn).map(kindOf).filter((kind) => kind !== null);
    following.delete(fn);
    return kinds[0] ?? null;
  };

  const kindOf = (expression) => {
    const inner = unwrap(expression);
    if (ts.isIdentifier(inner)) return values.get(symbolOf(inner)) ?? null;
    if (ts.isConditionalExpression(inner)) return kindOf(inner.whenTrue) ?? kindOf(inner.whenFalse);
    if (ts.isBinaryExpression(inner)) return passingOperators.has(inner.operatorToken.kind) ? kindOf(inner.left) ?? kindOf(inner.right) : null;
    if (ts.isElementAccessExpression(inner)) return kindOf(inner.expression);
    if (!ts.isCallExpression(inner)) return null;
    const source = sourceKind(inner);
    if (source !== null) return source;
    const combination = promiseCombination(inner);
    if (combination !== null) return combination.elements.map(kindOf).find((kind) => kind !== null) ?? null;
    const callee = inner.expression;
    if (ts.isIdentifier(callee)) return factories.get(symbolOf(callee)) ?? null;
    if (!ts.isPropertyAccessExpression(callee)) return null;
    const method = callee.name.text;
    if (method === "response") return kindOf(callee.expression) === "request" ? "response" : null;
    if (settledMethods.has(method)) return kindOf(callee.expression);
    if (method === "then") return returnedKind(functionOf(inner.arguments[0]));
    return null;
  };

  const mark = (identifier, kind) => {
    const symbol = symbolOf(identifier);
    if (symbol === undefined || kind === null || values.has(symbol)) return false;
    values.set(symbol, kind);
    return true;
  };

  const markFirstParameter = (handler, kind) => {
    const first = functionOf(handler)?.parameters[0];
    return first !== undefined && ts.isIdentifier(first.name) && mark(first.name, kind);
  };

  const markFactory = (name, fn) => {
    const symbol = symbolOf(name);
    if (symbol === undefined || factories.has(symbol)) return false;
    const kind = returnedKind(fn);
    if (kind === null) return false;
    factories.set(symbol, kind);
    return true;
  };

  const markBindings = (name, initializer) => {
    const inner = unwrap(initializer);
    const combination = ts.isCallExpression(inner) ? promiseCombination(inner) : null;
    if (ts.isArrayBindingPattern(name) && combination?.collects) {
      return name.elements
        .map((element, index) => !ts.isOmittedExpression(element) && combination.elements[index] !== undefined
          && bindingIdentifiers(element.name).filter((identifier) => mark(identifier, kindOf(combination.elements[index]))).length > 0)
        .some(Boolean);
    }
    const kind = kindOf(initializer);
    return kind !== null && bindingIdentifiers(name).filter((identifier) => mark(identifier, kind)).length > 0;
  };

  const markCall = (call) => {
    const handlers = handlersOf(call);
    const callee = call.expression;
    if (ts.isPropertyAccessExpression(callee) && callee.name.text === "then") handlers.push({ handler: call.arguments[0], kind: kindOf(callee.expression) });
    let changed = handlers.filter(({ handler, kind }) => kind !== null && markFirstParameter(handler, kind)).length > 0;
    if (ts.isPropertyAccessExpression(callee) && collectingMethods.has(callee.name.text) && ts.isIdentifier(callee.expression)) {
      const collected = call.arguments.map(kindOf).find((kind) => kind !== null) ?? null;
      changed = mark(callee.expression, collected) || changed;
    }
    const fn = functionOf(callee);
    if (fn === null) return changed;
    for (const [index, argument] of call.arguments.entries()) {
      const parameter = fn.parameters[index];
      if (parameter !== undefined && ts.isIdentifier(parameter.name)) changed = mark(parameter.name, kindOf(argument)) || changed;
    }
    return changed;
  };

  const markNode = (node) => {
    if (ts.isCallExpression(node)) return markCall(node);
    if (ts.isFunctionDeclaration(node) && node.name !== undefined) return markFactory(node.name, node);
    if (ts.isVariableDeclaration(node) && node.initializer !== undefined) {
      if (isFunctionLike(node.initializer)) return ts.isIdentifier(node.name) && markFactory(node.name, node.initializer);
      return markBindings(node.name, node.initializer);
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(node.left)) {
      return mark(node.left, kindOf(node.right));
    }
    return false;
  };

  const markOnce = () => {
    let changed = false;
    walk(sourceFile, (node) => {
      changed = markNode(node) || changed;
    });
    return changed;
  };
  while (markOnce());

  const reads = [];
  walk(sourceFile, (node) => {
    if (!ts.isCallExpression(node)) return;
    const line = sourceFile.getLineAndCharacterOfPosition(node.getStart()).line + 1;
    const event = node.arguments[0] === undefined ? undefined : unwrap(node.arguments[0]);
    if (calleeName(node.expression) === "waitForEvent" && event !== undefined && ts.isStringLiteralLike(event) && eventWaitHazards.has(event.text)) {
      reads.push({ line, method: "waitForEvent", subject: `${node.expression.getText(sourceFile)}("${event.text}") で取得の完了` });
      return;
    }
    const method = readerName(node.expression);
    if (!responseHazards.has(method) || kindOf(node.expression.expression) !== "response") return;
    reads.push({ line, method, subject: `${responseOrigins}の .${method}() ` });
  });
  return reads;
}

export function describeHazard(file, { line, method, subject }) {
  const hazard = hazards.get(method);
  return `${file}:${line} が ${subject}を${hazard.verb}。${hazard.cause}。${hazard.remedy}。`;
}

async function scenarioFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(entries.map((entry) => {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) return scenarioFiles(file);
    return entry.name.endsWith(".mjs") ? [file] : [];
  }));
  return nested.flat();
}

export async function checkScenarios(root = repositoryRoot) {
  const files = await scenarioFiles(path.join(root, scenariosDirectory));
  const problems = [];
  for (const file of files.sort()) {
    const relative = path.relative(root, file);
    problems.push(...pageResponseHazards(await readFile(file, "utf8"), relative).map((hazard) => describeHazard(relative, hazard)));
  }
  return { files: files.length, problems };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const { files, problems } = await checkScenarios();
  for (const problem of problems) console.error(`✖ ${problem}`);
  if (problems.length > 0) process.exit(1);
  console.log(`drive-response-body: シナリオ ${files} 本に、受けた応答の危うい使い方と、requestfinished での完了待ちはない。`);
}
