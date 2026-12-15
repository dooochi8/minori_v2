import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  baselinePath,
  check,
  earliestPhase,
  indexPath,
  phase0EvidencePath,
  run,
  scenarioDirectory,
  selectTargets,
  testIdsInScenario,
  testIdsInTestNames,
} from "../scripts/req-trace.mjs";

const script = fileURLToPath(new URL("../scripts/req-trace.mjs", import.meta.url));

function requirement(id, testId, { priority = "Must", phase = "P1" } = {}) {
  return { id, priority, phase, title: id, acceptance: id, test_id: testId, source: "01-product-requirements.md" };
}

const REQUIREMENTS = [
  requirement("REQ-A-01", "T-A-01"),
  requirement("REQ-B-01", "T-B-01", { phase: "P0→P1" }),
  requirement("REQ-C-01", "T-C-01"),
];

async function withRepository({ requirements = REQUIREMENTS, phase0 = ["T-B-01"], baseline, files = {}, ignored = {} }, body) {
  const root = await mkdtemp(path.join(tmpdir(), "req-trace-"));
  const write = async (file, content) => {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), content);
  };
  try {
    assert.equal(spawnSync("git", ["init", "-q"], { cwd: root }).status, 0);
    await write(indexPath, JSON.stringify(requirements));
    await write(phase0EvidencePath, JSON.stringify({ records: phase0.map((testId) => ({ testId })) }));
    await write(baselinePath, JSON.stringify({ untraced: baseline }));
    await write(".gitignore", Object.keys(ignored).join("\n"));
    for (const [file, content] of Object.entries({ ...files, ...ignored })) await write(file, content);
    return await body({ root, write, readBaseline: async () => JSON.parse(await readFile(path.join(root, baselinePath), "utf8")) });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

function silently(body) {
  const write = process.stdout.write;
  const output = [];
  process.stdout.write = (chunk) => output.push(String(chunk));
  try {
    return { result: body(), output: output.join("") };
  } finally {
    process.stdout.write = write;
  }
}

test("リポジトリの未対応 T-ID は req-trace-baseline.json と一致する", () => {
  const { targets, untraced, problems } = check();
  assert.ok(targets.some(({ testId }) => testId === "T-EXPORT-01"), "P1 の Must（T-EXPORT-01）が対象に入っていない");
  assert.ok(!targets.some(({ testId }) => testId === "T-AUTH-01"), "Phase 0 の証跡対象（T-AUTH-01）を重ねて数えている");
  assert.ok(!untraced.some(({ testId }) => testId === "T-EXPORT-01"), "テスト名に T-EXPORT-01 があるのに未対応になっている");
  assert.deepEqual(problems, []);
});

test("phase 列は一番早い Phase の番号で読み、全Phase は Phase 0 とする", () => {
  assert.equal(earliestPhase("P1"), 1);
  assert.equal(earliestPhase("P0→P1"), 0);
  assert.equal(earliestPhase("P0最小→P1"), 0);
  assert.equal(earliestPhase("P1外部ベータ前"), 1);
  assert.equal(earliestPhase("P1→有料前"), 1);
  assert.equal(earliestPhase("P2／P3"), 2);
  assert.equal(earliestPhase("全Phase"), 0);
  assert.throws(() => earliestPhase("有料前"), /Phase の番号を読めない/u);
});

test("対象は Must で現在の Phase までに入り、Phase 0 の証跡対象ではない T-ID だけ", () => {
  const targets = selectTargets([
    requirement("REQ-A-01", "T-A-01"),
    requirement("REQ-B-01", "T-B-01", { phase: "P0" }),
    requirement("REQ-C-01", "T-C-01", { priority: "Should" }),
    requirement("REQ-D-01", "T-D-01", { priority: "Could", phase: "P1以降" }),
    requirement("REQ-E-01", "T-E-01", { phase: "P2／P3" }),
    requirement("REQ-F-01", "T-F-01", { phase: "P1外部ベータ前" }),
  ], new Set(["T-B-01"]));
  assert.deepEqual(targets, [
    { requirementId: "REQ-A-01", testId: "T-A-01" },
    { requirementId: "REQ-F-01", testId: "T-F-01" },
  ]);
});

test("テストは test・it・describe・subtest の名前にある T-ID だけを数え、本文の文字列は数えない", () => {
  const source = [
    `test("T-A-01: 名前の先頭", () => {});`,
    `t.test('T-B-01 と T-C-01 を両方確かめる', () => {});`,
    "describe(`T-D-01: 入れ子`, () => { it(\"T-E-01 の場合\", () => {}); });",
    `test("ID のない名前", () => { records.find((record) => record.testId === "T-F-01"); });`,
    `const fixture = { testId: "T-G-01" };`,
    `latest("T-H-01");`,
  ].join("\n");
  assert.deepEqual(testIdsInTestNames(source), ["T-A-01", "T-B-01", "T-C-01", "T-D-01", "T-E-01"]);
});

test("シナリオは export const testIds の配列だけを数える", () => {
  assert.deepEqual(testIdsInScenario(`export const feature = "auth";\nexport const testIds = ["T-A-01", "T-B-01"];\n`), ["T-A-01", "T-B-01"]);
  assert.deepEqual(testIdsInScenario(`export const feature = "auth";\nconst note = "T-A-01";\n`), []);
});

test("baseline と同じ未対応なら成功し、未対応の一覧を出す", async () => {
  await withRepository({ baseline: ["T-A-01", "T-C-01"] }, ({ root }) => {
    const { result, output } = silently(() => run([], root));
    assert.equal(result, 0);
    assert.match(output, /対象 2 件.*未対応 2 件/u);
    assert.match(output, /T-A-01（REQ-A-01）/u);
    assert.match(output, /T-C-01（REQ-C-01）/u);
  });
});

test("新しい要件の T-ID を参照するテストがないと、baseline にない未対応として失敗する", async () => {
  const requirements = [...REQUIREMENTS, requirement("REQ-N-01", "T-N-01")];
  await withRepository({ requirements, baseline: ["T-A-01", "T-C-01"] }, ({ root }) => {
    assert.deepEqual(check(root).problems, [
      `T-N-01（REQ-N-01）を参照するテスト名・シナリオがない。テスト名に「T-N-01」を入れるか、シナリオに export const testIds を書く。${baselinePath} には足さない。`,
    ]);
    assert.equal(silently(() => run([], root)).result, 1);
  });
});

test("T-ID を付けたテストで未対応が1件減ると、--prune を求め、--prune で baseline を縮める", async () => {
  await withRepository({ baseline: ["T-A-01", "T-C-01"] }, async ({ root, write, readBaseline }) => {
    await write("apps/api/tests/a.test.mjs", `test("T-A-01: A を確かめる", () => {});\n`);
    const before = check(root);
    assert.deepEqual(before.untraced.map(({ testId }) => testId), ["T-C-01"]);
    assert.deepEqual(before.problems, [`T-A-01 はテストから参照されるようになった。node scripts/req-trace.mjs --prune で ${baselinePath} から外す。`]);
    assert.equal(silently(() => run(["--prune"], root)).result, 0);
    assert.deepEqual(await readBaseline(), { untraced: ["T-C-01"] });
    assert.deepEqual(check(root).problems, []);
  });
});

test("--prune は新しい未対応があるとき baseline を書き換えずに失敗する", async () => {
  const requirements = [...REQUIREMENTS, requirement("REQ-N-01", "T-N-01")];
  await withRepository({ requirements, baseline: ["T-A-01", "T-C-01"] }, async ({ root, readBaseline }) => {
    const { result, output } = silently(() => run(["--prune"], root));
    assert.equal(result, 1);
    assert.match(output, /T-N-01 が新しく未対応になった/u);
    assert.deepEqual(await readBaseline(), { untraced: ["T-A-01", "T-C-01"] });
  });
});

test("tests・apps/*/tests・packages/*/tests・シナリオを数え、ほかの場所と git が無視するファイルは数えない", async () => {
  const requirements = ["A", "C", "D", "E", "F", "G"].map((key) => requirement(`REQ-${key}-01`, `T-${key}-01`));
  await withRepository({
    requirements,
    phase0: [],
    baseline: ["T-F-01", "T-G-01"],
    files: {
      "tests/a.test.mjs": `test("T-A-01: root", () => {});\n`,
      "apps/client/tests/c.test.ts": `test("T-C-01: client", () => {});\n`,
      "packages/db/tests/d.test.mjs": `test("T-D-01: db", () => {});\n`,
      [`${scenarioDirectory}/e.mjs`]: `export const testIds = ["T-E-01"];\n`,
      "apps/api/src/f.test.mjs": `test("T-F-01: tests の外", () => {});\n`,
      "tests/helpers/g.mjs": `test("T-G-01: テストファイルではない", () => {});\n`,
    },
    ignored: { "tests/ignored.test.mjs": `test("T-G-01: 無視される", () => {});\n` },
  }, ({ root }) => {
    const { untraced, problems } = check(root);
    assert.deepEqual(untraced.map(({ testId }) => testId), ["T-F-01", "T-G-01"]);
    assert.deepEqual(problems, []);
  });
});

test("知らない引数は使い方を示して止まる", () => {
  const result = spawnSync(process.execPath, [script, "--write"], { encoding: "utf8" });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /使い方: node scripts\/req-trace\.mjs \[--prune\]/u);
});
