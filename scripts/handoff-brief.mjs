#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { globToRegExp } from "./harness-check.mjs";
import { SERIAL_PATHS, checkParallel } from "./parallel-check.mjs";

export const KNOWN_KEYS = Object.freeze([
  "repo", "issue", "slug", "title", "goal", "paths", "serial", "parallelWith", "pr", "completion", "remaining",
  "runtimeEvidence", "undraft", "approvedAt", "ownerDecisions", "notes",
]);

const REQUIRED = Object.freeze(["repo", "issue", "slug", "title", "goal", "paths", "pr", "completion", "runtimeEvidence", "undraft", "approvedAt"]);

const REVIEW = "Draft のまま、thermos の自己レビューと Opus のレビュー役（Agent ツールで model に opus を指定したサブエージェント）のレビューを行う。認証・認可・外部入力・秘密情報・決済を変える PR は security-review も行う。指摘は Low・Nit まで同じ PR で直し、採らない指摘は理由を PR に残す。直したら `pnpm verify` をやり直す。";

const NEVER = "main への直接 push、承認条件や GitHub 設定の変更、追加予算や外部への送信が発生すること";

function permissions(spec) {
  if (!spec.undraft) {
    return [
      "してよいこと：PR の作成、Linear の状態を In Review にすること。",
      `してはいけないこと：Draft を外すこと、マージ、自動マージの予約、${NEVER}。`,
    ];
  }
  return [
    "してよいこと：PR の作成、Linear の状態を In Review にすること、下の条件で Draft を外して squash マージすること。",
    "Draft を外す条件：上のレビューの指摘がすべて解消し、直したあとの `pnpm verify` が通っていること。欠けたら Draft のまま止まり、欠けた条件を PR に書いて親セッションへ知らせる。",
    "マージの条件：Draft を外したうえで、最新コミットの `CI result` が緑であること。base が main の PR は、Draft を外したあと squash の自動マージを予約してよい。予約したあとに直すときは、予約を取り消してから push する。",
    `してはいけないこと：条件を満たさないままのマージ、${NEVER}。`,
  ];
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

export function branchOf(spec) {
  return `codex/issue-${String(spec.issue).replace(/^HIRANO-/u, "")}-${spec.slug}`;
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
  if (spec.repo !== undefined && !/^[\w.-]+\/[\w.-]+$/u.test(spec.repo)) problems.push("repo: owner/name の形で書く。");
  if (spec.issue !== undefined && !/^HIRANO-\d+$/u.test(spec.issue)) problems.push("issue: HIRANO-123 の形で書く。");
  if (spec.slug !== undefined && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(spec.slug)) problems.push("slug: 英小文字・数字・ハイフンで書く。");
  if (spec.pr !== undefined) {
    if (spec.pr.strategy === "stacked" && !spec.pr.base) problems.push("pr.base: 積み重ねるときは base のブランチを書く。");
    if (!["single", "stacked"].includes(spec.pr.strategy)) problems.push("pr.strategy: single（1イシュー1PR）か stacked（積み重ね）のどちらか。");
  }
  if (spec.completion !== undefined && !["complete", "partial"].includes(spec.completion)) problems.push("completion: complete（PR で完了条件をすべて満たす）か partial（PR の外に残る）のどちらか。");
  if (spec.completion === "partial" && !spec.remaining) problems.push("remaining: partial のときは、PR の外に残る完了条件を書く。");
  if (spec.undraft !== undefined && typeof spec.undraft !== "boolean") problems.push("undraft: true か false。");
  if (spec.approvedAt !== undefined && !/^\d{4}-\d{2}-\d{2}$/u.test(spec.approvedAt)) problems.push("approvedAt: 所有者が許可した日を YYYY-MM-DD で書く。");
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

function list(items) {
  return items.map((item) => `- ${item}`).join("\n");
}

export function render(spec) {
  const branch = branchOf(spec);
  const linking = spec.completion === "complete"
    ? `この PR でイシューの完了条件をすべて満たすので、PR タイトルの末尾に \`(${spec.issue})\` を書く。マージで Linear が自動的に Done になる。`
    : `PR の外に完了条件が残る（${spec.remaining}）。PR タイトルに ID を入れず、本文に \`Part of ${spec.issue}\` と書く。ブランチ名は上の \`${branch}\` のままでよい。Linear が結び付ける \`${spec.issue.toLowerCase()}\` の形はブランチ名に入れない。`;
  const pr = spec.pr.strategy === "stacked"
    ? `積み重ねる。base は \`${spec.pr.base}\`。下の PR がマージされたら \`node scripts/stack-sync.mjs\` で追従する。`
    : "1イシュー1PR。base は main。";
  const partners = partnersOf(spec).map((partner) => `${partner.issue} が別のセッションで同時に進んでいる。変更予定パスは \`node scripts/parallel-check.mjs\` で照合済み（重なりなし）。予定外のパスに触る必要が出たら、触る前に止まり、Linear の「変更予定パス」を更新して \`node scripts/parallel-check.mjs --a "<自分のパス>" --b "${partner.paths.join(",")}"\` で照合し直す。重なるなら親セッションに知らせて待つ。`);
  const alone = spec.serial === true
    ? "直列にするパスを含むので、このイシューは単独で進める。"
    : "予定外のパスに触る必要が出たら、触る前に Linear の「変更予定パス」を更新する。";
  const parallel = partners.length > 0 ? partners : [alone];
  const decisions = (spec.ownerDecisions ?? []).map((decision) => `所有者本人の回答：${decision}`);
  const sections = [
    `${spec.repo} の Linear イシュー ${spec.issue}「${spec.title}」を実装してほしい。日本語で進め、AGENTS.md（とくに「エージェント行動規範（ハーネス）」）、docs/linear.md、docs/github.md に従うこと。最初にイシュー本文を読むこと。`,
    `## 目的\n${spec.goal}`,
    `## 守ること\n${list([
      `ブランチ：\`${branch}\`。${pr}`,
      "PR は Draft で作る。main や下の PR の変更は merge で取り込む。rebase、amend、force push はしない。",
      `変更予定パス：${spec.paths.map((path) => `\`${path}\``).join("、")}。`,
      ...parallel,
      `直列にするパス（${SERIAL_PATHS.map((path) => `\`${path}\``).join("、")}）は、変更予定パスにない限り触らない。`,
      "`pnpm verify` を通す。shallow clone なら先に `git fetch --unshallow`。新しいコードコメントは書かない。",
      `ランタイム検証：${spec.runtimeEvidence}`,
      linking,
      REVIEW,
      "仕様・範囲・優先度の判断が要るときは、推測で進めず、論点と選択肢を親セッションへ send_message で知らせて止まる。親セッションが所有者に聞き、答えをそのまま返す。",
      ...(spec.notes ?? []),
    ])}`,
    `## 許可の範囲（所有者が ${spec.approvedAt} に許可済み）\n${list([
      ...permissions(spec),
      ...decisions,
    ])}`,
    `## 終わり方\n${list([
      "PR を作ったら、すぐに subscribe_pr_activity で CI とレビューを見張る。CI の結果を待つあいだに作業を区切らない。",
      "レビュー指摘と CI の失敗は、同じ PR で直す。",
      `Linear の ${spec.issue} に、変更内容・検証結果・未解決事項を記録して読み戻す。`,
      "親セッション（このセッションを作ったセッション）に send_message で PR の URL と、作業を始めた時刻・PR を作った時刻・CI が成功した時刻（JST）を知らせる。",
      ...(spec.undraft ? [`マージしたら、Linear の ${spec.issue} の状態を読み戻し、親セッションへマージした時刻（JST）を知らせる。`] : []),
    ])}`,
  ];
  return `${sections.join("\n\n")}\n`;
}

function trackedFiles() {
  return execFileSync("git", ["ls-files"], { encoding: "utf8" }).split("\n").filter(Boolean);
}

export function run(argv, { log = console.log, error = console.error, files = trackedFiles(), readSpec = (file) => JSON.parse(readFileSync(file, "utf8")) } = {}) {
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
  log(render(spec));
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = run(process.argv.slice(2));
}
