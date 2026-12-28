import ts from "typescript";
import { bindingIdentifiers, isFunctionLike, outermostTransparentWrapper, withoutTransparentWrappers } from "./typescript-ast.mjs";

const DROPPED_MODIFIERS = new Set([
  ts.SyntaxKind.ExportKeyword,
  ts.SyntaxKind.DefaultKeyword,
  ts.SyntaxKind.DeclareKeyword,
  ts.SyntaxKind.ReadonlyKeyword,
  ts.SyntaxKind.PublicKeyword,
  ts.SyntaxKind.PrivateKeyword,
  ts.SyntaxKind.ProtectedKeyword,
]);

const NEGATED_OPERATORS = new Map([["===", "!=="], ["!==", "==="], ["==", "!="], ["!=", "=="], ["&&", "||"], ["||", "&&"]]);

function isTypeOnlyToken(node) {
  const { parent } = node;
  return (node.kind === ts.SyntaxKind.QuestionToken && (ts.isParameter(parent) || ts.isPropertyDeclaration(parent))) ||
    (node.kind === ts.SyntaxKind.ExclamationToken && (ts.isVariableDeclaration(parent) || ts.isPropertyDeclaration(parent)));
}

function isErased(node) {
  return (ts.isTypeNode(node) && !ts.isExpressionWithTypeArguments(node)) || ts.isTypeParameterDeclaration(node) || ts.isInterfaceDeclaration(node) ||
    ts.isTypeAliasDeclaration(node) || (ts.isHeritageClause(node) && node.token === ts.SyntaxKind.ImplementsKeyword) || DROPPED_MODIFIERS.has(node.kind) || isTypeOnlyToken(node);
}

function isMemberName(node) {
  const { parent } = node;
  if (ts.isBindingElement(parent)) return parent.propertyName === node;
  return parent.name === node && (
    ts.isPropertyAccessExpression(parent) || ts.isPropertyAssignment(parent) || ts.isMethodDeclaration(parent) || ts.isAccessor(parent) ||
    ts.isPropertyDeclaration(parent) || ts.isJsxAttribute(parent)
  );
}

function isIntrinsicTag(node) {
  const { parent } = node;
  return (ts.isJsxOpeningLikeElement(parent) || ts.isJsxClosingElement(parent)) && parent.tagName === node && /^[a-z]/u.test(node.text);
}

function endsOptionalChain(node) {
  return ts.isParenthesizedExpression(node) && ts.isOptionalChain(withoutTransparentWrappers(node)) &&
    (ts.isPropertyAccessExpression(node.parent) || ts.isElementAccessExpression(node.parent) || ts.isCallExpression(node.parent)) && node.parent.expression === node;
}

function isBranchBlock(node) {
  return ts.isBlock(node) && node.statements.length === 1 && (ts.isIfStatement(node.parent) || ts.isIterationStatement(node.parent, false));
}

function variableNames(list) {
  return list.declarations.flatMap((declaration) => bindingIdentifiers(declaration.name));
}

function declaredBy(statements) {
  return statements.flatMap((statement) => {
    if (ts.isVariableStatement(statement)) return variableNames(statement.declarationList);
    return (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) && statement.name ? [statement.name] : [];
  });
}

function parameterNames(fn) {
  const own = ts.isFunctionExpression(fn) && fn.name ? [fn.name] : [];
  return [...own, ...fn.parameters.flatMap((parameter) => bindingIdentifiers(parameter.name))];
}

function scopeOf(node) {
  if (isFunctionLike(node) || ts.isMethodDeclaration(node) || ts.isConstructorDeclaration(node) || ts.isAccessor(node)) return parameterNames(node);
  if (ts.isBlock(node)) return declaredBy(node.statements);
  if (ts.isCaseBlock(node)) return node.clauses.flatMap((clause) => declaredBy(clause.statements));
  if (ts.isCatchClause(node)) return node.variableDeclaration ? bindingIdentifiers(node.variableDeclaration.name) : [];
  if (ts.isIterationStatement(node, false) && node.initializer && ts.isVariableDeclarationList(node.initializer)) return variableNames(node.initializer);
  return [];
}

function branch(label, children, identifiers = []) {
  return { label, children, declares: identifiers.length === 0 ? [] : [...new Set(identifiers.map((identifier) => identifier.text))] };
}

function leaf(label) {
  return branch(label, []);
}

function nameLeaf(identifier) {
  return { ...leaf("name"), name: identifier.text, identifier };
}

function trees(nodes) {
  return nodes.map(syntaxTree).filter((tree) => tree !== null);
}

function childTrees(node) {
  const children = [];
  ts.forEachChild(node, (child) => { children.push(child); });
  return trees(children);
}

function literalTree(node) {
  if (ts.isTaggedTemplateExpression(node.parent) || ts.isTemplateSpan(node.parent) || ts.isTemplateHead(node)) return leaf(`template:${JSON.stringify(node.rawText ?? node.text)}`);
  return leaf(`${ts.isStringLiteralLike(node) ? "text" : ts.SyntaxKind[node.kind]}:${JSON.stringify(node.text)}`);
}

function isAsync(fn) {
  return ts.getModifiers(fn)?.some((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword) ?? false;
}

export function functionTree(fn) {
  const label = `${isAsync(fn) ? "async " : ""}${fn.asteriskToken ? "generator " : ""}function`;
  const statements = ts.isBlock(fn.body) ? [...fn.body.statements] : [];
  const body = ts.isBlock(fn.body) ? trees(statements) : [branch("ReturnStatement", trees([fn.body]))];
  return branch(label, [...trees([...fn.parameters]), branch("body", body)], [...parameterNames(fn), ...declaredBy(statements)]);
}

function chainOperator(node) {
  if (!ts.isBinaryExpression(node)) return null;
  const operator = ts.tokenToString(node.operatorToken.kind);
  return operator === "&&" || operator === "||" ? operator : null;
}

function chainOperands(node, operator) {
  const bare = withoutTransparentWrappers(node);
  return chainOperator(bare) === operator ? [...chainOperands(bare.left, operator), ...chainOperands(bare.right, operator)] : [bare];
}

function nodeLabel(node) {
  const kind = ts.tokenToString(node.kind) ?? ts.SyntaxKind[node.kind];
  if (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) return `${kind}${ts.tokenToString(node.operator)}`;
  if (ts.isForStatement(node)) return `${kind}${[node.initializer, node.condition, node.incrementor].map((part) => (part ? "+" : "-")).join("")}`;
  if (ts.isVariableDeclarationList(node)) return `${kind}${node.flags & ts.NodeFlags.Using ? ":using" : ""}`;
  return kind;
}

const builtTrees = new WeakMap();

export function syntaxTree(node) {
  const built = builtTrees.get(node);
  if (built !== undefined) return built;
  const tree = buildTree(node);
  builtTrees.set(node, tree);
  return tree;
}

function buildTree(node) {
  if (isErased(node)) return null;
  if (endsOptionalChain(node)) return branch("ParenthesizedExpression", trees([node.expression]));
  const bare = withoutTransparentWrappers(node, [ts.isExpressionWithTypeArguments]);
  if (bare !== node) return syntaxTree(bare);
  if (ts.isPrivateIdentifier(node)) return leaf(`.${node.text}`);
  if (ts.isIdentifier(node)) {
    if (isMemberName(node)) return leaf(`.${node.text}`);
    return isIntrinsicTag(node) ? leaf(`<${node.text}`) : nameLeaf(node);
  }
  if (ts.isShorthandPropertyAssignment(node)) {
    return branch("PropertyAssignment", [leaf(`.${node.name.text}`), nameLeaf(node.name), ...(node.objectAssignmentInitializer ? trees([node.objectAssignmentInitializer]) : [])]);
  }
  if (ts.isPropertyAssignment(node) && ts.isStringLiteralLike(node.name)) return branch("PropertyAssignment", [leaf(`.${node.name.text}`), ...trees([node.initializer])]);
  if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)) {
    return branch("PropertyAccessExpression", [...trees([node.expression, ...(node.questionDotToken ? [node.questionDotToken] : [])]), leaf(`.${node.argumentExpression.text}`)]);
  }
  if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent) && !node.propertyName && !node.dotDotDotToken) {
    return branch("BindingElement", [leaf(`.${node.name.text}`), ...childTrees(node)]);
  }
  if (ts.isJsxText(node)) return node.text.trim() === "" ? null : leaf(`text:${JSON.stringify(node.text.trim())}`);
  if (ts.isLiteralExpression(node) || ts.isTemplateMiddleOrTemplateTail(node) || ts.isTemplateHead(node)) return literalTree(node);
  if (isFunctionLike(node) && node.body) {
    const tree = functionTree(node);
    return ts.isFunctionDeclaration(node) && node.name ? branch("FunctionDeclaration", [nameLeaf(node.name), tree]) : tree;
  }
  const operator = chainOperator(node);
  if (operator !== null) return branch(operator, trees(chainOperands(node, operator)));
  if (isBranchBlock(node)) return syntaxTree(node.statements[0]);
  return branch(nodeLabel(node), childTrees(node), scopeOf(node));
}

export function isWholeExpression(node) {
  if (!ts.isExpression(node) || ts.isIdentifier(node) || ts.isLiteralExpression(node) || withoutTransparentWrappers(node) !== node) return false;
  const operator = chainOperator(node);
  return operator === null || chainOperator(outermostTransparentWrapper(node).parent) !== operator;
}

export function returnedExpression(fn) {
  if (isAsync(fn) || fn.asteriskToken) return null;
  if (!ts.isBlock(fn.body)) return fn.body;
  const [statement] = fn.body.statements;
  return fn.body.statements.length === 1 && ts.isReturnStatement(statement) ? statement.expression ?? null : null;
}

function negated(tree) {
  if (tree.label === "PrefixUnaryExpression!") return tree.children[0];
  if (tree.label === "&&" || tree.label === "||") return branch(NEGATED_OPERATORS.get(tree.label), tree.children.map(negated));
  const operator = tree.label === "BinaryExpression" ? NEGATED_OPERATORS.get(tree.children[1].label) : undefined;
  return operator ? branch(tree.label, [tree.children[0], leaf(operator), tree.children[2]]) : branch("PrefixUnaryExpression!", [tree]);
}

export function withNegation(tree) {
  const opposite = negated(tree);
  return opposite.label === "PrefixUnaryExpression!" ? [tree] : [tree, opposite];
}

export function sizeOf(tree) {
  return tree.children.reduce((size, child) => size + sizeOf(child), 1);
}

const OUTSIDE = { levels: new Map(), depth: 0 };

function enter(scope, tree) {
  if (tree.declares.length === 0) return scope;
  return { levels: new Map([...scope.levels, ...tree.declares.map((name, index) => [name, scope.depth + index])]), depth: scope.depth + tree.declares.length };
}

function freeLeaves(tree, scope = OUTSIDE) {
  if (tree.name !== undefined) return scope.levels.has(tree.name) ? [] : [tree];
  const inner = enter(scope, tree);
  return tree.children.flatMap((child) => freeLeaves(child, inner));
}

export function freeIdentifiers(tree) {
  return new Map(freeLeaves(tree).map(({ name, identifier }) => [name, identifier]));
}

export function isDeclaredInside(identifier) {
  for (let node = identifier.parent; !ts.isSourceFile(node); node = node.parent) {
    if (scopeOf(node).some(({ text }) => text === identifier.text)) return true;
  }
  return false;
}

export function fingerprint(tree, labelFor, ownName) {
  const parts = [];
  const visit = (current, scope) => {
    parts.push(current.name === undefined ? current.label : scope.levels.has(current.name) ? `$${scope.levels.get(current.name)}` : labelFor(current.name), "(");
    const inner = enter(scope, current);
    for (const child of current.children) visit(child, inner);
    parts.push(")");
  };
  visit(tree, ownName === undefined ? OUTSIDE : enter(OUTSIDE, { declares: [ownName] }));
  return parts.join("\n");
}

const NO_PLACEHOLDERS = new Set();

function matches(pattern, tree, placeholders, bindings, patternScope = OUTSIDE, treeScope = OUTSIDE) {
  if (pattern.name !== undefined && placeholders.has(pattern.name) && !patternScope.levels.has(pattern.name)) {
    if (treeScope.levels.size > 0 && freeLeaves(tree).some(({ name }) => treeScope.levels.has(name))) return false;
    if (bindings.has(pattern.name)) return matches(bindings.get(pattern.name), tree, NO_PLACEHOLDERS, bindings);
    bindings.set(pattern.name, tree);
    return true;
  }
  if (pattern.label !== tree.label || pattern.children.length !== tree.children.length || pattern.declares.length !== tree.declares.length) return false;
  if (pattern.name !== undefined) {
    const level = patternScope.levels.get(pattern.name);
    return level === treeScope.levels.get(tree.name) && (level !== undefined || pattern.name === tree.name);
  }
  const [innerPattern, innerTree] = [enter(patternScope, pattern), enter(treeScope, tree)];
  return pattern.children.every((child, index) => matches(child, tree.children[index], placeholders, bindings, innerPattern, innerTree));
}

export function matchesWithin(pattern, tree, placeholders) {
  if (pattern.label !== "&&" && pattern.label !== "||") return matches(pattern, tree, placeholders, new Map());
  const length = pattern.children.length;
  return pattern.label === tree.label && tree.children.some((_, start) =>
    matches(pattern, branch(tree.label, tree.children.slice(start, start + length)), placeholders, new Map()));
}
