import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { RELEASE_MATRIX, RELEASE_MATRIX_SCENARIO, matrixContextOptions, parseMatrixRow, parseMatrixRows, renderMatrixReport, runReleaseMatrix } from "../scripts/release-matrix.mjs";
import { resolveScreen } from "../scripts/drive-devices.mjs";
import { listScenarioNames } from "../scripts/verify-app.mjs";

const DEVICES = Object.freeze({
  "iPhone 16": { userAgent: "iPhone UA", viewport: { width: 393, height: 659 }, screen: { width: 393, height: 852 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, defaultBrowserType: "webkit" },
  "iPad Pro 11": { userAgent: "iPad UA", viewport: { width: 834, height: 1194 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, defaultBrowserType: "webkit" },
  "Pixel 7": { userAgent: "Pixel UA", viewport: { width: 412, height: 839 }, screen: { width: 412, height: 915 }, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true, defaultBrowserType: "chromium" },
});

test("リリースマトリクスは iPhone・iPad の WebKit と Android の Chromium を1行ずつ持ち、id は重ならない", () => {
  assert.deepEqual(RELEASE_MATRIX.map((row) => [row.id, row.browser]), [["webkit-iphone", "webkit"], ["webkit-ipad", "webkit"], ["chromium-android", "chromium"]]);
  assert.equal(new Set(RELEASE_MATRIX.map((row) => row.id)).size, RELEASE_MATRIX.length);
});

test("matrix が回すシナリオはシナリオ一覧にあり、suite の対象になる", async () => {
  assert.ok((await listScenarioNames()).includes(RELEASE_MATRIX_SCENARIO));
});

test("模擬の設定は端末の既定のブラウザ以外をそのまま写し、既定のエンジンと違う行を拒む", () => {
  for (const row of RELEASE_MATRIX) {
    const descriptor = DEVICES[row.device];
    assert.deepEqual(matrixContextOptions(row, DEVICES), Object.fromEntries(Object.entries(descriptor).filter(([key]) => key !== "defaultBrowserType")), row.id);
  }
  assert.throws(() => matrixContextOptions({ ...RELEASE_MATRIX[0], browser: "chromium" }, DEVICES), /iPhone 16.*webkit/u);
});

test("模擬の設定は screen のない端末で screen を足さず、知らない端末とブラウザを拒む", () => {
  assert.equal("screen" in matrixContextOptions(parseMatrixRow("webkit-ipad"), DEVICES), false);
  assert.deepEqual(matrixContextOptions(parseMatrixRow("webkit-iphone"), DEVICES).screen, { width: 393, height: 852 });
  assert.throws(() => matrixContextOptions({ ...RELEASE_MATRIX[0], device: "Nokia 3310" }, DEVICES), /Nokia 3310/u);
  assert.throws(() => matrixContextOptions({ ...RELEASE_MATRIX[0], browser: "firefox" }, { "iPhone 16": { ...DEVICES["iPhone 16"], defaultBrowserType: "firefox" } }), /firefox/u);
});

test("行の指定は id だけを受け、--rows は省略で全行・カンマ区切りで指定順", () => {
  assert.equal(parseMatrixRow(undefined), null);
  assert.equal(parseMatrixRow("webkit-ipad").device, "iPad Pro 11");
  assert.throws(() => parseMatrixRow("firefox-desktop"), /webkit-iphone・webkit-ipad・chromium-android/u);
  assert.deepEqual(parseMatrixRows(undefined).map((row) => row.id), RELEASE_MATRIX.map((row) => row.id));
  assert.deepEqual(parseMatrixRows(true).map((row) => row.id), RELEASE_MATRIX.map((row) => row.id));
  assert.deepEqual(parseMatrixRows("chromium-android, webkit-iphone").map((row) => row.id), ["chromium-android", "webkit-iphone"]);
  assert.throws(() => parseMatrixRows(","), /カンマ/u);
  assert.throws(() => parseMatrixRows("webkit-iphone,nope"), /nope/u);
  assert.throws(() => parseMatrixRows("webkit-iphone,chromium-android,webkit-iphone"), /同じ行を重ねない: webkit-iphone/u);
});

test("画面の決め方は --matrix・--device・--viewport のどれか1つで、--matrix だけがブラウザを WebKit にし、端末一覧はそのときだけ読む", () => {
  const unreachable = () => {
    throw new Error("端末一覧を読まないはず");
  };
  for (const options of [{ matrix: "webkit-iphone", device: "iphone-6.9" }, { matrix: "webkit-iphone", viewport: "320x640" }, { device: "iphone-6.9", viewport: "320x640" }]) {
    assert.throws(() => resolveScreen(options, unreachable), /--device・--matrix・--viewport/u, JSON.stringify(options));
  }
  assert.throws(() => resolveScreen({ matrix: "nope" }, unreachable), /--matrix は/u);
  const iphone = resolveScreen({ matrix: "webkit-iphone" }, () => DEVICES);
  assert.equal(iphone.browserName, "webkit");
  assert.equal(iphone.matrix, "webkit-iphone");
  assert.equal(iphone.device, null);
  assert.deepEqual(iphone.contextOptions.viewport, { width: 393, height: 659 });
  assert.equal(iphone.contextOptions.userAgent, "iPhone UA");
  assert.deepEqual(resolveScreen({}, unreachable), { browserName: "chromium", contextOptions: { viewport: { width: 1280, height: 800 } }, device: null, matrix: null });
  assert.deepEqual(resolveScreen({ device: "ipad-13" }, unreachable), {
    browserName: "chromium",
    contextOptions: { viewport: { width: 1032, height: 1376 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
    device: "ipad-13",
    matrix: null,
  });
});

test("表は行ごとのエンジン・版・画面・結果・秒を出し、成功の行数と、失敗した行の証跡か止まった理由を出す", () => {
  const [iphone, ipad, android] = RELEASE_MATRIX;
  const markdown = renderMatrixReport({
    runId: "r1",
    head: "abc",
    results: [
      { row: iphone, status: "passed", durationMs: 12_345, directory: "/x/evidence/a-platform-main-flow", viewport: { width: 393, height: 659 }, browser: { name: "webkit", version: "26.6" } },
      { row: ipad, status: "failed", durationMs: 8_000, directory: "/x/evidence/b-platform-main-flow", viewport: { width: 834, height: 1194 }, browser: { name: "webkit", version: "26.6" } },
      { row: android, status: "failed", durationMs: null, directory: null, error: "browserType.launch: Executable doesn't exist\nstack" },
    ],
  });
  assert.match(markdown, /- 結果: 3 行中 1 行成功/u);
  assert.match(markdown, /\| `webkit-iphone` \| iPhone の Safari \| webkit \| 26\.6 \| iPhone 16 \| 393x659 \| 成功 \| 12\.3 \|/u);
  assert.match(markdown, /\| `chromium-android` \| Android の Chrome \| chromium \| — \| Pixel 7 \| — \| 失敗 \| — \|/u);
  assert.match(markdown, /## 失敗した行\n\n- `webkit-ipad`: \[b-platform-main-flow\/summary\.md\]\(b-platform-main-flow\/summary\.md\)\n- `chromium-android`: シナリオを始める前に止まった（browserType\.launch: Executable doesn't exist）\n/u);
  assert.doesNotMatch(renderMatrixReport({ runId: "r", head: "h", results: [] }), /失敗した行/u);
});

test("docs/release-matrix.md の自動の表は matrix の全行を id で載せ、どの行も結果を書き終えている", async () => {
  const doc = await readFile(new URL("../docs/release-matrix.md", import.meta.url), "utf8");
  for (const row of RELEASE_MATRIX) {
    const line = doc.split("\n").find((candidate) => candidate.startsWith(`| \`${row.id}\` |`));
    assert.ok(line, `${row.id} が docs/release-matrix.md にない`);
    const result = line.split("|").at(-2).trim();
    assert.match(result, /^(?:成功|失敗（HIRANO-\d+）)/u, `${row.id} の結果は「成功」か「失敗（HIRANO-N）」: ${result}`);
  }
  assert.match(doc, /pnpm drive matrix/u);
});

function matrixHarness(outcomes) {
  const calls = [];
  const reports = [];
  const printed = [];
  const logs = [];
  const io = {
    loadPlaywright: () => ({ devices: DEVICES }),
    withSyntheticRun: (options, body) => body("run-1"),
    runScenario: async (scenario, options) => {
      calls.push({ scenario, ...options });
      const outcome = outcomes[options.matrix];
      if (outcome instanceof Error) throw outcome;
      return { status: options.record ? "passed" : outcome, directory: `/tmp/run-1/${options.matrix}`, durationMs: 1000, browser: { name: "webkit", version: "26.6" } };
    },
    runPaths: (runId) => ({ evidenceDirectory: `/tmp/${runId}/evidence` }),
    gitState: () => ({ head: "abc1234" }),
    writeFile: async (file, markdown) => { reports.push({ file, markdown }); },
    print: (markdown) => printed.push(markdown),
    log: (line) => logs.push(line),
  };
  return { io, calls, reports, printed, logs };
}

test("matrix は1行が始める前に止まっても残りの行を回し、証跡のある失敗だけ撮り直し、表を書いてから失敗する", async () => {
  const { io, calls, reports, printed, logs } = matrixHarness({ "webkit-iphone": new Error("webkit がない"), "webkit-ipad": "failed", "chromium-android": "passed" });
  await assert.rejects(runReleaseMatrix({}, io), /2 行が失敗した（webkit-iphone、webkit-ipad）。表は \/tmp\/run-1\/evidence\/matrix\.md/u);
  assert.deepEqual(calls.map((call) => [call.matrix, call.record ?? false]), [["webkit-iphone", false], ["webkit-ipad", false], ["chromium-android", false], ["webkit-ipad", true]]);
  assert.ok(calls.every((call) => call.scenario === RELEASE_MATRIX_SCENARIO && call["run-id"] === "run-1"));
  assert.equal(calls[3].retakeOf, "webkit-ipad");
  assert.equal(reports.length, 1);
  assert.equal(reports[0].file, "/tmp/run-1/evidence/matrix.md");
  assert.deepEqual(printed, ["撮り直し: webkit-ipad（trace と動画つき。結果は判定に使わない）", reports[0].markdown]);
  assert.match(reports[0].markdown, /webkit がない/u);
  assert.match(reports[0].markdown, /\| `webkit-ipad` \|[^\n]*\| 失敗 \|/u);
  assert.match(reports[0].markdown, /abc1234/u);
  assert.deepEqual(logs.map((line) => line.split("\n")[0]), ["失敗: webkit-iphone（シナリオを始める前に止まった）"]);
});

test("matrix は Error 以外が投げられても行を失敗として表に書く", async () => {
  const { io, reports } = matrixHarness({ "chromium-android": "passed" });
  await assert.rejects(runReleaseMatrix({ rows: "chromium-android" }, { ...io, runScenario: async () => { throw "壊れた"; } }), /1 行が失敗した/u);
  assert.match(reports[0].markdown, /シナリオを始める前に止まった（壊れた）/u);
});

test("matrix は全行が通れば表を返し、撮り直さない", async () => {
  const { io, calls, printed } = matrixHarness({ "chromium-android": "passed" });
  const markdown = await runReleaseMatrix({ rows: "chromium-android" }, io);
  assert.deepEqual(printed, [markdown]);
  assert.deepEqual(calls.map((call) => call.matrix), ["chromium-android"]);
});

test("matrix は撮影・分割・axe の指定と知らない端末を、合成環境を立てる前に拒む", async () => {
  for (const option of ["axe", "shard", "record"]) {
    const { io, calls } = matrixHarness({});
    await assert.rejects(runReleaseMatrix({ [option]: true }, io), new RegExp(`--${option}`, "u"));
    assert.equal(calls.length, 0);
  }
  const { io, calls } = matrixHarness({});
  let started = false;
  await assert.rejects(runReleaseMatrix({}, { ...io, loadPlaywright: () => ({ devices: { "Pixel 7": DEVICES["Pixel 7"] } }), withSyntheticRun: (options, body) => { started = true; return body("run-1"); } }), /iPhone 16/u);
  assert.equal(started, false);
  assert.equal(calls.length, 0);
});

test("drive の CLI は matrix を受け付けて合成環境を立てる前の拒否を返し、知らないコマンドには使い方と 64 を返す", () => {
  const cli = (...args) => spawnSync(process.execPath, [fileURLToPath(new URL("../scripts/verify-app.mjs", import.meta.url)), ...args], { encoding: "utf8" });
  const rejected = cli("matrix", "--axe");
  assert.equal(rejected.status, 1);
  assert.match(rejected.stderr, /matrix は --axe を受けない/u);
  const unknown = cli("nope");
  assert.equal(unknown.status, 64);
  assert.match(unknown.stdout, /matrix は合成モードで起動し/u);
  for (const inherited of ["toString", "__proto__", "constructor"]) assert.equal(cli(inherited).status, 64, inherited);
  const help = cli("help");
  assert.equal(help.status, 0);
  assert.match(help.stdout, /matrix は合成モードで起動し/u);
  const scenario = cli("run", "no-such-scenario", "--run-id", "no-such-run");
  assert.equal(scenario.status, 1);
  assert.match(scenario.stderr, /シナリオ no-such-scenario がない/u);
  const missing = cli("run");
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /シナリオ名を指定する/u);
});
