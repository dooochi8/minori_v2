#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { TEST_FILE } from "./req-trace.mjs";
import { bindingIdentifiers, isFunctionLike, lineOf, outermostTransparentWrapper, walk, withoutTransparentWrappers } from "./typescript-ast.mjs";

const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));
export const baselinePath = "duplicate-helpers-baseline.json";
const syncCommand = "node scripts/duplicate-helpers.mjs --sync";
const usage = "使い方: node scripts/duplicate-helpers.mjs [--sync]";

const SCOPE = ["apps", "packages", "scripts", "tests/helpers"];
const SOURCE_FILE = /\.(?:[cm]?js|tsx?)$/u;
const SKIPPED_FILE = /\.d\.ts$|\.generated\.ts$/u;
const SMALLEST_HELPER = 12;
const SMALLEST_EXPRESSION = 10;
const SMALLEST_PARAMETERIZED_HELPER = 24;
const SHORTEST_PATTERN = 12;
const CONTRACTS = "packages/contracts";

export const REACHABLE_ZONES = Object.freeze({
  "apps/api": [CONTRACTS, "packages/db"],
  "apps/client": [CONTRACTS, "packages/features"],
  "apps/ios": [],
  "packages/contracts": [],
  "packages/db": [],
  "packages/features": [CONTRACTS],
  scripts: [],
});

const DROPPED_MODIFIERS = new Set([
  ts.SyntaxKind.ExportKeyword,
  ts.SyntaxKind.DefaultKeyword,
  ts.SyntaxKind.DeclareKeyword,
  ts.SyntaxKind.ReadonlyKeyword,
  ts.SyntaxKind.PublicKeyword,
  ts.SyntaxKind.PrivateKeyword,
  ts.SyntaxKind.ProtectedKeyword,
]);

function isErased(node) {
  return (ts.isTypeNode(node) && !ts.isExpressionWithTypeArguments(node)) ||
    ts.isTypeParameterDeclaration(node) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || DROPPED_MODIFIERS.has(node.kind);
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

function leaf(label) {
  return { label, children: [] };
}

function literalLabel(node) {
  return `${ts.isStringLiteralLike(node) ? "text" : ts.SyntaxKind[node.kind]}:${JSON.stringify(node.text)}`;
}

function trees(nodes) {
  return nodes.map(syntaxTree).filter((tree) => tree !== null);
}

function childTrees(node) {
  const children = [];
  ts.forEachChild(node, (child) => { children.push(child); });
  return trees(children);
}

function functionTree(fn) {
  const flags = [ts.getModifiers(fn)?.some((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword) ? "async " : "", fn.asteriskToken ? "generator " : ""].join("");
  const statements = ts.isBlock(fn.body) ? trees([...fn.body.statements]) : [{ label: "ReturnStatement", children: trees([fn.body]) }];
  return { label: `${flags}function`, children: [...trees([...fn.parameters]), { label: "body", children: statements }] };
}

function isBranchBlock(node) {
  return ts.isBlock(node) && node.statements.length === 1 && (ts.isIfStatement(node.parent) || ts.isIterationStatement(node.parent, false));
}

function syntaxTree(node) {
  if (isErased(node)) return null;
  const bare = withoutTransparentWrappers(node, [ts.isExpressionWithTypeArguments]);
  if (bare !== node) return syntaxTree(bare);
  if (ts.isIdentifier(node)) {
    if (isMemberName(node)) return leaf(`.${node.text}`);
    return isIntrinsicTag(node) ? leaf(`<${node.text}`) : { label: "name", name: node.text, children: [] };
  }
  if (ts.isShorthandPropertyAssignment(node)) return { label: "PropertyAssignment", children: [leaf(`.${node.name.text}`), { label: "name", name: node.name.text, children: [] }] };
  if (ts.isPropertyAssignment(node) && ts.isStringLiteralLike(node.name)) return { label: "PropertyAssignment", children: [leaf(`.${node.name.text}`), ...trees([node.initializer])] };
  if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)) {
    return { label: "PropertyAccessExpression", children: [...trees([node.expression, ...(node.questionDotToken ? [node.questionDotToken] : [])]), leaf(`.${node.argumentExpression.text}`)] };
  }
  if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent) && !node.propertyName && !node.dotDotDotToken) {
    return { label: "BindingElement", children: [leaf(`.${node.name.text}`), ...childTrees(node)] };
  }
  if (ts.isJsxText(node)) return node.text.trim() === "" ? null : leaf(`text:${JSON.stringify(node.text.trim())}`);
  if (ts.isLiteralExpression(node) || ts.isTemplateMiddleOrTemplateTail(node) || ts.isTemplateHead(node)) return leaf(literalLabel(node));
  if (isFunctionLike(node) && node.body) {
    const tree = functionTree(node);
    return ts.isFunctionDeclaration(node) && node.name ? { label: "FunctionDeclaration", children: [...trees([node.name]), tree] } : tree;
  }
  const operator = chainOperator(node);
  if (operator !== null) return { label: operator, children: trees(chainOperands(node, operator)) };
  if (isBranchBlock(node)) return syntaxTree(node.statements[0]);
  const unary = ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node) ? ts.tokenToString(node.operator) : "";
  return { label: `${ts.tokenToString(node.kind) ?? ts.SyntaxKind[node.kind]}${unary}`, children: childTrees(node) };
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

const NEGATED_LABELS = new Map([["===", "!=="], ["!==", "==="], ["==", "!="], ["!=", "=="], ["&&", "||"], ["||", "&&"]]);

function negated(tree) {
  if (tree.label === "PrefixUnaryExpression!") return tree.children[0];
  if (tree.label === "&&" || tree.label === "||") return { label: NEGATED_LABELS.get(tree.label), children: tree.children.map(negated) };
  const operator = tree.label === "BinaryExpression" ? NEGATED_LABELS.get(tree.children[1].label) : undefined;
  if (operator) return { label: tree.label, children: [tree.children[0], leaf(operator), tree.children[2]] };
  return { label: "PrefixUnaryExpression!", children: [tree] };
}

function sizeOf(tree) {
  return tree.children.reduce((size, child) => size + sizeOf(child), 1);
}

function mentionsName(tree) {
  return tree.name !== undefined || tree.children.some(mentionsName);
}

function declaredNames(node) {
  const names = new Set();
  walk(node, (child) => {
    if ((ts.isParameter(child) || ts.isVariableDeclaration(child)) && child.name) for (const identifier of bindingIdentifiers(child.name)) names.add(identifier.text);
    if ((ts.isFunctionDeclaration(child) || ts.isFunctionExpression(child)) && child.name) names.add(child.name.text);
  });
  return names;
}

function fingerprint(tree, bound, { keepReferences }) {
  const indexes = new Map();
  const parts = [];
  const visit = (current) => {
    if (current.name === undefined) parts.push(current.label);
    else if (keepReferences && !bound.has(current.name)) parts.push(`=${current.name}`);
    else {
      if (!indexes.has(current.name)) indexes.set(current.name, indexes.size);
      parts.push(`${bound.has(current.name) ? "$" : "%"}${indexes.get(current.name)}`);
    }
    parts.push("(");
    current.children.forEach(visit);
    parts.push(")");
  };
  visit(tree);
  return parts.join("\n");
}

const NO_PLACEHOLDERS = new Set();

function matches(pattern, tree, placeholders, bindings) {
  if (pattern.name !== undefined && placeholders.has(pattern.name)) {
    if (!bindings.has(pattern.name)) bindings.set(pattern.name, tree);
    const bound = bindings.get(pattern.name);
    return bound === tree || matches(bound, tree, NO_PLACEHOLDERS, bindings);
  }
  return pattern.label === tree.label && pattern.name === tree.name && pattern.children.length === tree.children.length &&
    pattern.children.every((child, index) => matches(child, tree.children[index], placeholders, bindings));
}

function matchesWithin(pattern, tree, placeholders) {
  if (pattern.label !== "&&" && pattern.label !== "||") return matches(pattern, tree, placeholders, new Map());
  const length = pattern.children.length;
  return pattern.label === tree.label && tree.children.some((_, start) =>
    matches(pattern, { label: tree.label, children: tree.children.slice(start, start + length) }, placeholders, new Map()));
}

function returnedExpression(fn) {
  if (!ts.isBlock(fn.body)) return fn.body;
  const [statement] = fn.body.statements;
  return fn.body.statements.length === 1 && ts.isReturnStatement(statement) ? statement.expression ?? null : null;
}

function isExported(node) {
  return ts.getModifiers(node)?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword) ?? false;
}

function topLevelStatement(declaration) {
  const statement = declaration.parent.parent;
  return ts.isVariableStatement(statement) && ts.isSourceFile(statement.parent) ? statement : null;
}

function functionKey(fn, name) {
  const tree = functionTree(fn);
  const size = sizeOf(tree);
  if (size < SMALLEST_HELPER) return null;
  return fingerprint(tree, declaredNames(fn).add(name), { keepReferences: size < SMALLEST_PARAMETERIZED_HELPER });
}

function constantKey(expression) {
  if (ts.isRegularExpressionLiteral(expression)) return expression.text.length < SHORTEST_PATTERN ? null : literalLabel(expression);
  const tree = syntaxTree(expression);
  return sizeOf(tree) < SMALLEST_HELPER || !mentionsName(tree) ? null : fingerprint(tree, declaredNames(expression), { keepReferences: true });
}

function namedDefinition(node) {
  if (ts.isFunctionDeclaration(node) && node.name && node.body) {
    return { name: node.name.text, value: node, exported: isExported(node) };
  }
  if (!ts.isVariableDeclaration(node) || !ts.isIdentifier(node.name) || !node.initializer) return null;
  const value = withoutTransparentWrappers(node.initializer);
  const statement = topLevelStatement(node);
  if (statement === null && !isFunctionLike(value)) return null;
  return { name: node.name.text, value, exported: statement !== null && isExported(statement) };
}

function parse(file, text) {
  const kind = file.endsWith("x") ? ts.ScriptKind.TSX : /\.[cm]?js$/u.test(file) ? ts.ScriptKind.JS : ts.ScriptKind.TS;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const [failure] = source.parseDiagnostics;
  if (failure) throw new Error(`${file} の構文を読めない: ${ts.flattenDiagnosticMessageText(failure.messageText, " ")}`);
  return source;
}

function returnedHelper(definition) {
  const { value } = definition;
  const expression = definition.exported && isFunctionLike(value) ? returnedExpression(value) : null;
  if (expression === null || !value.parameters.every((parameter) => ts.isIdentifier(parameter.name) && !parameter.initializer && !parameter.dotDotDotToken)) return null;
  const tree = syntaxTree(expression);
  const opposite = negated(tree);
  const patterns = opposite.label === "PrefixUnaryExpression!" ? [tree] : [tree, opposite];
  return sizeOf(tree) < SMALLEST_EXPRESSION ? null : { patterns, placeholders: declaredNames(value) };
}

export function helperUnits(file, text) {
  const source = parse(file, text);
  const units = [];
  const visit = (node, owner) => {
    const definition = namedDefinition(node);
    let current = owner;
    if (definition !== null) {
      const { name, value, exported } = definition;
      current = { id: `${file}#${name}`, file, name, exported, line: lineOf(source, node), key: isFunctionLike(value) ? functionKey(value, name) : constantKey(value), returned: returnedHelper(definition), expressions: [] };
      units.push(current);
    }
    if (ts.isExpression(node) && isWholeExpression(node)) current.expressions.push({ node, line: lineOf(source, node) });
    ts.forEachChild(node, (child) => visit(child, current));
  };
  const wholeFile = { id: `${file}#モジュール`, file, name: "モジュール", exported: false, line: 1, key: null, returned: null, expressions: [] };
  units.push(wholeFile);
  visit(source, wholeFile);
  return units;
}

function isTestFile(file) {
  return /(?:^|\/)tests\//u.test(file) || TEST_FILE.test(file);
}

function zoneOf(file) {
  const [first, second] = file.split("/");
  return first === "apps" || first === "packages" ? `${first}/${second}` : first;
}

function worldOf(file) {
  return isTestFile(file) || zoneOf(file) === "scripts" ? "tooling" : "product";
}

function canImport(from, helper) {
  if (!helper.exported || from.file === helper.file || TEST_FILE.test(helper.file) || worldOf(from.file) !== worldOf(helper.file)) return false;
  const zone = zoneOf(from.file);
  if (!isTestFile(from.file)) return !isTestFile(helper.file) && [zone, ...(REACHABLE_ZONES[zone] ?? [])].includes(zoneOf(helper.file));
  return [zone, "tests", "scripts"].includes(zoneOf(helper.file));
}

function isWholeExpression(node) {
  if (ts.isIdentifier(node) || ts.isLiteralExpression(node) || withoutTransparentWrappers(node) !== node) return false;
  const operator = chainOperator(node);
  return operator === null || chainOperator(outermostTransparentWrapper(node).parent) !== operator;
}

function inlineCopies(units) {
  const helpers = units.filter((unit) => unit.returned !== null);
  const reachable = new Map();
  const patternsFor = (unit) => {
    if (!reachable.has(unit.file)) {
      const patterns = helpers.filter((helper) => canImport(unit, helper)).flatMap((helper) => helper.returned.patterns.map((pattern) => ({ helper, pattern })));
      reachable.set(unit.file, Map.groupBy(patterns, ({ pattern }) => pattern.label));
    }
    return reachable.get(unit.file);
  };
  return units.flatMap((unit) => unit.expressions.flatMap((expression) => {
    const tree = syntaxTree(expression.node);
    return (patternsFor(unit).get(tree.label) ?? [])
      .filter(({ helper, pattern }) => unit.key !== helper.key && matchesWithin(pattern, tree, helper.returned.placeholders))
      .map(({ helper }) => ({ helper, copy: { ...unit, id: `${unit.id}（式）`, line: expression.line, exported: false, inline: true } }));
  }));
}

function numbered(members) {
  const seen = new Map();
  return members.map((member) => {
    const count = (seen.get(member.id) ?? 0) + 1;
    seen.set(member.id, count);
    return count === 1 ? member : { ...member, id: `${member.id}~${count}` };
  });
}

export function duplicateGroups(units) {
  const copies = Map.groupBy(inlineCopies(units), ({ helper }) => `${worldOf(helper.file)}:${helper.key}`);
  const groups = Map.groupBy(units.filter((unit) => unit.key !== null), (unit) => `${worldOf(unit.file)}:${unit.key}`);
  return [...groups]
    .map(([key, members]) => {
      const inline = new Map((copies.get(key) ?? []).map(({ copy }) => [`${copy.id}:${copy.line}`, copy]));
      return numbered([...members, ...inline.values()]);
    })
    .filter((members) => members.length > 1)
    .toSorted((left, right) => (left[0].id < right[0].id ? -1 : 1));
}

function sharedHome(members) {
  const zones = [...new Set(members.map((member) => zoneOf(member.file)))];
  if (zones.includes("scripts")) return "scripts";
  if (isTestFile(members[0].file)) return zones.length === 1 && zones[0] !== "tests" ? `${zones[0]}/tests/helpers` : "tests/helpers";
  if (zones.length > 1) return `${CONTRACTS}/src`;
  return zones[0] === "apps/client" ? "apps/client/app" : `${zones[0]}/src`;
}

function helperRank(helper) {
  return [zoneOf(helper.file) === CONTRACTS ? 0 : 1, isTestFile(helper.file) ? 1 : 0, helper.id].join(":");
}

function describe(member) {
  return member.inline ? `${member.file}:${member.line} ${member.name} の中の式` : `${member.file}:${member.line} ${member.name}`;
}

function sharedHelperFor(member, group) {
  return group.filter((candidate) => canImport(member, candidate)).toSorted((left, right) => (helperRank(left) < helperRank(right) ? -1 : 1))[0];
}

function isFirstSharedHelper(member, group) {
  return sharedHelperFor(member, group) === undefined && group.every((other) => other === member || canImport(other, member));
}

export function newCopies(group, baseline) {
  const [added] = [group, ...baseline.map((ids) => group.filter((member) => !ids.includes(member.id)))].toSorted((left, right) => left.length - right.length);
  const arrived = added.filter((member) => isFirstSharedHelper(member, group));
  return added.filter((member) => !arrived.includes(member) && !(member.inline && arrived.includes(sharedHelperFor(member, group))));
}

function explainCopies(group, copies) {
  const targets = new Map(copies.map((copy) => [copy, sharedHelperFor(copy, group)]));
  const isTarget = (copy) => [...targets.values()].includes(copy) && !(targets.get(copy) && helperRank(targets.get(copy)) < helperRank(copy));
  return copies.filter((copy) => !isTarget(copy)).map((copy) => {
    const helper = targets.get(copy);
    if (helper) return `${describe(copy)} は ${helper.file}:${helper.line} の ${helper.name} と同じ処理を別に書いている。${helper.name} を import して使う。${baselinePath} には足さない。`;
    const other = group.find((candidate) => candidate !== copy);
    return `${describe(copy)} は ${other.file}:${other.line} の ${other.name} と同じ処理を別に書いている。1つにまとめて ${sharedHome(group)} に置き、export して全部の箇所から使う。${baselinePath} には足さない。`;
  });
}

export function parseBaseline(baseline) {
  const groups = baseline?.groups;
  if (!Array.isArray(groups)) throw new Error(`${baselinePath} は {"groups": [["ファイル#名前", …], …]} にする。`);
  for (const ids of groups) {
    if (!Array.isArray(ids) || ids.some((id) => typeof id !== "string") || new Set(ids).size !== ids.length || ids.length < 2) {
      throw new Error(`${baselinePath} の groups の1件は、重なりのない「ファイル#名前」を2つ以上並べる: ${JSON.stringify(ids)}`);
    }
  }
  return groups;
}

export function renderBaseline(groups) {
  const sorted = groups.map((group) => group.map((member) => member.id).toSorted()).toSorted((left, right) => (left.join() < right.join() ? -1 : 1));
  return `${JSON.stringify({ groups: sorted }, null, 2)}\n`;
}

function sourceFiles(root) {
  const listed = spawnSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", ...SCOPE], { cwd: root, encoding: "utf8" });
  if (listed.status !== 0) throw new Error(`対象のファイルを git ls-files で集められなかった: ${listed.stderr.trim()}`);
  const files = [...new Set(listed.stdout.split("\0"))].filter((file) => SOURCE_FILE.test(file) && !SKIPPED_FILE.test(file) && existsSync(path.join(root, file)));
  if (files.length === 0) throw new Error(`対象のファイルが1つもない（${SCOPE.join("、")}）。`);
  return files.toSorted();
}

export function check(root = repositoryRoot) {
  const units = sourceFiles(root).flatMap((file) => helperUnits(file, readFileSync(path.join(root, file), "utf8")));
  const groups = duplicateGroups(units);
  const recorded = readFileSync(path.join(root, baselinePath), "utf8");
  const baseline = parseBaseline(JSON.parse(recorded));
  const added = groups.flatMap((group) => explainCopies(group, newCopies(group, baseline)));
  const rendered = renderBaseline(groups);
  const stale = added.length === 0 && rendered !== recorded ? [`一覧が今の重複と違う（重複が減った、または共有の補助関数が新しくできた）。${syncCommand} で ${baselinePath} をそろえる。`] : [];
  return { units, groups, added, rendered, problems: [...added, ...stale] };
}

export function run(argv, { root = repositoryRoot, log = console.log, error = console.error } = {}) {
  const [mode, ...rest] = argv;
  if (rest.length > 0 || (mode !== undefined && mode !== "--sync")) {
    error(`${usage}（受け取った引数: ${argv.join(" ")}）`);
    return 2;
  }
  const result = check(root);
  log(`duplicate-helpers: 同じ処理の組 ${result.groups.length} 件、新しい重複 ${result.added.length} 件。`);
  const problems = mode === "--sync" ? result.added : result.problems;
  for (const problem of problems) error(`✖ ${problem}`);
  if (problems.length > 0) return 1;
  if (mode === "--sync") {
    writeFileSync(path.join(root, baselinePath), result.rendered);
    log(`duplicate-helpers: ${baselinePath} を ${result.groups.length} 組にそろえた。`);
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = run(process.argv.slice(2));
}
