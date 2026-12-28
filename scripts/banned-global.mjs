#!/usr/bin/env node
import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";
import { globToRegExp } from "./harness-check.mjs";
import { repositoryFiles } from "./repository-files.mjs";
import { calleeName, isAssignmentOperator, lineOf, outermostTransparentWrapper, resolveAlias, walk, withoutTransparentWrappers } from "./typescript-ast.mjs";

const RULES_FILE = "harness.banned-global.json";
const PROJECTS = Object.freeze(["packages/contracts", "packages/features", "packages/db", "apps/client", "apps/api"]);
const TARGET_KEYS = Object.freeze({
  symbol: ["kind", "names", "owners", "use", "unresolvedGlobal"],
  "written-key": ["kind", "names"],
  attribute: ["kind", "names"],
  "module-specifier": ["kind", "specifiers"],
  "zero-argument-date": ["kind"],
});
const RULE_KEYS = Object.freeze(["include", "allow", "message", "targets"]);
const USES = Object.freeze(["reference", "inject"]);
const KEYED_WRITES = new Set(["Reflect.set", "Reflect.defineProperty", "Reflect.getOwnPropertyDescriptor", "ObjectConstructor.defineProperty", "ObjectConstructor.getOwnPropertyDescriptor"]);
const KEYED_CALLS = new Set(["Reflect.get", ...KEYED_WRITES]);
const BAG_WRITES = new Set(["ObjectConstructor.assign", "ObjectConstructor.defineProperties"]);
const NAME_ONLY_CALLS = new Set(["bind", "createAttribute", "createAttributeNS"]);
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
  return problems;
}

function targetProblems(id, target) {
  const allowed = TARGET_KEYS[target.kind];
  if (!allowed) return [`[${id}] target kind must be one of ${Object.keys(TARGET_KEYS).join(", ")}`];
  const problems = Object.keys(target).filter((key) => !allowed.includes(key)).map((key) => `[${id}] ${target.kind} target does not take ${key}`);
  if (target.kind === "symbol") problems.push(...symbolTargetProblems(id, target));
  if (["written-key", "attribute"].includes(target.kind) && !isStringList(target.names)) problems.push(`[${id}] ${target.kind} target needs names`);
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

function compile(config) {
  const compiled = { symbols: new Map(), writtenKeys: new Map(), attributes: new Map(), specifiers: new Map(), unresolved: [], dates: [] };
  for (const [id, rule] of Object.entries(config.rules)) {
    for (const target of rule.targets) {
      if (target.kind === "symbol") {
        for (const name of target.names) {
          append(compiled.symbols, name, { id, name, use: target.use, owners: new Set(target.owners) });
          if (target.unresolvedGlobal) compiled.unresolved.push({ id, name, object: target.unresolvedGlobal });
        }
      }
      if (target.kind === "written-key") for (const name of target.names) append(compiled.writtenKeys, name, { id, name });
      if (target.kind === "attribute") for (const name of target.names) append(compiled.attributes, name.toLowerCase(), { id, name });
      if (target.kind === "module-specifier") for (const specifier of target.specifiers) append(compiled.specifiers, specifier, { id, name: specifier });
      if (target.kind === "zero-argument-date") compiled.dates.push({ id, name: "Date()" });
    }
  }
  return compiled;
}

export function configuredTargets(config) {
  const { symbols, writtenKeys, attributes, specifiers, unresolved, dates } = compile(config);
  const owned = [...symbols.values()].flat().flatMap((entry) => [...entry.owners].map((owner) => ({ ...entry, owner })));
  const named = [writtenKeys, attributes, specifiers].flatMap((entries) => [...entries.values()].flat());
  return [...owned, ...named, ...unresolved, ...dates].map(({ id, name, owner = null }) => ({ rule: id, target: name, owner }));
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

function ownerOf(declaration) {
  for (let node = declaration.parent; node; node = node.parent) {
    if (ts.isInterfaceDeclaration(node) || ts.isClassDeclaration(node)) return node.name?.text ?? null;
    if (ts.isModuleDeclaration(node)) {
      return ts.isStringLiteral(node.name) ? `module:${node.name.text}` : node.name.text;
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

function builtInCall(call, checker) {
  const declaration = checker.getResolvedSignature(call)?.declaration;
  return declaration && isAmbient(declaration) ? `${ownerOf(declaration)}.${declarationName(declaration)}` : null;
}

function insideTypeNode(node) {
  for (let current = node.parent; current; current = current.parent) {
    if (ts.isTypeNode(current)) return true;
    if (ts.isStatement(current) || ts.isSourceFile(current)) return false;
  }
  return false;
}

function isAssignmentTarget(node) {
  const current = outermostTransparentWrapper(node);
  const parent = current.parent;
  if (ts.isBinaryExpression(parent)) return parent.left === current && isAssignmentOperator(parent.operatorToken.kind);
  if (ts.isPropertyAssignment(parent) && parent.initializer === current) return isAssignmentTarget(parent.parent);
  if (ts.isArrayLiteralExpression(parent)) return isAssignmentTarget(parent);
  if (ts.isForOfStatement(parent) || ts.isForInStatement(parent)) return parent.initializer === current;
  return false;
}

const isDefinedHere = (declaration) => Boolean(declaration) && !isAmbient(declaration);

function isPassedToOwnComponent(attribute, checker) {
  let root = attribute.parent.parent.tagName;
  while (ts.isPropertyAccessExpression(root)) root = root.expression;
  const component = resolveAlias(checker.getSymbolAtLocation(root), checker);
  return (component?.declarations ?? []).some(isDefinedHere);
}

function isPassedToOwnFunction(expression, checker) {
  const call = expression.parent;
  if (!(ts.isCallExpression(call) || ts.isNewExpression(call)) || !call.arguments?.includes(expression)) return false;
  const declaration = checker.getResolvedSignature(call)?.declaration;
  if (!isDefinedHere(declaration)) return false;
  const index = call.arguments.indexOf(expression);
  const parameter = declaration.parameters[Math.min(index, declaration.parameters.length - 1)];
  if (!parameter || parameter.dotDotDotToken) return false;
  return !(checker.getTypeAtLocation(parameter).flags & ts.TypeFlags.TypeParameter);
}

function isConstantValue(expression) {
  const value = withoutTransparentWrappers(expression);
  if (ts.isLiteralExpression(value) || ts.isVoidExpression(value)) return true;
  if ([ts.SyntaxKind.NullKeyword, ts.SyntaxKind.TrueKeyword, ts.SyntaxKind.FalseKeyword].includes(value.kind)) return true;
  return ts.isIdentifier(value) && value.text === "undefined";
}

function isFallbackFor(other, outer) {
  return !isConstantValue(other) && withoutTransparentWrappers(other).getText() !== withoutTransparentWrappers(outer).getText();
}

function outermostEnclosingObject(value) {
  const property = value.parent;
  const isValue = (ts.isPropertyAssignment(property) && property.initializer === value) || (ts.isShorthandPropertyAssignment(property) && property.name === value);
  return isValue ? outermostEnclosingObject(outermostTransparentWrapper(property.parent)) : value;
}

function boundReference(reference) {
  const access = reference.parent;
  const isBind = ts.isPropertyAccessExpression(access) && access.expression === reference && access.name.text === "bind";
  return isBind && ts.isCallExpression(access.parent) && access.parent.expression === access ? access.parent : reference;
}

function isInjectionPosition(node, checker) {
  const reference = ts.isPropertyAccessExpression(node.parent) && node.parent.name === node ? node.parent : node;
  return isInjected(outermostTransparentWrapper(boundReference(outermostTransparentWrapper(reference))), checker);
}

function isInjected(outer, checker) {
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
  const passed = outermostEnclosingObject(outer);
  if (ts.isJsxExpression(passed.parent)) return ts.isJsxAttribute(passed.parent.parent) && isPassedToOwnComponent(passed.parent.parent, checker);
  return isPassedToOwnFunction(passed, checker);
}

function identifierSite(node, checker) {
  if (insideTypeNode(node)) return null;
  const parent = node.parent;
  if (ts.isShorthandPropertyAssignment(parent) && parent.name === node) return { node, symbol: checker.getShorthandAssignmentValueSymbol(parent) };
  if (ts.isBindingElement(parent) && (parent.propertyName === node || parent.name === node)) return null;
  if (ts.isExportSpecifier(parent) && parent.propertyName && parent.name === node) return null;
  if (ts.isJsxAttribute(parent) || ((ts.isPropertyAssignment(parent) || ts.isMethodDeclaration(parent)) && parent.name === node)) return null;
  return { node, symbol: checker.getSymbolAtLocation(node) };
}

function typedPropertySites(node, type, keys, checker) {
  return propertiesOf(type, keys, checker).map((symbol) => ({ node, symbol }));
}

const typeOfFirst = ([property], location, checker) => property && checker.getTypeOfSymbolAtLocation(property, location);

function elementType(type, index, location, checker) {
  return typeOfFirst(propertiesOf(type, [String(index)], checker), location, checker) ?? (type && checker.getIndexTypeOfType(type, ts.IndexKind.Number));
}

function destructuringSourceType(pattern, checker) {
  const current = outermostTransparentWrapper(pattern);
  const parent = current.parent;
  if (ts.isBinaryExpression(parent)) return checker.getTypeAtLocation(parent.right);
  if (ts.isForOfStatement(parent)) return checker.getIndexTypeOfType(checker.getTypeAtLocation(parent.expression), ts.IndexKind.Number);
  if (ts.isArrayLiteralExpression(parent)) return elementType(destructuringSourceType(parent, checker), parent.elements.indexOf(current), parent, checker);
  if (!ts.isPropertyAssignment(parent)) return undefined;
  return typeOfFirst(propertiesOf(destructuringSourceType(parent.parent, checker), propertyKeys(parent.name, checker), checker), parent, checker);
}

function destructuredSites(node, checker) {
  if (!isAssignmentTarget(node)) return [];
  const type = destructuringSourceType(node, checker);
  return node.properties.flatMap((property) => typedPropertySites(property, type, propertyKeys(property.name, checker), checker));
}

function symbolSite(node, checker) {
  if (ts.isIdentifier(node)) {
    const site = identifierSite(node, checker);
    return site ? [site] : [];
  }
  if (ts.isElementAccessExpression(node)) return typedPropertySites(node, checker.getTypeAtLocation(node.expression), stringKeys(node.argumentExpression, checker), checker);
  if (ts.isObjectBindingPattern(node)) {
    const type = checker.getTypeAtLocation(node);
    return node.elements.flatMap((element) => typedPropertySites(element, type, propertyKeys(element.propertyName ?? element.name, checker), checker));
  }
  if (ts.isObjectLiteralExpression(node)) return destructuredSites(node, checker);
  if (ts.isCallExpression(node) && node.arguments.length > 1 && KEYED_CALLS.has(builtInCall(node, checker))) {
    return typedPropertySites(node, checker.getTypeAtLocation(node.arguments[0]), stringKeys(node.arguments[1], checker), checker);
  }
  return [];
}

function certainKeys(expression, checker) {
  if (ts.isObjectLiteralExpression(withoutTransparentWrappers(expression))) return [];
  const type = checker.getApparentType(checker.getTypeAtLocation(expression));
  return checker.getPropertiesOfType(type).filter((property) => !(property.flags & ts.SymbolFlags.Optional)).map((property) => property.name);
}

function keysWrittenByCall(call, checker) {
  if (call.arguments.length < 2) return [];
  const callee = builtInCall(call, checker);
  if (KEYED_WRITES.has(callee)) return stringKeys(call.arguments[1], checker);
  return BAG_WRITES.has(callee) ? call.arguments.slice(1).flatMap((bag) => certainKeys(bag, checker)) : [];
}

function writtenKeys(node, checker) {
  if (ts.isPropertyAccessExpression(node)) return isAssignmentTarget(node) ? [node.name.text] : [];
  if (ts.isElementAccessExpression(node)) return isAssignmentTarget(node) ? stringKeys(node.argumentExpression, checker) : [];
  if (ts.isJsxAttribute(node)) return ts.isIdentifier(node.name) ? [node.name.text] : [];
  if (ts.isJsxSpreadAttribute(node)) return certainKeys(node.expression, checker);
  if (ts.isCallExpression(node)) return keysWrittenByCall(node, checker);
  if (!ts.isObjectLiteralElement(node) || !ts.isObjectLiteralExpression(node.parent) || isAssignmentTarget(node.parent)) return [];
  return ts.isSpreadAssignment(node) ? certainKeys(node.expression, checker) : propertyKeys(node.name, checker);
}

function writtenKeySites(node, compiled, checker) {
  return writtenKeys(node, checker).flatMap((key) => compiled.writtenKeys.get(key) ?? []).map((entry) => ({ node, entry }));
}

function attributeNameArguments(call) {
  const flattened = call.arguments.flatMap((argument) => {
    const value = withoutTransparentWrappers(ts.isSpreadElement(argument) ? argument.expression : argument);
    return ts.isArrayLiteralExpression(value) ? [...value.elements] : [value];
  });
  return NAME_ONLY_CALLS.has(calleeName(call.expression)) ? flattened : flattened.slice(0, -1);
}

function attributeSites(node, compiled, checker) {
  if (!ts.isCallExpression(node)) return [];
  return attributeNameArguments(node).flatMap((name) => stringKeys(name, checker)).flatMap((name) => (compiled.attributes.get(name.toLowerCase()) ?? []).map((entry) => ({ node, entry })));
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
    return builtInCall(value, checker) === "Reflect.get" && fromGlobal(value.arguments[0]) && stringKeys(value.arguments[1], checker).includes(name);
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

function isPassedAsDateFactory(node, checker) {
  if (!hasDateSignature(checker.getTypeAtLocation(node), true)) return false;
  const contextual = checker.getContextualType(node);
  if (!contextual) return false;
  const expected = checker.getNonNullableType(contextual);
  if (hasDateSignature(expected, true)) return false;
  return expected.getCallSignatures().length > 0 || expected.getConstructSignatures().some((signature) => signature.parameters.length === 0);
}

function zeroArgumentDateSite(node, checker) {
  if (ts.isIdentifier(node) || ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) return isPassedAsDateFactory(node, checker);
  if (ts.isNewExpression(node) || (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.SuperKeyword)) {
    return mayBeEmptyArguments(node.arguments, checker) && isDateSignature(checker.getResolvedSignature(node)?.declaration, true);
  }
  if (!ts.isCallExpression(node)) return false;
  if (isDateSignature(checker.getResolvedSignature(node)?.declaration, false)) return true;
  if (node.arguments.length > 0 && builtInCall(node, checker) === "Reflect.construct") {
    return hasDateSignature(checker.getTypeAtLocation(node.arguments[0]), true) && (!node.arguments[1] || minimumLength(node.arguments[1], checker) === 0);
  }
  const callee = withoutTransparentWrappers(node.expression);
  return ts.isPropertyAccessExpression(callee) && FUNCTION_FORWARDERS.includes(callee.name.text) && hasDateSignature(checker.getTypeAtLocation(callee.expression), false);
}

function zeroArgumentDateSites(node, compiled, checker) {
  return compiled.dates.length > 0 && zeroArgumentDateSite(node, checker) ? compiled.dates.map((entry) => ({ node, entry })) : [];
}

function lineAt(source, node) {
  const line = lineOf(source, node);
  const starts = source.getLineStarts();
  return { line, text: source.text.slice(starts[line - 1], starts[line] ?? source.text.length).trim() };
}

function isReported(site, entry, checker) {
  return entry.use !== "inject" || !isInjectionPosition(site.node, checker);
}

function findingsInSource(source, compiled, checker) {
  const found = new Map();
  const report = (node, entry, owner = null) => {
    const key = `${entry.id}:${node.getStart(source)}:${entry.name}`;
    if (!found.has(key)) found.set(key, { rule: entry.id, ...lineAt(source, node), target: entry.name, owner });
  };
  walk(source, (node) => {
    for (const site of symbolSite(node, checker)) {
      for (const { entry, owner } of symbolMatches(site.symbol, compiled, checker, source, !isImportBinding(site.node))) if (isReported(site, entry, checker)) report(site.node, entry, owner);
    }
    const others = [writtenKeySites(node, compiled, checker), attributeSites(node, compiled, checker), moduleSpecifierSites(node, compiled), unresolvedGlobalSites(node, compiled, checker), zeroArgumentDateSites(node, compiled, checker)];
    for (const { node: at, entry, owner } of others.flat()) report(at, entry, owner);
  });
  return [...found.values()].toSorted((left, right) => left.line - right.line);
}

function ruleAppliesTo(rule, file, scope) {
  if (!/\.(?:ts|tsx|mts|cts)$/u.test(file)) return false;
  const matches = (glob) => globToRegExp(glob).test(file);
  const included = scope.include.some(matches) && !(scope.exclude ?? []).some(matches);
  return included && (!rule.include || rule.include.some(matches)) && !(rule.allow ?? []).some(matches);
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

function createProjectProgram(root, project, virtualFiles) {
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
  const compiledRules = new Map();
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
      const applicable = Object.entries(config.rules).filter(([, rule]) => ruleAppliesTo(rule, file, scope));
      if (applicable.length === 0) continue;
      const key = applicable.map(([id]) => id).join(" ");
      if (!compiledRules.has(key)) compiledRules.set(key, compile({ rules: Object.fromEntries(applicable) }));
      for (const finding of findingsInSource(source, compiledRules.get(key), checker)) findings.push({ file, ...finding });
    }
  }
  return { findings, covered };
}

function uncoveredFiles(candidates, config, scope, covered) {
  return candidates.filter((file) => Object.values(config.rules).some((rule) => ruleAppliesTo(rule, file, scope)) && !covered.has(file));
}

export function harnessScope(root) {
  const { include, exclude } = JSON.parse(readFileSync(path.join(root, "harness.config.json"), "utf8"));
  return { include, exclude };
}

export function run({ root = process.cwd(), log = console.log, candidates = repositoryFiles(root, ["."]) } = {}) {
  const config = loadConfig(root);
  const problems = configProblems(config);
  if (problems.length > 0) {
    for (const problem of problems) log(`✖ ${problem}`);
    return 1;
  }
  const scope = harnessScope(root);
  const { findings, covered } = check({ root, config, scope });
  const missing = uncoveredFiles(candidates, config, scope, covered);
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
