import ts from "typescript";
import { EQUALITY_OPERATORS, INEQUALITY_OPERATORS, exits, memberName, outermostTransparentWrapper, valueKey, walk, withoutTransparentWrappers } from "./typescript-ast.mjs";

const TAG = "kind";

function literalKind(node, checker) {
  const property = ts.isObjectLiteralExpression(node) ? node.properties.find((candidate) => ts.isPropertyAssignment(candidate) && candidate.name.getText() === TAG) : undefined;
  const type = property === undefined ? undefined : checker.getTypeAtLocation(withoutTransparentWrappers(property.initializer));
  return type?.isStringLiteral() ? type.value : null;
}

const taggedValue = (node) => (memberName(node) === TAG ? withoutTransparentWrappers(node.expression) : null);

function comparedKinds(target, truth, { checker, literalMembers }) {
  const equal = EQUALITY_OPERATORS.has(target.operatorToken.kind);
  if (!equal && !INEQUALITY_OPERATORS.has(target.operatorToken.kind)) return [];
  return [[target.left, target.right], [target.right, target.left]].flatMap(([left, right]) => {
    const value = taggedValue(withoutTransparentWrappers(left));
    const kinds = value === null ? [] : literalMembers(checker.getTypeAtLocation(right));
    return kinds.length === 1 ? [{ value, kinds: new Set(kinds), keeps: equal === truth }] : [];
  });
}

function settledFacts(condition, truth, reader) {
  const target = withoutTransparentWrappers(condition);
  if (ts.isPrefixUnaryExpression(target) && target.operator === ts.SyntaxKind.ExclamationToken) return settledFacts(target.operand, !truth, reader);
  if (!ts.isBinaryExpression(target)) return [];
  const settling = truth ? ts.SyntaxKind.AmpersandAmpersandToken : ts.SyntaxKind.BarBarToken;
  if (target.operatorToken.kind === settling) return [target.left, target.right].flatMap((side) => settledFacts(side, truth, reader));
  return comparedKinds(target, truth, reader);
}

function caseFacts(clause, { checker, literalMembers }) {
  const value = taggedValue(withoutTransparentWrappers(clause.parent.parent.expression));
  if (value === null) return [];
  const clauses = [...clause.parent.clauses];
  const kindsOf = (listed) => new Set(listed.filter(ts.isCaseClause).flatMap((each) => literalMembers(checker.getTypeAtLocation(each.expression))));
  const index = clauses.indexOf(clause);
  const entry = clauses.findLastIndex((each, at) => at < index && each.statements.length > 0 && exits(each.statements.at(-1))) + 1;
  const entering = clauses.slice(entry, index + 1);
  return [entering.some(ts.isDefaultClause)
    ? { value, kinds: kindsOf(clauses.filter((each) => !entering.includes(each))), keeps: false }
    : { value, kinds: kindsOf(entering), keeps: true }];
}

function step(parent, child) {
  if (ts.isConditionalExpression(parent) && parent.condition !== child) return [{ condition: parent.condition, truth: parent.whenTrue === child, region: [child] }];
  if (ts.isIfStatement(parent) && parent.expression !== child) return [{ condition: parent.expression, truth: parent.thenStatement === child, region: [child] }];
  if (ts.isBinaryExpression(parent) && parent.right === child && [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken].includes(parent.operatorToken.kind)) {
    return [{ condition: parent.left, truth: parent.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken, region: [child] }];
  }
  if (!ts.isBlock(parent) && !ts.isCaseClause(parent) && !ts.isDefaultClause(parent)) return [];
  const index = parent.statements.indexOf(child);
  return parent.statements.slice(0, Math.max(index, 0)).flatMap((statement, at) =>
    ts.isIfStatement(statement) && exits(statement.thenStatement) ? [{ condition: statement.expression, truth: false, region: parent.statements.slice(at + 1, index + 1) }] : []);
}

function pathTo(node, reader) {
  const found = [];
  for (let child = node, parent = node.parent; parent && !ts.isFunctionLike(child); child = parent, parent = parent.parent) {
    for (const { condition, truth, region } of step(parent, child)) found.push({ facts: settledFacts(condition, truth, reader), read: [condition, ...region] });
    if (ts.isCaseClause(parent) || ts.isDefaultClause(parent)) found.push({ facts: caseFacts(parent, reader), read: [parent] });
  }
  return found;
}

function readsField(nodes, key, field) {
  let found = false;
  for (const root of nodes) {
    walk(root, (node) => {
      if (found || !(ts.isIdentifier(node) || memberName(node) !== null) || valueKey(node) !== key) return;
      const used = outermostTransparentWrapper(node).parent;
      const member = memberName(used);
      found = member === null || withoutTransparentWrappers(used.expression) !== node || member === field;
    });
  }
  return found;
}

export function droppedStandings(node, reader) {
  const into = literalKind(node, reader.checker);
  if (into === null) return [];
  const path = pathTo(node, reader);
  return [...Map.groupBy(path.flatMap(({ facts }) => facts), ({ value }) => valueKey(value))].flatMap(([key, facts]) => {
    const kindsOf = (shape) => reader.literalMembers(reader.checker.getTypeOfSymbol(reader.checker.getPropertyOfType(shape, TAG)));
    const remaining = reader.shapesOf(facts[0].value)
      .filter((shape) => reader.checker.getPropertyOfType(shape, TAG) !== undefined)
      .filter((shape) => facts.every(({ kinds, keeps }) => kindsOf(shape).some((kind) => kinds.has(kind) === keeps)));
    const standings = remaining.flatMap((shape) => reader.checker.getPropertiesOfType(shape))
      .filter(({ name }) => name !== TAG)
      .map((property) => ({ name: property.name, members: reader.literalMembers(reader.checker.getTypeOfSymbol(property)) }))
      .filter(({ members }) => reader.isStandingSet(members));
    const read = path.flatMap((each) => each.read);
    return [...new Map(standings.map((standing) => [standing.name, standing])).values()]
      .filter(({ name }) => !readsField(read, key, name))
      .map(({ name, members }) => ({ kind: "dropped-standing", value: `${key}.${name}`, members: [...members].sort(), into }));
  });
}
