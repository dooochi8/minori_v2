#!/usr/bin/env node
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  OperatorError,
  UsageError,
  assertRemoteConfirmed,
  assertServiceBuilt,
  describeTarget,
  migrationHint,
  openDatabase,
  proxyConfig,
  readWranglerConfig,
  resolveTarget,
} from "./bootstrap-owner.mjs";
import { configPath as defaultConfigPath, developmentContract, repositoryRoot } from "./cloudflare-dev.mjs";

const apiDirectory = path.join(repositoryRoot, "apps/api");
const serviceModules = ["artifact-usage", "weekly-kpi", "test-organizations"].map((name) => ({
  source: path.join(apiDirectory, `src/domain/kpi/${name}.ts`),
  built: path.join(apiDirectory, `dist/domain/kpi/${name}.js`),
}));

export const REASON_MESSAGES = Object.freeze({
  invalid_input: "園 ID の形式が正しくない。",
  organization_not_found: "この ID の園がない。",
  concurrent_change: "読んだ後に園の状態が変わった。もう一度実行する。",
});

const usage = `使い方:
  node scripts/ops-kpi.mjs weekly [--week 月曜の日付] [オプション]
  node scripts/ops-kpi.mjs mark-test --organization-id 園ID --test true|false [オプション]

weekly: 日本時間の週（月曜 0:00〜日曜 24:00）の週次利用園数と成果物の再利用率を JSON で出す。
        --week を省くと、直前に終わった週を出す。テスト用の園は数えない。
mark-test: 園をテスト用にする（true）か、テスト用から外す（false）。監査ログに残す。

オプション:
  --remote                  Cloudflare 上の D1 を使う。付けなければローカル D1。
  --confirm-database DB名   mark-test を remote で行うとき必須。表示された対象の DB 名と一致しなければ書き込まない。
  --config パス             Wrangler の設定ファイル（既定: apps/api/wrangler.dev.jsonc）
  --env 名前                Wrangler の環境名（既定: ${developmentContract.environment}）
  --persist-to パス         ローカル D1 の保存先（既定: apps/api/.wrangler/state）
  --help                    この説明を出す`;

const commandOptions = new Map([
  ["weekly", new Map([["--week", "week"]])],
  ["mark-test", new Map([["--organization-id", "organizationId"], ["--test", "test"]])],
]);
const sharedOptions = new Map([
  ["--confirm-database", "confirmDatabase"],
  ["--config", "config"],
  ["--env", "environment"],
  ["--persist-to", "persistTo"],
]);

export function parseArgs(argv) {
  const [command, ...rest] = argv;
  if (command === "--help" || command === undefined) return { help: true };
  const ownOptions = commandOptions.get(command);
  if (ownOptions === undefined) throw new UsageError(`知らないコマンド: ${command}`);
  const options = {
    command,
    help: false,
    remote: false,
    config: defaultConfigPath,
    environment: developmentContract.environment,
    persistTo: null,
    confirmDatabase: null,
    week: null,
    organizationId: null,
    test: null,
  };
  const seen = new Set();
  for (let index = 0; index < rest.length; index += 1) {
    const flag = rest[index];
    if (flag === "--remote") {
      options.remote = true;
      continue;
    }
    if (flag === "--help") return { help: true };
    const key = ownOptions.get(flag) ?? sharedOptions.get(flag);
    if (key === undefined) throw new UsageError(`知らない引数: ${flag}`);
    if (seen.has(key)) throw new UsageError(`${flag} が2回ある`);
    const value = rest[index + 1];
    if (value === undefined || value.startsWith("--")) throw new UsageError(`${flag} に値がない`);
    seen.add(key);
    options[key] = value;
    index += 1;
  }
  if (command === "mark-test") {
    if (options.organizationId === null) throw new UsageError("--organization-id は必須");
    if (options.test !== "true" && options.test !== "false") throw new UsageError("--test は true か false");
  }
  if (command === "weekly" && options.confirmDatabase !== null) throw new UsageError("--confirm-database は mark-test だけで使う");
  if (options.remote && options.persistTo !== null) throw new UsageError("--persist-to はローカル D1 だけで使う");
  if (!options.remote && options.confirmDatabase !== null) throw new UsageError("--confirm-database は --remote と一緒に使う");
  return options;
}

export function resolveWeek(kpi, week, nowEpochMs) {
  if (week === null) return kpi.previousJstWeek(kpi.jstWeekContaining(nowEpochMs));
  const resolved = kpi.jstWeekStartingOn(week);
  if (resolved === null) throw new UsageError(`--week は月曜の日付（YYYY-MM-DD）: ${week}`);
  return resolved;
}

export function renderMarkOutcome(result) {
  if (!result.ok) {
    return { exitCode: 1, stream: "stderr", text: `何も書き込まずに止めた（${result.reason}）: ${REASON_MESSAGES[result.reason]}` };
  }
  const header = result.changed
    ? (result.isTest ? "園をテスト用にした（集計から外す）" : "園をテスト用から外した（集計に戻す）")
    : "すでにその状態なので何も書いていない";
  const body = JSON.stringify({ organization_id: result.organizationId, is_test: result.isTest, changed: result.changed }, null, 2);
  return { exitCode: 0, stream: "stdout", text: `${header}\n${body}` };
}

export async function main(argv = process.argv.slice(2), io = { stdout: process.stdout, stderr: process.stderr }, now = () => Date.now()) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    io.stderr.write(`${error.message}\n\n${usage}\n`);
    return 1;
  }
  if (options.help) {
    io.stdout.write(`${usage}\n`);
    return 0;
  }

  let target;
  try {
    target = resolveTarget(readWranglerConfig(options.config), options);
    io.stdout.write(`${describeTarget(target)}\n`);
    if (options.command === "mark-test") assertRemoteConfirmed(target, options);
    await assertServiceBuilt(serviceModules);
  } catch (error) {
    if (!(error instanceof OperatorError)) throw error;
    io.stderr.write(`${error.message}\n`);
    return 1;
  }
  const [weeklyKpi, testOrganizations] = await Promise.all([
    import(pathToFileURL(serviceModules[1].built).href),
    import(pathToFileURL(serviceModules[2].built).href),
  ]);
  let week = null;
  if (options.command === "weekly") {
    try {
      week = resolveWeek(weeklyKpi, options.week, now());
    } catch (error) {
      if (!(error instanceof UsageError)) throw error;
      io.stderr.write(`${error.message}\n`);
      return 1;
    }
  }

  const directory = await mkdtemp(path.join(os.tmpdir(), "minori-ops-kpi-"));
  let proxy;
  try {
    const configFile = path.join(directory, "wrangler.json");
    await writeFile(configFile, JSON.stringify(proxyConfig(target)));
    try {
      proxy = await openDatabase(target, configFile);
    } catch (error) {
      io.stderr.write(`D1 に接続できない。何も書いていない: ${error.message}\n`);
      return 1;
    }
    const database = proxy.env[developmentContract.databaseBinding];
    try {
      if (week !== null) {
        const report = await weeklyKpi.readWeeklyKpi(database, week, now());
        io.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
        return 0;
      }
      const outcome = renderMarkOutcome(await testOrganizations.setTestOrganization(database, {
        organizationId: options.organizationId,
        isTest: options.test === "true",
        nowEpochMs: now(),
      }));
      io[outcome.stream].write(`${outcome.text}\n`);
      return outcome.exitCode;
    } catch (error) {
      io.stderr.write(`D1 の処理が失敗した。もう一度実行して確かめる: ${error.message}${migrationHint(target, options)}\n`);
      return 1;
    }
  } finally {
    await proxy?.dispose();
    await rm(directory, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}
