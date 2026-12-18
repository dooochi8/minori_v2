import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { baseInstruction, baseInstructionOf, render, run, validate } from "../scripts/handoff-brief.mjs";

const OWNER_BASE_INSTRUCTION = `/poteto-mode このアプリに全てを賭けています。100点ではなく120点の仕事で、実証的に改善してください。
- 改善の効果は、数字・テスト結果・画面で示す（推測で「良くなった」と言わない）
- 検証は 検証Skill・e2eテスト・Fuzzing で行い、効く機能は形式検証も使う
- CIが最後の関門。CIが緑で、自己レビューの指摘がすべて片付いたPRだけ自動でマージしてよい
- たまに落ちるテストは再実行でごまかさず、原因を直すPRを先に出す
- 画面が変わるPRには操作動画を付ける
- 新しいルールや仕様を足すPRは自動でマージせず、私の確認を待つ
- 外部のライブラリやスキルは中身を読んでから、バージョンを固定して入れる`;

const example = JSON.parse(await readFile(new URL("../.agents/skills/handoff-brief/example.json", import.meta.url), "utf8"));
const files = ["scripts/stack-sync.mjs", "scripts/verify-app.mjs", "docs/github.md", "package.json", ".agents/skills/verify/SKILL.md"];

function runWith(spec) {
  const out = [];
  const err = [];
  const code = run(["spec.json"], { log: (line) => out.push(line), error: (line) => err.push(line), files, readSpec: () => spec });
  return { code, out: out.join("\n"), err };
}

function cautionsOf(text) {
  return text.split("この件だけの注意:\n")[1];
}

test("スキルの例は検査を通り、依頼の共通手順の数行の形で出す", () => {
  const { code, out, err } = runWith(example);
  assert.equal(code, 0, err.join("\n"));
  assert.ok(out.startsWith(`${baseInstruction()}\n\nHIRANO-512 積み重ねた PR の追従を自動にする\n`), out);
  assert.match(out, /\nHIRANO-512 積み重ねた PR の追従を自動にする\nLinear: https:\/\/linear\.app\/dooochi\/issue\/HIRANO-512\n予約番号: なし\nこの件だけの注意:\n- /u);
  assert.match(cautionsOf(out), /HIRANO-516 が別のセッションで同時に進んでいる（変更予定パス：`scripts\/verify-app\.mjs`/u);
  assert.match(cautionsOf(out), /- 画面の変更はない。/u);
});

test("依頼の共通手順の書式と、出力の形が一致する", async () => {
  const procedure = await readFile(new URL("../docs/harness/request-procedure.md", import.meta.url), "utf8");
  const format = procedure.match(/```text request-format\n([\s\S]*?)```/u)[1];
  const escape = (text) => text.replace(/[.*+?^${}()|[\]\\/]/gu, "\\$&");
  const pattern = escape(format).replace("<基本指示>", escape(baseInstruction())).replace("HIRANO-N", "HIRANO-\\d+").replace("タイトル", ".+").replaceAll(/<[^>]+>/gu, ".+").replace("…", "[^\\n]+(?:\\n- [^\\n]+)*");
  assert.match(render(example), new RegExp(`^${pattern}$`, "u"));
  assert.match(render({ ...example, parallelWith: undefined, notes: undefined }), new RegExp(`^${pattern}$`, "u"));
});

test("基本指示は所有者の原文のままで、依頼文の冒頭に1回だけ入る", () => {
  assert.equal(baseInstruction(), OWNER_BASE_INSTRUCTION);
  for (const spec of [example, { ...example, undraft: false, parallelWith: undefined, notes: undefined }]) {
    const text = render(spec);
    assert.ok(text.startsWith(`${OWNER_BASE_INSTRUCTION}\n\n${spec.issue} ${spec.title}\n`), text);
    assert.equal(text.match(/\/poteto-mode/gu).length, 1, text);
  }
});

test("依頼の共通手順が CRLF でも、基本指示を同じ文で取り出す", async () => {
  const procedure = await readFile(new URL("../docs/harness/request-procedure.md", import.meta.url), "utf8");
  assert.equal(baseInstructionOf(procedure.replaceAll("\n", "\r\n")), OWNER_BASE_INSTRUCTION);
});

test("依頼の共通手順に基本指示のブロックがなければ、黙って空にせず止める", () => {
  assert.throws(() => baseInstructionOf("# 依頼の共通手順\n\n```text request-format\nHIRANO-N タイトル\n```\n"), /base-instruction/u);
});

test("基本指示を読めなければ、依頼文を出さずに ✖ と終了コード 1 で止まる", () => {
  const out = [];
  const err = [];
  const readInstruction = () => baseInstructionOf("# 依頼の共通手順\n");
  const code = run(["spec.json"], { log: (line) => out.push(line), error: (line) => err.push(line), files, readSpec: () => example, readInstruction });
  assert.equal(code, 1);
  assert.deepEqual(out, []);
  assert.match(err.join("\n"), /^✖ 基本指示を読めない: .*base-instruction/u);
});

test("手順そのものは出さず、共通手順の文書に任せる", () => {
  for (const spec of [example, { ...example, undraft: false }]) {
    const text = render(spec);
    for (const procedure of ["thermos", "pnpm verify", "subscribe_pr_activity", "codex/issue-", "`CI result`", "人が行う"]) assert.doesNotMatch(text, new RegExp(procedure, "u"), procedure);
  }
});

test("この件だけの注意がなければ、なしと書く", () => {
  const { parallelWith, notes, ...plain } = example;
  assert.equal(parallelWith.issue, "HIRANO-516");
  assert.equal(notes.length, 1);
  assert.equal(cautionsOf(render(plain)), "- なし\n");
});

test("1行に収まらない値は、4行の形を壊すので拒む", () => {
  const problems = validate({ ...example, title: "題\n2行目", reservation: 5, completion: "partial", remaining: ["配列"] }, files);
  for (const key of ["title", "reservation", "remaining"]) assert.ok(problems.some((problem) => problem.startsWith(`${key}: 改行を含まない文字列`)), key);
});

test("並列の相手がいれば、予定外のパスの前で止まることと、親セッションへ時刻を知らせることを書く", () => {
  const text = cautionsOf(render(example));
  assert.match(text, /予定外のパスに触る必要が出たら、触る前に止まり/u);
  assert.match(text, /CI が成功した時刻・マージした時刻（JST）を知らせる/u);
  const { parallelWith, ...alone } = example;
  assert.equal(parallelWith.issue, "HIRANO-516");
  assert.doesNotMatch(cautionsOf(render(alone)), /時刻/u);
});

test("欠けた必須項目を、項目名つきで全部指摘する", () => {
  const { code, err } = runWith({});
  assert.equal(code, 1);
  for (const key of ["issue", "title", "reservation", "paths", "undraft"]) {
    assert.ok(err.some((line) => line.startsWith(`✖ ${key}: 必須の項目がない`)), key);
  }
});

test("マージの条件を変える項目、知らない項目、共通手順へ移した項目、形の誤りを拒む", () => {
  const problems = validate({ ...example, merge: true, undraf: true, slug: "stack-sync", approvedAt: "2026-12-12", issue: "512", undraft: "yes", notes: "一行" }, files);
  assert.ok(problems.some((problem) => problem.startsWith("merge: マージの条件は依頼ごとに変えられない")));
  assert.ok(problems.some((problem) => problem.startsWith("undraf: 知らない項目")));
  assert.ok(problems.some((problem) => problem.startsWith("slug: 知らない項目")));
  assert.ok(problems.some((problem) => problem.startsWith("approvedAt: 知らない項目")));
  assert.ok(problems.some((problem) => problem.startsWith("issue: HIRANO-123 の形")));
  assert.ok(problems.some((problem) => problem.startsWith("undraft: true か false")));
  assert.ok(problems.some((problem) => problem.startsWith("notes: 文字列の配列")));
});

test("PR の外に完了条件が残るなら、残りを書かせて Part of で結ぶ", () => {
  assert.ok(validate({ ...example, completion: "partial" }, files).some((problem) => problem.startsWith("remaining:")));
  assert.ok(validate({ ...example, completion: "complete" }, files).some((problem) => problem.startsWith("completion:")));
  assert.ok(validate({ ...example, remaining: "統合 E2E" }, files).some((problem) => problem.startsWith("remaining: completion: partial のときだけ")));
  const partial = { ...example, completion: "partial", remaining: "統合 E2E で使えることを確かめる" };
  assert.deepEqual(validate(partial, files), []);
  assert.match(cautionsOf(render(partial)), /PR の外に完了条件が残る（統合 E2E で使えることを確かめる）。PR タイトルに ID を入れず、本文に `Part of HIRANO-512` と書く。/u);
  assert.doesNotMatch(render(example), /Part of/u);
});

test("直列のパスは serial の明示が要り、並列とは組めない", () => {
  const serial = { ...example, paths: ["package.json", "scripts/pre-push.mjs"] };
  assert.ok(validate(serial, files).some((problem) => problem.startsWith("serial: package.json は直列にするパス")));
  const both = validate({ ...serial, serial: true }, files);
  assert.ok(both.some((problem) => problem.startsWith("parallelWith: 直列のイシューは並列にしない")));
  const { parallelWith, ...alone } = { ...serial, serial: true };
  assert.equal(parallelWith.issue, "HIRANO-516");
  assert.deepEqual(validate(alone, files), []);
  assert.match(cautionsOf(render(alone)), /単独で進める/u);
});

test("並列の相手と変更予定パスが重なれば止める", () => {
  const overlap = { ...example, parallelWith: { issue: "HIRANO-517", paths: ["docs/github.md"] } };
  assert.ok(validate(overlap, files).some((problem) => problem.includes("docs/github.md")));
});

test("並列の相手が複数なら、全部と照合して全部を注意に出す", () => {
  const second = { issue: "HIRANO-517", paths: ["scripts/drive-report.mjs"] };
  const both = { ...example, parallelWith: [example.parallelWith, second] };
  assert.deepEqual(validate(both, files), []);
  const text = cautionsOf(render(both));
  assert.match(text, /HIRANO-516 が別のセッションで同時に進んでいる/u);
  assert.match(text, /HIRANO-517 が別のセッションで同時に進んでいる（変更予定パス：`scripts\/drive-report\.mjs`）/u);
  const overlap = validate({ ...example, parallelWith: [example.parallelWith, { issue: "HIRANO-517", paths: ["docs/github.md"] }] }, files);
  assert.ok(overlap.some((problem) => problem.startsWith("parallelWith: ") && problem.includes("docs/github.md")));
  assert.ok(validate({ ...example, parallelWith: [] }, files).some((problem) => problem.startsWith("parallelWith: issue と paths")));
});

test("積み重ねる PR は base を求め、stack-sync での追従を書く", () => {
  assert.ok(validate({ ...example, pr: { strategy: "stacked" } }, files).some((problem) => problem.startsWith("pr:")));
  assert.ok(validate({ ...example, pr: { strategy: "single" } }, files).some((problem) => problem.startsWith("pr:")));
  const stacked = { ...example, pr: { strategy: "stacked", base: "codex/issue-511-base" } };
  assert.deepEqual(validate(stacked, files), []);
  assert.match(cautionsOf(render(stacked)), /base は `codex\/issue-511-base`。.*stack-sync/u);
});

test("Draft を外す許可がなければ、Draft のまま残してマージしないことを書く。所有者の判断は本人の回答として出す", () => {
  const text = cautionsOf(render({ ...example, undraft: false, ownerDecisions: ["2026-11-16 21:00 JST、範囲を mail に限ってよい"] }));
  assert.match(text, /Draft を外さない。マージも自動マージの予約もしない。/u);
  assert.match(text, /所有者本人の回答：2026-11-16 21:00 JST、範囲を mail に限ってよい/u);
  assert.doesNotMatch(cautionsOf(render(example)), /Draft を外さない/u);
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
