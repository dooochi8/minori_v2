import path from "node:path";
import ts from "typescript";
import { constInitializer, isTextLiteral, memberName, moduleBindings, parseSource, singleFileChecker, walk, withoutTransparentWrappers } from "./typescript-ast.mjs";

export const FLAG = /^--[a-z][a-z0-9-]*$/u;
const PROCESS_MODULES = new Set(["process", "node:process"]);
const UTIL_MODULES = new Set(["util", "node:util"]);
const LOOKUPS = new Set(["includes", "indexOf", "lastIndexOf", "has", "get"]);
const EQUALITY = new Set([ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken]);
const PYTHON_CLI = /\bsys\.argv\b|^\s*(?:import|from)\s[^\n]*\bargparse\b/mu;

const nameOfProperty = ({ name }) => (name && (ts.isIdentifier(name) || ts.isStringLiteral(name)) ? name.text : null);
const isCallTo = (node, text) => ts.isCallExpression(node) && node.arguments.length === 1 && node.expression.getText() === text;

function scriptOf(fileName, sourceText) {
  const source = parseSource(fileName, sourceText);
  return { source, checker: singleFileChecker(source) };
}

function resolved(node, checker) {
  const seen = new Set();
  let current = withoutTransparentWrappers(node);
  while (current !== undefined && !seen.has(current)) {
    seen.add(current);
    const next = ts.isIdentifier(current) ? constInitializer(checker, current) : isCallTo(current, "Object.freeze") ? current.arguments[0] : undefined;
    if (next === undefined || next === null) return current;
    current = withoutTransparentWrappers(next);
  }
  return current;
}

function propertiesOf(node, checker) {
  const table = resolved(node, checker);
  if (table === undefined || !ts.isObjectLiteralExpression(table)) return [];
  return table.properties.flatMap((property) => (ts.isSpreadAssignment(property) ? propertiesOf(property.expression, checker) : [property]));
}

function parseArgsCalls(source) {
  const { named, namespaces } = moduleBindings(source, UTIL_MODULES, new Set(["parseArgs"]));
  const calls = [];
  walk(source, (node) => {
    if (!ts.isCallExpression(node)) return;
    const callee = withoutTransparentWrappers(node.expression);
    const imported = ts.isIdentifier(callee) ? named.has(callee.text) : memberName(callee) === "parseArgs" && ts.isIdentifier(callee.expression) && namespaces.has(callee.expression.text);
    if (imported) calls.push(node);
  });
  return calls;
}

export function stringOptions(fileName, sourceText) {
  const { source, checker } = scriptOf(fileName, sourceText);
  const valueOf = (table, name) => {
    const property = propertiesOf(table, checker).find((candidate) => nameOfProperty(candidate) === name);
    return property !== undefined && ts.isShorthandPropertyAssignment(property) ? property.name : property?.initializer;
  };
  const flags = new Set();
  for (const call of parseArgsCalls(source)) {
    for (const option of propertiesOf(valueOf(call.arguments[0], "options"), checker)) {
      const type = valueOf(option.initializer, "type");
      if (isTextLiteral(type) && type.text === "string") flags.add(`--${nameOfProperty(option)}`);
    }
  }
  return flags;
}

function listedFlags(node, checker) {
  const list = resolved(node, checker);
  if (isTextLiteral(list)) return [list.text];
  if (list === undefined || !ts.isArrayLiteralExpression(list)) return [];
  return list.elements.flatMap((element) => listedFlags(ts.isSpreadElement(element) ? element.expression : element, checker));
}

export function comparedFlags(fileName, sourceText) {
  const { source, checker } = scriptOf(fileName, sourceText);
  const flags = new Set();
  const textOf = (node) => {
    const value = resolved(node, checker);
    return isTextLiteral(value) ? value.text : "";
  };
  const add = (flag) => {
    if (FLAG.test(flag)) flags.add(flag);
  };
  walk(source, (node) => {
    if (ts.isBinaryExpression(node) && EQUALITY.has(node.operatorToken.kind)) [node.left, node.right].map(textOf).forEach(add);
    if (ts.isCaseClause(node)) add(textOf(node.expression));
    if (ts.isPropertyAssignment(node) && ts.isStringLiteral(node.name)) add(node.name.text);
    if (ts.isNewExpression(node)) (node.arguments ?? []).flatMap((argument) => listedFlags(argument, checker)).forEach(add);
    if (!ts.isCallExpression(node) || node.arguments.length === 0) return;
    const method = memberName(node.expression);
    if (method === "startsWith") add(textOf(node.arguments[0]).replace(/=$/u, ""));
    if (!LOOKUPS.has(method)) return;
    add(textOf(node.arguments[0]));
    listedFlags(node.expression.expression, checker).forEach(add);
  });
  return flags;
}

export function mentionedFlags(fileName, sourceText) {
  const flags = new Set();
  walk(parseSource(fileName, sourceText), (node) => {
    if (isTextLiteral(node) && FLAG.test(node.text)) flags.add(node.text);
    if (ts.isElementAccessExpression(node) && FLAG.test(`--${memberName(node)}`)) flags.add(`--${memberName(node)}`);
  });
  return flags;
}

export function isCli(fileName, sourceText) {
  if (sourceText.startsWith("#!")) return true;
  const { source, checker } = scriptOf(fileName, sourceText);
  const { named, namespaces } = moduleBindings(source, PROCESS_MODULES, new Set(["argv"]));
  if (named.size > 0) return true;
  if (parseArgsCalls(source).some((call) => !propertiesOf(call.arguments[0], checker).some((property) => nameOfProperty(property) === "args"))) return true;
  const isProcess = (node) => {
    const target = resolved(node, checker);
    if (target === undefined) return false;
    if (ts.isIdentifier(target)) return target.text === "process" || namespaces.has(target.text);
    return memberName(target) === "process" && target.expression.getText() === "globalThis";
  };
  let cli = false;
  walk(source, (node) => {
    if (memberName(node) === "argv" && isProcess(node.expression)) cli = true;
    if (ts.isVariableDeclaration(node) && ts.isObjectBindingPattern(node.name) && isProcess(node.initializer) && node.name.elements.some((element) => (element.propertyName ?? element.name).getText() === "argv")) cli = true;
  });
  return cli;
}

export const isPythonCli = (sourceText) => PYTHON_CLI.test(sourceText);

export function localImports(fileName, sourceText) {
  const imports = [];
  walk(parseSource(fileName, sourceText), (node) => {
    const specifier = ts.isImportDeclaration(node) || ts.isExportDeclaration(node)
      ? node.moduleSpecifier
      : ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword ? node.arguments[0] : undefined;
    if (isTextLiteral(specifier) && specifier.text.startsWith(".")) imports.push(path.posix.normalize(path.posix.join(path.posix.dirname(fileName), specifier.text)));
  });
  return imports;
}
