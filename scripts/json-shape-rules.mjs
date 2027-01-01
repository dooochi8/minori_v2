import ts from "typescript";
import { localImports, nameOfProperty, resolved } from "./cli-arguments.mjs";
import { SHORT_CIRCUIT_OPERATORS, declarationOf, isFunctionLike, isTextLiteral, lineOf, memberName, parseSource, singleFileChecker, walk } from "./typescript-ast.mjs";

const ABSENT = "absent";
const UNCHECKED = "unchecked";

function propertyOf(table, name) {
  const property = table.properties.findLast((candidate) => nameOfProperty(candidate) === name);
  if (property === undefined) return undefined;
  if (ts.isPropertyAssignment(property)) return property.initializer;
  return ts.isShorthandPropertyAssignment(property) ? property.name : property;
}

function canReject(fn) {
  const returnsLater = fn.asteriskToken !== undefined || fn.modifiers?.some(({ kind }) => kind === ts.SyntaxKind.AsyncKeyword);
  if (returnsLater || fn.body === undefined) return false;
  let rejects = false;
  walk(fn.body, (node) => {
    if (ts.isCallExpression(node) || ts.isNewExpression(node) || ts.isThrowStatement(node)) rejects = true;
  });
  return rejects;
}

function parseProblem(expression, checker, visited = []) {
  const node = resolved(expression, checker);
  if (visited.includes(node)) return UNCHECKED;
  const problemOf = (next) => parseProblem(next, checker, [...visited, node]);
  const isGlobal = (owner) => ts.isIdentifier(owner) && declarationOf(checker, owner) === null;
  if (node.kind === ts.SyntaxKind.NullKeyword || ts.isVoidExpression(node)) return ABSENT;
  if (isFunctionLike(node) || ts.isMethodDeclaration(node)) return canReject(node) ? null : UNCHECKED;
  if (ts.isConditionalExpression(node)) return problemOf(node.whenTrue) ?? problemOf(node.whenFalse);
  if (ts.isBinaryExpression(node) && SHORT_CIRCUIT_OPERATORS.has(node.operatorToken.kind)) {
    const left = problemOf(node.left);
    const isReplaced = left === ABSENT && node.operatorToken.kind !== ts.SyntaxKind.AmpersandAmpersandToken;
    return (isReplaced ? null : left) ?? problemOf(node.right);
  }
  const member = memberName(node);
  if (member !== null) {
    const owner = resolved(node.expression, checker);
    const value = ts.isObjectLiteralExpression(owner) ? propertyOf(owner, member) : undefined;
    return value === undefined ? (isGlobal(owner) ? UNCHECKED : null) : problemOf(value);
  }
  if (!ts.isIdentifier(node)) return null;
  if (isGlobal(node)) return node.text === "undefined" ? ABSENT : UNCHECKED;
  const declaration = declarationOf(checker, node);
  const value = isFunctionLike(declaration) ? declaration : declaration.initializer;
  return value === undefined ? null : problemOf(value);
}

export function unshapedJsonReads(fileName, sourceText, readerModule) {
  if (!localImports(fileName, sourceText).includes(readerModule)) return [];
  const source = parseSource(fileName, sourceText);
  const checker = singleFileChecker(source);
  const findings = [];
  walk(source, (node) => {
    if (!ts.isObjectLiteralExpression(node)) return;
    const kind = propertyOf(node, "kind");
    if (kind === undefined) return;
    const resolvedKind = resolved(kind, checker);
    if (!isTextLiteral(resolvedKind) || resolvedKind.text !== "json") return;
    const parse = propertyOf(node, "parse");
    const how = parse === undefined ? ABSENT : parseProblem(parse, checker);
    if (how !== null) findings.push({ file: fileName, line: lineOf(source, node), how });
  });
  return findings;
}
