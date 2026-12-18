#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { globToRegExp } from "./harness-check.mjs";
import { SERIAL_PATHS, checkParallel } from "./parallel-check.mjs";

export const KNOWN_KEYS = Object.freeze([
  "issue", "title", "reservation", "paths", "serial", "parallelWith", "pr", "completion", "remaining", "undraft", "ownerDecisions", "notes",
]);

const REQUIRED = Object.freeze(["issue", "title", "reservation", "paths", "undraft"]);

const LINEAR_ISSUE_URL = "https://linear.app/dooochi/issue/";

const REQUEST_PROCEDURE = new URL("../docs/harness/request-procedure.md", import.meta.url);

export function baseInstructionOf(procedure) {
  const block = procedure.replaceAll("\r\n", "\n").match(/^```text base-instruction\n([\s\S]*?)\n```$/mu);
  if (block === null) throw new Error("docs/harness/request-procedure.md に ```text base-instruction のブロックがない。");
  return block[1];
}

let baseInstructionCache;

export function baseInstruction() {
  baseInstructionCache ??= baseInstructionOf(readFileSync(REQUEST_PROCEDURE, "utf8"));
  return baseInstructionCache;
}

function partnersOf(spec) {
  return spec.parallelWith === undefined ? [] : [spec.parallelWith].flat();
}

function isStringList(value) {
  return Array.isArray(value) && value.every((item) => typeof item === "string" && item !== "");
}

function isSerialPath(glob) {
  return SERIAL_PATHS.some((serial) => globToRegExp(serial).test(glob) || globToRegExp(glob).test(serial));
}

export function validate(spec, files = []) {
  const problems = [];
  for (const key of Object.keys(spec)) {
    if (key === "merge" || key === "autoMerge") problems.push(`${key}: マージの条件は依頼ごとに変えられない。条件は docs/github.md の「マージ」。Draft のまま残すなら undraft: false を書く。`);
    else if (!KNOWN_KEYS.includes(key)) problems.push(`${key}: 知らない項目。綴りを確かめる（使える項目: ${KNOWN_KEYS.join(", ")}）。`);
  }
  for (const key of REQUIRED) {
    if (spec[key] === undefined || spec[key] === "" || (Array.isArray(spec[key]) && spec[key].length === 0)) problems.push(`${key}: 必須の項目がない。`);
  }
  if (spec.issue !== undefined && !/^HIRANO-\d+$/u.test(spec.issue)) problems.push("issue: HIRANO-123 の形で書く。");
  for (const key of ["title", "reservation", "remaining"]) {
    if (spec[key] !== undefined && (typeof spec[key] !== "string" || /\n/u.test(spec[key]))) problems.push(`${key}: 改行を含まない文字列で書く。`);
  }
  if (spec.pr !== undefined && (spec.pr.strategy !== "stacked" || !spec.pr.base)) problems.push("pr: 積み重ねるときだけ {\"strategy\":\"stacked\",\"base\":\"<下のブランチ>\"} を書く。1イシュー1PR なら書かない。");
  if (spec.completion !== undefined && spec.completion !== "partial") problems.push("completion: PR の外に完了条件が残るときだけ partial を書く。");
  if (spec.completion === "partial" && !spec.remaining) problems.push("remaining: partial のときは、PR の外に残る完了条件を書く。");
  if (spec.remaining !== undefined && spec.completion !== "partial") problems.push("remaining: completion: partial のときだけ書く。");
  if (spec.undraft !== undefined && typeof spec.undraft !== "boolean") problems.push("undraft: true か false。");
  if (spec.ownerDecisions !== undefined && !isStringList(spec.ownerDecisions)) problems.push("ownerDecisions: 文字列の配列で書く。");
  if (spec.notes !== undefined && !isStringList(spec.notes)) problems.push("notes: 文字列の配列で書く。");
  if (spec.paths !== undefined && !isStringList(spec.paths)) problems.push("paths: 文字列の配列で書く（例 [\"scripts/foo.mjs\"]）。");
  const paths = isStringList(spec.paths) ? spec.paths : [];
  const serialHits = paths.filter(isSerialPath);
  if (serialHits.length > 0 && spec.serial !== true) problems.push(`serial: ${serialHits.join(", ")} は直列にするパス。単独で進めるなら serial: true を書く。`);
  if (spec.parallelWith !== undefined) {
    if (spec.serial === true) problems.push("parallelWith: 直列のイシューは並列にしない。");
    else if (partnersOf(spec).length === 0 || partnersOf(spec).some((partner) => !partner?.issue || !isStringList(partner.paths))) problems.push("parallelWith: issue と paths（文字列の配列）を書く。相手が複数なら配列で書く。");
    else for (const partner of partnersOf(spec)) for (const problem of checkParallel({ first: paths, second: partner.paths, files })) problems.push(`parallelWith: ${partner.issue}: ${problem}`);
  }
  return problems;
}

function cautions(spec) {
  const partners = partnersOf(spec).map((partner) => `${partner.issue} が別のセッションで同時に進んでいる（変更予定パス：${partner.paths.map((path) => `\`${path}\``).join("、")}）。着手前の \`parallel-check\` の相手に含める。予定外のパスに触る必要が出たら、触る前に止まり、Linear の「変更予定パス」を更新して照合し直す。重なるなら親セッションに知らせて待つ。`);
  return [
    ...(spec.serial === true ? ["直列にするパスに触るので、このイシューは単独で進める。"] : []),
    ...partners,
    ...(partners.length === 0 ? [] : ["並列の試行の記録に使うので、親セッションへ send_message で、PR の URL と、作業を始めた時刻・PR を作った時刻・CI が成功した時刻・マージした時刻（JST）を知らせる。"]),
    ...(spec.pr === undefined ? [] : [`PR は積み重ねる。base は \`${spec.pr.base}\`。下の PR がマージされたら \`node scripts/stack-sync.mjs\` で追従する。`]),
    ...(spec.completion === "partial" ? [`PR の外に完了条件が残る（${spec.remaining}）。PR タイトルに ID を入れず、本文に \`Part of ${spec.issue}\` と書く。`] : []),
    ...(spec.undraft ? [] : ["Draft を外さない。マージも自動マージの予約もしない。レビューの指摘を直したら Draft のまま親セッションへ知らせて止まる。"]),
    ...(spec.ownerDecisions ?? []).map((decision) => `所有者本人の回答：${decision}`),
    ...(spec.notes ?? []),
  ];
}

export function render(spec, instruction = baseInstruction()) {
  const notes = cautions(spec);
  return [
    instruction,
    "",
    `${spec.issue} ${spec.title}`,
    `Linear: ${LINEAR_ISSUE_URL}${spec.issue}`,
    `予約番号: ${spec.reservation}`,
    "この件だけの注意:",
    ...(notes.length === 0 ? ["- なし"] : notes.map((note) => `- ${note}`)),
    "",
  ].join("\n");
}

function trackedFiles() {
  return execFileSync("git", ["ls-files"], { encoding: "utf8" }).split("\n").filter(Boolean);
}

export function run(argv, { log = console.log, error = console.error, files = trackedFiles(), readSpec = (file) => JSON.parse(readFileSync(file, "utf8")), readInstruction = baseInstruction } = {}) {
  if (argv.length !== 1) {
    error("使い方: node scripts/handoff-brief.mjs <依頼の項目を書いた JSON>");
    return 2;
  }
  const spec = readSpec(argv[0]);
  const problems = validate(spec, files);
  if (problems.length > 0) {
    for (const problem of problems) error(`✖ ${problem}`);
    return 1;
  }
  let instruction;
  try {
    instruction = readInstruction();
  } catch (failure) {
    error(`✖ 基本指示を読めない: ${failure.message}`);
    return 1;
  }
  log(render(spec, instruction));
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = run(process.argv.slice(2));
}
