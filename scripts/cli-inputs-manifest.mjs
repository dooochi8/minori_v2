import path from "node:path";
import ts from "typescript";
import { isMemberOf, moduleBindings, walk, withoutTransparentWrappers } from "./typescript-ast.mjs";

export const manifestFile = "scripts/cli-inputs.json";
export const readerModule = "scripts/cli-input.mjs";
export const labelOf = (input, kind) => (typeof input.label === "string" ? input.label : input.label[kind]);
export const PLACEHOLDERS = Object.freeze({ input: "{input}", tmp: "{tmp}" });
const ENTRY_KINDS = Object.freeze(["inputs", "none", "exempt"]);
const ENTRY_KEYS = new Set([...ENTRY_KINDS, "flags"]);
const INPUT_KEYS = new Set(["argument", "note", "label", "argv", "fixture", "prepare"]);
const FLAG = /^--[a-z][a-z0-9-]*$/u;
const UTIL_MODULES = new Set(["util", "node:util"]);
const LOOKUPS = new Set(["includes", "indexOf", "has", "get"]);

const isText = (value) => typeof value === "string" && value.trim() !== "";
const isTable = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const isRelative = (name) => isText(name) && !path.isAbsolute(name) && !name.split("/").includes("..");
const isFileMap = (value) => isTable(value) && Object.keys(value).length > 0 && Object.entries(value).every(([name, content]) => isRelative(name) && typeof content === "string");

const sourceOf = (fileName, sourceText) => ts.createSourceFile(fileName, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
const propertyName = (property) => (property.name && (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)) ? property.name.text : null);


function constantsOf(source) {
  const constants = new Map();
  walk(source, (node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) constants.set(node.name.text, node.initializer);
  });
  return constants;
}

function objectLiteralOf(node, constants, seen = new Set()) {
  const value = withoutTransparentWrappers(node);
  if (value === undefined) return null;
  if (ts.isObjectLiteralExpression(value)) return value;
  if (ts.isIdentifier(value) && constants.has(value.text) && !seen.has(value.text)) return objectLiteralOf(constants.get(value.text), constants, new Set([...seen, value.text]));
  if (ts.isCallExpression(value) && value.arguments.length === 1 && value.expression.getText() === "Object.freeze") return objectLiteralOf(value.arguments[0], constants, seen);
  return null;
}

function tableProperties(node, constants, seen = new Set()) {
  const table = objectLiteralOf(node, constants, seen);
  return (table?.properties ?? []).flatMap((property) => (ts.isSpreadAssignment(property) ? tableProperties(property.expression, constants, seen) : [property]));
}

function isParseArgsCall(node, parseArgs) {
  if (!ts.isCallExpression(node)) return false;
  const callee = withoutTransparentWrappers(node.expression);
  return (ts.isIdentifier(callee) && parseArgs.named.has(callee.text)) || isMemberOf(callee, parseArgs.namespaces, "parseArgs");
}

export function stringOptions(fileName, sourceText) {
  const source = sourceOf(fileName, sourceText);
  const constants = constantsOf(source);
  const parseArgs = moduleBindings(source, UTIL_MODULES, new Set(["parseArgs"]));
  const options = new Set();
  walk(source, (node) => {
    if (!isParseArgsCall(node, parseArgs)) return;
    const optionsProperty = tableProperties(node.arguments[0], constants).find((property) => ts.isPropertyAssignment(property) && propertyName(property) === "options");
    for (const option of optionsProperty === undefined ? [] : tableProperties(optionsProperty.initializer, constants)) {
      const settings = ts.isPropertyAssignment(option) ? tableProperties(option.initializer, constants) : [];
      const type = settings.find((property) => ts.isPropertyAssignment(property) && propertyName(property) === "type");
      if (type !== undefined && ts.isStringLiteral(type.initializer) && type.initializer.text === "string") options.add(`--${propertyName(option)}`);
    }
  });
  return options;
}

function flagStrings(node) {
  const flags = [];
  walk(node, (child) => {
    if ((ts.isStringLiteral(child) || ts.isNoSubstitutionTemplateLiteral(child)) && FLAG.test(child.text)) flags.push(child.text);
  });
  return flags;
}

export function parsedFlags(fileName, sourceText) {
  const source = sourceOf(fileName, sourceText);
  const constants = constantsOf(source);
  const flags = new Set();
  const isFlag = (node) => (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && FLAG.test(node.text);
  walk(source, (node) => {
    if (ts.isBinaryExpression(node) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken].includes(node.operatorToken.kind)) {
      for (const side of [node.left, node.right]) if (isFlag(withoutTransparentWrappers(side))) flags.add(withoutTransparentWrappers(side).text);
    }
    if (ts.isCaseClause(node) && isFlag(withoutTransparentWrappers(node.expression))) flags.add(withoutTransparentWrappers(node.expression).text);
    if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression) || !LOOKUPS.has(node.expression.name.text)) return;
    const receiver = withoutTransparentWrappers(node.expression.expression);
    const table = withoutTransparentWrappers(ts.isIdentifier(receiver) ? constants.get(receiver.text) : receiver);
    if (table !== undefined && (ts.isArrayLiteralExpression(table) || ts.isNewExpression(table))) for (const flag of flagStrings(table)) flags.add(flag);
  });
  return flags;
}

export function flagLiterals(fileName, sourceText) {
  const flags = new Set();
  walk(sourceOf(fileName, sourceText), (node) => {
    if ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && FLAG.test(node.text)) flags.add(node.text);
    if (ts.isElementAccessExpression(node) && ts.isStringLiteral(node.argumentExpression) && FLAG.test(`--${node.argumentExpression.text}`)) flags.add(`--${node.argumentExpression.text}`);
  });
  return flags;
}

function fixtureProblems(where, fixture) {
  if (!isTable(fixture)) return [`${where}: fixture に読めない形の入力（name と file か directory）を書く`];
  const problems = [];
  if (!isText(fixture.name) || fixture.name.includes("/")) problems.push(`${where}: fixture.name は / を含まないファイル名にする`);
  const hasFile = Object.hasOwn(fixture, "file");
  const hasDirectory = Object.hasOwn(fixture, "directory");
  if (hasFile === hasDirectory) problems.push(`${where}: fixture は file（中身の文字列）か directory（相対パスと中身の表）のどちらか1つを書く`);
  if (hasFile && typeof fixture.file !== "string") problems.push(`${where}: fixture.file は中身の文字列にする`);
  if (hasDirectory && !isFileMap(fixture.directory)) problems.push(`${where}: fixture.directory は空でない「相対パス: 中身」の表にする`);
  return problems;
}

function inputProblems(where, input) {
  if (!isTable(input)) return [`${where}: 入力は argument・label・argv・fixture を持つ表にする`];
  const problems = Object.keys(input).filter((key) => !INPUT_KEYS.has(key)).map((key) => `${where}: 知らない項目 ${key}`);
  if (!isText(input.argument)) problems.push(`${where}: argument に引数の名前（--name か位置引数の名前）を書く`);
  if (!isText(input.label) && !(isTable(input.label) && Object.keys(input.label).toSorted().join() === "missing,unreadable" && Object.values(input.label).every(isText))) {
    problems.push(`${where}: label に CLI が「入力がない: パス（label）」で示す名前を書く（ないときと読めないときで違うなら { missing, unreadable } の表）`);
  }
  if (Object.hasOwn(input, "note") && !isText(input.note)) problems.push(`${where}: note は空でない文字列にする`);
  const holes = Array.isArray(input.argv) ? input.argv.filter((argument) => typeof argument === "string" && argument.includes(PLACEHOLDERS.input)).length : 0;
  if (!Array.isArray(input.argv) || !input.argv.every((argument) => typeof argument === "string")) problems.push(`${where}: argv は CLI に渡す引数の配列にする`);
  else if (holes !== 1) problems.push(`${where}: argv のちょうど1か所に ${PLACEHOLDERS.input} を入れる（試験がそこへないパスと読めない形の入力を順に入れる）`);
  problems.push(...fixtureProblems(where, input.fixture));
  if (Object.hasOwn(input, "prepare") && !isFileMap(input.prepare)) problems.push(`${where}: prepare は空でない「${PLACEHOLDERS.tmp} からの相対パス: 中身」の表にする`);
  return problems;
}

export function reaches(start, target, importsOf) {
  const seen = new Set();
  const pending = [start];
  while (pending.length > 0) {
    const file = pending.pop();
    if (file === target) return true;
    if (seen.has(file)) continue;
    seen.add(file);
    pending.push(...importsOf(file));
  }
  return false;
}

function reachable(start, importsOf) {
  const seen = new Set();
  const pending = [start];
  while (pending.length > 0) {
    const file = pending.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    pending.push(...importsOf(file));
  }
  return [...seen];
}

function coverageProblems(file, entry, program) {
  const source = program.sourceOf(file);
  const arguments_ = new Set((entry.inputs ?? []).map((input) => input?.argument));
  const flags = isTable(entry.flags) ? entry.flags : {};
  const problems = [];
  for (const option of stringOptions(file, source)) {
    if (!arguments_.has(option) && !Object.hasOwn(flags, option)) {
      problems.push(`${file}: parseArgs の文字列の引数 ${option} が ${manifestFile} にない。パスや証跡なら inputs に試験を書き、そうでないなら flags に理由を書く`);
    }
  }
  for (const option of parsedFlags(file, source)) {
    if (!arguments_.has(option) && !Object.hasOwn(flags, option)) {
      problems.push(`${file}: 引数の解析が比べている ${option} が ${manifestFile} にない。パスや証跡なら inputs に試験を書き、そうでないなら flags に理由（真偽の引数ならそう書く）を書く`);
    }
  }
  const known = new Set(reachable(file, program.importsOf).flatMap((reached) => {
    const text = program.sourceOf(reached);
    return text === undefined ? [] : [...flagLiterals(reached, text), ...stringOptions(reached, text)];
  }));
  for (const [flag, reason] of Object.entries(flags)) {
    if (!FLAG.test(flag)) problems.push(`${file}: flags の ${flag} は --name の形にする`);
    else if (!known.has(flag)) problems.push(`${file}: flags の ${flag} は CLI のソースにない（消したなら台帳も直す）`);
    if (arguments_.has(flag)) problems.push(`${file}: ${flag} は inputs と flags の両方にある`);
    if (!isText(reason)) problems.push(`${file}: flags の ${flag} にパスでない理由を書く`);
  }
  return problems;
}

function entryProblems(file, entry, program) {
  if (!isTable(entry)) return [`${file}: 扱いは inputs・none・exempt のどれか1つを持つ表にする`];
  const problems = Object.keys(entry).filter((key) => !ENTRY_KEYS.has(key)).map((key) => `${file}: 知らない項目 ${key}`);
  const kinds = ENTRY_KINDS.filter((kind) => Object.hasOwn(entry, kind));
  if (kinds.length !== 1) return [...problems, `${file}: 扱いは inputs（試験の配列）・none（パスを取らない理由）・exempt（対象外の理由）のどれか1つだけを書く`];
  const [kind] = kinds;
  if (Object.hasOwn(entry, "flags") && (kind === "exempt" || !isTable(entry.flags) || Object.keys(entry.flags).length === 0)) {
    problems.push(`${file}: flags は inputs か none と一緒に、空でない「--name: パスでない理由」の表で書く`);
  }
  if (file.endsWith(".py") && kind === "inputs") problems.push(`${file}: Python の CLI は ${readerModule} を使えないので exempt に理由を書く`);
  if (kind !== "inputs") {
    if (!isText(entry[kind])) problems.push(`${file}: ${kind} に理由を書く`);
  } else if (!Array.isArray(entry.inputs) || entry.inputs.length === 0) {
    problems.push(`${file}: inputs は空でない配列にする。パスを取らないなら none に理由を書く`);
  } else {
    entry.inputs.forEach((input, index) => problems.push(...inputProblems(`${file} の inputs[${index}]`, input)));
    if (!reaches(file, readerModule, program.importsOf)) problems.push(`${file}: 入力を ${readerModule} の readInput・requireInput で読んでいない（import をたどって届かない）`);
  }
  if (kind !== "exempt" && file.endsWith(".mjs")) problems.push(...coverageProblems(file, entry, program));
  return problems;
}

export function manifestProblems(manifest, program) {
  if (!isTable(manifest)) return [`${manifestFile} は「CLI のパス: 扱い」の表にする`];
  const problems = [];
  for (const file of program.clis) {
    if (!Object.hasOwn(manifest, file)) {
      problems.push(`${file} は引数を読む CLI だが ${manifestFile} にない。パスや証跡を引数に取るなら inputs に、ないパスと読めない形の入力の試験を書く。取らないなら none に理由を書く`);
    }
  }
  for (const [file, entry] of Object.entries(manifest)) {
    if (!program.clis.includes(file)) {
      problems.push(`${manifestFile} の ${file} は scripts/ の引数を読む CLI ではない（消したか名前を変えたなら台帳も直す）`);
      continue;
    }
    problems.push(...entryProblems(file, entry, program));
  }
  return problems;
}
