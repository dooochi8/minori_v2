import path from "node:path";
import { retakeFailures } from "./drive-recording.mjs";

export const RELEASE_MATRIX_SCENARIO = "platform-main-flow";
export const MATRIX_REPORT_FILE = "matrix.md";

export const RELEASE_MATRIX = Object.freeze([
  Object.freeze({ id: "webkit-iphone", browser: "webkit", device: "iPhone 16", target: "iPhone の Safari" }),
  Object.freeze({ id: "webkit-ipad", browser: "webkit", device: "iPad Pro 11", target: "iPad の Safari" }),
  Object.freeze({ id: "chromium-android", browser: "chromium", device: "Pixel 7", target: "Android の Chrome" }),
]);

const BROWSERS = Object.freeze(["chromium", "webkit"]);

export function parseMatrixRow(value) {
  if (value === undefined) return null;
  const row = RELEASE_MATRIX.find((candidate) => candidate.id === value);
  if (row === undefined) throw new Error(`--matrix は ${RELEASE_MATRIX.map((candidate) => candidate.id).join("・")} のどれか: ${value}`);
  return row;
}

export function parseMatrixRows(value) {
  if (value === undefined || value === true) return [...RELEASE_MATRIX];
  const ids = String(value).split(",").map((id) => id.trim()).filter((id) => id !== "");
  if (ids.length === 0) throw new Error("--rows には行の id をカンマで並べる");
  const repeated = ids.filter((id, index) => ids.indexOf(id) !== index);
  if (repeated.length > 0) throw new Error(`--rows に同じ行を重ねない: ${[...new Set(repeated)].join("・")}`);
  return ids.map(parseMatrixRow);
}

export function matrixContextOptions(row, devices) {
  const descriptor = devices[row.device];
  if (descriptor === undefined) throw new Error(`Playwright の端末一覧に「${row.device}」がない。Playwright の版を確かめる。`);
  if (!BROWSERS.includes(row.browser)) throw new Error(`ブラウザは ${BROWSERS.join("・")} のどれか: ${row.browser}`);
  if (descriptor.defaultBrowserType !== row.browser) throw new Error(`「${row.device}」の模擬は ${descriptor.defaultBrowserType} 向け。${row.id} の ${row.browser} と合わない。`);
  return {
    userAgent: descriptor.userAgent,
    viewport: { ...descriptor.viewport },
    ...(descriptor.screen ? { screen: { ...descriptor.screen } } : {}),
    deviceScaleFactor: descriptor.deviceScaleFactor,
    isMobile: descriptor.isMobile,
    hasTouch: descriptor.hasTouch,
  };
}

function seconds(durationMs) {
  return Number.isInteger(durationMs) ? (durationMs / 1000).toFixed(1) : "—";
}

function failureLine(result) {
  if (result.error) return `- \`${result.row.id}\`: シナリオを始める前に止まった（${result.error.split("\n")[0]}）`;
  return `- \`${result.row.id}\`: [${path.basename(result.directory)}/summary.md](${path.basename(result.directory)}/summary.md)`;
}

export function renderMatrixReport({ runId, head, results }) {
  const failed = results.filter((result) => result.status !== "passed");
  const passed = results.length - failed.length;
  return [
    `# リリースマトリクスの自動確認: ${RELEASE_MATRIX_SCENARIO}`,
    "",
    `- run: \`${runId}\` / コミット \`${head}\``,
    `- 結果: ${results.length} 行中 ${passed} 行成功`,
    "",
    "| 行 | 対象 | エンジン | 版 | 端末の模擬 | 画面 | 結果 | 秒 |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
    ...results.map((result) => `| \`${result.row.id}\` | ${result.row.target} | ${result.row.browser} | ${result.browser?.version ?? "—"} | ${result.row.device} | ${result.viewport ? `${result.viewport.width}x${result.viewport.height}` : "—"} | ${result.status === "passed" ? "成功" : "失敗"} | ${seconds(result.durationMs)} |`),
    ...(failed.length > 0 ? ["", "## 失敗した行", "", ...failed.map(failureLine)] : []),
    "",
  ].join("\n");
}

const MATRIX_REJECTED_OPTIONS = Object.freeze(["axe", "shard", "record"]);

async function runRow(row, runScenario, log) {
  try {
    return { row, name: row.id, ...await runScenario({ matrix: row.id }) };
  } catch (thrown) {
    const error = thrown instanceof Error ? thrown : new Error(String(thrown));
    log(`失敗: ${row.id}（シナリオを始める前に止まった）\n${error.stack}`);
    return { row, name: row.id, status: "failed", directory: null, durationMs: null, error: error.message };
  }
}

export async function runReleaseMatrix(options, { loadPlaywright, withSyntheticRun, runScenario, runPaths, gitState, writeFile, print = console.log, log = console.error }) {
  const rejected = MATRIX_REJECTED_OPTIONS.find((option) => options[option] !== undefined);
  if (rejected) throw new Error(`matrix は --${rejected} を受けない（失敗した行は自動で trace と動画つきで撮り直す）`);
  const rows = parseMatrixRows(options.rows);
  const { devices } = loadPlaywright();
  for (const row of rows) matrixContextOptions(row, devices);
  const startedAt = Date.now();
  const { runId, results } = await withSyntheticRun(options, async (runId) => {
    const run = (extra) => runScenario(RELEASE_MATRIX_SCENARIO, { "run-id": runId, ...extra });
    const rowResults = [];
    for (const row of rows) rowResults.push(await runRow(row, run, log));
    await retakeFailures(rowResults.filter((result) => result.directory !== null), {
      startedAt,
      log: print,
      retake: async ({ row, directory }) => (await run({ matrix: row.id, record: true, retakeOf: path.basename(directory) })).status,
    });
    return { runId, results: rowResults };
  });
  const reportPath = path.join(runPaths(runId).evidenceDirectory, MATRIX_REPORT_FILE);
  const markdown = renderMatrixReport({ runId, head: gitState().head, results });
  await writeFile(reportPath, markdown);
  print(markdown);
  const failed = results.filter((result) => result.status !== "passed");
  if (failed.length > 0) throw new Error(`リリースマトリクスの ${failed.length} 行が失敗した（${failed.map((result) => result.name).join("、")}）。表は ${reportPath}`);
  return markdown;
}
