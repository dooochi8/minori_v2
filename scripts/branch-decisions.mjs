import path from "node:path";
import ts from "typescript";
import { withoutTransparentWrappers } from "./typescript-ast.mjs";

const SCRIPT_KINDS = { ".js": ts.ScriptKind.JS, ".mjs": ts.ScriptKind.JS, ".ts": ts.ScriptKind.TS, ".tsx": ts.ScriptKind.TSX };
const CHAINED_OPERATORS = new Set([ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken]);
const ASSIGNING_OPERATORS = new Set([ts.SyntaxKind.AmpersandAmpersandEqualsToken, ts.SyntaxKind.BarBarEqualsToken, ts.SyntaxKind.QuestionQuestionEqualsToken]);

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
  if (!ts.isCallExpression(node) || node.arguments.length !== 1) return false;
  if (!ts.isFunctionExpression(withoutTransparentWrappers(node.expression))) return false;
  const [argument] = node.arguments;
  if (chainedOperator(argument) !== ts.SyntaxKind.BarBarToken || !ts.isIdentifier(argument.left)) return false;
  const created = withoutTransparentWrappers(argument.right);
  return ts.isBinaryExpression(created) && created.operatorToken.kind === ts.SyntaxKind.EqualsToken
    && ts.isIdentifier(created.left) && created.left.text === argument.left.text && ts.isObjectLiteralExpression(created.right);
}

function hasNoRuntimeCode(node) {
  return ts.isTypeNode(node) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || isCompiledEnum(node);
}

function functionLabel(node, sourceFile) {
  if (node.name) return `関数 ${node.name.getText(sourceFile)}`;
  const holder = node.parent;
  const named = holder && (ts.isVariableDeclaration(holder) || ts.isPropertyAssignment(holder)) ? holder.name.getText(sourceFile) : null;
  return named === null ? "名前のない関数" : `関数 ${named}`;
}

export function listDecisions(text, fileName) {
  const sourceFile = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, SCRIPT_KINDS[path.extname(fileName)]);
  const startOf = (node) => node.getStart(sourceFile);
  const anchorOf = (node) => startOf(withoutTransparentWrappers(node));
  const lineOf = (offset) => sourceFile.getLineAndCharacterOfPosition(offset).line + 1;
  const decisions = [];

  const armAt = (label, node, { minus = null } = {}) => ({ label, line: lineOf(startOf(node)), at: startOf(node), minus, ownedLines: new Set() });
  const decide = (kind, anchor, header, arms) => {
    decisions.push({ kind, anchor, header: header === null ? null : { from: lineOf(header.from), to: lineOf(header.to) }, arms });
  };

  const visitChildren = (node, owner) => {
    ts.forEachChild(node, (child) => visit(child, owner));
  };

  const visitIf = (node, owner) => {
    const taken = armAt("if の条件が真のとき", node.thenStatement);
    const other = node.elseStatement
      ? armAt("else", node.elseStatement)
      : { ...armAt("if の条件が偽のとき（else なし）", node.expression, { minus: taken.at }), line: lineOf(startOf(node)) };
    decide("if", startOf(node), { from: startOf(node), to: node.expression.getEnd() }, [taken, other]);
    visit(node.expression, owner);
    visit(node.thenStatement, taken);
    if (node.elseStatement) visit(node.elseStatement, other);
  };

  const visitConditional = (node, owner) => {
    const taken = armAt("?: の条件が真のとき", node.whenTrue);
    const other = armAt("?: の条件が偽のとき", node.whenFalse);
    decide("?:", anchorOf(node.condition), { from: startOf(node), to: node.condition.getEnd() }, [taken, other]);
    visit(node.condition, owner);
    visit(node.whenTrue, taken);
    visit(node.whenFalse, other);
  };

  const visitLogical = (node, owner) => {
    const operator = node.operatorToken.getText(sourceFile);
    const operands = operandsOf(node);
    const last = operands.at(-1);
    const arms = operands.map((operand, index) => (operand === last
      ? armAt(`${operator} の最後の項を調べるとき`, operand)
      : armAt(`${operator} が ${index + 1} 番目の項で決まるとき`, operand, { minus: startOf(operands[index + 1]) })));
    decide(operator, anchorOf(last), { from: startOf(operands[0]), to: startOf(last) }, arms);
    for (const operand of operands.slice(0, -1)) visit(operand, owner);
    visit(last, arms.at(-1));
  };

  const visitClause = (node, owner) => {
    if (node.statements.length === 0) {
      visitChildren(node, owner);
      return;
    }
    const label = ts.isDefaultClause(node) ? "default" : `case ${node.expression.getText(sourceFile)}`;
    const arm = { ...armAt(label, node.statements[0]), line: lineOf(startOf(node)) };
    decide("case", arm.at, { from: startOf(node), to: ts.isDefaultClause(node) ? startOf(node) : node.expression.getEnd() }, [arm]);
    if (ts.isCaseClause(node)) visit(node.expression, owner);
    for (const statement of node.statements) visit(statement, arm);
  };

  const visitCatch = (node) => {
    const arm = { ...armAt("catch", node.block), line: lineOf(startOf(node)) };
    decide("catch", startOf(node.block.statements[0] ?? node), { from: startOf(node), to: startOf(node.block) }, [arm]);
    visitChildren(node, arm);
  };

  const visitLoop = (node, owner) => {
    const arm = { ...armAt("くり返しの本体", node.statement), line: lineOf(startOf(node)) };
    decide("loop", startOf(node), { from: startOf(node), to: startOf(node.statement) }, [arm]);
    ts.forEachChild(node, (child) => visit(child, child === node.statement ? arm : owner));
  };

  const visitFunction = (node) => {
    const arm = { ...armAt(functionLabel(node, sourceFile), node.body), line: lineOf(startOf(node)) };
    decide("function", startOf(node.parameters.length === 0 ? node.body : node), null, [arm]);
    visitChildren(node, arm);
  };

  const ownLines = (node, owner) => {
    if (owner === null || ts.isBlock(node) || (ts.isJsxText(node) && node.containsOnlyTriviaWhiteSpaces)) return;
    const hasChildren = ts.forEachChild(node, () => true) === true;
    const last = hasChildren ? startOf(node) : node.getEnd();
    for (let line = lineOf(startOf(node)); line <= lineOf(last); line += 1) owner.ownedLines.add(line);
  };

  const visit = (node, owner) => {
    if (hasNoRuntimeCode(node)) return;
    ownLines(node, owner);
    if (ts.isIfStatement(node)) visitIf(node, owner);
    else if (ts.isConditionalExpression(node)) visitConditional(node, owner);
    else if (chainedOperator(node) !== null || (ts.isBinaryExpression(node) && ASSIGNING_OPERATORS.has(node.operatorToken.kind))) visitLogical(node, owner);
    else if (ts.isCaseOrDefaultClause(node)) visitClause(node, owner);
    else if (ts.isCatchClause(node)) visitCatch(node);
    else if (ts.isIterationStatement(node, false) && !ts.isDoStatement(node)) visitLoop(node, owner);
    else if (ts.isFunctionLike(node) && node.body) visitFunction(node);
    else visitChildren(node, owner);
  };
  visitChildren(sourceFile, null);
  return decisions;
}

export function changedArms(decisions, isChanged) {
  return decisions.flatMap((decision, decisionIndex) => {
    const { header } = decision;
    const headerChanged = header !== null && Array.from({ length: header.to - header.from + 1 }, (_, index) => header.from + index).some(isChanged);
    return decision.arms.flatMap((arm, armIndex) => (headerChanged || [...arm.ownedLines].some(isChanged) ? [{ decisionIndex, armIndex, arm }] : []));
  });
}
