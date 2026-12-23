#!/usr/bin/env node
import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";
import { globToRegExp } from "./harness-check.mjs";
import { returnedExpressions, walk, withoutTransparentWrappers } from "./typescript-ast.mjs";

export const RULES_FILE = "harness.banned-global.json";
export const PROJECTS = Object.freeze(["packages/contracts", "packages/features", "packages/db", "apps/client", "apps/api"]);
const USES = new Set(["reference", "invoke", "write"]);
const ASSIGNMENT_OPERATORS = new Set([
  ts.SyntaxKind.EqualsToken,
  ts.SyntaxKind.PlusEqualsToken,
  ts.SyntaxKind.BarBarEqualsToken,
  ts.SyntaxKind.AmpersandAmpersandEqualsToken,
  ts.SyntaxKind.QuestionQuestionEqualsToken,
]);
const PROPERTY_KEY_CALLS = Object.freeze({
  Reflect: { get: "reference", set: "write", defineProperty: "write", getOwnPropertyDescriptor: "reference" },
  Object: { defineProperty: "write", getOwnPropertyDescriptor: "reference" },
});
const PROPERTY_BAG_CALLS = Object.freeze({ Object: { assign: "write", defineProperties: "write" } });
const MAX_FOLLOW_DEPTH = 8;

export function loadRules(root) {
  return JSON.parse(readFileSync(path.join(root, RULES_FILE), "utf8")).rules;
}

export function ruleProblems(rules) {
  const problems = [];
  for (const [id, rule] of Object.entries(rules)) {
    if (typeof rule.message !== "string") problems.push(`[${id}] message must be a string`);
    for (const key of ["include", "allow"]) {
      if (rule[key] !== undefined && !(Array.isArray(rule[key]) && rule[key].every((glob) => typeof glob === "string"))) problems.push(`[${id}] ${key} must be a list of globs`);
    }
    if (!Array.isArray(rule.targets) || rule.targets.length === 0) problems.push(`[${id}] targets must be a non-empty list`);
    for (const target of rule.targets ?? []) {
      if (target.zeroArgumentDate === true || typeof target.moduleSpecifier === "string") continue;
      if (typeof target.name !== "string" || !Array.isArray(target.owners) || target.owners.length === 0) problems.push(`[${id}] each target needs name and owners`);
      if (!USES.has(target.use)) problems.push(`[${id}] ${target.name}: use must be reference, invoke or write`);
    }
  }
  return problems;
}

function packageOf(fileName) {
  const parts = fileName.split("/");
  const index = parts.lastIndexOf("node_modules");
  if (index === -1 || index + 1 >= parts.length) return null;
  return parts[index + 1].startsWith("@") ? `${parts[index + 1]}/${parts[index + 2]}` : parts[index + 1];
}

function hasDeclareModifier(node) {
  return ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some((modifier) => modifier.kind === ts.SyntaxKind.DeclareKeyword);
}

function isAmbient(declaration) {
  if (declaration.getSourceFile().isDeclarationFile) return true;
  for (let node = declaration; node; node = node.parent) if (hasDeclareModifier(node)) return true;
  return false;
}

export function ownerOf(declaration) {
  for (let node = declaration.parent; node; node = node.parent) {
    if (ts.isInterfaceDeclaration(node) || ts.isClassDeclaration(node)) return node.name?.text ?? null;
    if (ts.isModuleDeclaration(node)) {
      if (ts.isStringLiteral(node.name)) return `module:${node.name.text}`;
      if (node.name.text === "global") return "global";
      return node.name.text;
    }
    if (ts.isTypeLiteralNode(node)) {
      const alias = node.parent;
      return ts.isTypeAliasDeclaration(alias) ? alias.name.text : null;
    }
    if (ts.isSourceFile(node)) {
      if (!ts.isExternalModule(node) || (!node.isDeclarationFile && isAmbient(declaration))) return "global";
      return `module:${packageOf(node.fileName) ?? node.fileName}`;
    }
  }
  return null;
}

function declarationName(declaration) {
  const name = ts.getNameOfDeclaration(declaration);
  if (!name) return null;
  if (ts.isIdentifier(name) || ts.isStringLiteralLike(name) || ts.isPrivateIdentifier(name)) return name.text;
  return null;
}

function targetMatcher(rule) {
  const targets = rule.targets.filter((target) => target.name !== undefined && target.owners !== undefined);
  return (symbol, checker) => {
    if (!symbol) return null;
    const resolved = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
    for (const declaration of resolved.declarations ?? []) {
      if (!isAmbient(declaration)) continue;
      const name = declarationName(declaration);
      const owner = ownerOf(declaration);
      const target = targets.find((candidate) => candidate.name === name && candidate.owners.includes(owner));
      if (target) return target;
    }
    return null;
  };
}

function stringKeys(node, checker) {
  if (!node) return [];
  const expression = withoutTransparentWrappers(node);
  if (ts.isStringLiteralLike(expression)) return [expression.text];
  const type = checker.getTypeAtLocation(expression);
  const parts = type.isUnion() ? type.types : [type];
  return parts.every((part) => part.isStringLiteral()) ? parts.map((part) => part.value) : [];
}

function propertiesOf(type, keys, checker) {
  const apparent = checker.getApparentType(checker.getNonNullableType(type));
  return keys.map((key) => checker.getPropertyOfType(apparent, key)).filter(Boolean);
}

function calleeParts(call) {
  const callee = withoutTransparentWrappers(call.expression);
  if (!ts.isPropertyAccessExpression(callee) || !ts.isIdentifier(withoutTransparentWrappers(callee.expression))) return null;
  return { owner: withoutTransparentWrappers(callee.expression).text, method: callee.name.text };
}

function isGlobalNamed(expression, name, checker) {
  const target = withoutTransparentWrappers(expression);
  if (!ts.isIdentifier(target) || target.text !== name) return false;
  const symbol = checker.getSymbolAtLocation(target);
  if (!symbol) return false;
  const declarations = symbol.declarations ?? [];
  if (declarations.length === 0) return name === "globalThis";
  return declarations.some((declaration) => isAmbient(declaration) && ownerOf(declaration) === "global");
}

function insideTypeNode(node) {
  for (let current = node.parent; current; current = current.parent) {
    if (ts.isTypeNode(current) || (ts.isExpressionWithTypeArguments(current) && ts.isHeritageClause(current.parent) && current.parent.token === ts.SyntaxKind.ImplementsKeyword)) return true;
    if (ts.isStatement(current) || ts.isSourceFile(current)) return false;
  }
  return false;
}

function skipParentheses(node) {
  let current = node;
  while (ts.isParenthesizedExpression(current.parent) || ts.isNonNullExpression(current.parent) || ts.isAsExpression(current.parent) || ts.isSatisfiesExpression(current.parent)) current = current.parent;
  return current;
}

function isAssignmentTarget(node) {
  const current = skipParentheses(node);
  const parent = current.parent;
  if (ts.isBinaryExpression(parent)) return parent.left === current && ASSIGNMENT_OPERATORS.has(parent.operatorToken.kind);
  if (ts.isPropertyAssignment(parent) && parent.initializer === current) return isAssignmentTarget(parent.parent);
  if (ts.isShorthandPropertyAssignment(parent)) return isAssignmentTarget(parent.parent);
  if (ts.isArrayLiteralExpression(parent) || ts.isSpreadElement(parent) || ts.isSpreadAssignment(parent)) return isAssignmentTarget(parent);
  if (ts.isForOfStatement(parent) || ts.isForInStatement(parent)) return parent.initializer === current;
  return false;
}

function lineAt(source, node) {
  const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
  const starts = source.getLineStarts();
  return { line: line + 1, text: source.text.slice(starts[line], starts[line + 1] ?? source.text.length).trim() };
}

function propertyKeyText(name) {
  if (ts.isIdentifier(name) || ts.isStringLiteralLike(name) || ts.isNumericLiteral(name)) return name.text;
  return null;
}

function referenceSites(source, checker, names) {
  const sites = [];
  const named = (key) => key === null || names.has(key);
  const add = (node, symbol, writes) => sites.push({ node, symbol, writes });
  walk(source, (node) => {
    if (ts.isIdentifier(node) && !insideTypeNode(node)) {
      const parent = node.parent;
      if (ts.isShorthandPropertyAssignment(parent) && parent.name === node) {
        add(node, checker.getShorthandAssignmentValueSymbol(parent), false);
        if (ts.isObjectLiteralExpression(parent.parent)) {
          const contextual = names.has(node.text) ? checker.getContextualType(parent.parent, ts.ContextFlags.IgnoreNodeInferences) : undefined;
          if (contextual) for (const symbol of propertiesOf(contextual, [node.text], checker)) add(node, symbol, !isAssignmentTarget(parent.parent));
        }
        return;
      }
      if (ts.isBindingElement(parent) && (parent.propertyName === node || (parent.name === node && !parent.propertyName))) return;
      if ((ts.isPropertyAssignment(parent) || ts.isMethodDeclaration(parent)) && parent.name === node) return;
      const symbol = checker.getSymbolAtLocation(node);
      const writes = ts.isPropertyAccessExpression(parent) && parent.name === node ? isAssignmentTarget(parent) : ts.isJsxAttribute(parent) || isAssignmentTarget(node);
      add(node, symbol, writes);
      return;
    }
    if (ts.isJsxAttribute(node) && ts.isIdentifier(node.name)) {
      if (!names.has(node.name.text)) return;
      const props = checker.getContextualType(node.parent, ts.ContextFlags.IgnoreNodeInferences);
      if (props) for (const symbol of propertiesOf(props, [node.name.text], checker)) add(node, symbol, true);
      return;
    }
    if (ts.isElementAccessExpression(node)) {
      const keys = stringKeys(node.argumentExpression, checker);
      for (const symbol of propertiesOf(checker.getTypeAtLocation(node.expression), keys, checker)) add(node, symbol, isAssignmentTarget(node));
      return;
    }
    if (ts.isObjectBindingPattern(node)) {
      const type = checker.getTypeAtLocation(node);
      for (const element of node.elements) {
        for (const symbol of propertiesOf(type, bindingKey(element, checker), checker)) add(element, symbol, false);
      }
      return;
    }
    if (ts.isObjectLiteralExpression(node)) {
      if (!node.properties.some((property) => property.name && named(propertyKeyText(property.name)))) return;
      const destructured = isAssignmentTarget(node);
      const sourceType = destructured ? destructuringSource(node, checker) : checker.getContextualType(node, ts.ContextFlags.IgnoreNodeInferences);
      if (!sourceType) return;
      for (const property of node.properties) {
        const shorthand = destructured && ts.isShorthandPropertyAssignment(property);
        if (!shorthand && !ts.isPropertyAssignment(property) && !ts.isMethodDeclaration(property)) continue;
        const key = propertyKeyText(property.name);
        if (!named(key)) continue;
        const keys = key !== null ? [key] : ts.isComputedPropertyName(property.name) ? stringKeys(property.name.expression, checker) : [];
        for (const symbol of propertiesOf(sourceType, keys, checker)) add(property, symbol, !destructured);
      }
      return;
    }
    if (ts.isCallExpression(node)) {
      const parts = calleeParts(node);
      if (!parts || !isGlobalNamed(withoutTransparentWrappers(node.expression).expression, parts.owner, checker)) return;
      const keyed = PROPERTY_KEY_CALLS[parts.owner]?.[parts.method];
      if (keyed && node.arguments.length >= 2) {
        for (const symbol of propertiesOf(checker.getTypeAtLocation(node.arguments[0]), stringKeys(node.arguments[1], checker), checker)) add(node, symbol, keyed === "write");
      }
      const bag = PROPERTY_BAG_CALLS[parts.owner]?.[parts.method];
      if (bag && node.arguments.length >= 2) {
        const targetType = checker.getTypeAtLocation(node.arguments[0]);
        for (const argument of node.arguments.slice(1)) {
          const literal = withoutTransparentWrappers(argument);
          const keys = ts.isObjectLiteralExpression(literal)
            ? literal.properties.map((property) => (property.name ? propertyKeyText(property.name) : null)).filter((key) => key !== null)
            : checker.getPropertiesOfType(checker.getTypeAtLocation(literal)).map((property) => property.name);
          for (const symbol of propertiesOf(targetType, keys, checker)) add(node, symbol, true);
        }
      }
    }
  });
  return sites;
}

function destructuringSource(pattern, checker) {
  let current = skipParentheses(pattern);
  const parent = current.parent;
  if (ts.isBinaryExpression(parent) && parent.left === current) return checker.getTypeAtLocation(parent.right);
  if (ts.isForOfStatement(parent)) return checker.getIndexTypeOfType(checker.getTypeAtLocation(parent.expression), ts.IndexKind.Number) ?? null;
  return null;
}

function invocationSites(source) {
  const sites = [];
  walk(source, (node) => {
    if (ts.isCallExpression(node)) {
      const callee = withoutTransparentWrappers(node.expression);
      if (ts.isPropertyAccessExpression(callee) && ["call", "apply"].includes(callee.name.text)) sites.push({ node, value: callee.expression });
      else sites.push({ node, value: node.expression });
      const parts = calleeParts(node);
      if (parts?.owner === "Reflect" && parts.method === "apply" && node.arguments[0]) sites.push({ node, value: node.arguments[0] });
    }
    if (ts.isTaggedTemplateExpression(node)) sites.push({ node, value: node.tag });
  });
  return sites;
}

function valueReachesTarget(expression, matches, checker, depth = 0) {
  if (!expression || depth > MAX_FOLLOW_DEPTH) return false;
  const value = withoutTransparentWrappers(expression);
  const next = (candidate) => valueReachesTarget(candidate, matches, checker, depth + 1);
  if (ts.isBinaryExpression(value)) {
    const operator = value.operatorToken.kind;
    if (operator === ts.SyntaxKind.CommaToken || operator === ts.SyntaxKind.AmpersandAmpersandToken || ASSIGNMENT_OPERATORS.has(operator)) return next(value.right);
    if (operator === ts.SyntaxKind.QuestionQuestionToken || operator === ts.SyntaxKind.BarBarToken) return next(value.left);
    return false;
  }
  if (ts.isConditionalExpression(value)) return next(value.whenTrue) || next(value.whenFalse);
  if (ts.isElementAccessExpression(value)) {
    return propertiesOf(checker.getTypeAtLocation(value.expression), stringKeys(value.argumentExpression, checker), checker).some((symbol) => matches(symbol, checker))
      || followSymbol(checker.getSymbolAtLocation(value.argumentExpression), next, matches, checker);
  }
  if (ts.isCallExpression(value)) {
    const callee = withoutTransparentWrappers(value.expression);
    if (ts.isPropertyAccessExpression(callee) && callee.name.text === "bind") return next(callee.expression);
    const parts = calleeParts(value);
    if (parts?.owner === "Reflect" && parts.method === "get" && value.arguments.length >= 2) {
      return propertiesOf(checker.getTypeAtLocation(value.arguments[0]), stringKeys(value.arguments[1], checker), checker).some((symbol) => matches(symbol, checker));
    }
    const symbol = checker.getSymbolAtLocation(ts.isPropertyAccessExpression(callee) ? callee.name : callee);
    const resolved = symbol && symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
    for (const declaration of resolved?.declarations ?? []) {
      const fn = ts.isVariableDeclaration(declaration) ? withoutTransparentWrappers(declaration.initializer) : declaration;
      if (fn && (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn) || ts.isFunctionDeclaration(fn) || ts.isMethodDeclaration(fn)) && returnedExpressions(fn).some(next)) return true;
    }
    return false;
  }
  if (ts.isIdentifier(value) || ts.isPropertyAccessExpression(value)) {
    const name = ts.isPropertyAccessExpression(value) ? value.name : value;
    const symbol = ts.isShorthandPropertyAssignment(value.parent) ? checker.getShorthandAssignmentValueSymbol(value.parent) : checker.getSymbolAtLocation(name);
    if (matches(symbol, checker)) return true;
    return followSymbol(symbol, next, matches, checker);
  }
  return false;
}

const assignmentIndex = new WeakMap();

function assignmentsIn(source, checker) {
  if (assignmentIndex.has(source)) return assignmentIndex.get(source);
  const index = new Map();
  const record = (target, value) => {
    const symbol = checker.getSymbolAtLocation(target);
    if (symbol) index.set(symbol, [...(index.get(symbol) ?? []), value]);
  };
  const recordPattern = (pattern, sourceExpression) => {
    for (const property of pattern.properties) {
      const key = property.name ? propertyKeyText(property.name) : null;
      if (key === null) continue;
      const target = ts.isShorthandPropertyAssignment(property) ? property.name : ts.isPropertyAssignment(property) ? withoutTransparentWrappers(property.initializer) : null;
      if (target && ts.isIdentifier(target)) record(target, { from: sourceExpression, key });
    }
  };
  walk(source, (node) => {
    if (!ts.isBinaryExpression(node) || node.operatorToken.kind !== ts.SyntaxKind.EqualsToken) return;
    const left = withoutTransparentWrappers(node.left);
    if (ts.isIdentifier(left)) record(left, { value: node.right });
    if (ts.isObjectLiteralExpression(left)) recordPattern(left, node.right);
  });
  assignmentIndex.set(source, index);
  return index;
}

function followSymbol(symbol, next, matches, checker) {
  if (!symbol) return false;
  const resolved = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
  for (const declaration of resolved.declarations ?? []) {
    for (const assignment of assignmentsIn(declaration.getSourceFile(), checker).get(resolved) ?? []) {
      if (assignment.value && next(assignment.value)) return true;
      if (assignment.from && propertiesOf(checker.getTypeAtLocation(assignment.from), [assignment.key], checker).some((property) => matches(property, checker))) return true;
    }
    if (ts.isVariableDeclaration(declaration) && ts.isIdentifier(declaration.name) && declaration.initializer && next(declaration.initializer)) return true;
    if ((ts.isPropertyAssignment(declaration) || ts.isPropertyDeclaration(declaration)) && declaration.initializer && next(declaration.initializer)) return true;
    if (ts.isShorthandPropertyAssignment(declaration) && next(declaration.name)) return true;
    if (ts.isBindingElement(declaration) && bindingReachesTarget(declaration, next, matches, checker)) return true;
  }
  return false;
}

function bindingKey(element, checker) {
  if (element.propertyName) {
    const key = propertyKeyText(element.propertyName);
    if (key !== null) return [key];
    return ts.isComputedPropertyName(element.propertyName) ? stringKeys(element.propertyName.expression, checker) : [];
  }
  return ts.isIdentifier(element.name) ? [element.name.text] : [];
}

function bindingReachesTarget(element, next, matches, checker) {
  if (!ts.isObjectBindingPattern(element.parent)) return false;
  const keys = bindingKey(element, checker);
  if (propertiesOf(checker.getTypeAtLocation(element.parent), keys, checker).some((symbol) => matches(symbol, checker))) return true;
  const container = element.parent.parent;
  if (!ts.isVariableDeclaration(container) || !container.initializer) return false;
  const source = withoutTransparentWrappers(container.initializer);
  if (!ts.isObjectLiteralExpression(source)) return false;
  const property = source.properties.find((candidate) => candidate.name && keys.includes(propertyKeyText(candidate.name)));
  if (property && ts.isPropertyAssignment(property)) return next(property.initializer);
  if (property && ts.isShorthandPropertyAssignment(property)) return next(property.name);
  return false;
}

function isDateConstructorSignature(declaration, wantsConstruct) {
  if (!declaration || !isAmbient(declaration)) return false;
  const kind = wantsConstruct ? ts.SyntaxKind.ConstructSignature : ts.SyntaxKind.CallSignature;
  return declaration.kind === kind && ownerOf(declaration) === "DateConstructor" && ts.isInterfaceDeclaration(declaration.parent);
}

function dateType(type) {
  return (wantsConstruct) => (wantsConstruct ? type.getConstructSignatures() : type.getCallSignatures()).some((signature) => isDateConstructorSignature(signature.declaration, wantsConstruct));
}

function emptyArguments(node) {
  if (!node) return true;
  const value = withoutTransparentWrappers(node);
  return ts.isArrayLiteralExpression(value) ? value.elements.length === 0 : !ts.isArrayLiteralExpression(value);
}

function zeroArgumentDateSites(source, checker) {
  const sites = [];
  walk(source, (node) => {
    if (ts.isNewExpression(node) && (node.arguments?.length ?? 0) === 0) {
      if (isDateConstructorSignature(checker.getResolvedSignature(node)?.declaration, true)) sites.push(node);
      return;
    }
    if (!ts.isCallExpression(node)) return;
    if (isDateConstructorSignature(checker.getResolvedSignature(node)?.declaration, false)) {
      sites.push(node);
      return;
    }
    const callee = withoutTransparentWrappers(node.expression);
    if (ts.isPropertyAccessExpression(callee) && ["call", "apply", "bind"].includes(callee.name.text) && dateType(checker.getTypeAtLocation(callee.expression))(false)) {
      sites.push(node);
      return;
    }
    const parts = calleeParts(node);
    if (parts?.owner !== "Reflect" || !isGlobalNamed(callee.expression, "Reflect", checker) || !node.arguments[0]) return;
    const isDate = dateType(checker.getTypeAtLocation(node.arguments[0]));
    if (parts.method === "construct" && isDate(true) && emptyArguments(node.arguments[1])) sites.push(node);
    if (parts.method === "apply" && isDate(false)) sites.push(node);
  });
  return sites;
}

function isUnresolvedGlobal(expression, name, checker) {
  const value = withoutTransparentWrappers(expression);
  if (ts.isPropertyAccessExpression(value) && value.name.text === name) return isGlobalNamed(value.expression, "globalThis", checker) || isGlobalNamed(value.expression, "self", checker);
  return ts.isIdentifier(value) && value.text === name && checker.getSymbolAtLocation(value) === undefined;
}

function unresolvedGlobalSites(source, target, checker) {
  const sites = [];
  const object = target.unresolvedGlobal;
  walk(source, (node) => {
    if (ts.isPropertyAccessExpression(node) && node.name.text === target.name && isUnresolvedGlobal(node.expression, object, checker)) sites.push(node);
    if (ts.isElementAccessExpression(node) && stringKeys(node.argumentExpression, checker).includes(target.name) && isUnresolvedGlobal(node.expression, object, checker)) sites.push(node);
    if (ts.isVariableDeclaration(node) && ts.isObjectBindingPattern(node.name) && node.initializer && isUnresolvedGlobal(node.initializer, object, checker)) {
      if (node.name.elements.some((element) => bindingKey(element, checker).includes(target.name))) sites.push(node);
    }
  });
  return sites;
}

function moduleSpecifierSites(source, specifiers) {
  const sites = [];
  walk(source, (node) => {
    const specifier = ts.isImportDeclaration(node) || ts.isExportDeclaration(node) ? node.moduleSpecifier
      : ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(node.expression) && node.expression.text === "require")) ? node.arguments[0]
      : undefined;
    if (specifier && ts.isStringLiteralLike(specifier) && specifiers.includes(specifier.text)) sites.push(node);
  });
  return sites;
}

export function findingsInSource(source, rule, checker) {
  const matches = targetMatcher(rule);
  const found = new Map();
  const report = (node, target) => {
    const at = lineAt(source, node);
    const key = `${at.line}:${node.getStart(source)}:${target}`;
    if (!found.has(key)) found.set(key, { ...at, target });
  };
  const byUse = (use) => rule.targets.some((target) => target.use === use);
  if (byUse("reference") || byUse("write")) {
    for (const { node, symbol, writes } of referenceSites(source, checker, new Set(rule.targets.map((target) => target.name).filter(Boolean)))) {
      const target = matches(symbol, checker);
      if (!target || target.use === "invoke") continue;
      if (target.use === "write" && !writes) continue;
      report(node, target.name);
    }
  }
  if (byUse("invoke")) {
    const invokeOnly = { ...rule, targets: rule.targets.filter((target) => target.use === "invoke") };
    const invokes = targetMatcher(invokeOnly);
    for (const { node, value } of invocationSites(source)) {
      if (valueReachesTarget(value, invokes, checker)) report(node, invokeOnly.targets.map((target) => target.name).join("・"));
    }
  }
  for (const target of rule.targets.filter((candidate) => typeof candidate.unresolvedGlobal === "string")) {
    for (const node of unresolvedGlobalSites(source, target, checker)) report(node, `${target.unresolvedGlobal}.${target.name}`);
  }
  const specifiers = rule.targets.filter((target) => typeof target.moduleSpecifier === "string").map((target) => target.moduleSpecifier);
  if (specifiers.length > 0) for (const node of moduleSpecifierSites(source, specifiers)) report(node, "import");
  if (rule.targets.some((target) => target.zeroArgumentDate === true)) {
    for (const node of zeroArgumentDateSites(source, checker)) report(node, "Date()");
  }
  return [...found.values()].toSorted((left, right) => left.line - right.line);
}

function matchesAny(file, globs = []) {
  return globs.some((glob) => globToRegExp(glob).test(file));
}

export function ruleAppliesTo(rule, file, scope) {
  if (!/\.(?:ts|tsx|mts|cts)$/u.test(file)) return false;
  if (!matchesAny(file, scope.include) || matchesAny(file, scope.exclude)) return false;
  if (rule.include && !matchesAny(file, rule.include)) return false;
  return !matchesAny(file, rule.allow);
}

function compilerHost(options, virtualFiles) {
  const host = ts.createCompilerHost(options, true);
  const readFile = host.readFile.bind(host);
  const fileExists = host.fileExists.bind(host);
  const getSourceFile = host.getSourceFile.bind(host);
  host.readFile = (name) => virtualFiles.get(name) ?? readFile(name);
  host.fileExists = (name) => virtualFiles.has(name) || fileExists(name);
  host.getSourceFile = (name, languageVersion, onError, shouldCreate) => {
    const text = virtualFiles.get(name);
    return text === undefined ? getSourceFile(name, languageVersion, onError, shouldCreate) : ts.createSourceFile(name, text, languageVersion, true);
  };
  const directoryExists = host.directoryExists?.bind(host);
  host.directoryExists = (name) => [...virtualFiles.keys()].some((file) => file.startsWith(`${name}${path.sep}`)) || (directoryExists ? directoryExists(name) : true);
  host.useSourceOfProjectReferenceRedirect = () => true;
  return host;
}

export function createProjectProgram(root, project, virtualFiles = new Map()) {
  const configPath = path.join(root, project, "tsconfig.json");
  const { config, error } = ts.readConfigFile(configPath, ts.sys.readFile);
  if (error) throw new Error(ts.flattenDiagnosticMessageText(error.messageText, "\n"));
  const parsed = ts.parseJsonConfigFileContent(config, ts.sys, path.dirname(configPath), undefined, configPath);
  const directory = `${path.join(root, project)}${path.sep}`;
  const extra = [...virtualFiles.keys()].filter((name) => name.startsWith(directory));
  const options = { ...parsed.options, noEmit: true, composite: false, declaration: false, declarationMap: false, sourceMap: false, incremental: false };
  delete options.tsBuildInfoFile;
  return ts.createProgram({ rootNames: [...parsed.fileNames, ...extra], options, projectReferences: parsed.projectReferences, host: compilerHost(options, virtualFiles) });
}

export function check({ root, rules = loadRules(root), scope, projects = PROJECTS, virtualFiles = new Map(), files }) {
  const findings = [];
  const covered = new Set();
  for (const project of projects) {
    const program = createProjectProgram(root, project, virtualFiles);
    const checker = program.getTypeChecker();
    const projectDirectory = `${path.join(root, project)}${path.sep}`;
    for (const source of program.getSourceFiles()) {
      if (!source.fileName.startsWith(projectDirectory) || source.isDeclarationFile) continue;
      const file = path.relative(root, source.fileName).split(path.sep).join("/");
      if (covered.has(file) || (files && !files.has(file))) continue;
      covered.add(file);
      for (const [id, rule] of Object.entries(rules)) {
        if (!ruleAppliesTo(rule, file, scope)) continue;
        for (const finding of findingsInSource(source, rule, checker)) findings.push({ rule: id, file, ...finding });
      }
    }
  }
  return { findings, covered };
}

export function uncoveredFiles(candidates, rules, scope, covered) {
  return candidates.filter((file) => Object.values(rules).some((rule) => ruleAppliesTo(rule, file, scope)) && !covered.has(file));
}

export function harnessScope(root) {
  const config = JSON.parse(readFileSync(path.join(root, "harness.config.json"), "utf8"));
  return { include: config.include, exclude: config.exclude };
}

export function run({ root = process.cwd(), log = console.log, candidates } = {}) {
  const rules = loadRules(root);
  const problems = ruleProblems(rules);
  if (problems.length > 0) {
    for (const problem of problems) log(`✖ ${problem}`);
    return 1;
  }
  const scope = harnessScope(root);
  const { findings, covered } = check({ root, rules, scope });
  const missing = uncoveredFiles(candidates ?? [], rules, scope, covered);
  for (const file of missing) log(`✖ ${file} はどの tsconfig にも入っておらず、型で参照先を確かめられない。tsconfig の include に入れる。`);
  const byRule = Map.groupBy(findings, (finding) => finding.rule);
  for (const [id, hits] of byRule) {
    log(`\n✖ [${id}] ${hits.length} found`);
    for (const hit of hits) log(`    ${hit.file}:${hit.line}  ${hit.text}  (${hit.target})`);
    log(`  → ${rules[id].message}`);
  }
  if (findings.length > 0 || missing.length > 0) return 1;
  log(`banned-global: ${Object.keys(rules).length} rules passed in ${covered.size} files.`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { execFileSync } = await import("node:child_process");
  const candidates = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { encoding: "utf8" }).split("\0").filter(Boolean);
  process.exitCode = run({ candidates });
}
