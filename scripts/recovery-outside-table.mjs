import path from "node:path";
import ts from "typescript";
import { createProjectProgram } from "./typescript-project.mjs";
import { EQUALITY_OPERATORS, INEQUALITY_OPERATORS, SHORT_CIRCUIT_OPERATORS, constInitializer, declarationOf, isFunctionLike, isTextLiteral, lineOf, memberName, outermostTransparentWrapper, resolveAlias, returnedExpressions, unionMembers, walk, withoutTransparentWrappers } from "./typescript-ast.mjs";

const PROJECT = "apps/client";
const SOURCE_DIRECTORY = `${PROJECT}/app/`;
const TABLE_DIRECTORY = `${SOURCE_DIRECTORY}acceptance-recovery/`;
const ACCEPTANCE_UNKNOWN = "acceptance_unknown";
const SIBLINGS_OF_SHORT_NAMES = new Map([
  ["unknown", new Set(["observation_failed", "unreadable"])],
  ["unreadable", new Set(["unknown"])],
  ["conflict", new Set(["garden_stopped"])],
]);
const OPERATION_TAGS = new Set(["a", "button"]);
const OPERATION_ATTRIBUTES = /^(?:on[A-Z]|to$|href$)/u;
const OPERATION_PROPERTIES = /^(?:on[A-Z]|button$|operations$)/u;
const STEPS = new Set(["confirmUnknown", "discardUnknown", "startOver", "ask", "release"]);
const TABLE_MEMBERS = new Set(["operations", "notes", "message", "focus", "situation"]);
const POLICIES = "ACCEPTANCE_RECOVERY";
const MEMOIZERS = new Set(["useCallback"]);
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
    const siblings = SIBLINGS_OF_SHORT_NAMES.get(member);
    return siblings !== undefined && [...declaredLiterals(value)].some((literal) => siblings.has(literal));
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
    if (ts.isCallExpression(target)) {
      const [answer, ...others] = returnedExpressions(functionOf(target.expression) ?? {});
      return answer === undefined || others.length > 0 ? NEITHER : reading(answer);
    }
    if (isRecovery(target)) return { whenTrue: true, whenFalse: false };
    const initializer = ts.isIdentifier(target) ? constInitializer(checker, target) : null;
    return initializer === null ? NEITHER : reading(initializer);
  }

  function functionOf(callee) {
    const target = withoutTransparentWrappers(callee);
    const name = ts.isPropertyAccessExpression(target) ? target.name : target;
    const declaration = ts.isIdentifier(name) ? declarationOf(checker, name) : null;
    if (declaration === null || declaration.getSourceFile().isDeclarationFile || inTable(declaration.getSourceFile())) return undefined;
    const initializer = declaration.initializer === undefined ? declaration : withoutTransparentWrappers(declaration.initializer);
    return initializer.body === undefined ? undefined : initializer;
  }

  return {
    reading,
    isUnknownOf,
    literalsOf: (node) => literalsOf(checker.getTypeAtLocation(node)),
    functionOf,
    declaredInTable: (identifier) => declaredInTable(checker.getSymbolAtLocation(identifier)),
    isTableCall: ({ expression }) => ts.isIdentifier(expression) && declaredInTable(checker.getSymbolAtLocation(expression)),
    isTablePart: (tag) => ts.isIdentifier(tag.tagName) && declaredInTable(checker.getSymbolAtLocation(tag.tagName)),
    isTableMember: (owner, name) => unionMembers(checker.getNonNullableType(checker.getTypeAtLocation(owner))).some((part) => declaredInTable(checker.getPropertyOfType(part, name))),
  };
}

const isJsxTag = (node) => ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node);

function shownElsewhere(node, checker, reader) {
  if (isJsxTag(node)) return reader.functionOf(node.tagName);
  if (ts.isCallExpression(node)) return reader.functionOf(node.expression);
  const isValue = ts.isIdentifier(node) && (ts.isJsxExpression(node.parent) || ts.isConditionalExpression(node.parent) || ts.isBinaryExpression(node.parent) || ts.isReturnStatement(node.parent));
  return isValue ? constInitializer(checker, node) ?? undefined : undefined;
}

function offersOperation(node, checker, reader, seen = new Set()) {
  if (node === undefined || seen.has(node)) return false;
  seen.add(node);
  if (isJsxTag(node)) {
    if (reader.isTablePart(node)) return false;
    if (OPERATION_TAGS.has(nameText(node.tagName))) return true;
    if (node.attributes.properties.some((attribute) => ts.isJsxAttribute(attribute) && OPERATION_ATTRIBUTES.test(nameText(attribute.name)))) return true;
  }
  if (ts.isObjectLiteralExpression(node) && node.properties.some((property) => OPERATION_PROPERTIES.test(nameText(property.name)))) return true;
  return offersOperation(shownElsewhere(node, checker, reader), checker, reader, seen)
    || ts.forEachChild(node, (child) => offersOperation(child, checker, reader, seen) || undefined) === true;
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
  if (ts.isJsxAttribute(node) && nameText(node.name) === "hidden" && node.initializer !== undefined && ts.isJsxExpression(node.initializer) && node.initializer.expression !== undefined) {
    const tag = node.parent.parent;
    return reader.reading(node.initializer.expression).whenFalse ? [ts.isJsxOpeningElement(tag) ? tag.parent : tag] : [];
  }
  return [];
}

function readMember(node) {
  if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) return { owner: node.expression, name: memberName(node) ?? "" };
  const isDestructured = ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent);
  return isDestructured ? { owner: node.parent, name: nameText(node.propertyName ?? node.name) } : { owner: node, name: "" };
}

function tableRead(node, reader) {
  if (ts.isIdentifier(node) && node.text === POLICIES && !ts.isImportSpecifier(node.parent) && reader.declaredInTable(node)) return [{ kind: "table-read", member: POLICIES }];
  const { owner, name } = readMember(node);
  return TABLE_MEMBERS.has(name) && reader.isTableMember(owner, name) ? [{ kind: "table-read", member: name }] : [];
}

const isFunction = (node) => isFunctionLike(node) || ts.isMethodDeclaration(node);
const isWrapper = (node) => [ts.isParenthesizedExpression, ts.isAsExpression, ts.isNonNullExpression, ts.isSatisfiesExpression].some((guard) => guard(node));
const isChoice = (node) => ts.isConditionalExpression(node) || (ts.isBinaryExpression(node) && SHORT_CIRCUIT_OPERATORS.has(node.operatorToken.kind));
const rendersOrHooks = (name) => /^(?:use)?[A-Z]/u.test(name);

function stepTracer(checker, reader, sources) {
  const usages = new Map();
  for (const source of sources) {
    walk(source, (node) => {
      if (ts.isIdentifier(node)) usages.set(node.text, [...usages.get(node.text) ?? [], node]);
    });
  }
  const declared = (symbol) => resolveAlias(symbol, checker)?.declarations?.[0];

  function usedAs(identifier) {
    const { parent } = identifier;
    if (ts.isShorthandPropertyAssignment(parent)) return [declared(checker.getShorthandAssignmentValueSymbol(parent)), identifier];
    if (ts.isBindingElement(parent) && ts.isObjectBindingPattern(parent.parent) && (parent.propertyName ?? parent.name) === identifier) {
      return [declared(checker.getPropertyOfType(checker.getTypeAtLocation(parent.parent), identifier.text)), parent];
    }
    const isAccess = ts.isPropertyAccessExpression(parent) && parent.name === identifier;
    return [declared(checker.getSymbolAtLocation(identifier)), isAccess ? parent : identifier];
  }

  function strayUses(name, seen) {
    const declaration = name.parent;
    if (seen.has(declaration)) return [];
    seen.add(declaration);
    return (usages.get(name.text) ?? []).filter((identifier) => identifier !== name).flatMap((identifier) => {
      const [target, use] = usedAs(identifier);
      return target === declaration && !ts.isImportSpecifier(identifier.parent) ? strays(use, seen) : [];
    });
  }

  function straysFromFunction(fn, step, seen) {
    const { parent } = fn;
    const name = fn.name ?? (ts.isVariableDeclaration(parent) ? parent.name : undefined);
    if (name !== undefined && ts.isIdentifier(name)) return rendersOrHooks(name.text) ? [step] : strayUses(name, seen);
    return strays(fn, seen);
  }

  function straysFromObject(literal, name, seen) {
    const holder = outermostTransparentWrapper(literal).parent;
    const isNamed = ts.isVariableDeclaration(holder) || ts.isReturnStatement(holder) || ts.isArrowFunction(holder);
    return isNamed ? strayUses(name, seen) : strays(literal, seen);
  }

  function strays(use, seen = new Set()) {
    const { parent } = use;
    if (ts.isBindingElement(use)) return ts.isIdentifier(use.name) ? strayUses(use.name, seen) : [use];
    if (ts.isShorthandPropertyAssignment(parent)) return straysFromObject(parent.parent, parent.name, seen);
    if (ts.isPropertyAssignment(parent)) return straysFromObject(parent.parent, parent.name, seen);
    if (ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)) return strayUses(parent.name, seen);
    if (ts.isCallExpression(parent) && parent.expression === use) {
      const runner = ts.findAncestor(parent, isFunction);
      return runner === undefined ? [use] : straysFromFunction(runner, use, seen);
    }
    if (ts.isCallExpression(parent) && reader.isTableCall(parent)) return [];
    if (ts.isCallExpression(parent) && MEMOIZERS.has(nameText(parent.expression))) return strays(parent, seen);
    if (ts.isJsxExpression(parent) && ts.isJsxAttribute(parent.parent)) return reader.isTablePart(ts.findAncestor(parent, isJsxTag)) ? [] : [use];
    return isWrapper(parent) || isChoice(parent) ? strays(parent, seen) : [use];
  }

  return (node) => {
    const { owner, name } = readMember(node);
    return STEPS.has(name) && reader.isTableMember(owner, name) ? strays(node) : [];
  };
}

function findingsIn(node, checker, reader) {
  const operated = governedNodes(node, reader).some((governed) => offersOperation(governed, checker, reader));
  return [...tableRead(node, reader), ...(operated ? [{ kind: "own-operation" }] : [])];
}

export function recoveriesOutsideTable({ root, virtualFiles = new Map() }) {
  const program = createProjectProgram(root, PROJECT, virtualFiles);
  const relative = (source) => path.relative(root, source.fileName).split(path.sep).join("/");
  const inTable = (source) => relative(source).startsWith(TABLE_DIRECTORY);
  const checker = program.getTypeChecker();
  const reader = recoveryReader(checker, inTable);
  const sources = program.getSourceFiles().filter((source) => relative(source).startsWith(SOURCE_DIRECTORY) && !source.isDeclarationFile && !inTable(source));
  const straySteps = stepTracer(checker, reader, sources);
  const findings = new Map();
  const report = (node, found) => {
    const source = node.getSourceFile();
    const located = { file: relative(source), line: lineOf(source, node), ...found };
    findings.set(JSON.stringify(located), located);
  };
  for (const source of sources) {
    walk(source, (node) => {
      for (const found of findingsIn(node, checker, reader)) report(node, found);
      for (const stray of straySteps(node)) report(stray, { kind: "own-handler" });
    });
  }
  return { files: sources.map(relative), findings: [...findings.values()].sort((left, right) => left.file.localeCompare(right.file) || left.line - right.line) };
}

const EXPLANATIONS = {
  "own-operation": () => "受付不明のときに出す操作（ボタン・リンク）を、この画面だけで決めている",
  "own-handler": () => "受付の確かめ直し・解除・開けない結果からの戻り方を、回復の部品の外へ渡すか、操作を待たずに呼んでいる",
  "table-read": ({ member }) => `回復の表の ${member} を画面で読んで、出す操作や文を選んでいる`,
};

export function explainRecoveryOutsideTable(found) {
  return `${found.file}:${found.line} ${EXPLANATIONS[found.kind](found)}。` +
    "画面ごとに回復を書くと、確かめ直しが断られたときの操作が抜けて行き止まりになる（HIRANO-946・HIRANO-967・HIRANO-970）。" +
    "状態ごとの文と操作は acceptance-recovery/table.ts の表に書き、画面は TextRecoveryGuide・ImageRecoveryGuide・RefusedRunGuide のどれかを置く。この App だけ違うなら、表に型つきの例外を足す";
}
