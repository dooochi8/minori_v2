import ts from "typescript";
import { calleeName, isFunctionLike, singleFileChecker, walk, withoutTransparentWrappers } from "./typescript-ast.mjs";

const ASSIGNMENTS = new Set([
  ts.SyntaxKind.EqualsToken,
  ts.SyntaxKind.BarBarEqualsToken,
  ts.SyntaxKind.AmpersandAmpersandEqualsToken,
  ts.SyntaxKind.QuestionQuestionEqualsToken,
]);
const EFFECT_HOOK = /^use(?:Layout|Insertion)?Effect$/u;

function booleanLiteral(node) {
  if (node?.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (node?.kind === ts.SyntaxKind.FalseKeyword) return false;
  return null;
}

function booleanRefs(source, checker) {
  const refs = new Map();
  const declarations = [];
  walk(source, (node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) declarations.push(node);
  });
  for (const declaration of declarations) {
    const initializer = withoutTransparentWrappers(declaration.initializer);
    if (ts.isCallExpression(initializer) && calleeName(initializer.expression) === "useRef") {
      const initial = booleanLiteral(withoutTransparentWrappers(initializer.arguments[0]));
      if (initial !== null) refs.set(checker.getSymbolAtLocation(declaration.name), { name: declaration.name.text, initial });
    }
  }
  for (const declaration of declarations) {
    const initializer = withoutTransparentWrappers(declaration.initializer);
    const target = ts.isIdentifier(initializer) ? refs.get(checker.getSymbolAtLocation(initializer)) : undefined;
    if (target) refs.set(checker.getSymbolAtLocation(declaration.name), target);
  }
  return refs;
}

function currentOwner(node) {
  const target = withoutTransparentWrappers(node);
  if (ts.isPropertyAccessExpression(target) && target.name.text === "current") return withoutTransparentWrappers(target.expression);
  if (ts.isElementAccessExpression(target) && ts.isStringLiteralLike(target.argumentExpression) && target.argumentExpression.text === "current") {
    return withoutTransparentWrappers(target.expression);
  }
  return null;
}

function flagWriter(refs, checker) {
  return (node) => {
    if (!node || !ts.isBinaryExpression(node) || !ASSIGNMENTS.has(node.operatorToken.kind)) return null;
    const owner = currentOwner(node.left);
    const ref = owner && ts.isIdentifier(owner) ? refs.get(checker.getSymbolAtLocation(owner)) : undefined;
    const value = booleanLiteral(withoutTransparentWrappers(node.right));
    return ref && value !== null ? { ref, value, operator: node.operatorToken.kind } : null;
  };
}

function statementWrite(statement, flagWrite) {
  return ts.isExpressionStatement(statement) ? flagWrite(withoutTransparentWrappers(statement.expression)) : null;
}

function isRestore(write, ref) {
  return write?.ref === ref && write.value === ref.initial && write.operator === ts.SyntaxKind.EqualsToken;
}

function restores(body, ref, flagWrite) {
  if (!body) return false;
  if (!ts.isBlock(body)) return isRestore(flagWrite(withoutTransparentWrappers(body)), ref);
  for (const statement of body.statements) {
    const write = statementWrite(statement, flagWrite);
    if (isRestore(write, ref)) return true;
    if (write?.operator !== ts.SyntaxKind.EqualsToken) return false;
  }
  return false;
}

function finallyCallback(statement) {
  if (!ts.isExpressionStatement(statement) && !ts.isReturnStatement(statement)) return null;
  let expression = withoutTransparentWrappers(statement.expression);
  while (expression && (ts.isVoidExpression(expression) || ts.isAwaitExpression(expression))) expression = withoutTransparentWrappers(expression.expression);
  if (!expression) return null;
  if (!ts.isCallExpression(expression) || !ts.isPropertyAccessExpression(expression.expression) || expression.expression.name.text !== "finally") return null;
  const callback = expression.arguments[0];
  return callback && isFunctionLike(callback) ? callback : null;
}

function restoredByFollowingStatement(statement, ref, flagWrite) {
  const block = statement.parent;
  if (!ts.isBlock(block) && !ts.isSourceFile(block)) return false;
  const following = block.statements.slice(block.statements.indexOf(statement) + 1);
  const next = following.find((candidate) => statementWrite(candidate, flagWrite) === null);
  if (!next) return false;
  if (ts.isTryStatement(next)) return restores(next.finallyBlock, ref, flagWrite);
  return restores(finallyCallback(next)?.body, ref, flagWrite);
}

function isScopeBoundary(node) {
  return ts.isFunctionLike(node) || ts.isClassStaticBlockDeclaration(node) || ts.isSourceFile(node);
}

function restoredByEnclosingTry(statement, ref, flagWrite) {
  for (let child = statement, parent = statement.parent; parent; child = parent, parent = parent.parent) {
    if (isScopeBoundary(parent)) return false;
    if (ts.isTryStatement(parent) && (parent.tryBlock === child || parent.catchClause === child) && restores(parent.finallyBlock, ref, flagWrite)) return true;
  }
  return false;
}

function returnsOf(body) {
  const found = [];
  const visit = (node) => {
    if (ts.isReturnStatement(node)) found.push(node);
    if (!isScopeBoundary(node)) ts.forEachChild(node, visit);
  };
  ts.forEachChild(body, visit);
  return found;
}

function restoredByEffectCleanup(statement, ref, flagWrite) {
  const body = statement.parent;
  const effect = body?.parent;
  if (!ts.isBlock(body) || !effect || !(ts.isArrowFunction(effect) || ts.isFunctionExpression(effect))) return false;
  const call = effect.parent;
  if (!ts.isCallExpression(call) || call.arguments[0] !== effect || !EFFECT_HOOK.test(calleeName(call.expression) ?? "")) return false;
  const returns = returnsOf(body);
  return returns.length > 0 && ts.isReturnStatement(body.statements.at(-1)) && returns.every((candidate) => {
    const cleanup = withoutTransparentWrappers(candidate.expression);
    return cleanup !== undefined && isFunctionLike(cleanup) && restores(cleanup.body, ref, flagWrite);
  });
}

function guarded(node, ref, flagWrite) {
  let statement = node.parent;
  while (ts.isParenthesizedExpression(statement)) statement = statement.parent;
  if (!ts.isExpressionStatement(statement)) return false;
  return restoredByEnclosingTry(statement, ref, flagWrite) ||
    restoredByFollowingStatement(statement, ref, flagWrite) ||
    restoredByEffectCleanup(statement, ref, flagWrite);
}

export function unscopedIntentFlags(fileName, sourceText) {
  const kind = fileName.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const source = ts.createSourceFile(fileName, sourceText, ts.ScriptTarget.Latest, true, kind);
  const checker = singleFileChecker(source);
  const refs = booleanRefs(source, checker);
  if (refs.size === 0) return [];
  const flagWrite = flagWriter(refs, checker);
  const findings = [];
  walk(source, (node) => {
    const write = flagWrite(node);
    if (!write || write.value === write.ref.initial || guarded(node, write.ref, flagWrite)) return;
    const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
    findings.push({ file: fileName, line: line + 1, ref: write.ref.name });
  });
  return findings;
}

export function explainUnscopedIntentFlag(finding) {
  return `${finding.file}:${finding.line} ${finding.ref} を初期値から変えたあと、例外や早期 return を含むすべての経路で戻ることが構造で保証されていない。` +
    "変えた文の直後（間に置けるのは目印の書き込みだけ）を try/finally にして finally の直下で戻すか、直後の Promise の .finally のコールバックの直下で戻すか、effect 本体で変えて返す cleanup の直下で戻す。" +
    "後で使う意図なら、真偽値でなく何についての目印か（依頼や本文の識別子）を持たせる";
}
