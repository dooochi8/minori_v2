import path from "node:path";
import ts from "typescript";
import { withoutTransparentWrappers } from "./typescript-ast.mjs";

const SCRIPT_KINDS = { ".js": ts.ScriptKind.JS, ".mjs": ts.ScriptKind.JS, ".ts": ts.ScriptKind.TS, ".tsx": ts.ScriptKind.TSX };
const CHAINED_OPERATORS = new Set([ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken]);
const ASSIGNING_OPERATORS = new Set([ts.SyntaxKind.AmpersandAmpersandEqualsToken, ts.SyntaxKind.BarBarEqualsToken, ts.SyntaxKind.QuestionQuestionEqualsToken]);
const COMPILED_ENUM_ARGUMENT = /^(\w+) \|\| \(\1 = \{\}\)$/u;

function chainedOperator(node) {
  return ts.isBinaryExpression(node) && CHAINED_OPERATORS.has(node.operatorToken.kind) ? node.operatorToken.kind : null;
}

function operandsOf(node) {
  const operator = chainedOperator(node);
  if (operator === null) return [node.left, node.right];
  const operands = [node.right];
  let left = node.left;
  while (chainedOperator(withoutTransparentWrappers(left)) === operator) {
    const inner = withoutTransparentWrappers(left);
    operands.unshift(inner.right);
    left = inner.left;
  }
  return [left, ...operands];
}

function isCompiledEnum(node) {
  return ts.isCallExpression(node) && node.arguments.some((argument) => COMPILED_ENUM_ARGUMENT.test(argument.getText()));
}

function hasNoRuntimeCode(node) {
  return ts.isTypeNode(node) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || isCompiledEnum(node);
}

function leavesBlock(statement) {
  const last = ts.isBlock(statement) ? statement.statements.at(-1) : statement;
  return last !== undefined && (ts.isReturnStatement(last) || ts.isThrowStatement(last) || ts.isBreakOrContinueStatement(last));
}

function keyEvaluatedLast(element) {
  const { properties } = (ts.isJsxElement(element) ? element.openingElement : element).attributes;
  const index = properties.findIndex((property) => ts.isJsxAttribute(property) && property.name.getText() === "key");
  return index === -1 || properties.slice(0, index).some(ts.isJsxSpreadAttribute) ? null : properties[index];
}

function functionLabel(node, sourceFile) {
  if (node.name) return `関数 ${node.name.getText(sourceFile)}`;
  const holder = node.parent;
  const named = ts.isVariableDeclaration(holder) || ts.isPropertyAssignment(holder) ? holder.name.getText(sourceFile) : null;
  return named === null ? "名前のない関数" : `関数 ${named}`;
}

function containsFunction(node) {
  return ts.forEachChild(node, (child) => ts.isFunctionLike(child) || containsFunction(child)) === true;
}

function restartsPerIteration(statement) {
  return ts.isForStatement(statement) && statement.initializer !== undefined && ts.isVariableDeclarationList(statement.initializer)
    && (statement.initializer.flags & ts.NodeFlags.BlockScoped) !== 0 && containsFunction(statement);
}

function countsContinuation(statement) {
  if (restartsPerIteration(statement)) return false;
  return ts.isIfStatement(statement) || ts.isIterationStatement(statement, false) || ts.isSwitchStatement(statement)
    || ts.isTryStatement(statement) || ts.isBlock(statement) || ts.isLabeledStatement(statement);
}

export function listDecisions(text, fileName) {
  const sourceFile = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, SCRIPT_KINDS[path.extname(fileName)]);
  const startOf = (node) => node.getStart(sourceFile);
  const anchorOf = (node) => startOf(withoutTransparentWrappers(node));
  const lineOf = (offset) => sourceFile.getLineAndCharacterOfPosition(offset).line + 1;
  const decisions = [];

  const armAt = (label, node, { startsAt = node, from = [startOf(node)], minus = null, after = null } = {}) => ({ label, line: lineOf(startOf(startsAt)), from, minus, after, ownedLines: new Set() });
  const inside = (arm) => ({ owner: arm, from: arm.from });
  const decide = (kind, anchor, header, arms) => {
    decisions.push({ kind, anchor, anchorLine: lineOf(anchor), header: header === null ? null : { from: lineOf(header.from), to: lineOf(header.to) }, arms });
  };

  const visitChildren = (node, flow) => {
    ts.forEachChild(node, (child) => {
      visit(child, flow);
    });
  };

  const visitIf = (node, flow, next) => {
    const taken = armAt("if の条件が真のとき", node.thenStatement);
    const other = node.elseStatement
      ? armAt("else", node.elseStatement)
      : armAt("if の条件が偽のとき（else なし）", node, { from: flow.from, minus: startOf(node.thenStatement), after: next === null ? null : startOf(next) });
    decide("if", startOf(node), { from: startOf(node), to: node.expression.getEnd() }, [taken, other]);
    visit(node.expression, flow);
    visit(node.thenStatement, inside(taken));
    if (node.elseStatement) visit(node.elseStatement, inside(other), next);
    return leavesBlock(node.thenStatement) ? other : flow.owner;
  };

  const visitStatements = (statements, entered) => {
    statements.reduce((flow, statement, index) => {
      const next = statements[index + 1] ?? null;
      const owner = visit(statement, flow, next);
      return { owner, from: next !== null && countsContinuation(statement) ? [startOf(next)] : flow.from };
    }, entered);
  };

  const visitConditional = (node, flow) => {
    const taken = armAt("?: の条件が真のとき", node.whenTrue);
    const other = armAt("?: の条件が偽のとき", node.whenFalse);
    decide("?:", anchorOf(node.condition), { from: startOf(node), to: node.condition.getEnd() }, [taken, other]);
    visit(node.condition, flow);
    visit(node.whenTrue, inside(taken));
    visit(node.whenFalse, inside(other));
  };

  const visitLogical = (node, flow) => {
    const operator = node.operatorToken.getText(sourceFile);
    const operands = operandsOf(node);
    const flows = operands.map((operand, index) => (index === 0 ? flow : { ...flow, from: [startOf(operand)] }));
    const last = operands.length - 1;
    const arms = operands.map((operand, index) => (index === last
      ? armAt(`${operator} の最後の項を調べるとき`, operand)
      : armAt(`${operator} が ${index + 1} 番目の項で決まるとき`, operand, { from: flows[index].from, minus: startOf(operands[index + 1]) })));
    decide(operator, anchorOf(operands[last]), { from: startOf(operands[0]), to: startOf(operands[last]) }, arms);
    for (const [index, operand] of operands.entries()) visit(operand, index === last ? inside(arms[last]) : flows[index]);
  };

  const visitClause = (node, flow) => {
    if (node.statements.length === 0) {
      visitChildren(node, flow);
      return;
    }
    const label = ts.isDefaultClause(node) ? "default" : `case ${node.expression.getText(sourceFile)}`;
    const arm = armAt(label, node.statements[0], { startsAt: node });
    decide("case", startOf(node.statements[0]), { from: startOf(node), to: ts.isDefaultClause(node) ? startOf(node) : node.expression.getEnd() }, [arm]);
    if (ts.isCaseClause(node)) visit(node.expression, flow);
    visitStatements(node.statements, inside(arm));
  };

  const visitCatch = (node) => {
    const arm = armAt("catch", node.block, { startsAt: node });
    decide("catch", startOf(node.block.statements[0] ?? node), { from: startOf(node), to: startOf(node.block) }, [arm]);
    visitChildren(node, inside(arm));
  };

  const visitLoop = (node, flow) => {
    const arm = armAt("くり返しの本体", node.statement, { startsAt: node });
    decide("loop", startOf(node), { from: startOf(node), to: startOf(node.statement) }, [arm]);
    const checked = { ...flow, from: [...flow.from, ...arm.from] };
    const repeated = { ...flow, from: arm.from };
    ts.forEachChild(node, (child) => {
      if (child === node.statement) visit(child, inside(arm));
      else if (child === node.condition || (ts.isWhileStatement(node) && child === node.expression)) visit(child, checked);
      else visit(child, child === node.incrementor ? repeated : flow);
    });
  };

  const visitFunction = (node) => {
    const arm = armAt(functionLabel(node, sourceFile), node.body, { startsAt: node });
    decide("function", anchorOf(node.parameters[0] ?? node.body), null, [arm]);
    visitChildren(node, inside(arm));
  };

  const postponed = new Set();
  const visitJsx = (node, flow) => {
    const key = keyEvaluatedLast(node);
    if (key !== null) postponed.add(key);
    visitChildren(node, flow);
    if (postponed.delete(key)) visit(key, flow);
  };

  const ownLines = (node, { owner }) => {
    if (owner === null || ts.isBlock(node) || (ts.isJsxText(node) && node.containsOnlyTriviaWhiteSpaces)) return;
    const hasChildren = ts.forEachChild(node, () => true) === true;
    const last = hasChildren ? startOf(node) : node.getEnd();
    for (let line = lineOf(startOf(node)); line <= lineOf(last); line += 1) owner.ownedLines.add(line);
  };

  const visit = (node, flow, next = null) => {
    if (hasNoRuntimeCode(node) || postponed.has(node)) return flow.owner;
    ownLines(node, flow);
    if (ts.isIfStatement(node)) return visitIf(node, flow, next);
    if (ts.isBlock(node)) visitStatements(node.statements, flow);
    else if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) visitJsx(node, flow);
    else if (ts.isConditionalExpression(node)) visitConditional(node, flow);
    else if (chainedOperator(node) !== null || (ts.isBinaryExpression(node) && ASSIGNING_OPERATORS.has(node.operatorToken.kind))) visitLogical(node, flow);
    else if (ts.isCaseOrDefaultClause(node)) visitClause(node, flow);
    else if (ts.isCatchClause(node)) visitCatch(node);
    else if (ts.isDoStatement(node)) visitChildren(node, { ...flow, from: [startOf(node.statement)] });
    else if (ts.isIterationStatement(node, false)) visitLoop(node, flow);
    else if (ts.isPropertyDeclaration(node) && node.initializer) visitChildren(node, { ...flow, from: [startOf(node.initializer)] });
    else if (ts.isFunctionLike(node) && node.body) visitFunction(node);
    else visitChildren(node, flow);
    return flow.owner;
  };
  visitStatements(sourceFile.statements, { owner: null, from: [0] });
  return decisions;
}

export function changedArms(decisions, isChanged) {
  return decisions.flatMap((decision, decisionIndex) => {
    const { header } = decision;
    const headerChanged = header !== null && Array.from({ length: header.to - header.from + 1 }, (_, index) => header.from + index).some(isChanged);
    return decision.arms.flatMap((arm, armIndex) => (headerChanged || [...arm.ownedLines].some(isChanged) ? [{ decisionIndex, armIndex, arm }] : []));
  });
}
