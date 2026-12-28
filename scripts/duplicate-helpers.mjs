#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { repositoryFiles, TEST_FILE } from "./repository-files.mjs";
import { fingerprint, freeIdentifiers, functionTree, isDeclaredInside, isWholeExpression, matchesWithin, returnedExpression, sizeOf, syntaxTree, withNegation } from "./syntax-fingerprint.mjs";
import { bindingIdentifiers, isFunctionLike, lineOf, walk, withoutTransparentWrappers } from "./typescript-ast.mjs";

const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));
export const baselinePath = "duplicate-helpers-baseline.json";
const syncCommand = "node scripts/duplicate-helpers.mjs --sync";
const baseRef = "origin/main";
const usage = "使い方: node scripts/duplicate-helpers.mjs [--sync]";

const SCOPE = ["apps", "packages", "scripts", "tests/helpers"];
const SOURCE_FILE = /\.(?:[cm]?[jt]s|[jt]sx)$/u;
const SKIPPED_FILE = /\.d\.[cm]?ts$|\.generated\.ts$/u;
const SMALLEST_HELPER = 12;
const SMALLEST_EXPRESSION = 10;
const REFERENCES_IGNORED_FROM = 24;
const SHORTEST_PATTERN = 12;
const CONTRACTS = "packages/contracts";
const INLINE_SUFFIX = "（式）";

export const REACHABLE_ZONES = Object.freeze({
  "apps/api": [CONTRACTS, "packages/db"],
  "apps/client": [CONTRACTS, "packages/features"],
  "apps/ios": [],
  "packages/contracts": [],
  "packages/db": [],
  "packages/features": [CONTRACTS],
  scripts: [],
});

function parse(file, text) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const [failure] = source.parseDiagnostics;
  if (failure) throw new Error(`${file} の構文を読めない: ${ts.flattenDiagnosticMessageText(failure.messageText, " ")}`);
  return source;
}

function hasExportModifier(node) {
  return ts.getModifiers(node)?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword) ?? false;
}

function importedNames(statement) {
  const { importClause, moduleSpecifier } = statement;
  if (!importClause) return [];
  const module = moduleSpecifier.text;
  const relative = module.startsWith(".");
  const internal = relative || module.startsWith("@minori/");
  const from = relative ? path.posix.join(path.posix.dirname(statement.getSourceFile().fileName), module) : undefined;
  const { name, namedBindings } = importClause;
  const whole = [name, namedBindings && ts.isNamespaceImport(namedBindings) ? namedBindings.name : undefined].filter((identifier) => identifier !== undefined);
  const named = namedBindings && ts.isNamedImports(namedBindings) ? namedBindings.elements : [];
  return [
    ...whole.map((identifier) => [identifier.text, { internal, name: module, from }]),
    ...named.map((element) => {
      const name = (element.propertyName ?? element.name).text;
      return [element.name.text, { internal, name: internal ? name : `${module}#${name}`, from }];
    }),
  ];
}

function moduleNames(source) {
  const names = new Map();
  const define = (name, value) => names.set(name, { internal: true, name, value: value?.replace(/^export (?:default )?/u, "") });
  for (const statement of source.statements) {
    if (ts.isImportDeclaration(statement)) for (const [name, reference] of importedNames(statement)) names.set(name, reference);
    if ((ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement) || ts.isEnumDeclaration(statement)) && statement.name) define(statement.name.text, statement.getText(source));
    if (ts.isVariableStatement(statement)) {
      for (const { name, initializer } of statement.declarationList.declarations) for (const { text } of bindingIdentifiers(name)) define(text, initializer?.getText(source));
    }
  }
  return names;
}

function resolverOf(source) {
  const names = moduleNames(source);
  return (identifier) => {
    const name = identifier.text;
    if (isDeclaredInside(identifier)) return { internal: true, local: true, name };
    return names.get(name) ?? { internal: false, name };
  };
}

function reexportedNames(source) {
  return new Set(source.statements.flatMap((statement) =>
    ts.isExportDeclaration(statement) && !statement.moduleSpecifier && statement.exportClause && ts.isNamedExports(statement.exportClause)
      ? statement.exportClause.elements.map((element) => (element.propertyName ?? element.name).text)
      : []));
}

function signature(tree, resolve, { ownName, ignoreReferences }) {
  const free = new Map([...freeIdentifiers(tree)].filter(([name]) => name !== ownName).map(([name, identifier]) => [name, resolve(identifier)]));
  const internal = [...free.keys()].filter((name) => free.get(name).internal);
  const labelFor = (name) => {
    if (!free.get(name).internal) return `=${free.get(name).name}`;
    return `%${internal.indexOf(name)}${ignoreReferences ? "" : `:${free.get(name).name}`}`;
  };
  return { key: fingerprint(tree, labelFor, ownName), references: internal.map((name) => free.get(name)) };
}

function functionSignature(fn, name, resolve) {
  const tree = functionTree(fn);
  const size = sizeOf(tree);
  return size < SMALLEST_HELPER ? null : signature(tree, resolve, { ownName: name, ignoreReferences: size >= REFERENCES_IGNORED_FROM });
}

function dependsOnLocation(expression) {
  let found = false;
  walk(expression, (node) => { found ||= ts.isMetaProperty(node); });
  return found;
}

function constantSignature(expression, resolve) {
  if (ts.isRegularExpressionLiteral(expression)) return expression.text.length < SHORTEST_PATTERN ? null : { key: expression.text, references: [] };
  const tree = syntaxTree(expression);
  if (sizeOf(tree) < SMALLEST_HELPER || freeIdentifiers(tree).size === 0 || dependsOnLocation(expression)) return null;
  return signature(tree, resolve, { ignoreReferences: false });
}

function namedDefinition(node, reexported) {
  if (ts.isFunctionDeclaration(node) && node.name && node.body) {
    return { name: node.name.text, value: node, exported: hasExportModifier(node) || (ts.isSourceFile(node.parent) && reexported.has(node.name.text)) };
  }
  if (!ts.isVariableDeclaration(node) || !ts.isIdentifier(node.name) || !node.initializer) return null;
  const value = withoutTransparentWrappers(node.initializer);
  const statement = node.parent.parent;
  const topLevel = ts.isVariableStatement(statement) && ts.isSourceFile(statement.parent);
  if (!topLevel && !isFunctionLike(value)) return null;
  return { name: node.name.text, value, exported: topLevel && (hasExportModifier(statement) || reexported.has(node.name.text)) };
}

function returnedPattern({ value }, resolve) {
  const expression = isFunctionLike(value) ? returnedExpression(value) : null;
  if (expression === null || !value.parameters.every((parameter) => ts.isIdentifier(parameter.name) && !parameter.initializer && !parameter.dotDotDotToken)) return null;
  const tree = syntaxTree(expression);
  if (sizeOf(tree) < SMALLEST_EXPRESSION) return null;
  const placeholders = new Set(value.parameters.map((parameter) => parameter.name.text));
  return { trees: withNegation(tree), placeholders, references: [...freeIdentifiers(tree)].filter(([name]) => !placeholders.has(name)).map(([name, identifier]) => [name, resolve(identifier)]) };
}

export function helperUnits(file, text) {
  const source = parse(file, text);
  const resolve = resolverOf(source);
  const reexported = reexportedNames(source);
  const unit = (name, line, details) => ({ id: `${file}#${name}`, file, name, line, exported: false, signature: null, pattern: null, resolve, expressions: [], ...details });
  const units = [unit("モジュール", 1, {})];
  const visit = (node, owner) => {
    const definition = namedDefinition(node, reexported);
    let current = owner;
    if (definition !== null) {
      const { name, value, exported } = definition;
      const found = isFunctionLike(value) ? functionSignature(value, name, resolve) : constantSignature(value, resolve);
      current = unit(name, lineOf(source, node), { exported, signature: found, pattern: found !== null ? returnedPattern(definition, resolve) : null });
      units.push(current);
    }
    if (isWholeExpression(node)) current.expressions.push({ tree: syntaxTree(node), line: lineOf(source, node), position: node.pos });
    ts.forEachChild(node, (child) => visit(child, current));
  };
  visit(source, units[0]);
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
  if (!isTestFile(from.file)) return [zone, ...(REACHABLE_ZONES[zone] ?? [])].includes(zoneOf(helper.file));
  return [zone, "tests", "scripts"].includes(zoneOf(helper.file));
}

function groupKey(unit) {
  return `${worldOf(unit.file)}:${unit.signature.key}`;
}

function inlineReferences({ pattern }, tree, resolve) {
  const identifiers = freeIdentifiers(tree);
  const pairs = pattern.references.map(([name, reference]) => [reference, resolve(identifiers.get(name))]);
  const isSameKind = ([reference, used]) => !used.local && used.internal === reference.internal && (used.internal || used.name === reference.name);
  return pairs.every(isSameKind) ? pairs.filter(([{ internal }]) => internal).map(([, used]) => used) : null;
}

function matchingReferences(helper, pattern, { tree }, resolve) {
  return matchesWithin(pattern, tree, helper.pattern.placeholders) ? inlineReferences(helper, tree, resolve) : null;
}

function inlineCopies(units) {
  const helpers = units.filter((unit) => unit.pattern !== null);
  const reachable = new Map();
  const patternsFor = (unit) => {
    if (!reachable.has(unit.file)) {
      const patterns = helpers.filter((helper) => canImport(unit, helper)).flatMap((helper) => helper.pattern.trees.map((tree) => ({ helper, tree })));
      reachable.set(unit.file, Map.groupBy(patterns, ({ tree }) => tree.label));
    }
    return reachable.get(unit.file);
  };
  return units.flatMap((unit) => unit.expressions.flatMap((expression) => (patternsFor(unit).get(expression.tree.label) ?? [])
    .filter(({ helper }) => unit.signature?.key !== helper.signature.key)
    .map(({ helper, tree }) => ({ helper, references: matchingReferences(helper, tree, expression, unit.resolve) }))
    .filter(({ references }) => references !== null)
    .map(({ helper, references }) => ({
      key: groupKey(helper),
      position: `${unit.file}:${expression.position}`,
      copy: { ...unit, id: `${unit.id}${INLINE_SUFFIX}`, line: expression.line, exported: false, inline: true, signature: { key: helper.signature.key, references } },
    }))));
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
  const copies = Map.groupBy(inlineCopies(units), ({ key }) => key);
  return [...Map.groupBy(units.filter((unit) => unit.signature !== null), groupKey)]
    .map(([key, members]) => numbered([...members, ...new Map((copies.get(key) ?? []).map(({ position, copy }) => [position, copy])).values()]))
    .filter((members) => members.length > 1);
}

function areBothKnownToDiffer(left, right) {
  return left !== undefined && right !== undefined && left !== right;
}

function differingReferences(left, right) {
  return left.signature.references
    .map((reference, index) => [reference, right.signature.references[index]])
    .filter(([one, other]) => one.name !== other.name || one.local || other.local || areBothKnownToDiffer(one.value, other.value) || areBothKnownToDiffer(one.from, other.from))
    .map(([one, other]) => (one.name === other.name ? `${one.name} の中身` : `${one.name} と ${other.name}`));
}

function occurrenceOf(id) {
  return Number(/~(\d+)$/u.exec(id)?.[1] ?? 1);
}

function originOf(id) {
  const [file, name] = id.replace(/~\d+$/u, "").split("#");
  return { file, name };
}

function withoutCounterpart(members, recorded, vanished, isSame) {
  return members.filter((member) => {
    const counterpart = recorded.find((id) => vanished.has(id) && isSame(originOf(id), originOf(member.id)));
    vanished.delete(counterpart);
    return counterpart === undefined;
  });
}

function withoutMoved(members, recorded, vanished) {
  const added = withoutCounterpart(members, recorded, vanished, (from, to) => from.name === to.name);
  return withoutCounterpart(added, recorded, vanished, (from, to) => from.file === to.file);
}

function recordedCounterpart(group, baseline, existing) {
  const ids = new Set(group.map((member) => member.id));
  const isDefinition = (id) => !originOf(id).name.endsWith(INLINE_SUFFIX);
  const shared = (recorded) => recorded.filter((id) => ids.has(id));
  const isThisGroup = (recorded) => shared(recorded).some(isDefinition) || (shared(recorded).length > 0 && !recorded.some((id) => isDefinition(id) && existing.has(id)));
  return baseline.filter(isThisGroup).toSorted((left, right) => shared(right).length - shared(left).length)[0] ?? [];
}

function newCopies(group, baseline, { existing, vanished, countAtBase }) {
  const recorded = recordedCounterpart(group, baseline, existing);
  const added = withoutMoved(group.filter((member) => !recorded.includes(member.id)), recorded, vanished);
  const rank = (candidate, member) => [
    differingReferences(candidate, member).length > 0 ? 1 : 0,
    added.includes(candidate) ? 1 : 0,
    zoneOf(candidate.file) === CONTRACTS ? 0 : 1,
    candidate.id,
  ].join(":");
  const replaces = (candidate, member) => canImport(member, candidate) && (!canImport(candidate, member) || rank(candidate, member) < rank(member, candidate));
  const helperFor = (member) => group.filter((candidate) => replaces(candidate, member)).toSorted((left, right) => (rank(left, member) < rank(right, member) ? -1 : 1))[0];
  const firstHelper = added.find((member) => group.every((other) => other === member || replaces(member, other)));
  const copies = added.filter((member) => member !== firstHelper).map((copy) => ({ copy, helper: helperFor(copy) }));
  const isLeftBehind = ({ copy, helper }) => copy.inline && occurrenceOf(copy.id) <= countAtBase(copy, helper);
  const recordedCopies = firstHelper ? group.filter((member) => !member.inline && !added.includes(member)).map((copy) => ({ copy, helper: firstHelper })) : [];
  return {
    leftBehind: [...recordedCopies, ...copies.filter(isLeftBehind)],
    rewritten: copies.filter((entry) => !isLeftBehind(entry)),
  };
}

function baseCounter(root) {
  const git = (...argv) => {
    const result = spawnSync("git", argv, { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    if (result.status !== 0) throw new Error(`${baseRef} と比べられなかった。git fetch origin main を実行してからやり直す: ${result.error?.message ?? result.stderr.trim()}`);
    return result.stdout;
  };
  const unitsAtBase = new Map();
  return (copy, helper) => {
    if (!unitsAtBase.has(copy.file)) {
      const base = git("merge-base", baseRef, "HEAD").trim();
      const existed = git("ls-tree", "--name-only", base, "--", copy.file) !== "";
      unitsAtBase.set(copy.file, existed ? helperUnits(copy.file, git("show", `${base}:${copy.file}`)) : []);
    }
    return unitsAtBase.get(copy.file).filter((unit) => unit.name === copy.name)
      .flatMap((unit) => unit.expressions.filter((expression) => helper.pattern.trees.some((pattern) => matchingReferences(helper, pattern, expression, unit.resolve) !== null)))
      .length;
  };
}

function sharedHome(members) {
  const zones = [...new Set(members.map((member) => zoneOf(member.file)))];
  if (zones.includes("scripts")) return "scripts";
  if (isTestFile(members[0].file)) return zones.length === 1 && zones[0] !== "tests" ? `${zones[0]}/tests/helpers` : "tests/helpers";
  const home = zones.find((candidate) => zones.every((zone) => zone === candidate || REACHABLE_ZONES[zone]?.includes(candidate)));
  if (home) return home === "apps/client" ? "apps/client/app" : `${home}/src`;
  const missing = zones.filter((zone) => zone !== CONTRACTS && !REACHABLE_ZONES[zone]?.includes(CONTRACTS));
  return `${CONTRACTS}/src${missing.length > 0 ? `（${missing.join("、")} の package.json に @minori/contracts の依存を足す）` : ""}`;
}

function describe(member) {
  return `${member.file}:${member.line} ${member.name}${member.inline ? " の中の式" : ""}`;
}

function announce({ copy, helper }) {
  const differing = differingReferences(helper, copy);
  return `${describe(copy)} は、新しい共有の補助関数 ${helper.name} に${differing.length > 0 ? `、違う参照先（${differing.join("、")}）を引数にすれば` : ""}置き換えられる。`;
}

function explain({ copy, helper }, group) {
  const original = helper ?? group.find((candidate) => candidate !== copy);
  const place = `${original.file}:${original.line} の ${original.name}`;
  const differing = differingReferences(original, copy);
  if (differing.length > 0) {
    return `${describe(copy)} は ${place} と形が同じで、参照先だけが違う（${differing.join("、")}）。違う所を引数にして1つにまとめ、${sharedHome(group)} に置いて全部の箇所から使う。そのまま ${original.name} に置き換えると結果が変わることがある。`;
  }
  if (!helper) return `${describe(copy)} は ${place} と同じ処理を別に書いている。1つにまとめて ${sharedHome(group)} に置き、export して全部の箇所から使う。${baselinePath} には足さない。`;
  const entry = zoneOf(copy.file) !== zoneOf(original.file) && zoneOf(original.file).startsWith("packages/") ? `（${zoneOf(original.file)}/src/index.ts から出ていなければ export を足す）` : "";
  return `${describe(copy)} は ${place} と同じ処理を別に書いている。${original.name} を import して使う${entry}。${baselinePath} には足さない。`;
}

function parseBaseline(text) {
  let baseline;
  try {
    baseline = JSON.parse(text);
  } catch (cause) {
    throw new Error(`${baselinePath} を JSON として読めない（${cause.message}）。競合の印が残っていれば、片方の版に戻してから ${syncCommand} を実行する。`, { cause });
  }
  const groups = baseline?.groups;
  if (!Array.isArray(groups)) throw new Error(`${baselinePath} は {"groups": [["ファイル#名前", …], …]} にする。`);
  for (const ids of groups) {
    if (!Array.isArray(ids) || ids.some((id) => typeof id !== "string") || new Set(ids).size !== ids.length || ids.length < 2) {
      throw new Error(`${baselinePath} の groups の1件は、重なりのない「ファイル#名前」を2つ以上並べる: ${JSON.stringify(ids)}`);
    }
  }
  return groups;
}

function renderBaseline(groups) {
  const sorted = groups.map((group) => group.map((member) => member.id).toSorted()).toSorted((left, right) => (left.join() < right.join() ? -1 : 1));
  return `${JSON.stringify({ groups: sorted }, null, 2)}\n`;
}

function explainDrift(groups, baseline) {
  const current = new Set(groups.flat().map((member) => member.id));
  const recorded = new Set(baseline.flat());
  const gone = [...recorded].filter((id) => !current.has(id));
  const arrived = [...current].filter((id) => !recorded.has(id));
  return `一覧が今の重複と違う（消えた: ${gone.join("、") || "なし"}。現れた: ${arrived.join("、") || "なし"}）。重複を直した、移動・改名した、共有の補助関数を新しく作ったときは、${syncCommand} で ${baselinePath} をそろえる。`;
}

export function check(root = repositoryRoot) {
  const files = repositoryFiles(root, SCOPE).filter((file) => SOURCE_FILE.test(file) && !SKIPPED_FILE.test(file));
  if (files.length === 0) throw new Error(`対象のファイルが1つもない（${SCOPE.join("、")}）。`);
  const units = files.flatMap((file) => helperUnits(file, readFileSync(path.join(root, file), "utf8")));
  const recorded = readFileSync(path.join(root, baselinePath), "utf8");
  const baseline = parseBaseline(recorded);
  const groups = duplicateGroups(units);
  const existing = new Set([...units, ...groups.flat()].map((member) => member.id));
  const context = { existing, vanished: new Set(baseline.flat().filter((id) => !existing.has(id))), countAtBase: baseCounter(root) };
  const found = groups.map((group) => ({ group, ...newCopies(group, baseline, context) }));
  const added = found.flatMap(({ group, rewritten }) => rewritten.map((entry) => explain(entry, group)));
  const leftBehind = found.flatMap((entry) => entry.leftBehind.map(announce));
  const rendered = renderBaseline(groups);
  const drift = added.length === 0 && rendered !== recorded ? [explainDrift(groups, baseline)] : [];
  return { units, groups, added, leftBehind, rendered, problems: [...added, ...drift] };
}

export function run(argv, { root = repositoryRoot, log = console.log, error = console.error } = {}) {
  const [mode, ...rest] = argv;
  if (rest.length > 0 || (mode !== undefined && mode !== "--sync")) {
    error(`${usage}（受け取った引数: ${argv.join(" ")}）`);
    return 2;
  }
  const result = check(root);
  log(`duplicate-helpers: 同じ処理の組 ${result.groups.length} 件、新しい重複 ${result.added.length} 件。`);
  for (const copy of result.leftBehind) log(`・${copy}`);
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
