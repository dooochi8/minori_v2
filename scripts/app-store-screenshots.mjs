import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { CliInputError, readInput } from "./cli-input.mjs";
import { APP_STORE_ACCEPTED_PIXELS, APP_STORE_MAX_SCREENSHOTS, checkAppStoreScreenshot } from "./app-store-screenshot-rules.mjs";
import { cleanup, launch, newRunId, repositoryRoot, runScenario, seedUser } from "./verify-app.mjs";

export const OUTPUT_DIRECTORY = ".artifacts/app-store-screenshots";
export const SCENARIO = "app-store-screenshots";
export const SAMPLE_ACCOUNT = Object.freeze({ name: "見本 はな", email: "hana@example.com", garden: "ひだまり保育園", role: "owner" });
export const APP_STORE_DEVICE_NAMES = Object.freeze(Object.keys(APP_STORE_ACCEPTED_PIXELS));

const OPTIONS = Object.freeze({
  device: { type: "string" },
  "ai-env": { type: "boolean" },
  keep: { type: "boolean" },
  "run-id": { type: "string" },
  "api-port": { type: "string" },
  "web-port": { type: "string" },
  help: { type: "boolean" },
});

const HELP = `使い方: node scripts/app-store-screenshots.mjs [--device ${APP_STORE_DEVICE_NAMES.join("|")}] [--ai-env] [--keep] [--run-id ID] [--api-port 18787] [--web-port 15173]

App Store の画面写真を、合成データの園と利用者で撮る。drive の run を合成モード（--ai-env なら呼び出し元の AI 設定）で起動し、
見本の利用者（${SAMPLE_ACCOUNT.name}・${SAMPLE_ACCOUNT.email}・${SAMPLE_ACCOUNT.garden}）を作って、シナリオ ${SCENARIO} を端末ごとに回す。
撮った PNG は ${OUTPUT_DIRECTORY}/<run>/<端末>/ に写し、App Store の受け付ける画素数と透過なしを確かめて README.md に表を書く。
1枚でも合わない、またはシナリオが失敗した端末があれば終了コード 1。--keep を付けなければ最後に cleanup する。`;

export function parseCommandLine(argv) {
  const { values } = parseArgs({ args: argv, options: OPTIONS, strict: true, allowPositionals: false });
  if (values.device !== undefined && !APP_STORE_DEVICE_NAMES.includes(values.device)) {
    throw new Error(`--device は ${APP_STORE_DEVICE_NAMES.join("・")} のどれか: ${values.device}`);
  }
  return {
    help: values.help === true,
    devices: values.device === undefined ? [...APP_STORE_DEVICE_NAMES] : [values.device],
    aiEnv: values["ai-env"] === true,
    keep: values.keep === true,
    runId: values["run-id"],
    ports: Object.fromEntries(["api-port", "web-port"].filter((name) => values[name] !== undefined).map((name) => [name, values[name]])),
  };
}

export function shotFileName(index, stepName) {
  return `${String(index + 1).padStart(2, "0")}-${stepName}.png`;
}

function failedRow(device, problem) {
  return { device, file: "—", width: null, height: null, problems: [problem], shot: null };
}

export async function screenshotRows({ device, status, result, summary, readScreenshot }) {
  if (status !== "passed" || result?.status !== "passed") return [failedRow(device, `シナリオが失敗した: ${summary}`)];
  if (result.steps.length === 0 || result.steps.length > APP_STORE_MAX_SCREENSHOTS) {
    return [failedRow(device, `画面写真は1〜${APP_STORE_MAX_SCREENSHOTS}枚にする: ${result.steps.length} 枚`)];
  }
  const rows = [];
  for (const [index, step] of result.steps.entries()) {
    const shot = await readScreenshot(step.screenshot);
    rows.push({ device, file: `${device}/${shotFileName(index, step.name)}`, ...checkAppStoreScreenshot(shot, device), shot });
  }
  return rows;
}

export function renderManifest({ runId, rows }) {
  const lines = [
    "# App Store の画面写真",
    "",
    `- run: \`${runId}\`（合成データ。利用者 ${SAMPLE_ACCOUNT.name}・${SAMPLE_ACCOUNT.email}、園 ${SAMPLE_ACCOUNT.garden}）`,
    "- 大きさの要件: App Store Connect ヘルプ「Screenshot specifications」",
    "",
    "| 端末 | ファイル | 画素 | 判定 |",
    "|---|---|---|---|",
    ...rows.map((row) => `| ${row.device} | ${row.file} | ${row.width === null ? "—" : `${row.width}×${row.height}`} | ${row.problems.length === 0 ? "OK" : `NG: ${row.problems.join(" / ")}`} |`),
  ];
  return `${lines.join("\n")}\n`;
}

async function scenarioResult(directory) {
  const result = await readInput(path.join(directory, "result.json"), { kind: "json" });
  if (result.status === "unreadable") throw new CliInputError("シナリオの証跡", result);
  return result.status === "found" ? result.value : null;
}

async function captureDevice(runId, device) {
  const { status, directory } = await runScenario(SCENARIO, { "run-id": runId, device });
  return screenshotRows({
    device,
    status,
    result: await scenarioResult(directory),
    summary: path.relative(repositoryRoot, path.join(directory, "summary.md")),
    readScreenshot: (name) => readFile(path.join(directory, name)),
  });
}

async function main(argv) {
  const command = parseCommandLine(argv);
  if (command.help) return console.log(HELP);
  const runId = command.runId ?? newRunId();
  const outputDirectory = path.join(repositoryRoot, OUTPUT_DIRECTORY, runId);
  await launch({ "run-id": runId, ...command.ports, ...(command.aiEnv ? { "ai-env": true } : { synthetic: true }) });
  const rows = [];
  try {
    await seedUser({ "run-id": runId, verified: true, ...SAMPLE_ACCOUNT });
    for (const device of command.devices) {
      rows.push(...await captureDevice(runId, device).catch((error) => [failedRow(device, error.message)]));
    }
  } finally {
    if (!command.keep) await cleanup({ "run-id": runId }).catch((error) => console.error(`cleanup に失敗した（run ${runId}）: ${error.message}`));
  }
  await mkdir(outputDirectory, { recursive: true });
  for (const row of rows.filter((candidate) => candidate.shot !== null)) {
    await mkdir(path.dirname(path.join(outputDirectory, row.file)), { recursive: true });
    await writeFile(path.join(outputDirectory, row.file), row.shot);
  }
  const manifest = renderManifest({ runId, rows });
  await writeFile(path.join(outputDirectory, "README.md"), manifest);
  console.log(manifest);
  const failed = rows.filter((row) => row.problems.length > 0);
  console.log(`画面写真 ${rows.length} 行: 要件に合う ${rows.length - failed.length} / 合わない・撮れない ${failed.length}。出力: ${path.relative(repositoryRoot, outputDirectory)}/`);
  process.exitCode = failed.length > 0 ? 1 : 0;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
