import path from "node:path";
import { isRecord } from "../packages/contracts/src/record.ts";
import { FLAG, comparedFlags, mentionedFlags, stringOptions } from "./cli-arguments.mjs";
import { recordOf } from "./json-shape.mjs";
import { isNonBlankText } from "./text-value.mjs";

export const manifestFile = "scripts/cli-inputs.json";
export const readerModule = "scripts/cli-input.mjs";
export const parseManifest = recordOf("「CLI のパス: 扱い」の表");
export const labelOf = (input, kind) => (typeof input.label === "string" ? input.label : input.label[kind]);
export const PLACEHOLDERS = Object.freeze({ input: "{input}", tmp: "{tmp}" });
const ENTRY_KINDS = Object.freeze(["inputs", "none", "exempt"]);
const ENTRY_KEYS = new Set([...ENTRY_KINDS, "flags"]);
const INPUT_KEYS = new Set(["argument", "note", "label", "argv", "fixture", "prepare"]);

const isRelative = (name) => isNonBlankText(name) && !path.isAbsolute(name) && !name.split("/").includes("..");
const isFileMap = (value) => isRecord(value) && Object.keys(value).length > 0 && Object.entries(value).every(([name, content]) => isRelative(name) && typeof content === "string");

function fixtureProblems(where, fixture) {
  if (!isRecord(fixture)) return [`${where}: fixture に読めない形の入力（name と file か directory）を書く`];
  const problems = [];
  if (!isNonBlankText(fixture.name) || fixture.name.includes("/")) problems.push(`${where}: fixture.name は / を含まないファイル名にする`);
  const hasFile = Object.hasOwn(fixture, "file");
  const hasDirectory = Object.hasOwn(fixture, "directory");
  if (hasFile === hasDirectory) problems.push(`${where}: fixture は file（中身の文字列）か directory（相対パスと中身の表）のどちらか1つを書く`);
  if (hasFile && typeof fixture.file !== "string") problems.push(`${where}: fixture.file は中身の文字列にする`);
  if (hasDirectory && !isFileMap(fixture.directory)) problems.push(`${where}: fixture.directory は空でない「相対パス: 中身」の表にする`);
  return problems;
}

function inputProblems(where, input) {
  if (!isRecord(input)) return [`${where}: 入力は argument・label・argv・fixture を持つ表にする`];
  const problems = Object.keys(input).filter((key) => !INPUT_KEYS.has(key)).map((key) => `${where}: 知らない項目 ${key}`);
  if (!isNonBlankText(input.argument)) problems.push(`${where}: argument に引数の名前（--name か位置引数の名前）を書く`);
  if (!isNonBlankText(input.label) && !(isRecord(input.label) && Object.keys(input.label).toSorted().join() === "missing,unreadable" && Object.values(input.label).every(isNonBlankText))) {
    problems.push(`${where}: label に CLI が「入力がない: パス（label）」で示す名前を書く（ないときと読めないときで違うなら { missing, unreadable } の表）`);
  }
  if (Object.hasOwn(input, "note") && !isNonBlankText(input.note)) problems.push(`${where}: note は空でない文字列にする`);
  const holes = Array.isArray(input.argv) ? input.argv.filter((argument) => typeof argument === "string" && argument.includes(PLACEHOLDERS.input)).length : 0;
  if (!Array.isArray(input.argv) || !input.argv.every((argument) => typeof argument === "string")) problems.push(`${where}: argv は CLI に渡す引数の配列にする`);
  else if (holes !== 1) problems.push(`${where}: argv のちょうど1か所に ${PLACEHOLDERS.input} を入れる（試験がそこへないパスと読めない形の入力を順に入れる）`);
  problems.push(...fixtureProblems(where, input.fixture));
  if (Object.hasOwn(input, "prepare") && !isFileMap(input.prepare)) problems.push(`${where}: prepare は空でない「${PLACEHOLDERS.tmp} からの相対パス: 中身」の表にする`);
  return problems;
}

export function reachable(start, importsOf) {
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

function flagsIn(files, program, collect) {
  return new Set(files.flatMap((file) => {
    const source = program.sourceOf(file);
    return source === undefined ? [] : collect.flatMap((flagsOf) => [...flagsOf(file, source)]);
  }));
}

function coverageProblems(file, entry, program) {
  const inputs = new Set((entry.inputs ?? []).map((input) => input?.argument));
  const flags = isRecord(entry.flags) ? entry.flags : {};
  const parsers = reachable(file, (reached) => program.importsOf(reached).filter((imported) => !program.clis.includes(imported)));
  const problems = [...flagsIn(parsers, program, [stringOptions, comparedFlags])]
    .filter((flag) => !inputs.has(flag) && !Object.hasOwn(flags, flag))
    .map((flag) => `${file}: 引数 ${flag} が ${manifestFile} にない。パスや証跡なら inputs に試験を書き、そうでないなら flags に理由（真偽の引数ならそう書く）を書く`);
  const known = flagsIn(reachable(file, program.importsOf), program, [mentionedFlags, stringOptions]);
  for (const [flag, reason] of Object.entries(flags)) {
    if (!FLAG.test(flag)) problems.push(`${file}: flags の ${flag} は --name の形にする`);
    else if (!known.has(flag)) problems.push(`${file}: flags の ${flag} は CLI のソースにない（消したなら台帳も直す）`);
    if (inputs.has(flag)) problems.push(`${file}: ${flag} は inputs と flags の両方にある`);
    if (!isNonBlankText(reason)) problems.push(`${file}: flags の ${flag} にパスでない理由を書く`);
  }
  return problems;
}

function entryProblems(file, entry, program) {
  if (!isRecord(entry)) return [`${file}: 扱いは inputs・none・exempt のどれか1つを持つ表にする`];
  const problems = Object.keys(entry).filter((key) => !ENTRY_KEYS.has(key)).map((key) => `${file}: 知らない項目 ${key}`);
  const kinds = ENTRY_KINDS.filter((kind) => Object.hasOwn(entry, kind));
  if (kinds.length !== 1) return [...problems, `${file}: 扱いは inputs（試験の配列）・none（パスを取らない理由）・exempt（対象外の理由）のどれか1つだけを書く`];
  const [kind] = kinds;
  if (Object.hasOwn(entry, "flags") && (kind === "exempt" || !isRecord(entry.flags) || Object.keys(entry.flags).length === 0)) {
    problems.push(`${file}: flags は inputs か none と一緒に、空でない「--name: パスでない理由」の表で書く`);
  }
  if (file.endsWith(".py") && kind === "inputs") problems.push(`${file}: Python の CLI は ${readerModule} を使えないので exempt に理由を書く`);
  if (kind !== "inputs") {
    if (!isNonBlankText(entry[kind])) problems.push(`${file}: ${kind} に理由を書く`);
  } else if (!Array.isArray(entry.inputs) || entry.inputs.length === 0) {
    problems.push(`${file}: inputs は空でない配列にする。パスを取らないなら none に理由を書く`);
  } else {
    entry.inputs.forEach((input, index) => problems.push(...inputProblems(`${file} の inputs[${index}]`, input)));
    if (!reachable(file, program.importsOf).includes(readerModule)) problems.push(`${file}: 入力を ${readerModule} の readInput・requireInput で読んでいない（import をたどって届かない）`);
  }
  if (kind !== "exempt" && file.endsWith(".mjs")) problems.push(...coverageProblems(file, entry, program));
  return problems;
}

export function manifestProblems(manifest, program) {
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
