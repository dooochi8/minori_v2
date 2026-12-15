import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  baselinePath,
  check,
  earliestPhase,
  indexPath,
  parseBaseline,
  parseRequirements,
  phase0EvidencePath,
  run,
  scenarioDirectory,
  selectTargets,
  testIdsInScenario,
  testIdsInTestNames,
} from "../scripts/req-trace.mjs";

const script = fileURLToPath(new URL("../scripts/req-trace.mjs", import.meta.url));
const id = (key) => ["T", key, "01"].join("-");

function requirement(key, { priority = "Must", phase = "P1" } = {}) {
  return { id: `REQ-${key}-01`, priority, phase, title: key, acceptance: key, test_id: id(key), source: "01-product-requirements.md" };
}

const REQUIREMENTS = [requirement("A"), requirement("B", { phase: "P0→P1" }), requirement("C")];

async function withRepository({ requirements = REQUIREMENTS, phase0 = [id("B")], baseline, files = {}, ignored = {} }, body) {
  const root = await mkdtemp(path.join(tmpdir(), "req-trace-"));
  const write = async (file, content) => {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), content);
  };
  try {
    assert.equal(spawnSync("git", ["init", "-q"], { cwd: root }).status, 0);
    await write(indexPath, JSON.stringify(requirements));
    await write(phase0EvidencePath, JSON.stringify({ records: phase0.map((testId) => ({ testId })) }));
    await write(baselinePath, `${JSON.stringify({ untraced: baseline }, null, 2)}\n`);
    await write(".gitignore", Object.keys(ignored).join("\n"));
    for (const [file, content] of Object.entries({ ...files, ...ignored })) await write(file, content);
    return await body({ root, write, readBaseline: async () => JSON.parse(await readFile(path.join(root, baselinePath), "utf8")) });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

function runIn(root, argv) {
  const out = [];
  const err = [];
  const status = run(argv, { root, log: (line) => out.push(line), error: (line) => err.push(line) });
  return { status, out: out.join("\n"), err: err.join("\n") };
}

test("リポジトリの未対応 T-ID は req-trace-baseline.json と一致し、index にない T-ID をテスト名に書いていない", () => {
  assert.deepEqual(check().problems, []);
});

test("phase 列は一番早い Phase の番号で読み、全Phase は Phase 0 とする", () => {
  assert.equal(earliestPhase("P1"), 1);
  assert.equal(earliestPhase("P0→P1"), 0);
  assert.equal(earliestPhase("P0最小→P1"), 0);
  assert.equal(earliestPhase("P1外部ベータ前"), 1);
  assert.equal(earliestPhase("P1→有料前"), 1);
  assert.equal(earliestPhase("P2／P3"), 2);
  assert.equal(earliestPhase("P10"), 10);
  assert.equal(earliestPhase("全Phase"), 0);
  assert.throws(() => earliestPhase("有料前"), /Phase の番号を読めない/u);
});

test("対象は Must で現在の Phase までに入り、Phase 0 の証跡対象ではない T-ID だけ", () => {
  const targets = selectTargets([
    requirement("A"),
    requirement("B", { phase: "P0" }),
    requirement("C", { priority: "Should" }),
    requirement("D", { priority: "Could", phase: "P1以降" }),
    requirement("E", { phase: "P2／P3" }),
    requirement("F", { phase: "P1外部ベータ前" }),
  ], new Set([id("B")]));
  assert.deepEqual(targets, [
    { requirementId: "REQ-A-01", testId: id("A") },
    { requirementId: "REQ-F-01", testId: id("F") },
  ]);
});

test("要件の index は priority・phase・test_id の形と test_id の重なりを入口で確かめる", () => {
  assert.equal(parseRequirements(REQUIREMENTS), REQUIREMENTS);
  assert.throws(() => parseRequirements({}), /要件の配列にする/u);
  assert.throws(() => parseRequirements([{ ...requirement("A"), priority: "MUST" }]), /REQ-A-01 の priority「MUST」は Must・Should・Could/u);
  assert.throws(() => parseRequirements([{ ...requirement("A"), phase: undefined }]), /REQ-A-01 に phase がない/u);
  assert.throws(() => parseRequirements([requirement("A", { phase: "有料前" })]), /Phase の番号を読めない/u);
  assert.throws(() => parseRequirements([{ ...requirement("A"), test_id: "T-A-001" }]), /test_id「T-A-001」は T-英大文字-2桁/u);
  assert.throws(() => parseRequirements([requirement("A"), { ...requirement("C"), test_id: id("A") }]), /REQ-C-01 の test_id .* がほかの要件と重なる/u);
});

test("baseline は重なりのない文字列の配列だけを受け取る", () => {
  assert.deepEqual(parseBaseline({ untraced: [id("A")] }), [id("A")]);
  for (const broken of [{}, { untraced: "x" }, { untraced: [1] }, { untraced: [id("A"), id("A")] }]) {
    assert.throws(() => parseBaseline(broken), /重なりのない T-ID の文字列/u);
  }
});

test("テストは test・it・describe・suite・t.test の名前にある T-ID だけを数え、本文の文字列や正規表現の .test は数えない", () => {
  const source = [
    `test("${id("A")}: 名前の先頭", () => {});`,
    `t.test('${id("B")} と ${id("C")} を両方確かめる', () => {});`,
    `describe(\`${id("D")}: 入れ子\`, () => { it("${id("E")} の場合", () => {}); });`,
    `suite(\n  "${id("F")}: 改行のあとの名前", () => {});`,
    `test("引用符 \\" のあとの ${id("G")}", () => {});`,
    `test("ID のない名前", () => { records.find((record) => record.testId === "${id("H")}"); });`,
    `assert.ok(/x/u.test("${id("I")}"));`,
    `const fixture = { testId: "${id("J")}" };`,
    `latest("${id("K")}");`,
    `runner.describe("${id("L")}", () => {});`,
  ].join("\n");
  assert.deepEqual(testIdsInTestNames(source), ["A", "B", "C", "D", "E", "F", "G"].map(id));
});

test("シナリオは export const testIds の配列だけを数え、読めない testIds は止める", () => {
  assert.deepEqual(testIdsInScenario(`export const feature = "auth";\nexport const testIds = ["${id("A")}", "${id("B")}"];\n`), [id("A"), id("B")]);
  assert.deepEqual(testIdsInScenario(`export const testIds = [\n  "${id("A")}",\n];\n`), [id("A")]);
  assert.deepEqual(testIdsInScenario(`export const feature = "auth";\nconst note = "${id("A")}";\n`), []);
  assert.throws(() => testIdsInScenario(`export const testIds = Object.freeze(["${id("A")}"]);\n`, "x.mjs"), /x\.mjs の testIds を読めない/u);
});

test("baseline と同じ未対応なら成功し、未対応の一覧を出す", async () => {
  await withRepository({ baseline: [id("A"), id("C")] }, ({ root }) => {
    const { status, out } = runIn(root, []);
    assert.equal(status, 0);
    assert.match(out, /対象 2 件.*未対応 2 件/u);
    assert.match(out, new RegExp(`${id("A")}（REQ-A-01）`, "u"));
    assert.match(out, new RegExp(`${id("C")}（REQ-C-01）`, "u"));
  });
});

test("新しい要件の T-ID を参照するテストがないと、baseline にない未対応として失敗する", async () => {
  await withRepository({ requirements: [...REQUIREMENTS, requirement("N")], baseline: [id("A"), id("C")] }, ({ root }) => {
    assert.deepEqual(check(root).problems, [
      `${id("N")}（REQ-N-01）を参照するテスト名・シナリオがない。テスト名に「${id("N")}」を入れるか、シナリオに export const testIds を書く。${baselinePath} には足さない。`,
    ]);
    assert.equal(runIn(root, []).status, 1);
  });
});

test("T-ID を付けたテストで未対応が1件減ると、--prune を求め、--prune で baseline を縮める", async () => {
  await withRepository({ baseline: [id("A"), id("C")] }, async ({ root, write, readBaseline }) => {
    await write("apps/api/tests/a.test.mjs", `test("${id("A")}: A を確かめる", () => {});\n`);
    const before = check(root);
    assert.deepEqual(before.untraced.map(({ testId }) => testId), [id("C")]);
    assert.deepEqual(before.problems, [`${id("A")} はテストから参照されるようになった。node scripts/req-trace.mjs --prune で ${baselinePath} から外す。`]);
    assert.match(runIn(root, ["--prune"]).out, /未対応 1 件に縮めた/u);
    assert.deepEqual(await readBaseline(), { untraced: [id("C")] });
    assert.deepEqual(check(root).problems, []);
    assert.match(runIn(root, ["--prune"]).out, /変更なし/u);
  });
});

test("要件が対象から外れたときは、参照されたとは言わずに --prune を求める", async () => {
  await withRepository({ requirements: [REQUIREMENTS[0], REQUIREMENTS[1], requirement("C", { priority: "Should" })], baseline: [id("A"), id("C")] }, ({ root }) => {
    assert.deepEqual(check(root).problems, [`${id("C")} は対象（Must、P1 まで、Phase 0 の証跡対象を除く）から外れた。node scripts/req-trace.mjs --prune で ${baselinePath} から外す。`]);
  });
});

test("index にない T-ID をテスト名に書くと、打ち間違いとして失敗する", async () => {
  await withRepository({ baseline: [id("A"), id("C")], files: { "tests/z.test.mjs": `test("${id("Z")}: 打ち間違い", () => {});\n` } }, ({ root }) => {
    assert.deepEqual(check(root).problems, [`${id("Z")} は ${indexPath} にない（tests/z.test.mjs）。打ち間違いでないか確かめる。`]);
  });
});

test("--prune は新しい未対応があるとき baseline を書き換えずに失敗する", async () => {
  await withRepository({ requirements: [...REQUIREMENTS, requirement("N")], baseline: [id("A"), id("C")] }, async ({ root, readBaseline }) => {
    const { status, err } = runIn(root, ["--prune"]);
    assert.equal(status, 1);
    assert.match(err, new RegExp(`${id("N")} が新しく未対応になった`, "u"));
    assert.deepEqual(await readBaseline(), { untraced: [id("A"), id("C")] });
  });
});

test("tests・apps/*/tests・packages/*/tests・シナリオを数え、ほかの場所・git が無視するファイル・消したファイルは数えない", async () => {
  const requirements = ["A", "C", "D", "E", "F", "G"].map((key) => requirement(key));
  await withRepository({
    requirements,
    phase0: [],
    baseline: [id("F"), id("G")],
    files: {
      "tests/a.test.mjs": `test("${id("A")}: root", () => {});\n`,
      "apps/client/tests/c.test.ts": `test("${id("C")}: client", () => {});\n`,
      "packages/db/tests/d.test.mjs": `test("${id("D")}: db", () => {});\n`,
      [`${scenarioDirectory}/e.mjs`]: `export const testIds = ["${id("E")}"];\n`,
      "apps/api/src/f.test.mjs": `test("${id("F")}: tests の外", () => {});\n`,
      "tests/helpers/g.mjs": `test("${id("G")}: テストファイルではない", () => {});\n`,
      "tests/removed.test.mjs": `test("${id("G")}: 消したファイル", () => {});\n`,
    },
    ignored: { "tests/ignored.test.mjs": `test("${id("G")}: 無視される", () => {});\n` },
  }, async ({ root }) => {
    assert.equal(spawnSync("git", ["add", "tests/removed.test.mjs"], { cwd: root }).status, 0);
    await unlink(path.join(root, "tests/removed.test.mjs"));
    const { untraced, problems } = check(root);
    assert.deepEqual(untraced.map(({ testId }) => testId), [id("F"), id("G")]);
    assert.deepEqual(problems, []);
  });
});

test("知らない引数は使い方を示して終了コード 2 で止まる", () => {
  const result = spawnSync(process.execPath, [script, "--write"], { encoding: "utf8" });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /使い方: node scripts\/req-trace\.mjs \[--prune\]（受け取った引数: --write）/u);
});
