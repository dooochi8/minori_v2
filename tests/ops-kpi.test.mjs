import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { TEST_ORGANIZATION_REASONS } from "../apps/api/dist/domain/ops/test-organizations.js";
import * as weeklyKpi from "../apps/api/dist/domain/kpi/weekly-kpi.js";
import { REASON_MESSAGES, main, parseArgs, renderMarkOutcome, resolveWeek, weeklyReport } from "../scripts/ops-kpi.mjs";
import { UsageError } from "../scripts/d1-operator.mjs";
import { wranglerCommand } from "../scripts/verify-app.mjs";

const NOW = Date.parse("2026-12-16T03:00:00.000Z");

const pick = (value, keys) => Object.fromEntries(keys.map((key) => [key, value[key]]));

function reportAfterTargetLine(stdout) {
  const [targetLine, ...rest] = stdout.split("\n");
  assert.match(targetLine, /^対象: /u);
  return JSON.parse(rest.join("\n"));
}

function captureIo() {
  const output = { stdout: "", stderr: "" };
  return {
    output,
    io: {
      stdout: { write: (text) => { output.stdout += text; } },
      stderr: { write: (text) => { output.stderr += text; } },
    },
  };
}

test("引数：weekly は --week が任意、mark-test は園 ID と true/false が必須、remote の確認は mark-test だけ", () => {
  assert.equal(parseArgs(["weekly"]).week, null);
  assert.equal(parseArgs(["weekly", "--week", "2026-12-14", "--remote"]).remote, true);
  assert.deepEqual(pick(parseArgs(["mark-test", "--organization-id", "garden-a", "--test", "true"]), ["command", "organizationId", "test"]),
    { command: "mark-test", organizationId: "garden-a", test: "true" });
  assert.equal(parseArgs([]).help, true);
  assert.equal(parseArgs(["weekly", "--help"]).help, true);
  for (const [argv, message] of [
    [["report"], /知らないコマンド/u],
    [["weekly", "--organization-id", "garden-a"], /知らない引数/u],
    [["mark-test", "--test", "true"], /--organization-id は必須/u],
    [["mark-test", "--organization-id", "garden-a", "--test", "yes"], /true か false/u],
    [["weekly", "--week", "2026-12-14", "--week", "2026-12-07"], /2回/u],
    [["weekly", "--week"], /値がない/u],
    [["weekly", "--remote", "--confirm-database", "minori-v2-dev"], /mark-test だけ/u],
    [["mark-test", "--organization-id", "garden-a", "--test", "true", "--confirm-database", "minori-v2-dev"], /--remote と一緒/u],
    [["weekly", "--remote", "--persist-to", "/tmp/state"], /ローカル D1 だけ/u],
  ]) {
    assert.throws(() => parseArgs(argv), (error) => error instanceof UsageError && message.test(error.message), argv.join(" "));
  }
});

test("週の指定：省けば直前に終わった JST の週、月曜以外は拒む", () => {
  assert.equal(resolveWeek(weeklyKpi, null, NOW).startDate, "2026-12-07");
  assert.equal(resolveWeek(weeklyKpi, null, Date.parse("2026-12-13T15:00:00.000Z")).startDate, "2026-12-07", "月曜 0 時ちょうどは前の週を出す");
  assert.equal(resolveWeek(weeklyKpi, "2026-11-30", NOW).startDate, "2026-11-30");
  assert.throws(() => resolveWeek(weeklyKpi, "2026-12-15", NOW), UsageError);
});

test("報告は記録を始めた時刻と完全な週かどうかを snake_case で出す", () => {
  const week = weeklyKpi.jstWeekStartingOn("2026-12-14");
  const base = { week, activeOrganizations: 1, artifactsGenerated: 0, artifactsReused: 0, reuseRate: null, reuseWindowClosed: false, byFeature: [] };
  assert.deepEqual(
    pick(weeklyReport({ ...base, measuredSinceMs: week.startsAtMs, completeWeek: true }), ["measured_since", "complete_week"]),
    { measured_since: "2026-12-13T15:00:00.000Z", complete_week: true },
  );
  assert.deepEqual(
    pick(weeklyReport({ ...base, measuredSinceMs: null, completeWeek: false }), ["measured_since", "complete_week"]),
    { measured_since: null, complete_week: false },
  );
});

test("拒否の理由はすべて日本語の説明と終了コード1になる", () => {
  assert.deepEqual(Object.keys(REASON_MESSAGES).sort(), [...TEST_ORGANIZATION_REASONS].sort());
  for (const reason of TEST_ORGANIZATION_REASONS) {
    const outcome = renderMarkOutcome({ ok: false, reason });
    assert.equal(outcome.exitCode, 1);
    assert.equal(outcome.stream, "stderr");
    assert.match(outcome.text, new RegExp(reason, "u"));
  }
  assert.match(renderMarkOutcome({ ok: true, organizationId: "g", isTest: false, changed: false }).text, /何も書いていない/u);
});

test("ローカル D1 で園をテスト用にし、週次の集計から外れることを CLI で確かめる", async (t) => {
  const persistTo = await mkdtemp(path.join(tmpdir(), "minori-ops-kpi-test-"));
  t.after(() => rm(persistTo, { recursive: true, force: true }));
  const wrangler = (args) => {
    const command = wranglerCommand([...args, "--config", "wrangler.dev.jsonc", "--env", "development", "--local", "--persist-to", persistTo]);
    const result = spawnSync(command.command, command.args, {
      cwd: command.cwd,
      encoding: "utf8",
      env: { ...process.env, CI: "true", WRANGLER_SEND_METRICS: "false" },
    });
    assert.equal(result.status, 0, result.stderr || result.stdout);
    return result.stdout;
  };
  wrangler(["d1", "migrations", "apply", "minori-v2-dev"]);
  const generatedAt = Date.parse("2026-12-08T00:00:00.000Z");
  wrangler(["d1", "execute", "minori-v2-dev", "--command", [
    "INSERT INTO organization (id, name, slug, created_at) VALUES ('garden-real', 'R', 'garden-real', 1), ('garden-test', 'T', 'garden-test', 1);",
    "INSERT INTO organization_states (organization_id, status, version, created_at_ms, updated_at_ms) VALUES ('garden-real', 'active', 1, 1, 1), ('garden-test', 'active', 1, 1, 1);",
    `INSERT INTO artifact_usage_events (organization_id, artifact_id, event, feature_id, occurred_at_ms) VALUES ('garden-real', 'result-1', 'generated', 'mail', ${generatedAt}), ('garden-real', 'result-1', 'copy', 'mail', ${generatedAt + 1}), ('garden-test', 'result-2', 'generated', 'mail', ${generatedAt});`,
  ].join(" ")]);
  const run = async (args) => {
    const { output, io } = captureIo();
    const exitCode = await main([...args, "--persist-to", persistTo], io, () => NOW);
    return { exitCode, ...output };
  };

  const before = await run(["weekly"]);
  assert.equal(before.exitCode, 0, before.stderr);
  assert.match(before.stdout, /対象: ローカル D1 \/ 環境 development \/ DB minori-v2-dev/u);
  assert.deepEqual(
    pick(reportAfterTargetLine(before.stdout), ["week_start", "week_end", "active_organizations", "artifacts_generated", "artifacts_reused", "measured_since", "complete_week"]),
    { week_start: "2026-12-07", week_end: "2026-12-13", active_organizations: 2, artifacts_generated: 2, artifacts_reused: 1, measured_since: "2026-12-08T00:00:00.000Z", complete_week: false },
    "記録を始めた週は途中からの値と分かるように出す",
  );

  const marked = await run(["mark-test", "--organization-id", "garden-test", "--test", "true"]);
  assert.equal(marked.exitCode, 0, marked.stderr);
  assert.match(marked.stdout, /テスト用にした/u);
  const missing = await run(["mark-test", "--organization-id", "garden-missing", "--test", "true"]);
  assert.equal(missing.exitCode, 1);
  assert.match(missing.stderr, /organization_not_found/u);

  const after = await run(["weekly", "--week", "2026-12-07"]);
  assert.equal(after.exitCode, 0, after.stderr);
  const afterReport = reportAfterTargetLine(after.stdout);
  assert.deepEqual([afterReport.active_organizations, afterReport.artifacts_generated, afterReport.artifacts_reused, afterReport.reuse_rate], [1, 1, 1, 1]);

  const invalidWeek = await run(["weekly", "--week", "2026-12-08"]);
  assert.equal(invalidWeek.exitCode, 1);
  assert.match(invalidWeek.stderr, /月曜の日付/u);

  const audits = JSON.parse(wrangler(["d1", "execute", "minori-v2-dev", "--json", "--command",
    "SELECT action, target_id, result FROM audit_logs"]));
  assert.deepEqual(audits[0].results, [{ action: "organization.test_flag.set", target_id: "garden-test", result: "success" }]);
});
