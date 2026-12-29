import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { EXIT, FILING_LIMIT, RECURRENCE_STOP, checkWeakening, issueBody, run, triage } from "../scripts/fuzz-release.mjs";
import { render as renderBrief, validate as validateBrief } from "../scripts/handoff-brief.mjs";

const root = new URL("../", import.meta.url);
const skill = new URL(".agents/skills/fuzz-release/", root);
const ORIGIN = "gate-20261216-1";

function finding(overrides = {}) {
  return {
    fingerprint: "api POST /api/v1/consents;5xx;body(missing)",
    seed: 42,
    path: "3:0",
    input: "{\"method\":\"POST\",\"body\":null}",
    observed: "status 500",
    replay: "pnpm fuzz:api --only http --runs 30 --seed 42 --path 3:0",
    matches: [],
    ...overrides,
  };
}

function routeFinding(route, matches = []) {
  return finding({ fingerprint: `api GET /${route};5xx;body(missing)`, matches });
}

function capture(argv, options = {}) {
  const out = [];
  const err = [];
  const code = run(argv, { log: (line) => out.push(line), error: (line) => err.push(line), ...options });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

function runTriage(input) {
  return capture(["triage", "run.json"], { readRun: () => input });
}

test("検索結果から、未完了ならコメント、なければ起票、Done があれば再発、Canceled は関連付けて起票と判定する", () => {
  const { decisions, stop } = triage({
    origin: ORIGIN,
    findings: [
      routeFinding("a", [{ id: "HIRANO-1", state: "open" }, { id: "HIRANO-2", state: "done" }]),
      routeFinding("b"),
      routeFinding("c", [{ id: "HIRANO-3", state: "done" }, { id: "HIRANO-9", state: "canceled" }]),
      routeFinding("d", [{ id: "HIRANO-4", state: "canceled" }]),
    ],
  });
  assert.equal(stop, null);
  const [comment, fresh, recurrence, afterCanceled] = decisions;
  assert.deepEqual([comment.kind, comment.issues], ["comment", ["HIRANO-1"]]);
  assert.deepEqual([fresh.kind, fresh.related, fresh.fix], ["new", [], true]);
  assert.deepEqual([recurrence.kind, recurrence.done, recurrence.related, recurrence.fix], ["recurrence", ["HIRANO-3"], ["HIRANO-3"], true]);
  assert.deepEqual([afterCanceled.kind, afterCanceled.related], ["new", ["HIRANO-4"]]);
});

test("Done が2件ある再発はその起票だけ行い、修正に進まず、後ろの反例は起票もコメントもしない", () => {
  const { code, out } = runTriage({
    origin: ORIGIN,
    findings: [
      routeFinding("a"),
      finding({ matches: [{ id: "HIRANO-5", state: "done" }, { id: "HIRANO-6", state: "done" }] }),
      routeFinding("b"),
      routeFinding("c", [{ id: "HIRANO-7", state: "open" }]),
    ],
  });
  assert.equal(code, EXIT.stop);
  assert.match(out, /✖ api POST \/api\/v1\/consents;5xx;body\(missing\) は再発 2 回目。この起票は行うが修正には進まず/u);
  assert.match(out, /\| 2 \| .* \| 再発 2 回目として起票する。HIRANO-5、HIRANO-6 と関連付ける。修正に進まない \|/u);
  assert.match(out, /\| 3 \| .* \| 起票もコメントもしない（止める条件） \|/u);
  assert.match(out, /\| 4 \| .* \| 起票もコメントもしない（止める条件） \|/u);
  assert.match(out, /- 再発: 再発 2 回目（元: HIRANO-5、HIRANO-6）/u);
  assert.match(out, /HIRANO-542 にコメントし、人の判断を待つ/u);
  assert.equal(out.match(/^## 起票の文案 /gmu).length, 2);
});

test("新しく作るイシューが11件目に達したら、10件までの文案だけを出して止める。コメントだけの反例は数えない", () => {
  const findings = Array.from({ length: FILING_LIMIT + 2 }, (_, index) => routeFinding(`r${index}`));
  findings.splice(3, 0, routeFinding("open", [{ id: "HIRANO-7", state: "open" }]));
  const { code, out } = runTriage({ origin: "起点なし main abc1234", findings });
  assert.equal(code, EXIT.stop);
  assert.equal(out.match(/^## 起票の文案 /gmu).length, FILING_LIMIT);
  assert.equal(out.match(/起票もコメントもしない（止める条件）/gu).length, 2);
  assert.match(out, /✖ 新しく作るイシューが 11 件目に達した。/u);
  assert.match(out, /HIRANO-7 に起点・seed・日時をコメントする/u);
  assert.match(out, /タイトル: \[FUZZ\] api GET \/r9;/u);
  assert.doesNotMatch(out, /タイトル: \[FUZZ\] api GET \/r10;/u);
  assert.match(out, /- 起点: 起点なし（main `abc1234`）/u);
});

test("10件ちょうどなら止めずに全件の文案を出す", () => {
  const findings = Array.from({ length: FILING_LIMIT }, (_, index) => routeFinding(`r${index}`));
  const { code, out } = runTriage({ origin: ORIGIN, findings });
  assert.equal(code, EXIT.ok);
  assert.equal(out.match(/^## 起票の文案 /gmu).length, FILING_LIMIT);
  assert.doesNotMatch(out, /## 止める条件/u);
});

test("止める条件の数は fuzzing.md の「11件目」「n が2以上」と一致する", async () => {
  const fuzzing = await readFile(new URL("docs/harness/fuzzing.md", root), "utf8");
  assert.equal(Number(/が(\d+)件目に達する/u.exec(fuzzing)[1]), FILING_LIMIT + 1);
  assert.equal(Number(/n が(\d+)以上になる/u.exec(fuzzing)[1]), RECURRENCE_STOP);
});

test("検索していない反例、Duplicate のままの一致、重なる ID、表にないトークン、重なる fingerprint、不正な seed と起点を断る", () => {
  const { code, err } = runTriage({
    origin: "main",
    findings: [
      finding({ matches: undefined }),
      finding({ fingerprint: "api GET /x;crash;-", matches: [{ id: "HIRANO-8", state: "duplicate" }] }),
      finding({ fingerprint: "api GET /x;crash;-", seed: {} }),
      finding({ fingerprint: "web GET /y;5xx;-", matches: [{ id: "HIRANO-5", state: "done" }, { id: "HIRANO-5", state: "done" }] }),
    ],
  });
  assert.equal(code, EXIT.input);
  assert.match(err, /origin: 起点の gate-\* タグか/u);
  assert.match(err, /findings\[0\]\.matches: Linear を fingerprint で検索した結果/u);
  assert.match(err, /findings\[1\]\.fingerprint: fuzzing\.md の表にないトークン: crash/u);
  assert.match(err, /findings\[1\]\.matches\[0\]: Duplicate は重複先のイシューを読み/u);
  assert.match(err, /findings\[2\]\.seed: 整数か/u);
  assert.match(err, /findings\[2\]\.fingerprint: 同じ fingerprint が2つある/u);
  assert.match(err, /findings\[3\]\.fingerprint: fingerprint は「<接頭辞> <対象>;<トークン>;<入力形>」にする（接頭辞は api・prop・ui）/u);
  assert.match(err, /findings\[3\]\.matches\[1\]\.id: HIRANO-5 が2回ある/u);
});

test("読めない入力・知らない引数・存在しない base は、止める条件と区別して終了コード 2 にする", () => {
  assert.equal(capture(["triage", "run.json"], { readRun: () => JSON.parse("{") }).code, EXIT.input);
  assert.equal(capture(["triage"]).code, EXIT.input);
  assert.equal(capture(["unknown"]).code, EXIT.input);
  assert.equal(capture(["weaken", "--bogus"]).code, EXIT.input);
  const missingBase = capture(["weaken", "--base", "no-such-ref-547"], { cwd: os.tmpdir() });
  assert.equal(missingBase.code, EXIT.input);
  assert.match(missingBase.err, /^✖ /u);
});

test("起票の文案は fuzzing.md のテンプレートと同じ見出し・項目・受け入れ条件を持ち、入力のバッククォートで崩れない", async () => {
  const fuzzing = await readFile(new URL("docs/harness/fuzzing.md", root), "utf8");
  const template = /```markdown\n(## 目的[\s\S]*?)```/u.exec(fuzzing)[1];
  const skeleton = (text) => text.split("\n").filter((line) => /^## |^- \[ \] |^- [^:]+: /u.test(line)).map((line) => line.replace(/^(- [^:]+:).*/u, "$1"));
  const body = issueBody(finding({ input: "{\"a\":\"````\"}" }), { origin: ORIGIN, done: [] });
  assert.deepEqual(skeleton(body), skeleton(template));
  assert.match(body, /- 依存・親: HIRANO-542/u);
  assert.match(body, /- 失敗のトークン: `5xx`/u);
  assert.match(body, /\n`````text\n\{"a":"````"\}\n`````\n/u);
});

async function repository(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "fuzz-release-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd: directory, encoding: "utf8" });
  const write = async (file, content) => {
    await mkdir(path.dirname(path.join(directory, file)), { recursive: true });
    await writeFile(path.join(directory, file), content);
  };
  git("init", "-q", "-b", "main");
  git("config", "user.email", "fuzz@example.invalid");
  git("config", "user.name", "fuzz");
  await write("tests/a.test.mjs", [
    "test(\"a\", () => {",
    "  assert.equal(add(1, 2), 3);",
    "  fc.assert(first, { numRuns: 100 });",
    "  fc.assert(second, { numRuns: 50 });",
    "  fc.assert(third, fuzzOptions({ numRuns: 2_000 }));",
    "});",
    "",
  ].join("\n"));
  await write("tests/b.test.mjs", "test(\"c\", () => assert.equal(status, 400));\n");
  await write("tests/日本 語.test.mjs", "test(\"b\", () => assert.ok(ready()));\n");
  await write("apps/api/tests/api-fuzz-known.json", JSON.stringify([{ fingerprint: "api GET /k;5xx;-", detail: "d", issue: "HIRANO-9" }]));
  await write("src/a.mjs", "export const add = (a, b) => a - b;\n");
  git("add", ".");
  git("commit", "-q", "-m", "base");
  git("checkout", "-q", "-b", "fix");
  const commit = (message) => {
    git("add", "-A");
    git("commit", "-q", "-m", message);
  };
  return { directory, write, git, commit };
}

test("製品コードを直してテストを足すだけの修正、テストのファイル名の変更、numRuns の増加は、弱める候補にしない", async (t) => {
  const { directory, write, git, commit } = await repository(t);
  await write("src/a.mjs", "export const add = (a, b) => a + b;\n");
  await write("tests/a.test.mjs", [
    "test(\"a\", () => {",
    "  assert.equal(add(1, 2), 3);",
    "  fc.assert(first, { numRuns: 200 });",
    "  fc.assert(second, { numRuns: 50 });",
    "  fc.assert(third, fuzzOptions({ numRuns: 2_000 }));",
    "});",
    "test(\"reproduction\", () => assert.equal(add(-1, 1), 0));",
    "",
  ].join("\n"));
  await write("apps/api/tests/api-fuzz-known.json", "[]");
  git("mv", "tests/日本 語.test.mjs", "tests/日本 語2.test.mjs");
  commit("fix");
  assert.deepEqual(checkWeakening({ cwd: directory, base: "main" }), []);
});

test("行の削除・変更、numRuns の削減、既知の失敗の追加、下限を下げる宣言、設定の変更、日本語と空白を含むパスを見つける", async (t) => {
  const { directory, write, git, commit } = await repository(t);
  git("config", "diff.mnemonicPrefix", "true");
  await write("tests/a.test.mjs", [
    "test(\"a\", () => {",
    "  fc.assert(first, { numRuns: 10 });",
    "  fc.assert(second, { numRuns: 150 });",
    "  fc.assert(third, { numRuns: 2_000 });",
    "});",
    "test(\"moved\", () => assert.equal(status, 400));",
    "",
  ].join("\n"));
  await write("tests/b.test.mjs", "");
  await write("tests/日本 語.test.mjs", "test(\"b\", () => assert.ok(true));\n");
  await write("docs/note.md", "  assert.equal(add(1, 2), 3);\n");
  await write("apps/api/tests/api-fuzz-known.json", JSON.stringify([
    { fingerprint: "api GET /k;5xx;-", detail: "d", issue: "HIRANO-9" },
    { fingerprint: "api GET /new;5xx;-", detail: "d", issue: "HIRANO-10" },
  ]));
  await write("harness.config.json", "{}\n");
  await write("harness.banned-global.json", "{}\n");
  commit("weaken\n\nTest-Count-Decrease: root 1 重複をまとめた\nTest-Count-Decrease: api");
  const weakenCommit = git("log", "-1", "--format=%h").trim();
  assert.deepEqual(checkWeakening({ cwd: directory, base: "main" }), [
    "tests/a.test.mjs: 既存の行を消した・変えた（assert.equal(add(1, 2), 3);）。",
    "tests/a.test.mjs: numRuns を減らした（fc.assert(first, { numRuns: 100 }); → fc.assert(first, { numRuns: 10 });）。",
    "tests/a.test.mjs: 既存の行を消した・変えた（fc.assert(third, fuzzOptions({ numRuns: 2_000 }));）。",
    "tests/b.test.mjs: 既存の行を消した・変えた（test(\"c\", () => assert.equal(status, 400));）。",
    "tests/日本 語.test.mjs: 既存の行を消した・変えた（test(\"b\", () => assert.ok(ready()));）。",
    "apps/api/tests/api-fuzz-known.json: 既知の失敗を足した（api GET /new;5xx;-、d）。失敗を既知にせず直す。",
    `${weakenCommit}: Test-Count-Decrease でテスト件数の下限を下げる宣言をした（root 1 件、Test-Count-Decrease: api）。`,
    "harness.config.json: 検査の範囲を決めるファイルを変えた。",
    "harness.banned-global.json: 検査の範囲を決めるファイルを変えた。",
  ]);
  git("rm", "-q", "tests/a.test.mjs");
  git("mv", "tests/日本 語.test.mjs", "archive.mjs");
  commit("delete");
  const { code, err } = capture(["weaken", "--base", "main"], { cwd: directory });
  assert.equal(code, EXIT.stop);
  assert.match(err, /✖ tests\/a\.test\.mjs: テストのファイルを削除した、またはテストの外へ移した。/u);
  assert.match(err, /✖ tests\/日本 語\.test\.mjs: テストのファイルを削除した、またはテストの外へ移した。/u);
  assert.match(err, new RegExp(`✖ ${weakenCommit}: Test-Count-Decrease でテスト件数の下限を下げる宣言をした`, "u"));
  assert.match(err, /各行がなぜ弱めていないかを PR に書き、マージせずに人の判断を待つ/u);
});

test("スキルの依頼文の雛形は、イシュー固有の項目を足さないと handoff-brief で止まり、足すと Draft のまま止める依頼になる", async () => {
  const filled = { issue: "HIRANO-1", title: "例", paths: ["apps/api/src/transport/request-body.ts"] };
  for (const name of ["handoff-run.json", "handoff-fix.json"]) {
    const template = JSON.parse(await readFile(new URL(name, skill), "utf8"));
    const missing = validateBrief(template, []).map((problem) => problem.split(":")[0]);
    assert.deepEqual(missing.sort(), ["issue", "paths", "title"], name);
    const spec = { ...template, ...filled };
    assert.deepEqual(validateBrief(spec, []), [], name);
    const brief = renderBrief(spec);
    assert.match(brief, /fuzz-release/u, name);
    assert.match(brief, /^\/poteto-mode HIRANO-1 例\n/u, name);
    assert.match(brief, /Draft を外さない。マージも自動マージの予約もしない。/u, name);
  }
});

test("スキルの反例の例は検査を通り、A2 の悪例の fingerprint を新しい起票として扱う", async () => {
  const example = JSON.parse(await readFile(new URL("run.example.json", skill), "utf8"));
  const { code, out, err } = runTriage(example);
  assert.equal(code, EXIT.ok, err);
  assert.match(out, /\| 1 \| `api readBoundedJson;uncaught;body\(missing\)` \| 新しく起票する \|/u);
  assert.match(out, /タイトル: \[FUZZ\] api readBoundedJson;uncaught;body\(missing\)\n親: HIRANO-542\n/u);
});
