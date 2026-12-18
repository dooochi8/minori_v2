import { spawnSync } from "node:child_process";
import { copyFile, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { APP_STORE_DEVICES, APP_STORE_MAX_SCREENSHOTS, appStoreScreenshotProblems, inspectPng, parseDevice } from "./app-store-screenshot-rules.mjs";
import { newRunId, parseArgs, repositoryRoot, runPaths } from "./verify-app.mjs";

export const OUTPUT_DIRECTORY = ".artifacts/app-store-screenshots";
export const SCENARIO_FILE = fileURLToPath(new URL("./app-store-screenshots.scenario.mjs", import.meta.url));
export const SAMPLE_ACCOUNT = Object.freeze({ name: "見本 はな", email: "hana@example.com", garden: "ひだまり保育園", role: "owner" });

const VERIFY_APP = fileURLToPath(new URL("./verify-app.mjs", import.meta.url));

const HELP = `使い方: node scripts/app-store-screenshots.mjs [--device ${Object.keys(APP_STORE_DEVICES).join("|")}] [--ai-env] [--keep] [--api-port 18787] [--web-port 15173]

App Store の画面写真を、合成データの園と利用者で撮る。run を合成モード（--ai-env なら開発環境の AI 設定）で起動し、
見本の利用者（${SAMPLE_ACCOUNT.name}・${SAMPLE_ACCOUNT.email}・${SAMPLE_ACCOUNT.garden}）を作って scripts/app-store-screenshots.scenario.mjs を端末ごとに回す。
撮った PNG は ${OUTPUT_DIRECTORY}/<run>/<端末>/ に写し、App Store の受け付ける画素数と透過なしを確かめて README.md に表を書く。
1枚でも合わなければ終了コード 1。--keep を付けなければ最後に cleanup する。`;

function verifyApp(args) {
  const child = spawnSync(process.execPath, [VERIFY_APP, ...args], { cwd: repositoryRoot, stdio: "inherit" });
  if (child.status !== 0) throw new Error(`verify-app ${args[0]} が終了コード ${child.status ?? child.signal} で失敗した`);
}

async function evidenceDirectories(runId) {
  const directory = path.join(runPaths(runId).runDirectory, "evidence");
  return (await readdir(directory).catch(() => [])).map((name) => path.join(directory, name));
}

export function shotFileName(index, stepName) {
  return `${String(index + 1).padStart(2, "0")}-${stepName}.png`;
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
    ...rows.map((row) => `| ${row.device} | ${row.file} | ${row.width}×${row.height} | ${row.problems.length === 0 ? "OK" : `NG: ${row.problems.join(" / ")}`} |`),
  ];
  return `${lines.join("\n")}\n`;
}

async function captureDevice(runId, deviceName, outputDirectory) {
  const before = new Set(await evidenceDirectories(runId));
  verifyApp(["run", SCENARIO_FILE, "--run-id", runId, "--device", deviceName]);
  const created = (await evidenceDirectories(runId)).filter((directory) => !before.has(directory));
  if (created.length !== 1) throw new Error(`${deviceName} の証跡のディレクトリが1つに決まらない: ${created.length} 件`);
  const result = JSON.parse(await readFile(path.join(created[0], "result.json"), "utf8"));
  if (result.status !== "passed") throw new Error(`${deviceName} のシナリオが失敗した: ${created[0]}/summary.md`);
  if (result.steps.length === 0 || result.steps.length > APP_STORE_MAX_SCREENSHOTS) {
    throw new Error(`${deviceName} の画面写真は1〜${APP_STORE_MAX_SCREENSHOTS}枚にする: ${result.steps.length} 枚`);
  }
  const deviceDirectory = path.join(outputDirectory, deviceName);
  await mkdir(deviceDirectory, { recursive: true });
  const rows = [];
  for (const [index, step] of result.steps.entries()) {
    const file = shotFileName(index, step.name);
    const target = path.join(deviceDirectory, file);
    await copyFile(path.join(created[0], step.screenshot), target);
    const buffer = await readFile(target);
    const { width, height } = inspectPng(buffer);
    rows.push({ device: deviceName, file: `${deviceName}/${file}`, width, height, problems: appStoreScreenshotProblems(buffer, deviceName) });
  }
  return rows;
}

async function main(argv) {
  const { command, options } = parseArgs(argv);
  if (command === "help" && (argv[0] === "help" || options.help === true)) return console.log(HELP);
  const devices = options.device === undefined ? Object.keys(APP_STORE_DEVICES) : [parseDevice(options.device).name];
  const runId = options["run-id"] ?? newRunId();
  const ports = [
    ...(options["api-port"] === undefined ? [] : ["--api-port", String(options["api-port"])]),
    ...(options["web-port"] === undefined ? [] : ["--web-port", String(options["web-port"])]),
  ];
  const outputDirectory = path.join(repositoryRoot, OUTPUT_DIRECTORY, runId);
  verifyApp(["launch", options["ai-env"] === true ? "--ai-env" : "--synthetic", "--run-id", runId, ...ports]);
  const rows = [];
  try {
    verifyApp([
      "seed-user", "--run-id", runId, "--verified",
      "--name", SAMPLE_ACCOUNT.name, "--email", SAMPLE_ACCOUNT.email, "--garden", SAMPLE_ACCOUNT.garden, "--role", SAMPLE_ACCOUNT.role,
    ]);
    for (const device of devices) rows.push(...await captureDevice(runId, device, outputDirectory));
  } finally {
    if (options.keep !== true) verifyApp(["cleanup", "--run-id", runId]);
  }
  const manifest = renderManifest({ runId, rows });
  await writeFile(path.join(outputDirectory, "README.md"), manifest);
  console.log(manifest);
  const failed = rows.filter((row) => row.problems.length > 0);
  console.log(`画面写真 ${rows.length} 枚: 要件に合う ${rows.length - failed.length} / 合わない ${failed.length}。出力: ${path.relative(repositoryRoot, outputDirectory)}/`);
  if (failed.length > 0) process.exitCode = 1;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
