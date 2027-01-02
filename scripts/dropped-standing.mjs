import ts from "typescript";
import { COMPARISON_OPERATORS, EQUALITY_OPERATORS, INEQUALITY_OPERATORS, isJoinedBy, isNegation, leavesBlock, memberName, outermostTransparentWrapper, valueKey, walk, withoutTransparentWrappers } from "./typescript-ast.mjs";

const TAG = "kind";
const AND = ts.SyntaxKind.AmpersandAmpersandToken;
const OR = ts.SyntaxKind.BarBarToken;

const isTagName = (name) => (ts.isIdentifier(name) || ts.isStringLiteral(name)) && name.text === TAG;
const isStatementList = (node) => ts.isBlock(node) || ts.isCaseOrDefaultClause(node);

function onlyMember(expression, reader) {
  const members = reader.remainingMembers(withoutTransparentWrappers(expression));
  return members.length === 1 ? members[0] : null;
}

function createdKind(node, reader) {
  const tag = ts.isObjectLiteralExpression(node) ? node.properties.find((property) => ts.isPropertyAssignment(property) && isTagName(property.name)) : undefined;
  return tag === undefined ? null : onlyMember(tag.initializer, reader);
}

function taggedValue(expression) {
  const target = withoutTransparentWrappers(expression);
  return memberName(target) === TAG ? withoutTransparentWrappers(target.expression) : null;
}

function comparedKind(target, truth, reader) {
  const equal = EQUALITY_OPERATORS.has(target.operatorToken.kind);
  if (!equal && !INEQUALITY_OPERATORS.has(target.operatorToken.kind)) return [];
  for (const [side, other] of [[target.left, target.right], [target.right, target.left]]) {
    const value = taggedValue(side);
    const kind = value === null ? null : onlyMember(other, reader);
    if (kind !== null) return [{ value, kinds: new Set([kind]), keeps: equal === truth }];
  }
  return [];
}

function settledBy(condition, truth, reader) {
  const target = withoutTransparentWrappers(condition);
  if (isNegation(target)) return settledBy(target.operand, !truth, reader);
  if (!ts.isBinaryExpression(target)) return [];
  return isJoinedBy(target, truth ? AND : OR)
    ? [target.left, target.right].flatMap((side) => settledBy(side, truth, reader))
    : comparedKind(target, truth, reader);
}

function settledByClause(clause, reader) {
  const value = taggedValue(clause.parent.parent.expression);
  if (value === null) return [];
  const clauses = [...clause.parent.clauses];
  const index = clauses.indexOf(clause);
  const entry = clauses.findLastIndex((each, at) => at < index && each.statements.length > 0 && leavesBlock(each.statements.at(-1))) + 1;
  const entering = clauses.slice(entry, index + 1);
  const defaulted = entering.some(ts.isDefaultClause);
  const listed = (defaulted ? clauses.filter((each) => !entering.includes(each)) : entering).filter(ts.isCaseClause);
  return [{ value, kinds: new Set(listed.flatMap((each) => reader.remainingMembers(each.expression))), keeps: !defaulted }];
}

function settledInside(parent, child, reader) {
  if (ts.isConditionalExpression(parent) && parent.condition !== child) return settledBy(parent.condition, parent.whenTrue === child, reader);
  if (ts.isIfStatement(parent) && parent.expression !== child) return settledBy(parent.expression, parent.thenStatement === child, reader);
  if (isJoinedBy(parent, AND, OR) && parent.right === child) return settledBy(parent.left, isJoinedBy(parent, AND), reader);
  if (!isStatementList(parent)) return [];
  const passed = parent.statements.slice(0, Math.max(parent.statements.indexOf(child), 0))
    .flatMap((statement) => (ts.isIfStatement(statement) && leavesBlock(statement.thenStatement) ? settledBy(statement.expression, false, reader) : []));
  return ts.isBlock(parent) ? passed : [...passed, ...settledByClause(parent, reader)];
}

function beside(parent, child) {
  if (ts.isIfStatement(parent)) return [parent.expression];
  if (ts.isConditionalExpression(parent)) return [parent.condition];
  if (ts.isCaseBlock(parent)) return [];
  const others = [];
  ts.forEachChild(parent, (node) => { if (node !== child) others.push(node); });
  return others;
}

function surroundings(node, reader) {
  const facts = [];
  const seen = [node];
  for (let child = node, parent = node.parent; parent && !ts.isFunctionLike(parent); child = parent, parent = parent.parent) {
    facts.push(...settledInside(parent, child, reader));
    seen.push(...beside(parent, child));
  }
  return { facts, seen };
}

const isDeclaredBy = (used, value) => (ts.isVariableDeclaration(used) || ts.isBindingElement(used)) && used.name === value;

const isMemberName = (used, value) => (ts.isPropertyAccessExpression(used) || ts.isPropertyAssignment(used)) && used.name === value;

function onlyTested(used, value) {
  return isNegation(used) || (ts.isBinaryExpression(used) && COMPARISON_OPERATORS.has(used.operatorToken.kind)) || (isJoinedBy(used, AND) && used.left === value) ||
    ((ts.isIfStatement(used) || ts.isWhileStatement(used)) && used.expression === value) || (ts.isConditionalExpression(used) && used.condition === value);
}

function readsField(nodes, key, field) {
  let found = false;
  for (const root of nodes) {
    walk(root, (node) => {
      if (found || !(ts.isIdentifier(node) || memberName(node) !== null) || valueKey(node) !== key) return;
      const value = outermostTransparentWrapper(node);
      const used = value.parent;
      const member = memberName(used);
      found = member !== null && used.expression === value ? member === field : !(onlyTested(used, value) || isDeclaredBy(used, value) || isMemberName(used, value));
    });
  }
  return found;
}

export function droppedStandings(node, reader) {
  const into = createdKind(node, reader);
  if (into === null) return [];
  const { facts, seen } = surroundings(node, reader);
  return [...Map.groupBy(facts, ({ value }) => valueKey(value))].flatMap(([key, [first, ...rest]]) => {
    const fits = (kind) => [first, ...rest].every(({ kinds, keeps }) => kinds.has(kind) === keeps);
    return reader.standingFieldsOf(first.value, TAG, fits)
      .filter(({ name }) => !readsField(seen, key, name))
      .map(({ name, members }) => ({ kind: "dropped-standing", value: `${key}.${name}`, members, into }));
  });
}
