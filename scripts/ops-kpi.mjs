#!/usr/bin/env node
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { CliInputError } from "./cli-input.mjs";
import { repositoryRoot } from "./cloudflare-dev.mjs";
import {
  OPERATOR_TARGET_OPTIONS,
  OperatorError,
  UsageError,
  assertRemoteConfirmed,
  assertLocalState,
  assertServiceBuilt,
  describeTarget,
  migrationHint,
  parseOperatorFlags,
  readWranglerConfig,
  resolveTarget,
  withOperatorDatabase,
} from "./d1-operator.mjs";

const apiDirectory = path.join(repositoryRoot, "apps/api");
const serviceModule = (directory, name) => ({
  source: path.join(apiDirectory, `src/domain/${directory}/${name}.ts`),
  built: path.join(apiDirectory, `dist/domain/${directory}/${name}.js`),
});
const services = {
  weeklyKpi: serviceModule("kpi", "weekly-kpi"),
  artifactUsage: serviceModule("kpi", "artifact-usage"),
  readableRun: serviceModule("ai", "readable-run"),
  testOrganizations: serviceModule("ops", "test-organizations"),
};

export const REASON_MESSAGES = Object.freeze({
  invalid_input: "園 ID の形式が正しくない。",
  organization_not_found: "この ID の園がない。",
  concurrent_change: "読んだ後に印が変わった。もう一度実行する。",
});

const usage = `使い方:
  node scripts/ops-kpi.mjs weekly [--week 月曜の日付] [オプション]
  node scripts/ops-kpi.mjs mark-test --organization-id 園ID --test true|false [オプション]

weekly: 日本時間の週（月曜 0:00〜日曜 24:00）の週次利用園数と成果物の再利用率を JSON で出す。
        --week を省くと、直前に終わった週を出す。テスト用の園は数えない。読むだけ。
mark-test: 園をテスト用にする（true）か、テスト用から外す（false）。監査ログに残す。

オプション:
  --confirm-database DB名   mark-test を remote で行うとき必須。表示された対象の DB 名と一致しなければ書き込まない。
${OPERATOR_TARGET_OPTIONS}`;

const commandOptions = new Map([
  ["weekly", new Map([["--week", "week"]])],
  ["mark-test", new Map([["--organization-id", "organizationId"], ["--test", "test"]])],
]);

export function parseArgs(argv) {
  const [command, ...rest] = argv;
  if (command === undefined || command === "--help") return { help: true };
  const ownOptions = commandOptions.get(command);
  if (ownOptions === undefined) throw new UsageError(`知らないコマンド: ${command}`);
  const options = { week: null, organizationId: null, test: null, ...parseOperatorFlags(rest, ownOptions), command };
  if (options.help) return options;
  if (command === "mark-test") {
    if (options.organizationId === null) throw new UsageError("--organization-id は必須");
    if (options.test !== "true" && options.test !== "false") throw new UsageError("--test は true か false");
  }
  if (command === "weekly" && options.confirmDatabase !== null) throw new UsageError("--confirm-database は mark-test だけで使う");
  return options;
}

export function resolveWeek(kpi, week, nowEpochMs) {
  if (week === null) return kpi.previousJstWeek(kpi.jstWeekContaining(nowEpochMs));
  const resolved = kpi.jstWeekStartingOn(week);
  if (resolved === null) throw new UsageError(`--week は月曜の日付（YYYY-MM-DD）: ${week}`);
  return resolved;
}

export function weeklyReport(kpi) {
  return {
    week_start: kpi.week.startDate,
    week_end: kpi.week.endDate,
    active_organizations: kpi.activeOrganizations,
    artifacts_generated: kpi.artifactsGenerated,
    artifacts_reused: kpi.artifactsReused,
    reuse_rate: kpi.reuseRate,
    reuse_window_closed: kpi.reuseWindowClosed,
    measured_since: kpi.measuredSinceMs === null ? null : new Date(kpi.measuredSinceMs).toISOString(),
    complete_week: kpi.completeWeek,
    by_feature: kpi.byFeature.map((row) => ({ feature_id: row.featureId, generated: row.generated, reused: row.reused })),
  };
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

const load = (service) => import(pathToFileURL(service.built).href);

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
    await assertLocalState(target, options);
    if (options.command === "mark-test") assertRemoteConfirmed(target, options);
    await assertServiceBuilt(Object.values(services));
  } catch (error) {
    if (!(error instanceof OperatorError || error instanceof CliInputError)) throw error;
    io.stderr.write(`${error.message}\n`);
    return 1;
  }

  if (options.command === "weekly") {
    const kpi = await load(services.weeklyKpi);
    let week;
    try {
      week = resolveWeek(kpi, options.week, now());
    } catch (error) {
      if (!(error instanceof UsageError)) throw error;
      io.stderr.write(`${error.message}\n`);
      return 1;
    }
    return withOperatorDatabase(target, io, async (database) => {
      try {
        io.stdout.write(`${JSON.stringify(weeklyReport(await kpi.readWeeklyKpi(database, week, now())), null, 2)}\n`);
        return 0;
      } catch (error) {
        io.stderr.write(`D1 を読めなかった: ${error.message}${migrationHint(target, options)}\n`);
        return 1;
      }
    });
  }

  const testOrganizations = await load(services.testOrganizations);
  return withOperatorDatabase(target, io, async (database) => {
    let result;
    try {
      result = await testOrganizations.setTestOrganization(database, {
        organizationId: options.organizationId,
        isTest: options.test === "true",
        nowEpochMs: now(),
      });
    } catch (error) {
      io.stderr.write(`D1 の処理が失敗し、結果が分からない。もう一度実行して確かめる: ${error.message}${migrationHint(target, options)}\n`);
      return 1;
    }
    const outcome = renderMarkOutcome(result);
    io[outcome.stream].write(`${outcome.text}\n`);
    return outcome.exitCode;
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}
