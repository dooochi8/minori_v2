#!/usr/bin/env node
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";
import { calleeName, isFunctionLike, returnedExpressions, singleFileChecker, walk } from "./typescript-ast.mjs";
import { repositoryRoot, scenariosDirectory } from "./verify-app.mjs";

const bodyReaders = new Set(["json", "text", "body"]);
const listenerMethods = new Set(["on", "once", "addListener", "prependListener"]);
const promiseCombinators = new Set(["all", "allSettled", "race", "any"]);
const settledMethods = new Set(["catch", "finally"]);
const collectingMethods = new Set(["push", "unshift"]);
const passingOperators = new Set([ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.AmpersandAmpersandToken]);

const remedy = "状態コードは response.status() で確かめる。本文が要るときは page.evaluate 内の fetch で取り直すか、page.route の route.fetch() で受ける。取り直した本文は別の応答なので、そう分かる名前と文言にする";

function isResponseEvent(node) {
  return node !== undefined && ts.isStringLiteralLike(node) && node.text === "response";
}

function isPageResponseSource(call) {
  const name = calleeName(call.expression);
  if (name === "waitForResponse") return true;
  if (name === "waitForEvent") return isResponseEvent(call.arguments[0]);
  return name === "response" && ts.isPropertyAccessExpression(call.expression);
}

function predicateOf(options) {
  if (options === undefined || !ts.isObjectLiteralExpression(options)) return options;
  const predicate = options.properties.find((property) => property.name !== undefined && ts.isIdentifier(property.name) && property.name.text === "predicate");
  if (predicate === undefined) return undefined;
  if (ts.isPropertyAssignment(predicate)) return predicate.initializer;
  return ts.isShorthandPropertyAssignment(predicate) ? predicate.name : undefined;
}

function responseHandlers(call) {
  const name = calleeName(call.expression);
  if (name === "waitForResponse") return [call.arguments[0]];
  if (name === "waitForEvent" && isResponseEvent(call.arguments[0])) return [predicateOf(call.arguments[1])];
  if (listenerMethods.has(name) && isResponseEvent(call.arguments[0])) return [call.arguments[1]];
  return [];
}

function bindingIdentifiers(name) {
  if (ts.isIdentifier(name)) return [name];
  return name.elements.flatMap((element) => (ts.isOmittedExpression(element) ? [] : bindingIdentifiers(element.name)));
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

export function pageResponseBodyReads(text, fileName = "scenario.mjs") {
  const sourceFile = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const checker = singleFileChecker(sourceFile);
  const responseValues = new Set();
  const responseFactories = new Set();
  const symbolOf = (identifier) => checker.getSymbolAtLocation(identifier);

  const functionOf = (node) => {
    if (node === undefined) return null;
    if (isFunctionLike(node)) return node;
    if (!ts.isIdentifier(node)) return null;
    const declaration = symbolOf(node)?.valueDeclaration;
    if (declaration === undefined) return null;
    if (ts.isFunctionDeclaration(declaration)) return declaration;
    return ts.isVariableDeclaration(declaration) && declaration.initializer !== undefined && isFunctionLike(declaration.initializer)
      ? declaration.initializer
      : null;
  };

  const isResponse = (expression) => {
    const inner = unwrap(expression);
    if (ts.isIdentifier(inner)) return responseValues.has(symbolOf(inner));
    if (ts.isConditionalExpression(inner)) return isResponse(inner.whenTrue) || isResponse(inner.whenFalse);
    if (ts.isBinaryExpression(inner)) return passingOperators.has(inner.operatorToken.kind) && (isResponse(inner.left) || isResponse(inner.right));
    if (ts.isElementAccessExpression(inner)) return isResponse(inner.expression);
    if (!ts.isCallExpression(inner)) return false;
    if (isPageResponseSource(inner)) return true;
    const callee = inner.expression;
    if (ts.isIdentifier(callee)) return responseFactories.has(symbolOf(callee));
    if (!ts.isPropertyAccessExpression(callee)) return false;
    const method = callee.name.text;
    if (promiseCombinators.has(method)) {
      const [values] = inner.arguments;
      return values !== undefined && ts.isArrayLiteralExpression(values) && values.elements.some(isResponse);
    }
    if (settledMethods.has(method)) return isResponse(callee.expression);
    if (method === "then") {
      const onFulfilled = functionOf(inner.arguments[0]);
      return onFulfilled !== null && isResponse(callee.expression) && returnedExpressions(onFulfilled).some(isResponse);
    }
    return false;
  };

  const mark = (identifier) => {
    const symbol = symbolOf(identifier);
    if (symbol === undefined || responseValues.has(symbol)) return false;
    responseValues.add(symbol);
    return true;
  };

  const markFirstParameter = (handler) => {
    const fn = functionOf(handler);
    const first = fn?.parameters[0];
    return first !== undefined && ts.isIdentifier(first.name) && mark(first.name);
  };

  const markFactory = (name, fn) => {
    const symbol = symbolOf(name);
    if (symbol === undefined || responseFactories.has(symbol) || !returnedExpressions(fn).some(isResponse)) return false;
    responseFactories.add(symbol);
    return true;
  };

  const markCall = (call) => {
    const handlers = [...responseHandlers(call)];
    const callee = call.expression;
    if (ts.isPropertyAccessExpression(callee) && callee.name.text === "then" && isResponse(callee.expression)) handlers.push(call.arguments[0]);
    let changed = handlers.filter((handler) => markFirstParameter(handler)).length > 0;
    if (ts.isPropertyAccessExpression(callee) && collectingMethods.has(callee.name.text) && ts.isIdentifier(callee.expression) && call.arguments.some(isResponse)) {
      changed = mark(callee.expression) || changed;
    }
    const fn = functionOf(callee);
    if (fn === null) return changed;
    for (const [index, argument] of call.arguments.entries()) {
      const parameter = fn.parameters[index];
      if (parameter !== undefined && ts.isIdentifier(parameter.name) && isResponse(argument)) changed = mark(parameter.name) || changed;
    }
    return changed;
  };

  const markNode = (node) => {
    if (ts.isCallExpression(node)) return markCall(node);
    if (ts.isFunctionDeclaration(node) && node.name !== undefined) return markFactory(node.name, node);
    if (ts.isVariableDeclaration(node) && node.initializer !== undefined) {
      if (isFunctionLike(node.initializer)) return ts.isIdentifier(node.name) && markFactory(node.name, node.initializer);
      return isResponse(node.initializer) && bindingIdentifiers(node.name).filter(mark).length > 0;
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(node.left)) {
      return isResponse(node.right) && mark(node.left);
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
    const method = readerName(node.expression);
    if (!bodyReaders.has(method) || !isResponse(node.expression.expression)) return;
    reads.push({ line: sourceFile.getLineAndCharacterOfPosition(node.getStart()).line + 1, method });
  });
  return reads;
}

export function describeRead(file, { line, method }) {
  return `${file}:${line} が waitForResponse・waitForEvent("response")・on("response") で受けた応答の .${method}() を読んでいる。` +
    `画面が遷移すると、その応答の本文は「Response body is not available for a response that was navigated away from.」で読めなくなり、シナリオがタイミング次第で落ちる（HIRANO-537、HIRANO-649）。${remedy}。`;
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
    problems.push(...pageResponseBodyReads(await readFile(file, "utf8"), relative).map((read) => describeRead(relative, read)));
  }
  return { files: files.length, problems };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const { files, problems } = await checkScenarios();
  for (const problem of problems) console.error(`✖ ${problem}`);
  if (problems.length > 0) process.exit(1);
  console.log(`drive-response-body: シナリオ ${files} 本に、応答本文を読む書き方はない。`);
}
