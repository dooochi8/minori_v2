#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";
import { globToRegExp } from "./harness-check.mjs";
import { isAssignmentOperator, outermostTransparentWrapper, resolveAlias, walk, withoutTransparentWrappers } from "./typescript-ast.mjs";

export const RULES_FILE = "harness.banned-global.json";
export const PROJECTS = Object.freeze(["packages/contracts", "packages/features", "packages/db", "apps/client", "apps/api"]);
const TARGET_KEYS = Object.freeze({
  symbol: ["kind", "names", "owners", "use", "unresolvedGlobal", "propertyKey"],
  attribute: ["kind", "names"],
  "module-specifier": ["kind", "specifiers"],
  "zero-argument-date": ["kind"],
});
const RULE_KEYS = Object.freeze(["include", "allow", "message", "targets"]);
const USES = Object.freeze(["reference", "write", "inject"]);
const KEYED_CALLS = Object.freeze({
  Reflect: { get: "read", set: "write", defineProperty: "write", getOwnPropertyDescriptor: "write" },
  Object: { defineProperty: "write", getOwnPropertyDescriptor: "write" },
});
const BAG_CALLS = Object.freeze({ Object: ["assign", "defineProperties"] });
const ATTRIBUTE_SETTERS = Object.freeze({ setAttribute: 0, setAttributeNS: 1 });
const FUNCTION_FORWARDERS = Object.freeze(["call", "apply", "bind"]);
const MAX_ALIAS_DEPTH = 8;

export function loadConfig(root) {
  return JSON.parse(readFileSync(path.join(root, RULES_FILE), "utf8"));
}

const isStringList = (value) => Array.isArray(value) && value.length > 0 && value.every((item) => typeof item === "string");

function symbolTargetProblems(id, target) {
  const problems = [];
  if (!isStringList(target.names)) problems.push(`[${id}] symbol target needs names`);
  if (!isStringList(target.owners)) problems.push(`[${id}] symbol target needs owners`);
  if (!USES.includes(target.use)) problems.push(`[${id}] use must be ${USES.join(", ")}`);
  if (target.unresolvedGlobal !== undefined && typeof target.unresolvedGlobal !== "string") problems.push(`[${id}] unresolvedGlobal must be a string`);
  if (target.propertyKey !== undefined && target.propertyKey !== true) problems.push(`[${id}] propertyKey must be true or absent`);
  return problems;
}

function targetProblems(id, target) {
  const allowed = TARGET_KEYS[target.kind];
  if (!allowed) return [`[${id}] target kind must be one of ${Object.keys(TARGET_KEYS).join(", ")}`];
  const problems = Object.keys(target).filter((key) => !allowed.includes(key)).map((key) => `[${id}] ${target.kind} target does not take ${key}`);
  if (target.kind === "symbol") problems.push(...symbolTargetProblems(id, target));
  if (target.kind === "attribute" && !isStringList(target.names)) problems.push(`[${id}] attribute target needs names`);
  if (target.kind === "module-specifier" && !isStringList(target.specifiers)) problems.push(`[${id}] module-specifier target needs specifiers`);
  return problems;
}

export function configProblems(config) {
  const problems = Object.keys(config).filter((key) => key !== "rules").map((key) => `unknown top-level key ${key}`);
  for (const [id, rule] of Object.entries(config.rules ?? {})) {
    for (const key of Object.keys(rule)) if (!RULE_KEYS.includes(key)) problems.push(`[${id}] unknown key ${key}`);
    if (typeof rule.message !== "string") problems.push(`[${id}] message must be a string`);
    for (const key of ["include", "allow"]) if (rule[key] !== undefined && !isStringList(rule[key])) problems.push(`[${id}] ${key} must be a list of globs`);
    if (!Array.isArray(rule.targets) || rule.targets.length === 0) problems.push(`[${id}] targets must be a non-empty list`);
    for (const target of Array.isArray(rule.targets) ? rule.targets : []) problems.push(...targetProblems(id, target));
  }
  return problems;
}

function append(map, key, value) {
  map.set(key, [...(map.get(key) ?? []), value]);
}

export function compile(config) {
  const compiled = { symbols: new Map(), propertyKeys: new Map(), attributes: new Map(), specifiers: new Map(), unresolved: [], dates: [] };
  for (const [id, rule] of Object.entries(config.rules)) {
    for (const target of rule.targets) {
      if (target.kind === "symbol") {
        for (const name of target.names) {
          const entry = { id, name, use: target.use, owners: new Set(target.owners) };
          append(compiled.symbols, name, entry);
          if (target.propertyKey) append(compiled.propertyKeys, name, entry);
          if (target.unresolvedGlobal) compiled.unresolved.push({ id, name, object: target.unresolvedGlobal });
        }
      }
      if (target.kind === "attribute") for (const name of target.names) append(compiled.attributes, name.toLowerCase(), { id, name });
      if (target.kind === "module-specifier") for (const specifier of target.specifiers) append(compiled.specifiers, specifier, { id, name: specifier });
      if (target.kind === "zero-argument-date") compiled.dates.push({ id, name: "Date()" });
    }
  }
  return compiled;
}

export function configuredOwners(config) {
  const compiled = compile(config);
  return [...compiled.symbols.values()].flat().flatMap((entry) => [...entry.owners].map((owner) => `${entry.id} ${entry.name} ${owner}`));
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
      return node.name.text === "global" ? "global" : node.name.text;
    }
    if (ts.isTypeLiteralNode(node)) return (ts.isTypeAliasDeclaration(node.parent) || ts.isVariableDeclaration(node.parent)) && ts.isIdentifier(node.parent.name) ? node.parent.name.text : null;
    if (ts.isSourceFile(node)) {
      if (!ts.isExternalModule(node) || (!node.isDeclarationFile && isAmbient(declaration))) return "global";
      return `module:${packageOf(node.fileName) ?? node.fileName}`;
    }
  }
  return null;
}

function declarationName(declaration) {
  const name = ts.getNameOfDeclaration(declaration);
  return name && (ts.isIdentifier(name) || ts.isStringLiteralLike(name)) ? name.text : null;
}

function valueSymbol(expression, checker) {
  const value = withoutTransparentWrappers(expression);
  if (ts.isIdentifier(value)) return checker.getSymbolAtLocation(value);
  if (ts.isPropertyAccessExpression(value)) return checker.getSymbolAtLocation(value.name);
  return undefined;
}

function aliasedValue(declaration, checker) {
  if (ts.isShorthandPropertyAssignment(declaration)) return checker.getShorthandAssignmentValueSymbol(declaration);
  if ((ts.isVariableDeclaration(declaration) || ts.isPropertyAssignment(declaration)) && declaration.initializer) return valueSymbol(declaration.initializer, checker);
  return undefined;
}

function isImportBinding(node) {
  if (ts.isExportSpecifier(node.parent)) return Boolean(node.parent.parent.parent.moduleSpecifier);
  return ts.isImportSpecifier(node.parent) || ts.isImportClause(node.parent) || ts.isNamespaceImport(node.parent);
}

function symbolMatches(symbol, compiled, checker, source, followValues, depth = 0) {
  const resolved = resolveAlias(symbol, checker);
  if (!resolved || depth > MAX_ALIAS_DEPTH) return [];
  const matches = [];
  for (const declaration of resolved.declarations ?? []) {
    if (isAmbient(declaration)) {
      const owner = ownerOf(declaration);
      for (const entry of compiled.symbols.get(declarationName(declaration)) ?? []) if (entry.owners.has(owner)) matches.push({ entry, owner });
      continue;
    }
    const value = followValues && declaration.getSourceFile() !== source ? aliasedValue(declaration, checker) : undefined;
    if (value) matches.push(...symbolMatches(value, compiled, checker, source, followValues, depth + 1));
  }
  return matches;
}

function stringKeys(node, checker) {
  if (!node) return [];
  const expression = withoutTransparentWrappers(node);
  if (ts.isStringLiteralLike(expression)) return [expression.text];
  const type = checker.getTypeAtLocation(expression);
  const parts = type.isUnion() ? type.types : [type];
  return parts.every((part) => part.isStringLiteral()) ? parts.map((part) => part.value) : [];
}

function propertyKeys(name, checker) {
  if (!name) return [];
  if (ts.isIdentifier(name) || ts.isStringLiteralLike(name) || ts.isNumericLiteral(name)) return [name.text];
  return ts.isComputedPropertyName(name) ? stringKeys(name.expression, checker) : [];
}

function propertiesOf(type, keys, checker) {
  if (!type) return [];
  const apparent = checker.getApparentType(checker.getNonNullableType(type));
  return keys.map((key) => checker.getPropertyOfType(apparent, key)).filter(Boolean);
}

function isGlobalNamed(expression, name, checker) {
  const target = withoutTransparentWrappers(expression);
  if (!target || !ts.isIdentifier(target) || target.text !== name) return false;
  const symbol = checker.getSymbolAtLocation(target);
  if (!symbol) return false;
  const declarations = symbol.declarations ?? [];
  if (declarations.length === 0) return name === "globalThis";
  return declarations.some((declaration) => isAmbient(declaration) && ownerOf(declaration) === "global");
}

function globalCall(call, checker) {
  const callee = withoutTransparentWrappers(call.expression);
  if (!ts.isPropertyAccessExpression(callee)) return null;
  const owner = withoutTransparentWrappers(callee.expression);
  if (!ts.isIdentifier(owner) || !isGlobalNamed(owner, owner.text, checker)) return null;
  return { owner: owner.text, method: callee.name.text };
}

function insideTypeNode(node) {
  for (let current = node.parent; current; current = current.parent) {
    if (ts.isTypeNode(current)) return true;
    if (ts.isExpressionWithTypeArguments(current) && ts.isHeritageClause(current.parent) && current.parent.token === ts.SyntaxKind.ImplementsKeyword) return true;
    if (ts.isStatement(current) || ts.isSourceFile(current)) return false;
  }
  return false;
}

function isAssignmentTarget(node) {
  const current = outermostTransparentWrapper(node);
  const parent = current.parent;
  if (ts.isBinaryExpression(parent)) return parent.left === current && isAssignmentOperator(parent.operatorToken.kind);
  if (ts.isPrefixUnaryExpression(parent) || ts.isPostfixUnaryExpression(parent)) return parent.operator === ts.SyntaxKind.PlusPlusToken || parent.operator === ts.SyntaxKind.MinusMinusToken;
  if (ts.isPropertyAssignment(parent) && parent.initializer === current) return isAssignmentTarget(parent.parent);
  if (ts.isShorthandPropertyAssignment(parent)) return isAssignmentTarget(parent.parent);
  if (ts.isArrayLiteralExpression(parent) || ts.isSpreadElement(parent) || ts.isSpreadAssignment(parent)) return isAssignmentTarget(parent);
  if (ts.isForOfStatement(parent) || ts.isForInStatement(parent)) return parent.initializer === current;
  return false;
}

function isPassedToOwnFunction(expression, checker) {
  const call = expression.parent;
  if (!(ts.isCallExpression(call) || ts.isNewExpression(call)) || !call.arguments?.includes(expression)) return false;
  const signature = checker.getResolvedSignature(call);
  const declaration = signature?.declaration;
  if (!declaration || isAmbient(declaration)) return false;
  const index = call.arguments.indexOf(expression);
  const parameter = declaration.parameters[Math.min(index, declaration.parameters.length - 1)];
  if (!parameter || parameter.dotDotDotToken) return false;
  return !(checker.getTypeAtLocation(parameter).flags & ts.TypeFlags.TypeParameter);
}

function isConstantValue(expression) {
  const value = withoutTransparentWrappers(expression);
  if (ts.isLiteralExpression(value) || ts.isNoSubstitutionTemplateLiteral(value) || ts.isVoidExpression(value)) return true;
  if ([ts.SyntaxKind.NullKeyword, ts.SyntaxKind.TrueKeyword, ts.SyntaxKind.FalseKeyword].includes(value.kind)) return true;
  return ts.isIdentifier(value) && value.text === "undefined";
}

function isFallbackFor(other, outer) {
  return !isConstantValue(other) && withoutTransparentWrappers(other).getText() !== withoutTransparentWrappers(outer).getText();
}

function boundReference(reference) {
  const access = reference.parent;
  const isBind = ts.isPropertyAccessExpression(access) && access.expression === reference && access.name.text === "bind";
  return isBind && ts.isCallExpression(access.parent) && access.parent.expression === access ? access.parent : reference;
}

export function isInjectionPosition(node, checker) {
  const reference = ts.isPropertyAccessExpression(node.parent) && node.parent.name === node ? node.parent : node;
  const outer = outermostTransparentWrapper(boundReference(outermostTransparentWrapper(reference)));
  const parent = outer.parent;
  if (ts.isParameter(parent)) return parent.initializer === outer;
  if (ts.isBindingElement(parent)) return parent.initializer === outer && ts.isParameter(ts.walkUpBindingElementsAndPatterns(parent));
  if (ts.isBinaryExpression(parent)) {
    const fallback = [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(parent.operatorToken.kind);
    return fallback && parent.right === outer && isFallbackFor(parent.left, outer);
  }
  if (ts.isConditionalExpression(parent)) {
    if (parent.condition === outer) return false;
    return isFallbackFor(parent.whenTrue === outer ? parent.whenFalse : parent.whenTrue, outer);
  }
  if (ts.isTypeOfExpression(parent)) return true;
  if ((ts.isPropertyAssignment(parent) && parent.initializer === outer) || (ts.isShorthandPropertyAssignment(parent) && parent.name === outer)) {
    return isPassedToOwnFunction(outermostTransparentWrapper(parent.parent), checker);
  }
  return isPassedToOwnFunction(outer, checker);
}

function identifierSite(node, checker) {
  if (insideTypeNode(node)) return null;
  const parent = node.parent;
  if (ts.isShorthandPropertyAssignment(parent) && parent.name === node) return { node, symbol: checker.getShorthandAssignmentValueSymbol(parent), writes: isAssignmentTarget(parent.parent) };
  if (ts.isBindingElement(parent) && (parent.propertyName === node || parent.name === node)) return null;
  if (ts.isExportSpecifier(parent) && parent.propertyName && parent.name === node) return null;
  if (ts.isJsxAttribute(parent) || ((ts.isPropertyAssignment(parent) || ts.isMethodDeclaration(parent)) && parent.name === node)) return null;
  const writes = ts.isPropertyAccessExpression(parent) && parent.name === node ? isAssignmentTarget(parent) : isAssignmentTarget(node);
  return { node, symbol: checker.getSymbolAtLocation(node), writes };
}

function typedPropertySites(node, type, keys, writes, checker) {
  return propertiesOf(type, keys, checker).map((symbol) => ({ node, symbol, writes }));
}

function destructuringSourceType(pattern, checker) {
  const current = outermostTransparentWrapper(pattern);
  const parent = current.parent;
  if (ts.isBinaryExpression(parent) && parent.left === current) return checker.getTypeAtLocation(parent.right);
  if (ts.isForOfStatement(parent)) return checker.getIndexTypeOfType(checker.getTypeAtLocation(parent.expression), ts.IndexKind.Number);
  return undefined;
}

function objectLiteralSites(node, names, checker) {
  const named = node.properties.filter((property) => property.name && propertyKeys(property.name, checker).some((key) => names.has(key)));
  if (named.length === 0) return [];
  const destructured = isAssignmentTarget(node);
  const type = destructured ? destructuringSourceType(node, checker) : checker.getContextualType(node, ts.ContextFlags.IgnoreNodeInferences);
  return named.flatMap((property) => typedPropertySites(property, type, propertyKeys(property.name, checker), !destructured, checker));
}

function keyedCallSites(node, checker) {
  const call = globalCall(node, checker);
  if (!call || node.arguments.length < 2) return [];
  const access = KEYED_CALLS[call.owner]?.[call.method];
  if (access) return typedPropertySites(node, checker.getTypeAtLocation(node.arguments[0]), stringKeys(node.arguments[1], checker), access === "write", checker);
  if (!BAG_CALLS[call.owner]?.includes(call.method)) return [];
  const targetType = checker.getTypeAtLocation(node.arguments[0]);
  return node.arguments.slice(1).flatMap((argument) => {
    const value = withoutTransparentWrappers(argument);
    const keys = ts.isObjectLiteralExpression(value)
      ? value.properties.flatMap((property) => propertyKeys(property.name, checker))
      : checker.getPropertiesOfType(checker.getTypeAtLocation(value)).map((property) => property.name);
    return typedPropertySites(node, targetType, keys, true, checker);
  });
}

function symbolSite(node, names, checker) {
  if (ts.isIdentifier(node)) {
    const site = identifierSite(node, checker);
    return site ? [site] : [];
  }
  if (ts.isJsxAttribute(node) && ts.isIdentifier(node.name) && names.has(node.name.text)) {
    return typedPropertySites(node, checker.getContextualType(node.parent, ts.ContextFlags.IgnoreNodeInferences), [node.name.text], true, checker);
  }
  if (ts.isJsxSpreadAttribute(node)) {
    const props = checker.getTypeAtLocation(node.expression);
    const keys = checker.getPropertiesOfType(checker.getApparentType(props)).filter((property) => names.has(property.name) && !(property.flags & ts.SymbolFlags.Optional)).map((property) => property.name);
    return typedPropertySites(node, checker.getContextualType(node.parent, ts.ContextFlags.IgnoreNodeInferences), keys, true, checker);
  }
  if (ts.isElementAccessExpression(node)) return typedPropertySites(node, checker.getTypeAtLocation(node.expression), stringKeys(node.argumentExpression, checker), isAssignmentTarget(node), checker);
  if (ts.isObjectBindingPattern(node)) {
    const type = checker.getTypeAtLocation(node);
    return node.elements.flatMap((element) => typedPropertySites(element, type, propertyKeys(element.propertyName ?? element.name, checker), false, checker));
  }
  if (ts.isObjectLiteralExpression(node)) return objectLiteralSites(node, names, checker);
  if (ts.isCallExpression(node)) return keyedCallSites(node, checker);
  return [];
}

function propertyKeySites(node, compiled, checker) {
  if (!(ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node) || ts.isMethodDeclaration(node)) || !ts.isObjectLiteralExpression(node.parent)) return [];
  return propertyKeys(node.name, checker).flatMap((key) => (compiled.propertyKeys.get(key) ?? []).map((entry) => ({ node, entry, owner: "property-key" })));
}

function attributeSites(node, compiled) {
  if (!ts.isCallExpression(node)) return [];
  const callee = withoutTransparentWrappers(node.expression);
  const index = ts.isPropertyAccessExpression(callee) ? ATTRIBUTE_SETTERS[callee.name.text] : undefined;
  const argument = index === undefined ? undefined : node.arguments[index] && withoutTransparentWrappers(node.arguments[index]);
  if (!argument || !ts.isStringLiteralLike(argument)) return [];
  return (compiled.attributes.get(argument.text.toLowerCase()) ?? []).map((entry) => ({ node, entry }));
}

function moduleSpecifierSites(node, compiled) {
  let specifier;
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) specifier = node.moduleSpecifier;
  else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(node.expression) && node.expression.text === "require"))) specifier = node.arguments[0];
  if (!specifier || !ts.isStringLiteralLike(specifier)) return [];
  return (compiled.specifiers.get(specifier.text) ?? []).map((entry) => ({ node, entry }));
}

function isUnresolvedGlobal(expression, name, checker) {
  const value = withoutTransparentWrappers(expression);
  const fromGlobal = (object) => isGlobalNamed(object, "globalThis", checker) || isGlobalNamed(object, "self", checker);
  if (ts.isPropertyAccessExpression(value)) return value.name.text === name && fromGlobal(value.expression);
  if (ts.isElementAccessExpression(value)) return stringKeys(value.argumentExpression, checker).includes(name) && fromGlobal(value.expression);
  if (ts.isCallExpression(value)) {
    const call = globalCall(value, checker);
    return call?.owner === "Reflect" && call.method === "get" && fromGlobal(value.arguments[0]) && stringKeys(value.arguments[1], checker).includes(name);
  }
  return ts.isIdentifier(value) && value.text === name && checker.getSymbolAtLocation(value) === undefined;
}

function readsUnresolvedGlobal(node, entry, checker) {
  if (ts.isPropertyAccessExpression(node)) return node.name.text === entry.name && isUnresolvedGlobal(node.expression, entry.object, checker);
  if (ts.isElementAccessExpression(node)) return stringKeys(node.argumentExpression, checker).includes(entry.name) && isUnresolvedGlobal(node.expression, entry.object, checker);
  if (!ts.isVariableDeclaration(node) || !ts.isObjectBindingPattern(node.name) || !node.initializer || !isUnresolvedGlobal(node.initializer, entry.object, checker)) return false;
  return node.name.elements.some((element) => propertyKeys(element.propertyName ?? element.name, checker).includes(entry.name));
}

function unresolvedGlobalSites(node, compiled, checker) {
  return compiled.unresolved.filter((entry) => readsUnresolvedGlobal(node, entry, checker)).map((entry) => ({ node, entry }));
}

function isDateSignature(declaration, construct) {
  if (!declaration || !isAmbient(declaration) || !ts.isInterfaceDeclaration(declaration.parent) || declaration.parent.name.text !== "DateConstructor") return false;
  return declaration.kind === (construct ? ts.SyntaxKind.ConstructSignature : ts.SyntaxKind.CallSignature);
}

function hasDateSignature(type, construct) {
  return (construct ? type.getConstructSignatures() : type.getCallSignatures()).some((signature) => isDateSignature(signature.declaration, construct));
}

function minimumLength(node, checker) {
  const value = withoutTransparentWrappers(node);
  if (ts.isArrayLiteralExpression(value)) return value.elements.filter((element) => !ts.isSpreadElement(element)).length;
  const type = checker.getTypeAtLocation(value);
  return checker.isTupleType(type) ? type.target.minLength : 0;
}

function mayBeEmptyArguments(argumentsList, checker) {
  return (argumentsList ?? []).every((argument) => ts.isSpreadElement(argument) && minimumLength(argument.expression, checker) === 0);
}

function zeroArgumentDateSite(node, checker) {
  if (ts.isNewExpression(node) || (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.SuperKeyword)) {
    return mayBeEmptyArguments(node.arguments, checker) && isDateSignature(checker.getResolvedSignature(node)?.declaration, true);
  }
  if (!ts.isCallExpression(node)) return false;
  if (isDateSignature(checker.getResolvedSignature(node)?.declaration, false)) return true;
  const call = globalCall(node, checker);
  if (call?.owner === "Reflect") {
    const type = node.arguments[0] && checker.getTypeAtLocation(node.arguments[0]);
    if (call.method === "apply") return Boolean(type) && hasDateSignature(type, false);
    return call.method === "construct" && Boolean(type) && hasDateSignature(type, true) && (!node.arguments[1] || minimumLength(node.arguments[1], checker) === 0);
  }
  const callee = withoutTransparentWrappers(node.expression);
  return ts.isPropertyAccessExpression(callee) && FUNCTION_FORWARDERS.includes(callee.name.text) && hasDateSignature(checker.getTypeAtLocation(callee.expression), false);
}

function zeroArgumentDateSites(node, compiled, checker) {
  return compiled.dates.length > 0 && zeroArgumentDateSite(node, checker) ? compiled.dates.map((entry) => ({ node, entry })) : [];
}

function lineAt(source, node) {
  const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
  const starts = source.getLineStarts();
  return { line: line + 1, text: source.text.slice(starts[line], starts[line + 1] ?? source.text.length).trim() };
}

function isReported(site, entry, checker) {
  if (entry.use === "write") return site.writes;
  if (entry.use === "inject") return !isInjectionPosition(site.node, checker);
  return true;
}

export function findingsInSource(source, compiled, checker, applies = () => true) {
  const found = new Map();
  const report = (node, entry, owner = null) => {
    if (!applies(entry.id)) return;
    const key = `${entry.id}:${node.getStart(source)}:${entry.name}`;
    if (!found.has(key)) found.set(key, { rule: entry.id, ...lineAt(source, node), target: entry.name, owner });
  };
  const names = new Set(compiled.symbols.keys());
  walk(source, (node) => {
    for (const site of symbolSite(node, names, checker)) {
      for (const { entry, owner } of symbolMatches(site.symbol, compiled, checker, source, !isImportBinding(site.node))) if (isReported(site, entry, checker)) report(site.node, entry, owner);
    }
    const others = [propertyKeySites(node, compiled, checker), attributeSites(node, compiled), moduleSpecifierSites(node, compiled), unresolvedGlobalSites(node, compiled, checker), zeroArgumentDateSites(node, compiled, checker)];
    for (const { node: at, entry, owner } of others.flat()) report(at, entry, owner);
  });
  return [...found.values()].toSorted((left, right) => left.line - right.line);
}

const globCache = new Map();

function matchesAny(file, globs = []) {
  return globs.some((glob) => {
    if (!globCache.has(glob)) globCache.set(glob, globToRegExp(glob));
    return globCache.get(glob).test(file);
  });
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
  const directoryExists = host.directoryExists?.bind(host);
  const getSourceFile = host.getSourceFile.bind(host);
  host.readFile = (name) => virtualFiles.get(name) ?? readFile(name);
  host.fileExists = (name) => virtualFiles.has(name) || fileExists(name);
  host.directoryExists = (name) => [...virtualFiles.keys()].some((file) => file.startsWith(`${name}${path.sep}`)) || (directoryExists ? directoryExists(name) : true);
  host.getSourceFile = (name, languageVersion, onError, shouldCreate) => {
    const text = virtualFiles.get(name);
    return text === undefined ? getSourceFile(name, languageVersion, onError, shouldCreate) : ts.createSourceFile(name, text, languageVersion, true);
  };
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
  const { tsBuildInfoFile: _buildInfo, ...options } = { ...parsed.options, noEmit: true, composite: false, declaration: false, declarationMap: false, sourceMap: false, incremental: false };
  return ts.createProgram({ rootNames: [...parsed.fileNames, ...extra], options, projectReferences: parsed.projectReferences, host: compilerHost(options, virtualFiles) });
}

export function check({ root, config = loadConfig(root), scope, projects = PROJECTS, virtualFiles = new Map(), files }) {
  const compiled = compile(config);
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
      const applicable = new Set(Object.entries(config.rules).filter(([, rule]) => ruleAppliesTo(rule, file, scope)).map(([id]) => id));
      if (applicable.size === 0) continue;
      for (const finding of findingsInSource(source, compiled, checker, (id) => applicable.has(id))) findings.push({ file, ...finding });
    }
  }
  return { findings, covered };
}

export function uncoveredFiles(candidates, config, scope, covered) {
  return candidates.filter((file) => Object.values(config.rules).some((rule) => ruleAppliesTo(rule, file, scope)) && !covered.has(file));
}

export function harnessScope(root) {
  const { include, exclude } = JSON.parse(readFileSync(path.join(root, "harness.config.json"), "utf8"));
  return { include, exclude };
}

export function repositoryFiles(root) {
  return execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).split("\0").filter(Boolean);
}

export function run({ root = process.cwd(), log = console.log, candidates } = {}) {
  const config = loadConfig(root);
  const problems = configProblems(config);
  if (problems.length > 0) {
    for (const problem of problems) log(`✖ ${problem}`);
    return 1;
  }
  const scope = harnessScope(root);
  const { findings, covered } = check({ root, config, scope });
  const missing = uncoveredFiles(candidates ?? repositoryFiles(root), config, scope, covered);
  for (const file of missing) log(`✖ ${file} はどの tsconfig にも入っておらず、型で参照先を確かめられない。tsconfig の include に入れる。`);
  for (const [id, hits] of Map.groupBy(findings, (finding) => finding.rule)) {
    log(`\n✖ [${id}] ${hits.length} found`);
    for (const hit of hits) log(`    ${hit.file}:${hit.line}  ${hit.text}  (${hit.target})`);
    log(`  → ${config.rules[id].message}`);
  }
  if (findings.length > 0 || missing.length > 0) return 1;
  log(`banned-global: ${Object.keys(config.rules).length} rules passed in ${covered.size} files.`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = run();
}
