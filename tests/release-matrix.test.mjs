import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { BROWSERS, RELEASE_MATRIX, RELEASE_MATRIX_SCENARIO, matrixContextOptions, parseMatrixRow, parseMatrixRows, renderMatrixReport } from "../scripts/release-matrix.mjs";
import { listScenarioNames, resolveScreen } from "../scripts/verify-app.mjs";

const DEVICES = Object.freeze({
  "iPhone 16": { userAgent: "iPhone UA", viewport: { width: 393, height: 659 }, screen: { width: 393, height: 852 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, defaultBrowserType: "webkit" },
  "iPad Pro 11": { userAgent: "iPad UA", viewport: { width: 834, height: 1194 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, defaultBrowserType: "webkit" },
  "Pixel 7": { userAgent: "Pixel UA", viewport: { width: 412, height: 839 }, screen: { width: 412, height: 915 }, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true, defaultBrowserType: "chromium" },
});

test("リリースマトリクスは iPhone・iPad の WebKit と Android の Chromium を1行ずつ持ち、id は重ならない", () => {
  assert.deepEqual(RELEASE_MATRIX.map((row) => [row.id, row.browser]), [["webkit-iphone", "webkit"], ["webkit-ipad", "webkit"], ["chromium-android", "chromium"]]);
  assert.equal(new Set(RELEASE_MATRIX.map((row) => row.id)).size, RELEASE_MATRIX.length);
  for (const row of RELEASE_MATRIX) assert.ok(BROWSERS.includes(row.browser), row.id);
});

test("matrix が回すシナリオは suite にも入っていて、PC の Chromium でも回る", async () => {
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
});

test("画面の決め方は --matrix・--device・--viewport のどれか1つで、--matrix だけがブラウザを WebKit にできる", () => {
  for (const options of [{ matrix: "webkit-iphone", device: "iphone-6.9" }, { matrix: "webkit-iphone", viewport: "320x640" }, { device: "iphone-6.9", viewport: "320x640" }]) {
    assert.throws(() => resolveScreen(options, DEVICES), /--device・--matrix・--viewport/u, JSON.stringify(options));
  }
  const iphone = resolveScreen({ matrix: "webkit-iphone" }, DEVICES);
  assert.equal(iphone.browserName, "webkit");
  assert.deepEqual(iphone.viewport, { width: 393, height: 659 });
  assert.equal(iphone.contextOptions.userAgent, "iPhone UA");
  assert.equal(iphone.matrixRow.id, "webkit-iphone");
  const plain = resolveScreen({}, DEVICES);
  assert.deepEqual(plain, { device: null, matrixRow: null, browserName: "chromium", viewport: { width: 1280, height: 800 }, contextOptions: { viewport: { width: 1280, height: 800 } } });
  const framed = resolveScreen({ device: "ipad-13" }, DEVICES);
  assert.equal(framed.browserName, "chromium");
  assert.deepEqual(framed.contextOptions, { viewport: { width: 1032, height: 1376 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
});

test("表は行ごとのエンジン・版・画面・結果・秒を出し、成功の行数を数える", () => {
  const [iphone, , android] = RELEASE_MATRIX;
  const markdown = renderMatrixReport({
    runId: "r1",
    head: "abc",
    results: [
      { row: iphone, status: "passed", durationMs: 12_345, viewport: { width: 393, height: 659 }, browser: { name: "webkit", version: "26.4" } },
      { row: android, status: "failed", durationMs: undefined, viewport: undefined, browser: undefined },
    ],
  });
  assert.match(markdown, /- 結果: 2 行中 1 行成功/u);
  assert.match(markdown, /\| `webkit-iphone` \| iPhone の Safari \| webkit \| 26\.4 \| iPhone 16 \| 393x659 \| 成功 \| 12\.3 \|/u);
  assert.match(markdown, /\| `chromium-android` \| Android の Chrome \| chromium \| — \| Pixel 7 \| — \| 失敗 \| — \|/u);
});

test("docs/release-matrix.md の自動の表は matrix の全行を id で載せる", async () => {
  const doc = await readFile(new URL("../docs/release-matrix.md", import.meta.url), "utf8");
  for (const row of RELEASE_MATRIX) assert.match(doc, new RegExp(`\\| \`${row.id}\` \\|`, "u"), `${row.id} が docs/release-matrix.md にない`);
  assert.match(doc, new RegExp(`pnpm drive matrix`, "u"));
});
