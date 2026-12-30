import ts from "typescript";
import { bindingIdentifiers, declarationOf, isAssignmentOperator, isFunctionLike, isTextLiteral, lineOf, memberName, moduleBindings, returnedExpressions, singleFileChecker, walk, withoutTransparentWrappers, writtenName } from "./typescript-ast.mjs";
import { scenariosDirectory } from "./verify-app.mjs";

export const TIME_WINDOW_OWNERS = new Map([
  [`${scenariosDirectory}/support/frame-watch.mjs`, "操作の反映の後から数える共有の見張り"],
  [`${scenariosDirectory}/support/still-on-load.mjs`, "読み込みをまたぐ共有の見張り。読み込みの完了の後から数えることは tests/drive-still-on-load.test.mjs が確かめる"],
  [`${scenariosDirectory}/explore/ui-random-walk.mjs`, "合否に使わない探索。通信が途切れてから次の操作までの間を空ける"],
]);

const FRAME_REQUEST = "requestAnimationFrame";
const PAGE_WAIT = "waitForTimeout";
const clockInText = new RegExp(`\\b(?:${FRAME_REQUEST}|${PAGE_WAIT}|performance\\s*\\??\\.\\s*now)\\b`, "u");
const fixedGlobals = new Set(["Math", "Number", "undefined", "Infinity"]);

function isTextPart(node) {
  return isTextLiteral(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node);
}

function isPropertyLabel(node) {
  return ts.isPropertyAssignment(node.parent) && node.parent.name === node;
}

function readsAnotherMember(performance) {
  const owner = ts.isPropertyAccessExpression(performance.parent) && performance.parent.name === performance ? performance.parent : performance;
  const member = memberName(owner.parent);
  return owner.parent.expression === owner && member !== null && member !== "now";
}

function fixedValues(source) {
  const checker = singleFileChecker(source);
  const calls = [];
  const assigned = new Map();
  walk(source, (node) => {
    if (ts.isCallExpression(node)) calls.push(node);
    if (!ts.isBinaryExpression(node) || !isAssignmentOperator(node.operatorToken.kind) || !ts.isIdentifier(node.left)) return;
    const target = declarationOf(checker, node.left);
    assigned.set(target, [...(assigned.get(target) ?? []), node.right]);
  });
  const resolving = new Set();

  const functionOf = (callee) => {
    if (!ts.isIdentifier(callee)) return callee;
    const declaration = declarationOf(checker, callee);
    return declaration !== null && ts.isVariableDeclaration(declaration) ? declaration.initializer : declaration;
  };

  const passedTo = (parameter) => {
    const index = parameter.parent.parameters.indexOf(parameter);
    return calls.filter((call) => functionOf(call.expression) === parameter.parent).flatMap((call) => call.arguments.slice(index, index + 1));
  };

  const propertyOf = (value, key) => {
    const object = withoutTransparentWrappers(value);
    if (!ts.isObjectLiteralExpression(object)) return [object];
    return object.properties.filter((property) => property.name !== undefined && writtenName(property.name) === key).map((property) => property.initializer ?? property.name);
  };

  const candidatesOf = (declaration) => {
    const own = declaration.initializer === undefined ? [] : [declaration.initializer];
    if (ts.isParameter(declaration)) return [...own, ...passedTo(declaration)];
    if (ts.isBindingElement(declaration)) return [...own, ...candidatesOf(declaration.parent.parent).flatMap((value) => propertyOf(value, writtenName(declaration.propertyName ?? declaration.name)))];
    if (ts.isVariableDeclaration(declaration) && ts.isForOfStatement(declaration.parent.parent)) return [declaration.parent.parent.expression];
    return own;
  };

  const isFixedDeclaration = (declaration) => {
    if (ts.isImportSpecifier(declaration) || ts.isNamespaceImport(declaration)) return true;
    if (isFunctionLike(declaration)) return returnedExpressions(declaration).every(isFixed);
    if ((assigned.get(declaration) ?? []).some((value) => !isFixed(value))) return false;
    return candidatesOf(declaration).some(isFixed);
  };

  const isFixedName = (identifier) => {
    const declaration = declarationOf(checker, identifier);
    if (declaration === null) return fixedGlobals.has(identifier.text);
    if (resolving.has(declaration)) return false;
    resolving.add(declaration);
    const fixed = isFixedDeclaration(declaration);
    resolving.delete(declaration);
    return fixed;
  };

  const isFixed = (node) => {
    if (ts.isIdentifier(node)) return isFixedName(node);
    if (ts.isAwaitExpression(node)) return false;
    if (isFunctionLike(node)) return returnedExpressions(node).every(isFixed);
    if (ts.isPropertyAccessExpression(node)) return isFixed(node.expression);
    if (ts.isPropertyAssignment(node)) return isFixed(node.initializer);
    let fixed = true;
    ts.forEachChild(node, (child) => { fixed &&= isFixed(child); });
    return fixed;
  };
  return isFixed;
}

function resolversOf(node) {
  const executor = node.arguments?.[0];
  if (!ts.isNewExpression(node) || node.expression.getText() !== "Promise" || executor === undefined || !isFunctionLike(executor)) return [];
  return executor.parameters.slice(0, 1).flatMap(({ name }) => bindingIdentifiers(name)).map(({ text }) => text);
}

function mentions(node, names) {
  let found = false;
  walk(node, (child) => { found ||= ts.isIdentifier(child) && names.includes(child.text); });
  return found;
}

export function timeWindows(text, file = "scenario.mjs") {
  if (TIME_WINDOW_OWNERS.has(file)) return [];
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const isFixed = fixedValues(source);
  const sleeps = moduleBindings(source, new Set(["timers/promises", "node:timers/promises"]), new Set(["setTimeout"]));
  const found = new Map();
  const report = (node) => {
    const line = lineOf(source, node);
    if (!found.has(line)) found.set(line, { line, expression: source.text.split("\n")[line - 1].trim() });
  };

  const isSleep = ({ expression: callee }) => sleeps.named.has(callee.text) || (memberName(callee) === "setTimeout" && sleeps.namespaces.has(callee.expression.text));

  const inspect = (node, resolvers) => {
    const name = writtenName(node);
    if (name === FRAME_REQUEST) report(node);
    else if (name === "performance" && ts.isIdentifier(node) && !isPropertyLabel(node) && !readsAnotherMember(node)) report(node);
    else if (name === PAGE_WAIT) {
      const callee = memberName(node.parent) === PAGE_WAIT ? node.parent : node;
      const called = ts.isCallExpression(callee.parent) && callee.parent.expression === callee;
      if (!called || callee.parent.arguments.every(isFixed)) report(node);
    } else if (isTextPart(node) && clockInText.test(node.text)) report(node);
    else if (ts.isCallExpression(node)) {
      const [first, delay] = node.arguments;
      const resolvesLater = (memberName(node.expression) ?? writtenName(node.expression)) === "setTimeout" && delay !== undefined && mentions(first, resolvers);
      if (resolvesLater ? isFixed(delay) : isSleep(node) && isFixed(first)) report(node);
    }
    const inner = [...resolvers, ...resolversOf(node)];
    ts.forEachChild(node, (child) => inspect(child, inner));
  };
  inspect(source, []);
  return [...found.values()];
}

export function describeTimeWindow(file, { line, expression }) {
  return `${file}:${line} が、決めた長さの時間を自前で数えている（${expression}）。操作を始めた時点から数えると、反映が遅い機械では見る前に時間が終わり、CI でだけ落ちるか、見ていないのに通る。support/frame-watch.mjs の runAndArm で、操作の反映の後から数える（フレームごとに見るなら watchEachFrame、描き直しを待つなら nextFrames、読み込みからの記録なら recordFramesFromLoad）。画面が変わるのを待つだけなら、その状態を waitForFunction か locator の waitFor で待つ（HIRANO-910）。`;
}

export const timeWindowCheck = Object.freeze({ find: timeWindows, describe: describeTimeWindow });
