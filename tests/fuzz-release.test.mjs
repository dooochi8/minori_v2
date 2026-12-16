import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { FILING_LIMIT, checkWeakening, issueBody, run, triage } from "../scripts/fuzz-release.mjs";
import { render as renderBrief, validate as validateBrief } from "../scripts/handoff-brief.mjs";

const root = new URL("../", import.meta.url);
const skill = new URL(".agents/skills/fuzz-release/", root);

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

function runTriage(input) {
  const out = [];
  const err = [];
  const code = run(["triage", "run.json"], { log: (line) => out.push(line), error: (line) => err.push(line), readRun: () => input });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

test("検索結果から、未完了ならコメント、なければ起票、Done があれば再発、Canceled は関連付けて起票と判定する", () => {
  const { decisions, stops } = triage({
    origin: "gate-20261216-1",
    findings: [
      finding({ fingerprint: "api GET /a;5xx;body(missing)", matches: [{ id: "HIRANO-1", state: "open" }, { id: "HIRANO-2", state: "done" }] }),
      finding({ fingerprint: "api GET /b;5xx;body(missing)" }),
      finding({ fingerprint: "api GET /c;5xx;body(missing)", matches: [{ id: "HIRANO-3", state: "done" }] }),
      finding({ fingerprint: "api GET /d;5xx;body(missing)", matches: [{ id: "HIRANO-4", state: "canceled" }] }),
    ],
  });
  assert.deepEqual(decisions.map(({ kind, issues, related, recurrence, fix }) => ({ kind, issues, related, recurrence, fix })), [
    { kind: "comment", issues: ["HIRANO-1"], related: undefined, recurrence: undefined, fix: undefined },
    { kind: "new", issues: undefined, related: [], recurrence: 0, fix: true },
    { kind: "recurrence", issues: undefined, related: ["HIRANO-3"], recurrence: 1, fix: true },
    { kind: "new", issues: undefined, related: ["HIRANO-4"], recurrence: 0, fix: true },
  ]);
  assert.deepEqual(stops, []);
});

test("同じ fingerprint の Done が2件ある再発は起票するが修正に進まず、終了コード 1 で止める", () => {
  const { code, out } = runTriage({
    origin: "gate-20261216-1",
    findings: [finding({ matches: [{ id: "HIRANO-5", state: "done" }, { id: "HIRANO-6", state: "done" }] })],
  });
  assert.equal(code, 1);
  assert.match(out, /✖ api POST \/api\/v1\/consents;5xx;body\(missing\) は再発 2 回目。起票はするが、修正には進まない。/u);
  assert.match(out, /再発 2 回目として起票する。HIRANO-5、HIRANO-6 と関連付ける。修正に進まない/u);
  assert.match(out, /- 再発: 再発 2 回目（元: HIRANO-5、HIRANO-6）/u);
  assert.match(out, /HIRANO-542 にコメントし、人の判断を待つ/u);
});

test("新しく作るイシューが11件目に達したら、10件までの文案だけを出して止める。コメントだけの反例は数えない", () => {
  const findings = Array.from({ length: FILING_LIMIT + 2 }, (_, index) => finding({ fingerprint: `api GET /r${index};5xx;body(missing)` }));
  findings.splice(3, 0, finding({ fingerprint: "api GET /open;5xx;body(missing)", matches: [{ id: "HIRANO-7", state: "open" }] }));
  const { code, out } = runTriage({ origin: "起点なし main abc1234", findings });
  assert.equal(code, 1);
  assert.equal(out.match(/^## 起票の文案 /gmu).length, FILING_LIMIT);
  assert.equal(out.match(/起票しない（止める条件）/gu).length, 2);
  assert.match(out, /✖ 新しく作るイシューが 11 件目に達した。/u);
  assert.match(out, /HIRANO-7 に起点・seed・日時をコメントする/u);
  assert.match(out, /タイトル: \[FUZZ\] api GET \/r9;/u);
  assert.doesNotMatch(out, /タイトル: \[FUZZ\] api GET \/r10;/u);
});

test("10件ちょうどなら止めずに終了コード 0 で全件の文案を出す", () => {
  const findings = Array.from({ length: FILING_LIMIT }, (_, index) => finding({ fingerprint: `api GET /r${index};5xx;body(missing)` }));
  const { code, out } = runTriage({ origin: "gate-20261216-1", findings });
  assert.equal(code, 0);
  assert.equal(out.match(/^## 起票の文案 /gmu).length, FILING_LIMIT);
  assert.doesNotMatch(out, /## 止める条件/u);
});

test("検索していない反例、Duplicate のままの一致、表にないトークン、重なる fingerprint は終了コード 2 で断る", () => {
  const { code, err } = runTriage({
    origin: "gate-20261216-1",
    findings: [
      finding({ matches: undefined }),
      finding({ fingerprint: "api GET /x;crash;-", matches: [{ id: "HIRANO-8", state: "duplicate" }] }),
      finding({ fingerprint: "api GET /x;crash;-", seed: undefined }),
      finding({ fingerprint: "web GET /y;5xx;-" }),
    ],
  });
  assert.equal(code, 2);
  assert.match(err, /findings\[0\]\.matches: Linear を fingerprint で検索した結果/u);
  assert.match(err, /findings\[1\]\.fingerprint: fuzzing\.md の表にないトークン: crash/u);
  assert.match(err, /findings\[1\]\.matches\[0\]: Duplicate は重複先のイシューを読み/u);
  assert.match(err, /findings\[2\]\.seed: 必須の項目がない/u);
  assert.match(err, /findings\[2\]\.fingerprint: 同じ fingerprint が2つある/u);
  assert.match(err, /findings\[3\]\.fingerprint: fingerprint は「<api\|prop\|ui> <対象>;<トークン>;<入力形>」にする/u);
});

test("起票の文案は fuzzing.md のテンプレートと同じ見出し・項目・受け入れ条件を持つ", async () => {
  const fuzzing = await readFile(new URL("docs/harness/fuzzing.md", root), "utf8");
  const template = /```markdown\n(## 目的[\s\S]*?)```/u.exec(fuzzing)[1];
  const skeleton = (text) => text.split("\n").filter((line) => /^## |^- \[ \] |^- [^:]+: /u.test(line)).map((line) => line.replace(/^(- [^:]+:).*/u, "$1"));
  const body = issueBody(finding(), { origin: "gate-20261216-1", recurrence: 0, related: [] });
  assert.deepEqual(skeleton(body), skeleton(template));
  assert.match(body, /- 依存・親: HIRANO-542/u);
  assert.match(body, /- 失敗のトークン: `5xx`/u);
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
    "  fc.assert(property, { numRuns: 100 });",
    "});",
    "",
  ].join("\n"));
  await write("apps/api/tests/api-fuzz-known.json", JSON.stringify([{ fingerprint: "api GET /k;5xx;-", detail: "d", issue: "HIRANO-9" }]));
  await write("test-floor.json", JSON.stringify({ root: 10 }));
  await write("src/a.mjs", "export const add = (a, b) => a - b;\n");
  git("add", ".");
  git("commit", "-q", "-m", "base");
  git("checkout", "-q", "-b", "fix");
  return { directory, write, git };
}

test("修正の差分がテストを足して製品コードを直すだけなら、弱める差分なしと判定する", async (t) => {
  const { directory, write } = await repository(t);
  await write("src/a.mjs", "export const add = (a, b) => a + b;\n");
  await write("tests/a.test.mjs", [
    "test(\"a\", () => {",
    "  assert.equal(add(1, 2), 3);",
    "  fc.assert(property, { numRuns: 200 });",
    "});",
    "test(\"reproduction\", () => assert.equal(add(-1, 1), 0));",
    "",
  ].join("\n"));
  await write("apps/api/tests/api-fuzz-known.json", "[]");
  await write("test-floor.json", JSON.stringify({ root: 11 }));
  assert.deepEqual(checkWeakening({ cwd: directory, base: "main" }), []);
});

test("検査の削除・実行回数の削減・既知の失敗の追加・件数の下限の引き下げ・テストのファイルの削除を見つける", async (t) => {
  const { directory, write, git } = await repository(t);
  await write("tests/a.test.mjs", [
    "test(\"a (renamed)\", () => {",
    "  fc.assert(property, { numRuns: 10 });",
    "});",
    "",
  ].join("\n"));
  await write("apps/api/tests/api-fuzz-known.json", JSON.stringify([
    { fingerprint: "api GET /k;5xx;-", detail: "d", issue: "HIRANO-9" },
    { fingerprint: "api GET /new;5xx;-", detail: "d", issue: "HIRANO-10" },
  ]));
  await write("test-floor.json", JSON.stringify({ root: 9 }));
  git("commit", "-q", "-am", "weaken");
  const problems = checkWeakening({ cwd: directory, base: "main" });
  assert.deepEqual(problems, [
    "tests/a.test.mjs: 検査を削除・変更した（test(\"a\", () => {）。",
    "tests/a.test.mjs: 検査を削除・変更した（assert.equal(add(1, 2), 3);）。",
    "tests/a.test.mjs: 実行回数を減らした（fc.assert(property, { numRuns: 100 });）。",
    "apps/api/tests/api-fuzz-known.json: 既知の失敗を足した（api GET /new;5xx;-、d）。失敗を既知にせず直す。",
    "test-floor.json: root のテスト件数の下限を 10 から 9 に下げた。",
  ]);
  git("rm", "-q", "tests/a.test.mjs");
  const { code, err } = (() => {
    const lines = [];
    const exit = run(["weaken", "--base", "main"], { log: () => {}, error: (line) => lines.push(line), cwd: directory });
    return { code: exit, err: lines.join("\n") };
  })();
  assert.equal(code, 1);
  assert.match(err, /✖ tests\/a\.test\.mjs: テストのファイルを削除した。/u);
  assert.match(err, /既存のテストを弱める修正はマージしない/u);
});

test("スキルの依頼文の雛形は handoff-brief の検査を通り、修正の依頼は Draft のまま止める", async () => {
  const files = ["apps/api/src/transport/request-body.ts", "apps/api/tests/api-fuzz-known.json", "docs/harness/fuzzing.md"];
  for (const name of ["handoff-run.json", "handoff-fix.json"]) {
    const spec = JSON.parse(await readFile(new URL(name, skill), "utf8"));
    assert.deepEqual(validateBrief(spec, files), [], name);
    assert.equal(spec.undraft, false, name);
    const brief = renderBrief(spec);
    assert.match(brief, /fuzz-release/u, name);
    assert.match(brief, /してはいけないこと：Draft を外すこと、マージ/u, name);
  }
});

test("スキルの反例の例は検査を通り、A2 の悪例の fingerprint を新しい起票として扱う", async () => {
  const example = JSON.parse(await readFile(new URL("run.example.json", skill), "utf8"));
  const { code, out, err } = runTriage(example);
  assert.equal(code, 0, err);
  assert.match(out, /\| 1 \| `api readBoundedJson;uncaught;body\(missing\)` \| 新しく起票する \|/u);
  assert.match(out, /タイトル: \[FUZZ\] api readBoundedJson;uncaught;body\(missing\)\n親: HIRANO-542\n/u);
});
