import path from "node:path";
import ts from "typescript";
import { constInitializer, declarationOf, isFunctionLike, isTextLiteral, lineOf, memberName, moduleBindings, parseSource, singleFileChecker, walk, withoutTransparentWrappers } from "./typescript-ast.mjs";

const OPTIONS_AT = new Map([["readInput", 1], ["requireInput", 2], ["optionalInput", 2]]);
const UNTRACEABLE = Object.freeze({ how: "untraceable" });
const ABSENT = Object.freeze({ how: "absent" });
const UNCHECKED = Object.freeze({ how: "unchecked" });

function readerNames(source, fileName, readerModule) {
  const directory = path.posix.dirname(fileName);
  const isReader = (specifier) => specifier.startsWith(".") && path.posix.normalize(path.posix.join(directory, specifier)) === readerModule;
  const { named, namespaces } = moduleBindings(source, { has: isReader }, OPTIONS_AT);
  return (callee) => {
    if (ts.isIdentifier(callee)) return named.get(callee.text);
    const member = memberName(callee);
    return member !== null && ts.isIdentifier(callee.expression) && namespaces.has(callee.expression.text) ? member : undefined;
  };
}

const isFreeze = (node) => ts.isCallExpression(node) && node.expression.getText() === "Object.freeze" && node.arguments.length === 1;

function resolver(checker) {
  return function resolve(expression) {
    const node = withoutTransparentWrappers(expression);
    if (isFreeze(node)) return resolve(node.arguments[0]);
    if (!ts.isIdentifier(node)) return node;
    const initializer = constInitializer(checker, node);
    return initializer === null ? node : resolve(initializer);
  };
}

function propertiesOf(expression, resolve) {
  const literal = resolve(expression);
  if (!ts.isObjectLiteralExpression(literal)) return null;
  const properties = new Map();
  for (const property of literal.properties) {
    if (ts.isSpreadAssignment(property)) {
      const spread = propertiesOf(property.expression, resolve);
      if (spread === null) return null;
      for (const [name, value] of spread) properties.set(name, value);
    } else if (ts.isIdentifier(property.name) || isTextLiteral(property.name)) {
      properties.set(property.name.text, ts.isPropertyAssignment(property) ? property.initializer : ts.isShorthandPropertyAssignment(property) ? property.name : property);
    } else {
      return null;
    }
  }
  return properties;
}

function canReject(fn) {
  let rejects = false;
  walk(fn.body, (node) => {
    if (ts.isCallExpression(node) || ts.isNewExpression(node) || ts.isThrowStatement(node)) rejects = true;
  });
  return rejects;
}

function parseProblem(expression, { checker, resolve }) {
  const node = resolve(expression);
  if (isFunctionLike(node) || ts.isMethodDeclaration(node)) return canReject(node) ? null : UNCHECKED;
  if (node.kind === ts.SyntaxKind.NullKeyword || ts.isVoidExpression(node)) return ABSENT;
  if (!ts.isIdentifier(node)) return null;
  const declaration = declarationOf(checker, node);
  if (declaration === null) return node.text === "undefined" ? ABSENT : UNCHECKED;
  if (isFunctionLike(declaration)) return canReject(declaration) ? null : UNCHECKED;
  const hasDefault = (ts.isParameter(declaration) || ts.isBindingElement(declaration)) && declaration.initializer !== undefined;
  return hasDefault ? parseProblem(declaration.initializer, { checker, resolve }) : null;
}

function callProblem(call, optionsAt, scope) {
  if (call.arguments.slice(0, optionsAt + 1).some(ts.isSpreadElement)) return UNTRACEABLE;
  const options = call.arguments[optionsAt];
  if (options === undefined) return null;
  const properties = propertiesOf(options, scope.resolve);
  if (properties === null) return UNTRACEABLE;
  if (!properties.has("kind")) return null;
  const kind = scope.resolve(properties.get("kind"));
  if (isTextLiteral(kind) && kind.text !== "json") return null;
  const problem = properties.has("parse") ? parseProblem(properties.get("parse"), scope) : ABSENT;
  return problem === ABSENT && !isTextLiteral(kind) ? UNTRACEABLE : problem;
}

export function unshapedJsonReads(fileName, sourceText, readerModule) {
  const source = parseSource(fileName, sourceText);
  const readerOf = readerNames(source, fileName, readerModule);
  const checker = singleFileChecker(source);
  const scope = { checker, resolve: resolver(checker) };
  const findings = [];
  walk(source, (node) => {
    if (!ts.isCallExpression(node)) return;
    const reader = readerOf(withoutTransparentWrappers(node.expression));
    const problem = OPTIONS_AT.has(reader) ? callProblem(node, OPTIONS_AT.get(reader), scope) : null;
    if (problem !== null) findings.push({ file: fileName, line: lineOf(source, node), reader, how: problem.how });
  });
  return findings;
}
