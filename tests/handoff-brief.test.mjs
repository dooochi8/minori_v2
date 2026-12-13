import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { branchOf, render, run, validate } from "../scripts/handoff-brief.mjs";

const example = JSON.parse(await readFile(new URL("../.agents/skills/handoff-brief/example.json", import.meta.url), "utf8"));
const files = ["scripts/stack-sync.mjs", "scripts/verify-app.mjs", "docs/github.md", "package.json", ".agents/skills/verify/SKILL.md"];

function runWith(spec) {
  const out = [];
  const err = [];
  const code = run(["spec.json"], { log: (line) => out.push(line), error: (line) => err.push(line), files, readSpec: () => spec });
  return { code, out: out.join("\n"), err };
}

test("スキルの例は検査を通り、依頼に必要な項目をすべて含む", () => {
  const { code, out, err } = runWith(example);
  assert.equal(code, 0, err.join("\n"));
  for (const required of [
    "dooochi8/minori_v2", "HIRANO-512", "`codex/issue-512-stack-sync`", "1イシュー1PR。base は main。",
    "merge で取り込む。rebase、amend、force push はしない", "`scripts/stack-sync.mjs`", "HIRANO-516 が別のセッションで同時に進んでいる",
    "`harness-baseline.json`", "`pnpm verify` を通す", "ランタイム検証：", "PR タイトルの末尾に `(HIRANO-512)`",
    "所有者が 2026-12-12 に許可済み", "PR は Draft で作る", "Draft のまま、thermos の自己レビュー", "Opus のレビュー役", "security-review",
    "Low・Nit まで", "`pnpm verify` をやり直す", "下の条件で Draft を外して squash マージすること", "Draft を外す条件：",
    "マージの条件：", "最新コミットの `CI result` が緑", "予約を取り消してから push する",
    "してはいけないこと：条件を満たさないままのマージ", "論点と選択肢を親セッションへ send_message で知らせて止まる",
    "subscribe_pr_activity", "読み戻す", "send_message", "CI が成功した時刻", "マージした時刻",
  ]) assert.ok(out.includes(required), required);
});

test("欠けた必須項目を、項目名つきで全部指摘する", () => {
  const { code, err } = runWith({ repo: "dooochi8/minori_v2" });
  assert.equal(code, 1);
  for (const key of ["issue", "slug", "title", "goal", "paths", "pr", "completion", "runtimeEvidence", "undraft", "approvedAt"]) {
    assert.ok(err.some((line) => line.startsWith(`✖ ${key}: 必須の項目がない`)), key);
  }
});

test("マージの条件を変える項目、知らない項目、形の誤りを拒む", () => {
  const problems = validate({ ...example, merge: true, undraf: true, issue: "512", slug: "Stack Sync", approvedAt: "11/16", undraft: "yes" }, files);
  assert.ok(problems.some((problem) => problem.startsWith("merge: マージの条件は依頼ごとに変えられない")));
  assert.ok(problems.some((problem) => problem.startsWith("undraf: 知らない項目")));
  assert.ok(problems.some((problem) => problem.startsWith("issue: HIRANO-123 の形")));
  assert.ok(problems.some((problem) => problem.startsWith("slug:")));
  assert.ok(problems.some((problem) => problem.startsWith("approvedAt:")));
  assert.ok(problems.some((problem) => problem.startsWith("undraft: true か false")));
});

test("PR の外に完了条件が残るなら、残りを書かせて Part of で結ぶ", () => {
  assert.ok(validate({ ...example, completion: "partial" }, files).some((problem) => problem.startsWith("remaining:")));
  const partial = { ...example, completion: "partial", remaining: "統合 E2E で使えることを確かめる" };
  assert.deepEqual(validate(partial, files), []);
  const text = render(partial);
  assert.match(text, /本文に `Part of HIRANO-512` と書く/u);
  assert.doesNotMatch(text, /タイトルの末尾に `\(HIRANO-512\)`/u);
});

test("直列のパスは serial の明示が要り、並列とは組めない", () => {
  const serial = { ...example, paths: ["package.json", "scripts/pre-push.mjs"] };
  assert.ok(validate(serial, files).some((problem) => problem.startsWith("serial: package.json は直列にするパス")));
  const both = validate({ ...serial, serial: true }, files);
  assert.ok(both.some((problem) => problem.startsWith("parallelWith: 直列のイシューは並列にしない")));
  const { parallelWith, ...alone } = { ...serial, serial: true };
  assert.equal(parallelWith.issue, "HIRANO-516");
  assert.deepEqual(validate(alone, files), []);
  assert.match(render(alone), /単独で進める/u);
});

test("並列の相手と変更予定パスが重なれば止める", () => {
  const overlap = { ...example, parallelWith: { issue: "HIRANO-517", paths: ["docs/github.md"] } };
  assert.ok(validate(overlap, files).some((problem) => problem.includes("docs/github.md")));
});

test("並列の相手が複数なら、全部と照合して全部を依頼文に出す", () => {
  const second = { issue: "HIRANO-517", paths: ["scripts/drive-report.mjs"] };
  const both = { ...example, parallelWith: [example.parallelWith, second] };
  assert.deepEqual(validate(both, files), []);
  const text = render(both);
  assert.match(text, /HIRANO-516 が別のセッションで同時に進んでいる/u);
  assert.match(text, /HIRANO-517 が別のセッションで同時に進んでいる/u);
  assert.match(text, /--b "scripts\/drive-report\.mjs"/u);
  const overlap = validate({ ...example, parallelWith: [example.parallelWith, { issue: "HIRANO-517", paths: ["docs/github.md"] }] }, files);
  assert.ok(overlap.some((problem) => problem.startsWith("parallelWith: ") && problem.includes("docs/github.md")));
  assert.ok(validate({ ...example, parallelWith: [] }, files).some((problem) => problem.startsWith("parallelWith: issue と paths")));
});

test("積み重ねる PR は base を求め、stack-sync での追従を書く", () => {
  assert.ok(validate({ ...example, pr: { strategy: "stacked" } }, files).some((problem) => problem.startsWith("pr.base:")));
  const stacked = { ...example, pr: { strategy: "stacked", base: "codex/issue-511-base" } };
  assert.match(render(stacked), /base は `codex\/issue-511-base`。.*stack-sync/u);
  assert.equal(branchOf(stacked), "codex/issue-512-stack-sync");
});

test("Draft を外す許可がなければ、Draft のまま残してマージしないことを書く。所有者の判断は本人の回答として出す", () => {
  const text = render({ ...example, undraft: false, ownerDecisions: ["2026-11-16 21:00 JST、範囲を mail に限ってよい"] });
  assert.match(text, /してはいけないこと：Draft を外すこと、マージ、自動マージの予約、/u);
  assert.doesNotMatch(text, /Draft を外して squash マージすること/u);
  assert.doesNotMatch(text, /マージの条件：/u);
  assert.doesNotMatch(text, /マージした時刻/u);
  assert.match(text, /Draft のまま、thermos の自己レビュー/u);
  assert.match(text, /所有者本人の回答：2026-11-16 21:00 JST、範囲を mail に限ってよい/u);
});

test("古い運用の文（マージは人が行う、CI の成功だけで Draft を外す）を出さない", () => {
  for (const spec of [example, { ...example, undraft: false }]) {
    const text = render(spec);
    assert.doesNotMatch(text, /人が行う/u);
    assert.doesNotMatch(text, /CI がすべて成功したら Draft を外す/u);
  }
});

test("引数がなければ使い方を出して 2 を返す", () => {
  const err = [];
  assert.equal(run([], { error: (line) => err.push(line), files }), 2);
  assert.match(err[0], /使い方/u);
});

test("paths が文字列の配列でなければ、落ちずに ✖ で指摘する", () => {
  const { code, err } = runWith({ ...example, paths: "scripts/foo.mjs" });
  assert.equal(code, 1);
  assert.ok(err.some((line) => line.startsWith("✖ paths: 文字列の配列で書く")), err.join("\n"));
  const nested = validate({ ...example, parallelWith: { issue: "HIRANO-516", paths: "docs/github.md" } }, files);
  assert.ok(nested.some((problem) => problem.startsWith("parallelWith: issue と paths")));
});

test("partial の依頼は、Linear に結び付くブランチ名の形だけを禁じ、codex/issue- の形と矛盾しない", () => {
  const text = render({ ...example, completion: "partial", remaining: "統合 E2E で使う" });
  assert.match(text, /ブランチ：`codex\/issue-512-stack-sync`/u);
  assert.match(text, /PR タイトルに ID を入れず、本文に `Part of HIRANO-512` と書く/u);
  assert.match(text, /`hirano-512` の形/u);
  assert.doesNotMatch(text, /タイトルとブランチ名に ID を入れず/u);
});
