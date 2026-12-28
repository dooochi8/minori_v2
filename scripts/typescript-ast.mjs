import ts from "typescript";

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

const TRANSPARENT_WRAPPERS = [ts.isParenthesizedExpression, ts.isAsExpression, ts.isNonNullExpression, ts.isSatisfiesExpression, ts.isTypeAssertionExpression];

export function withoutTransparentWrappers(expression) {
  let current = expression;
  while (current && TRANSPARENT_WRAPPERS.some((guard) => guard(current))) current = current.expression;
  return current;
}

export const parseScript = (fileName, sourceText) => ts.createSourceFile(fileName, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);

export const isTextLiteral = (node) => node !== undefined && ts.isStringLiteralLike(node);

export function memberName(node) {
  if (ts.isPropertyAccessExpression(node)) return node.name.text;
  return ts.isElementAccessExpression(node) && isTextLiteral(node.argumentExpression) ? node.argumentExpression.text : null;
}

export function constInitializer(checker, identifier) {
  const symbol = ts.isShorthandPropertyAssignment(identifier.parent) ? checker.getShorthandAssignmentValueSymbol(identifier.parent) : checker.getSymbolAtLocation(identifier);
  const declaration = symbol?.valueDeclaration;
  if (declaration === undefined || !ts.isVariableDeclaration(declaration) || !ts.isIdentifier(declaration.name) || !(declaration.parent.flags & ts.NodeFlags.Const)) return undefined;
  return declaration.initializer;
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

export function lineOf(source, node) {
  return source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
}
