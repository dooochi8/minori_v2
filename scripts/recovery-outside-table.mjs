import path from "node:path";
import ts from "typescript";
import { createProjectProgram } from "./typescript-project.mjs";
import { EQUALITY_OPERATORS, INEQUALITY_OPERATORS, constInitializer, declarationOf, isTextLiteral, lineOf, memberName, resolveAlias, unionMembers, walk, withoutTransparentWrappers } from "./typescript-ast.mjs";

const PROJECT = "apps/client";
const SOURCE_DIRECTORY = `${PROJECT}/app/`;
const TABLE_DIRECTORY = `${SOURCE_DIRECTORY}acceptance-recovery/`;
const ACCEPTANCE_UNKNOWN = "acceptance_unknown";
const SHORT_UNKNOWN = "unknown";
const RUN_STATES = new Set(["submitting", "pending", "observation_failed", "unreadable"]);
const HANDLER = /^on[A-Z]/u;
const OPERATION_ATTRIBUTES = /^(?:on[A-Z]|to$|href$)/u;
const OPERATION_PROPERTIES = /^(?:on[A-Z]|button$|operations$)/u;
const RECOVERY_HANDLERS = new Set(["confirmUnknown", "discardUnknown"]);
const RELEASE_STEPS = new Set(["ask", "release"]);
const LIST_METHODS = new Set(["has", "includes"]);
const NEITHER = { whenTrue: false, whenFalse: false };

const swapped = ({ whenTrue, whenFalse }) => ({ whenTrue: whenFalse, whenFalse: whenTrue });
const either = (left, right) => ({ whenTrue: left.whenTrue || right.whenTrue, whenFalse: left.whenFalse || right.whenFalse });
const nameText = (name) => (name !== undefined && (ts.isIdentifier(name) || isTextLiteral(name)) ? name.text : "");
const isNothing = (node) => node.kind === ts.SyntaxKind.NullKeyword || (ts.isIdentifier(node) && node.text === "undefined");

function recoveryReader(checker, inTable) {
  const declaredInTable = (symbol) => resolveAlias(symbol, checker)?.declarations?.some((declaration) => inTable(declaration.getSourceFile())) === true;

  function literalsOf(type) {
    return unionMembers(checker.getBaseConstraintOfType(type) ?? type).filter((part) => part.isStringLiteral()).map((part) => part.value);
  }

  function declaredLiterals(expression) {
    const target = withoutTransparentWrappers(expression);
    const symbol = checker.getSymbolAtLocation(ts.isPropertyAccessExpression(target) ? target.name : target);
    const owner = ts.isPropertyAccessExpression(target) ? checker.getSymbolAtLocation(target.expression) : undefined;
    const ownerKinds = owner === undefined ? [] : unionMembers(checker.getTypeOfSymbol(owner))
      .flatMap((part) => checker.getPropertyOfType(part, target.name.text) ?? []).flatMap((property) => literalsOf(checker.getTypeOfSymbol(property)));
    return new Set([...literalsOf(checker.getTypeAtLocation(target)), ...(symbol === undefined ? [] : literalsOf(checker.getTypeOfSymbol(symbol))), ...ownerKinds]);
  }

  function isUnknownOf(value, member) {
    if (member === ACCEPTANCE_UNKNOWN) return true;
    return member === SHORT_UNKNOWN && [...declaredLiterals(value)].some((literal) => RUN_STATES.has(literal));
  }

  const isRecovery = (expression) => unionMembers(checker.getTypeAtLocation(expression)).some((part) => declaredInTable(part.aliasSymbol ?? part.getSymbol()) && checker.getPropertyOfType(part, "operations") !== undefined);

  function comparison(left, right) {
    for (const [value, other] of [[left, right], [right, left]]) {
      if (isNothing(withoutTransparentWrappers(other)) && isRecovery(value)) return { whenTrue: false, whenFalse: true };
      const [member, ...rest] = literalsOf(checker.getTypeAtLocation(other));
      if (rest.length === 0 && isUnknownOf(value, member)) return { whenTrue: true, whenFalse: false };
    }
    return NEITHER;
  }

  function listed(list, value) {
    const members = [];
    const initializer = ts.isIdentifier(list) ? constInitializer(checker, list) : list;
    if (initializer !== null) walk(initializer, (node) => { if (isTextLiteral(node)) members.push(node.text); });
    return members.some((member) => isUnknownOf(value, member));
  }

  function reading(condition) {
    const target = withoutTransparentWrappers(condition);
    if (ts.isPrefixUnaryExpression(target) && target.operator === ts.SyntaxKind.ExclamationToken) return swapped(reading(target.operand));
    if (ts.isBinaryExpression(target)) {
      const { left, operatorToken: { kind }, right } = target;
      if (EQUALITY_OPERATORS.has(kind)) return comparison(left, right);
      if (INEQUALITY_OPERATORS.has(kind)) return swapped(comparison(left, right));
      const joined = kind === ts.SyntaxKind.BarBarToken || kind === ts.SyntaxKind.AmpersandAmpersandToken;
      return joined ? either(reading(left), reading(right)) : NEITHER;
    }
    if (ts.isCallExpression(target) && target.arguments.length === 1 && LIST_METHODS.has(memberName(target.expression))) {
      return { whenTrue: listed(withoutTransparentWrappers(target.expression.expression), target.arguments[0]), whenFalse: false };
    }
    if (isRecovery(target)) return { whenTrue: true, whenFalse: false };
    const initializer = ts.isIdentifier(target) ? constInitializer(checker, target) : null;
    return initializer === null ? NEITHER : reading(initializer);
  }

  function isRecoveryStep(identifier) {
    return RECOVERY_HANDLERS.has(identifier.text) || (RELEASE_STEPS.has(identifier.text) && declaredInTable(checker.getSymbolAtLocation(identifier)));
  }

  function sameFileBody(identifier) {
    const declaration = declarationOf(checker, identifier);
    return declaration?.getSourceFile() === identifier.getSourceFile() ? declaration.body ?? declaration.initializer : undefined;
  }

  function recovers(handler, seen = new Set()) {
    if (handler === undefined || seen.has(handler)) return false;
    seen.add(handler);
    const identifiers = [];
    walk(handler, (node) => { if (ts.isIdentifier(node)) identifiers.push(node); });
    return identifiers.some((identifier) => isRecoveryStep(identifier) || recovers(sameFileBody(identifier), seen));
  }

  return {
    reading,
    isUnknownOf,
    literalsOf: (node) => literalsOf(checker.getTypeAtLocation(node)),
    isTablePart: (tag) => ts.isIdentifier(tag.tagName) && declaredInTable(checker.getSymbolAtLocation(tag.tagName)),
    isTableMember: (owner, name) => unionMembers(checker.getNonNullableType(checker.getTypeAtLocation(owner))).some((part) => declaredInTable(checker.getPropertyOfType(part, name))),
    recovers,
  };
}

const isJsxTag = (node) => ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node);

function offersOperation(node, reader) {
  if (node === undefined) return false;
  if (isJsxTag(node)) {
    if (reader.isTablePart(node)) return false;
    if (node.attributes.properties.some((attribute) => ts.isJsxAttribute(attribute) && OPERATION_ATTRIBUTES.test(nameText(attribute.name)))) return true;
  }
  if (ts.isObjectLiteralExpression(node) && node.properties.some((property) => OPERATION_PROPERTIES.test(nameText(property.name)))) return true;
  return ts.forEachChild(node, (child) => offersOperation(child, reader) || undefined) === true;
}

const lastStatement = (statement) => (ts.isBlock(statement) ? statement.statements.at(-1) : statement);
const leaves = (statement) => statement !== undefined && [ts.isReturnStatement, ts.isThrowStatement, ts.isBreakStatement, ts.isContinueStatement].some((guard) => guard(lastStatement(statement) ?? statement));

function statementsAfter(statement) {
  const { statements } = statement.parent;
  return statements === undefined ? [] : statements.slice(statements.indexOf(statement) + 1);
}

function switchedTo(node, reader) {
  const { clauses } = node.caseBlock;
  const start = clauses.findIndex((clause) => ts.isCaseClause(clause) && reader.literalsOf(clause.expression).some((member) => reader.isUnknownOf(node.expression, member)));
  if (start === -1) return [];
  const reached = [];
  for (const clause of clauses.slice(start)) {
    reached.push(...clause.statements);
    if (leaves(clause.statements.at(-1))) break;
  }
  return reached;
}

function governedNodes(node, reader) {
  if (ts.isConditionalExpression(node)) {
    const { whenTrue, whenFalse } = reader.reading(node.condition);
    return [...(whenTrue ? [node.whenTrue] : []), ...(whenFalse ? [node.whenFalse] : [])];
  }
  if (ts.isIfStatement(node)) {
    const { whenTrue, whenFalse } = reader.reading(node.expression);
    const after = (whenFalse && leaves(node.thenStatement)) || (whenTrue && leaves(node.elseStatement)) ? statementsAfter(node) : [];
    return [...(whenTrue ? [node.thenStatement] : []), ...(whenFalse ? [node.elseStatement] : []), ...after];
  }
  if (ts.isSwitchStatement(node)) return switchedTo(node, reader);
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) return reader.reading(node.left).whenTrue ? [node.right] : [];
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.BarBarToken) return reader.reading(node.left).whenFalse ? [node.right] : [];
  if (ts.isPropertyAssignment(node) && nameText(node.name) === ACCEPTANCE_UNKNOWN) return [node.initializer];
  return [];
}

function readMember(node) {
  if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) return { owner: node.expression, name: memberName(node) ?? "" };
  const isDestructured = ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent);
  return isDestructured ? { owner: node.parent, name: nameText(node.propertyName ?? node.name) } : { owner: node, name: "" };
}

function tableRead(node, reader) {
  const { owner, name } = readMember(node);
  return name === "unconfirmed" || (name === "operations" && reader.isTableMember(owner, name)) ? [{ kind: "table-read", member: name }] : [];
}

function attachedHandler(node) {
  if (ts.isJsxAttribute(node)) return node.initializer !== undefined && ts.isJsxExpression(node.initializer) ? node.initializer.expression : undefined;
  return ts.isPropertyAssignment(node) ? node.initializer : undefined;
}

function attachesRecovery(node, reader) {
  const handler = attachedHandler(node);
  if (handler === undefined || !HANDLER.test(nameText(node.name)) || !reader.recovers(handler)) return false;
  const tag = ts.findAncestor(node, isJsxTag);
  return tag === undefined || !reader.isTablePart(tag);
}

function findingsIn(node, reader) {
  const attached = attachesRecovery(node, reader) ? [{ kind: "own-handler" }] : [];
  return [...tableRead(node, reader), ...attached, ...(governedNodes(node, reader).some((governed) => offersOperation(governed, reader)) ? [{ kind: "own-operation" }] : [])];
}

export function recoveriesOutsideTable({ root, virtualFiles = new Map() }) {
  const program = createProjectProgram(root, PROJECT, virtualFiles);
  const relative = (source) => path.relative(root, source.fileName).split(path.sep).join("/");
  const inTable = (source) => relative(source).startsWith(TABLE_DIRECTORY);
  const reader = recoveryReader(program.getTypeChecker(), inTable);
  const files = [];
  const findings = [];
  for (const source of program.getSourceFiles()) {
    const file = relative(source);
    if (!file.startsWith(SOURCE_DIRECTORY) || source.isDeclarationFile || inTable(source)) continue;
    files.push(file);
    walk(source, (node) => {
      for (const found of findingsIn(node, reader)) findings.push({ file, line: lineOf(source, node), ...found });
    });
  }
  return { files, findings };
}

const EXPLANATIONS = {
  "own-operation": () => "受付不明のときに出す操作（ボタン・リンク）を、この画面だけで決めている",
  "own-handler": () => "受付の確かめ直しか解除を、回復の部品の外のボタンへ付けている",
  "table-read": ({ member }) => `回復の表の ${member} を画面で読んで、出す操作や文を選んでいる`,
};

export function explainRecoveryOutsideTable(found) {
  return `${found.file}:${found.line} ${EXPLANATIONS[found.kind](found)}。` +
    "画面ごとに回復を書くと、確かめ直しが断られたときの操作が抜けて行き止まりになる（HIRANO-946・HIRANO-967・HIRANO-970）。" +
    "状態ごとの文と操作は acceptance-recovery/table.ts の表に書き、画面は TextRecoveryGuide か ImageRecoveryGuide を置く。この App だけ違うなら、表に型つきの例外を足す";
}
