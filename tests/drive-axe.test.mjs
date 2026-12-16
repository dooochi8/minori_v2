import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { AXE_RUN_OPTIONS, axeInventory, axeRequested, axeStepSummary, axeViolations, createAxeChecker, formatImpactCounts, loadAxe, renderAxeInventory, renderAxeSection } from "../scripts/drive-axe.mjs";

const rawViolation = (id, impact, nodeCount) => ({
  id,
  impact,
  help: `${id} の説明 | 縦棒入り`,
  helpUrl: `https://dequeuniversity.com/rules/axe/4.14/${id}`,
  tags: ["wcag2aa"],
  nodes: Array.from({ length: nodeCount }, (_, index) => ({ target: [`#n${index}`], html: `<div token="secret-${index}">`, failureSummary: "Fix any of the following" })),
});

test("--axe は値を取らない旗で、付けなければオフ", () => {
  assert.equal(axeRequested(undefined), false);
  assert.equal(axeRequested(true), true);
  assert.throws(() => axeRequested("home-signed-in"), /--axe は値を取らない（「home-signed-in」を受け取った）/u);
});

test("違反は規則・影響・対象・理由だけ残し、要素の HTML は証跡へ書かない", () => {
  const violations = axeViolations([rawViolation("color-contrast", "serious", 2), rawViolation("region", null, 1)]);
  assert.deepEqual(violations[0], {
    id: "color-contrast",
    impact: "serious",
    help: "color-contrast の説明 | 縦棒入り",
    helpUrl: "https://dequeuniversity.com/rules/axe/4.14/color-contrast",
    nodes: [{ target: ["#n0"], failureSummary: "Fix any of the following" }, { target: ["#n1"], failureSummary: "Fix any of the following" }],
  });
  assert.equal(violations[1].impact, "unknown", "axe が影響を付けない規則も数えから落とさない");
  assert.doesNotMatch(JSON.stringify(violations), /secret/u);
});

test("step の要約は影響ごとの規則数と、規則ごとの要素数を持つ", () => {
  const summary = axeStepSummary("03.axe.json", axeViolations([rawViolation("label", "critical", 1), rawViolation("color-contrast", "serious", 3), rawViolation("region", null, 1)]));
  assert.deepEqual(summary.counts, { critical: 1, serious: 1, moderate: 0, minor: 0, unknown: 1 });
  assert.deepEqual(summary.rules.map((rule) => [rule.id, rule.nodes]), [["label", 1], ["color-contrast", 3], ["region", 1]]);
  assert.equal(summary.file, "03.axe.json");
  assert.equal(formatImpactCounts(summary.counts), "critical 1・serious 1・unknown 1");
  assert.equal(formatImpactCounts(axeStepSummary("01.axe.json", []).counts), "0");
});

function fakePage({ axeLoaded = false, violations = [] } = {}) {
  const calls = [];
  let loaded = axeLoaded;
  return {
    calls,
    navigate() {
      loaded = false;
    },
    async evaluate(expression, argument) {
      if (typeof expression === "string") {
        calls.push("inject");
        loaded = true;
        return undefined;
      }
      if (argument === undefined) {
        calls.push("probe");
        return loaded;
      }
      assert.ok(loaded, "axe を注入する前に axe.run を呼ばない");
      assert.deepEqual(argument, AXE_RUN_OPTIONS);
      calls.push("run");
      return violations;
    },
  };
}

test("有効なら axe-core を文書ごとに1回だけ注入し、step の結果を NN.axe.json に書く", async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), "drive-axe-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const checker = createAxeChecker({ enabled: true, directory });
  const { version } = loadAxe();
  assert.equal(checker.version, version);

  const page = fakePage({ violations: [rawViolation("color-contrast", "serious", 2)] });
  const first = await checker.check(page, "01");
  const second = await checker.check(page, "02");
  page.navigate();
  await checker.check(page, "03");
  assert.deepEqual(page.calls, ["probe", "inject", "run", "probe", "run", "probe", "inject", "run"]);

  assert.equal(first.file, "01.axe.json");
  assert.deepEqual(second.counts, { critical: 0, serious: 1, moderate: 0, minor: 0, unknown: 0 });
  assert.deepEqual((await readdir(directory)).sort(), ["01.axe.json", "02.axe.json", "03.axe.json"]);
  const written = JSON.parse(await readFile(path.join(directory, "01.axe.json"), "utf8"));
  assert.equal(written.axeVersion, version);
  assert.deepEqual(written.violations.map((violation) => [violation.id, violation.nodes.length]), [["color-contrast", 2]]);
});

test("無効なら何も注入せず、ファイルも書かない", async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), "drive-axe-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const checker = createAxeChecker({ enabled: false, directory });
  const page = fakePage();
  assert.equal(checker.version, null);
  assert.equal(await checker.check(page, "01"), null);
  assert.deepEqual(page.calls, []);
  assert.deepEqual(await readdir(directory), []);
});

test("axe-core の注入元は、ブラウザで評価できる自己完結のスクリプト", () => {
  const { version, source } = loadAxe();
  assert.match(version, /^4\.\d+\.\d+$/u);
  assert.match(source, /axe\.version|axeFunction/u);
  assert.ok(source.length > 100_000);
});

function stepWith(screen, violations) {
  return { name: screen, screen, axe: axeStepSummary("x.axe.json", axeViolations(violations)) };
}

test("summary の a11y の節は、規則ごとに影響・要素数・step を重い順に並べる", () => {
  const result = {
    axe: { version: "4.14.1" },
    steps: [
      stepWith("home", [rawViolation("region", "moderate", 2), rawViolation("color-contrast", "serious", 1)]),
      stepWith("mail", []),
      stepWith("mail", [rawViolation("color-contrast", "serious", 4)]),
    ],
  };
  const lines = renderAxeSection(result);
  assert.ok(lines.includes("## a11y 違反（axe-core 4.14.1）"));
  assert.deepEqual(lines.slice(-2), [
    "| serious | `color-contrast` | 5 | 1、3 | color-contrast の説明 \\| 縦棒入り |",
    "| moderate | `region` | 2 | 1 | region の説明 \\| 縦棒入り |",
  ]);
  assert.deepEqual(renderAxeSection({ axe: { version: "4.14.1" }, steps: [stepWith("home", [])] }).at(-1), "- 違反なし");
  assert.deepEqual(renderAxeSection({ axe: null, steps: [] }), []);
});

test("違反の一覧は規則と画面の組にまとめ、出たシナリオを並べる", () => {
  const results = [
    { scenario: "b-scenario", axe: { version: "4.14.1" }, steps: [stepWith("home", [rawViolation("color-contrast", "serious", 2)]), stepWith("login", [rawViolation("label", "critical", 1)])] },
    { scenario: "a-scenario", axe: { version: "4.14.1" }, steps: [stepWith("home", [rawViolation("color-contrast", "serious", 1)])] },
    { scenario: "no-axe", axe: null, steps: [{ name: "x", screen: "home", axe: null }] },
  ];
  assert.deepEqual(axeInventory(results.slice(0, 2)).map((row) => [row.impact, row.id, row.screen, row.nodes, row.scenarios.join(",")]), [
    ["critical", "label", "login", 1, "b-scenario"],
    ["serious", "color-contrast", "home", 3, "a-scenario,b-scenario"],
  ]);
  const lines = renderAxeInventory(results).split("\n");
  assert.equal(lines[0], "# a11y 違反の一覧（axe-core 4.14.1）");
  assert.ok(lines.includes("- 対象: シナリオ 2 本、step 3 枚"), "axe なしで回したシナリオは数えない");
  assert.ok(lines.includes("- 違反（step ごとの規則の延べ数）: critical 1・serious 2"));
  assert.ok(lines.includes("| serious | `color-contrast` | home | 3 | a-scenario、b-scenario | color-contrast の説明 \\| 縦棒入り |"));
  assert.match(renderAxeInventory([results[2]]), /axe の結果がない/u);
});
