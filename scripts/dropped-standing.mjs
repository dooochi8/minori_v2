import ts from "typescript";
import { COMPARISON_OPERATORS, EQUALITY_OPERATORS, INEQUALITY_OPERATORS, isJoinedBy, isNegation, isNothing, leavesBlock, memberName, outermostTransparentWrapper, valueKey, walk, withoutTransparentWrappers } from "./typescript-ast.mjs";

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

const noKind = () => false;

function compared(target, truth, reader) {
  const equal = EQUALITY_OPERATORS.has(target.operatorToken.kind);
  if (!equal && !INEQUALITY_OPERATORS.has(target.operatorToken.kind)) return [];
  for (const [side, other] of [[target.left, target.right], [target.right, target.left]]) {
    if (isNothing(withoutTransparentWrappers(other))) return equal === truth ? [{ value: withoutTransparentWrappers(side), fits: noKind }] : [];
    const value = taggedValue(side);
    const kind = value === null ? null : onlyMember(other, reader);
    if (kind !== null) return [{ value, fits: (each) => (each === kind) === (equal === truth) }];
  }
  return [];
}

function settledByEither(left, right) {
  const others = valuesIn(right);
  return [...valuesIn(left)].filter(([key]) => others.has(key)).map(([key, { value, fits }]) => ({ value, fits: (kind) => fits(kind) || others.get(key).fits(kind) }));
}

function settledBy(condition, truth, reader) {
  const target = withoutTransparentWrappers(condition);
  if (isNegation(target)) return settledBy(target.operand, !truth, reader);
  if (!ts.isBinaryExpression(target)) return truth ? [] : [{ value: target, fits: noKind }];
  if (!isJoinedBy(target, AND, OR)) return compared(target, truth, reader);
  const [left, right] = [target.left, target.right].map((side) => settledBy(side, truth, reader));
  return isJoinedBy(target, truth ? AND : OR) ? [...left, ...right] : settledByEither(left, right);
}

function valuesIn(facts) {
  return new Map([...Map.groupBy(facts, ({ value }) => valueKey(value))]
    .map(([key, about]) => [key, { value: about[0].value, fits: (kind) => about.every(({ fits }) => fits(kind)) }]));
}

function enteringClauses(clause) {
  const clauses = [...clause.parent.clauses];
  const index = clauses.indexOf(clause);
  const left = clauses.findLastIndex((each, at) => at < index && each.statements.length > 0 && leavesBlock(each.statements.at(-1)));
  return clauses.slice(left + 1, index + 1);
}

function settledByClause(clause, reader) {
  const value = taggedValue(clause.parent.parent.expression);
  if (value === null) return [];
  const entering = enteringClauses(clause);
  const defaulted = entering.some(ts.isDefaultClause);
  const listed = (defaulted ? clause.parent.clauses.filter((each) => !entering.includes(each)) : entering).filter(ts.isCaseClause);
  const kinds = new Set(listed.flatMap((each) => reader.remainingMembers(each.expression)));
  return [{ value, fits: (kind) => kinds.has(kind) !== defaulted }];
}

function settledByPassing(statement, reader) {
  if (ts.isBlock(statement)) return statement.statements.flatMap((each) => settledByPassing(each, reader));
  if (!ts.isIfStatement(statement)) return [];
  const { expression, thenStatement, elseStatement } = statement;
  if (leavesBlock(thenStatement)) return [...settledBy(expression, false, reader), ...(elseStatement ? settledByPassing(elseStatement, reader) : [])];
  return elseStatement && leavesBlock(elseStatement) ? [...settledBy(expression, true, reader), ...settledByPassing(thenStatement, reader)] : [];
}

function settledInside(parent, child, reader) {
  if (ts.isConditionalExpression(parent) && parent.condition !== child) return settledBy(parent.condition, parent.whenTrue === child, reader);
  if (ts.isIfStatement(parent) && parent.expression !== child) return settledBy(parent.expression, parent.thenStatement === child, reader);
  if (isJoinedBy(parent, AND, OR) && parent.right === child) return settledBy(parent.left, isJoinedBy(parent, AND), reader);
  if (!isStatementList(parent)) return [];
  const passed = parent.statements.slice(0, Math.max(parent.statements.indexOf(child), 0)).flatMap((statement) => settledByPassing(statement, reader));
  return ts.isBlock(parent) ? passed : [...passed, ...settledByClause(parent, reader)];
}

function passedParts(statement) {
  if (ts.isBlock(statement)) return statement.statements.flatMap(passedParts);
  if (!ts.isIfStatement(statement)) return [statement];
  const branches = [statement.thenStatement, statement.elseStatement].filter((branch) => branch !== undefined && !leavesBlock(branch));
  return [statement.expression, ...branches.flatMap(passedParts)];
}

function beside(parent, child) {
  if (ts.isIfStatement(parent)) return [parent.expression];
  if (ts.isConditionalExpression(parent)) return [parent.condition];
  if (ts.isCaseBlock(parent)) return enteringClauses(child).slice(0, -1);
  if (isStatementList(parent)) {
    const at = parent.statements.indexOf(child);
    return [...parent.statements.slice(0, Math.max(at, 0)).flatMap(passedParts), ...parent.statements.slice(at + 1)];
  }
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

const isDeclaredBy = (used, value) => (ts.isVariableDeclaration(used) && used.name === value) || (ts.isBindingElement(used) && (used.name === value || used.propertyName === value));

const isMemberName = (used, value) => (ts.isPropertyAccessExpression(used) || ts.isPropertyAssignment(used) || ts.isJsxAttribute(used)) && used.name === value;

const isInType = (used) => ts.isTypeQueryNode(used) || ts.isPropertySignature(used);

const isReplaced = (used, value) => isJoinedBy(used, ts.SyntaxKind.EqualsToken) && used.left === value;

const NAMED_VALUES = [ts.isIdentifier, ts.isPropertyAccessExpression, ts.isElementAccessExpression, ts.isCallExpression];

function onlyTested(used, value) {
  return isNegation(used) || (ts.isBinaryExpression(used) && COMPARISON_OPERATORS.has(used.operatorToken.kind)) || (isJoinedBy(used, AND) && used.left === value) ||
    ((ts.isIfStatement(used) || ts.isWhileStatement(used)) && used.expression === value) || (ts.isConditionalExpression(used) && used.condition === value);
}

function readsField(nodes, key, field) {
  let found = false;
  for (const root of nodes) {
    walk(root, (node) => {
      if (found || !NAMED_VALUES.some((isNamed) => isNamed(node)) || valueKey(node) !== key) return;
      const value = outermostTransparentWrapper(node);
      const used = value.parent;
      const member = memberName(used);
      found = member !== null && used.expression === value ? member === field : ![onlyTested, isDeclaredBy, isMemberName, isInType, isReplaced].some((ignores) => ignores(used, value));
    });
  }
  return found;
}

export function droppedStandings(node, reader) {
  const into = createdKind(node, reader);
  if (into === null) return [];
  const { facts, seen } = surroundings(node, reader);
  return [...valuesIn(facts)].flatMap(([key, { value, fits }]) =>
    reader.standingFieldsOf(value, TAG, fits)
      .filter(({ name }) => !readsField(seen, key, name))
      .map(({ name, members }) => ({ kind: "dropped-standing", value: `${key}.${name}`, members, into })));
}
