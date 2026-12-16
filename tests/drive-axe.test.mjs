import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { axeInventory, axeRequested, axeStepSummary, axeTotalLine, axeViolations, createAxeChecker, formatImpactCounts, loadAxe, redactSelector, renderAxeInventory, renderAxeSection } from "../scripts/drive-axe.mjs";

const contrastCheck = { id: "color-contrast", data: { fgColor: "#ffffff", bgColor: "#c57548", contrastRatio: 3.49, expectedContrastRatio: "4.5:1", fontSize: "9.8pt (13px)", fontWeight: "bold", messageKey: null }, message: "insufficient" };

const rawViolation = (id, impact, nodeCount, nodeExtra = {}) => ({
  id,
  impact,
  help: `<${id}> の説明 | 縦棒入り`,
  helpUrl: `https://dequeuniversity.com/rules/axe/4.14/${id}`,
  tags: ["wcag2aa"],
  nodes: Array.from({ length: nodeCount }, (_, index) => ({
    target: [`#n${index}`],
    html: `<div data-token="secret-${index}">`,
    failureSummary: `Fix: Invalid ARIA attribute value: aria-label="secret-${index}"`,
    any: [],
    all: [{ id: "aria-valid-attr-value", data: [`secret-${index}`], message: `Invalid ARIA attribute value: secret-${index}` }],
    none: [],
    ...nodeExtra,
  })),
});

test("--axe は値を取らない旗で、付けなければオフ", () => {
  assert.equal(axeRequested(undefined), false);
  assert.equal(axeRequested(true), true);
  assert.throws(() => axeRequested("home-signed-in"), /--axe は値を取らない（「home-signed-in」を受け取った）/u);
});

test("違反は規則・影響・対象・check の ID だけ残し、要素の HTML・属性値・文言を証跡へ書かない", () => {
  const violations = axeViolations([rawViolation("aria-valid-attr-value", "critical", 1), rawViolation("region", null, 1)]);
  assert.deepEqual(violations[0], {
    id: "aria-valid-attr-value",
    impact: "critical",
    help: "<aria-valid-attr-value> の説明 | 縦棒入り",
    helpUrl: "https://dequeuniversity.com/rules/axe/4.14/aria-valid-attr-value",
    nodes: [{ target: ["#n0"], checks: ["aria-valid-attr-value"] }],
  });
  assert.equal(violations[1].impact, "unknown", "axe が影響を付けない規則も数えから落とさない");
  assert.doesNotMatch(JSON.stringify(violations), /secret/u);
});

test("コントラストの違反は、色と比だけを数値で残す", () => {
  const [violation] = axeViolations([rawViolation("color-contrast", "serious", 1, { any: [contrastCheck], all: [] })]);
  assert.deepEqual(violation.nodes[0], {
    target: ["#n0"],
    checks: ["color-contrast"],
    contrast: { fgColor: "#ffffff", bgColor: "#c57548", contrastRatio: 3.49, expectedContrastRatio: "4.5:1", fontSize: "9.8pt (13px)", fontWeight: "bold" },
  });
});

test("selector の属性値は type・role・name 以外を伏せる（入力値や URL を証跡へ写さない）", () => {
  assert.equal(redactSelector('input[value="a@example.com"]'), 'input[value="…"]');
  assert.equal(redactSelector('a[href$="/join?token=abc"]'), 'a[href$="…"]');
  assert.equal(redactSelector('button[type="button"]:nth-child(3)'), 'button[type="button"]:nth-child(3)');
  assert.equal(redactSelector('input[name="email"][placeholder="山田 \\"花子\\""]'), 'input[name="email"][placeholder="…"]');
  const [violation] = axeViolations([rawViolation("label", "critical", 1, { target: [['iframe[src="/x?token=t"]', 'input[value="v"]']] })]);
  assert.deepEqual(violation.nodes[0].target, [['iframe[src="…"]', 'input[value="…"]']]);
});

test("step の要約は影響ごとの規則数と、規則ごとの要素数を持つ", () => {
  const summary = axeStepSummary("03.axe.json", axeViolations([rawViolation("label", "critical", 1), rawViolation("color-contrast", "serious", 3), rawViolation("region", null, 1)]));
  assert.deepEqual(summary.counts, { critical: 1, serious: 1, moderate: 0, minor: 0, unknown: 1 });
  assert.deepEqual(summary.rules.map((rule) => [rule.id, rule.nodes]), [["label", 1], ["color-contrast", 3], ["region", 1]]);
  assert.equal(formatImpactCounts(summary.counts), "critical 1・serious 1・unknown 1");
  assert.equal(formatImpactCounts(axeStepSummary("01.axe.json", []).counts), "0");
});

function fakePage({ violations = [], appAxe = undefined, runError = null } = {}) {
  const window = { axe: appAxe };
  const page = { injections: 0, runs: 0 };
  page.navigate = () => { window.axe = undefined; };
  page.evaluate = async (expression, argument) => {
    if (typeof expression === "string") {
      page.injections += 1;
      window.axe = {
        version: "9.9.9",
        run: async () => {
          page.runs += 1;
          if (runError) throw runError;
          return { violations };
        },
      };
      return undefined;
    }
    globalThis.window = window;
    globalThis.document = {};
    try {
      return await expression(argument);
    } finally {
      delete globalThis.window;
      delete globalThis.document;
    }
  };
  return page;
}

async function tempDirectory(t) {
  const directory = await mkdtemp(path.join(tmpdir(), "drive-axe-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

const fakeAxe = Object.freeze({ version: "9.9.9", source: "/* axe */" });

test("有効なら axe-core を文書ごとに1回だけ注入し、step の結果を NN.axe.json に書く", async (t) => {
  const directory = await tempDirectory(t);
  const checker = createAxeChecker({ enabled: true, directory, axe: fakeAxe });
  assert.equal(checker.enabled, true);
  assert.equal(checker.version, "9.9.9");

  const page = fakePage({ violations: [rawViolation("color-contrast", "serious", 2)] });
  const first = await checker.check(page, "01");
  await checker.check(page, "02");
  page.navigate();
  await checker.check(page, "03");
  assert.equal(page.injections, 2, "同じ文書では入れ直さず、遷移した文書には入れ直す");
  assert.equal(page.runs, 3);

  assert.equal(first.file, "01.axe.json");
  assert.deepEqual(first.counts, { critical: 0, serious: 1, moderate: 0, minor: 0, unknown: 0 });
  assert.deepEqual((await readdir(directory)).sort(), ["01.axe.json", "02.axe.json", "03.axe.json"]);
  const written = JSON.parse(await readFile(path.join(directory, "01.axe.json"), "utf8"));
  assert.equal(written.axeVersion, "9.9.9");
  assert.deepEqual(written.violations.map((violation) => [violation.id, violation.nodes.length]), [["color-contrast", 2]]);
});

test("ページに別の版の window.axe があれば、検査に使わず入れ直す", async (t) => {
  const directory = await tempDirectory(t);
  const checker = createAxeChecker({ enabled: true, directory, axe: fakeAxe });
  const page = fakePage({ appAxe: { version: "1.0.0", run: async () => { throw new Error("アプリの axe を使った"); } } });
  const summary = await checker.check(page, "01");
  assert.equal(page.injections, 1);
  assert.equal(summary.error, undefined);
});

test("検査そのものが失敗しても step を失敗にせず、検査できなかったことを残す", async (t) => {
  const directory = await tempDirectory(t);
  const checker = createAxeChecker({ enabled: true, directory, axe: fakeAxe });
  const summary = await checker.check(fakePage({ runError: new Error("Execution context was destroyed\n    at x") }), "01");
  assert.equal(summary.error, "Execution context was destroyed");
  assert.deepEqual(summary.rules, []);
  const written = JSON.parse(await readFile(path.join(directory, "01.axe.json"), "utf8"));
  assert.deepEqual(written, { axeVersion: "9.9.9", error: "Execution context was destroyed" });
});

test("無効なら何も注入せず、ファイルも書かない", async (t) => {
  const directory = await tempDirectory(t);
  const checker = createAxeChecker({ enabled: false, directory });
  const page = fakePage();
  assert.equal(checker.enabled, false);
  assert.equal(await checker.check(page, "01"), null);
  assert.equal(page.injections + page.runs, 0);
  assert.deepEqual(await readdir(directory), []);
});

test("axe-core の注入元は、構文として評価できる自己完結のスクリプト", () => {
  const { version, source } = loadAxe();
  assert.match(version, /^4\.\d+\.\d+$/u);
  assert.doesNotThrow(() => new Function(source));
});

function stepWith(screen, violations) {
  return { name: screen, screen, axe: axeStepSummary("x.axe.json", axeViolations(violations)) };
}

test("summary の a11y の節は、規則ごとに影響・要素数・step を重い順に並べ、HTML のタグを逃がす", () => {
  const result = {
    axe: { version: "4.14.1" },
    steps: [
      stepWith("home", [rawViolation("region", "moderate", 2), rawViolation("color-contrast", "serious", 1)]),
      stepWith("mail", []),
      stepWith("mail", [rawViolation("color-contrast", "serious", 4)]),
      { name: "x", screen: "mail", axe: { ...axeStepSummary("04.axe.json", []), error: "Execution context was destroyed" } },
    ],
  };
  const lines = renderAxeSection(result);
  assert.ok(lines.includes("## a11y 違反（axe-core 4.14.1）"));
  assert.ok(lines.includes("- step 4 は検査できなかった: `Execution context was destroyed`"));
  assert.deepEqual(lines.slice(-2), [
    "| serious | `color-contrast` | 5 | 1、3 | &lt;color-contrast&gt; の説明 \\| 縦棒入り |",
    "| moderate | `region` | 2 | 1 | &lt;region&gt; の説明 \\| 縦棒入り |",
  ]);
  assert.equal(axeTotalLine(result), "a11y 違反（axe-core 4.14.1、検査 4 step、step ごとの規則の延べ数）: serious 2・moderate 1。検査できなかった step 1");
  assert.deepEqual(renderAxeSection({ axe: { version: "4.14.1" }, steps: [stepWith("home", [])] }).at(-1), "- 違反なし");
  assert.deepEqual(renderAxeSection({ axe: null, steps: [] }), []);
});

test("同じ規則の影響が step で違えば、重いほうを出す", () => {
  const steps = [stepWith("home", [rawViolation("color-contrast", "moderate", 1)]), stepWith("home", [rawViolation("color-contrast", "serious", 1)])];
  assert.equal(renderAxeSection({ axe: { version: "4.14.1" }, steps }).at(-1), "| serious | `color-contrast` | 2 | 1、2 | &lt;color-contrast&gt; の説明 \\| 縦棒入り |");
  assert.equal(axeInventory([{ scenario: "s", steps }])[0].impact, "serious");
});

test("違反の一覧は規則と画面の組にまとめ、撮り直しと axe なしの実行を除き、失敗したシナリオを示す", () => {
  const results = [
    { scenario: "b-scenario", status: "failed", retakeOf: null, axe: { version: "4.14.1" }, steps: [stepWith("home", [rawViolation("color-contrast", "serious", 2)]), stepWith("login", [rawViolation("label", "critical", 1)])] },
    { scenario: "a-scenario", status: "passed", retakeOf: null, axe: { version: "4.14.1" }, steps: [stepWith("home", [rawViolation("color-contrast", "serious", 1)])] },
    { scenario: "b-scenario", status: "failed", retakeOf: "x-b-scenario", axe: { version: "4.14.1" }, steps: [stepWith("home", [rawViolation("color-contrast", "serious", 9)])] },
    { scenario: "no-axe", status: "passed", retakeOf: null, axe: null, steps: [{ name: "x", screen: "home" }] },
  ];
  assert.deepEqual(axeInventory(results.slice(0, 2)).map((row) => [row.impact, row.id, row.screen, row.nodes, row.scenarios.join(",")]), [
    ["critical", "label", "login", 1, "b-scenario"],
    ["serious", "color-contrast", "home", 3, "a-scenario,b-scenario"],
  ]);
  const lines = renderAxeInventory(results).split("\n");
  assert.equal(lines[0], "# a11y 違反の一覧（axe-core 4.14.1）");
  assert.ok(lines.includes("- 対象: シナリオ 2 本（失敗して途中まで 1 本: b-scenario）、検査 3 step"));
  assert.ok(lines.includes("- 違反（step ごとの規則の延べ数）: critical 1・serious 2"));
  assert.ok(lines.includes("| serious | `color-contrast` | home | 3 | a-scenario、b-scenario | &lt;color-contrast&gt; の説明 \\| 縦棒入り |"));
  assert.match(renderAxeInventory([results[3]]), /axe の結果がない/u);
});
