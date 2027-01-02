import ts from "typescript";

export function parseSource(fileName, sourceText) {
  const kind = fileName.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  return ts.createSourceFile(fileName, sourceText, ts.ScriptTarget.Latest, true, kind);
}

export function calleeName(expression) {
  if (ts.isIdentifier(expression)) return expression.text;
  if (ts.isPropertyAccessExpression(expression)) return expression.name.text;
  return null;
}

export function walk(node, visit) {
  visit(node);
  ts.forEachChild(node, (child) => walk(child, visit));
}

export function bindingIdentifiers(name) {
  if (ts.isIdentifier(name)) return [name];
  return name.elements.flatMap((element) => (ts.isOmittedExpression(element) ? [] : bindingIdentifiers(element.name)));
}

export function isFunctionLike(node) {
  return ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isFunctionDeclaration(node);
}

export function leavesBlock(statement) {
  if (ts.isReturnStatement(statement) || ts.isThrowStatement(statement) || ts.isBreakOrContinueStatement(statement)) return true;
  if (ts.isIfStatement(statement)) return statement.elseStatement !== undefined && leavesBlock(statement.thenStatement) && leavesBlock(statement.elseStatement);
  return ts.isBlock(statement) && statement.statements.length > 0 && leavesBlock(statement.statements.at(-1));
}

export const declaredName = (fn) => fn.name ?? (ts.isVariableDeclaration(fn.parent) || ts.isPropertyAssignment(fn.parent) ? fn.parent.name : undefined);

export const isNullish = (type) => (type.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null)) !== 0;

export function returnedExpressions(fn) {
  if (!fn.body) return [];
  if (!ts.isBlock(fn.body)) return [fn.body];
  const returned = [];
  const visit = (node) => {
    if (ts.isReturnStatement(node) && node.expression) returned.push(node.expression);
    if (!isFunctionLike(node)) ts.forEachChild(node, visit);
  };
  ts.forEachChild(fn.body, visit);
  return returned;
}

export function singleFileChecker(sourceFile) {
  const fileName = sourceFile.fileName;
  const host = {
    fileExists: (name) => name === fileName,
    getCanonicalFileName: (name) => name,
    getCurrentDirectory: () => "",
    getDefaultLibFileName: () => "lib.d.ts",
    getNewLine: () => "\n",
    getSourceFile: (name) => (name === fileName ? sourceFile : undefined),
    readFile: () => undefined,
    useCaseSensitiveFileNames: () => true,
    writeFile: () => undefined,
  };
  return ts.createProgram({ rootNames: [fileName], options: { allowJs: true, noLib: true, noResolve: true, types: [] }, host }).getTypeChecker();
}

export const EQUALITY_OPERATORS = new Set([ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken]);
export const INEQUALITY_OPERATORS = new Set([ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken]);
export const COMPARISON_OPERATORS = new Set([...EQUALITY_OPERATORS, ...INEQUALITY_OPERATORS]);
export const SHORT_CIRCUIT_OPERATORS = new Set([ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken]);

export function declarationOf(checker, identifier) {
  const symbol = ts.isShorthandPropertyAssignment(identifier.parent)
    ? checker.getShorthandAssignmentValueSymbol(identifier.parent)
    : checker.getSymbolAtLocation(identifier);
  return symbol?.valueDeclaration ?? symbol?.declarations?.[0] ?? null;
}

export function constInitializer(checker, identifier) {
  const declaration = declarationOf(checker, identifier);
  if (declaration === null || !ts.isVariableDeclaration(declaration) || !declaration.initializer) return null;
  return ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const ? withoutTransparentWrappers(declaration.initializer) : null;
}

const TRANSPARENT_WRAPPERS = [ts.isParenthesizedExpression, ts.isAsExpression, ts.isNonNullExpression, ts.isSatisfiesExpression, ts.isTypeAssertionExpression];

export function outermostTransparentWrapper(expression, extraWrappers = []) {
  const wrappers = [...TRANSPARENT_WRAPPERS, ...extraWrappers];
  let current = expression;
  while (current.parent && wrappers.some((guard) => guard(current.parent))) current = current.parent;
  return current;
}

export function withoutTransparentWrappers(expression, extraWrappers = []) {
  const wrappers = [...TRANSPARENT_WRAPPERS, ...extraWrappers];
  let current = expression;
  while (current && wrappers.some((guard) => guard(current))) current = current.expression;
  return current;
}

export const isTextLiteral = (node) => node !== undefined && ts.isStringLiteralLike(node);

export function memberName(node) {
  if (ts.isPropertyAccessExpression(node)) return node.name.text;
  return ts.isElementAccessExpression(node) && isTextLiteral(node.argumentExpression) ? node.argumentExpression.text : null;
}

export const isNothing = (node) => node.kind === ts.SyntaxKind.NullKeyword || (ts.isIdentifier(node) && node.text === "undefined");

export const isNegation = (node) => ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken;

export const isJoinedBy = (node, ...joiners) => ts.isBinaryExpression(node) && joiners.includes(node.operatorToken.kind);

export function valueKey(expression) {
  const target = withoutTransparentWrappers(expression);
  const name = memberName(target);
  return name === null ? target.getText() : `${valueKey(target.expression)}.${name}`;
}

export function moduleBindings(source, modules, wanted) {
  const named = new Map();
  const namespaces = new Set();
  const addNamed = (elements) => {
    for (const { propertyName, name } of elements) {
      const original = (propertyName ?? name).text;
      if (wanted.has(original) && ts.isIdentifier(name)) named.set(name.text, original);
    }
  };
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !modules.has(statement.moduleSpecifier.text)) continue;
    const { name, namedBindings } = statement.importClause ?? {};
    if (name) namespaces.add(name.text);
    if (namedBindings && ts.isNamespaceImport(namedBindings)) namespaces.add(namedBindings.name.text);
    if (namedBindings && ts.isNamedImports(namedBindings)) addNamed(namedBindings.elements);
  }
  walk(source, (node) => {
    if (!ts.isVariableDeclaration(node) || !ts.isObjectBindingPattern(node.name) || !node.initializer) return;
    if (ts.isIdentifier(node.initializer) && namespaces.has(node.initializer.text)) addNamed(node.name.elements);
  });
  return { named, namespaces };
}

export const unionMembers = (type) => (type.isUnion() ? type.types : [type]);

export function lineOf(source, node) {
  return source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
}

export function isAssignmentOperator(kind) {
  return kind >= ts.SyntaxKind.FirstAssignment && kind <= ts.SyntaxKind.LastAssignment;
}

export function resolveAlias(symbol, checker) {
  return symbol && symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
}
