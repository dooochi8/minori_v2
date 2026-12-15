import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

import { loadDevelopmentConfig } from "../scripts/cloudflare-dev.mjs";
import {
  AUTH_RATE_LIMIT_RESET,
  DEFAULT_PORTS,
  OUTBOX_KINDS,
  ROLES,
  SYNTHETIC_FEATURES,
  accountQuery,
  normalizeEmail,
  doctorChecks,
  evidenceUrl,
  loadPlaywright,
  localApiConfig,
  newRunId,
  outboxQuery,
  parseArgs,
  parseD1Json,
  parseExitCode,
  parseViewport,
  redactTokens,
  renderReport,
  summarizeChangedTests,
  listScenarioNames,
  SUITE_OWNER,
  collectChangedTests,
  renderSummary,
  repositoryRoot,
  wranglerCommand,
  runPaths,
  scenariosDirectory,
  membershipStatements,
  seedStatements,
  summarizeVerifyLog,
  syntheticEntrySource,
  verifySteps,
  aiEnvVars,
  createCheckLedger,
  playScenario,
} from "../scripts/verify-app.mjs";
import { smokeTargets } from "../.agents/skills/verify/scenarios/screens-smoke.mjs";

test("引数はコマンド・位置引数・値つき・真偽のオプションに分ける", () => {
  assert.deepEqual(parseArgs(["run", "home-signed-in", "--viewport", "320x640", "--verified", "--as=a@example.invalid"]), {
    command: "run",
    positional: ["home-signed-in"],
    options: { viewport: "320x640", verified: true, "as": "a@example.invalid" },
  });
  assert.equal(parseArgs([]).command, "help");
});

test("run ID は時刻順に並び、ファイル名に使える", () => {
  assert.equal(newRunId(new Date("2026-11-15T01:02:03.456Z"), "abc123"), "20261115T010203Z-abc123");
  assert.ok(newRunId(new Date("2026-11-15T01:02:03Z"), "a") < newRunId(new Date("2026-11-15T01:02:04Z"), "a"));
});

test("画面サイズは 幅x高さ だけを受け付ける", () => {
  assert.deepEqual(parseViewport(undefined), { width: 1280, height: 800 });
  assert.deepEqual(parseViewport("320x640"), { width: 320, height: 640 });
  assert.throws(() => parseViewport("320"), /幅x高さ/u);
  assert.throws(() => parseViewport("abcxdef"), /幅x高さ/u);
});

test("証跡は run ごとの evidence に置き、state とは分ける", () => {
  const paths = runPaths("r1", "/repo");
  assert.equal(paths.evidenceDirectory, "/repo/.artifacts/verify-app/r1/evidence");
  assert.equal(paths.stateDirectory, "/repo/.artifacts/verify-app/r1/state");
  assert.notEqual(path.dirname(paths.evidenceDirectory), paths.stateDirectory);
});

test("API設定はローカル専用で、run の Web origin だけを信頼し、メールを配送しない", async () => {
  const original = await loadDevelopmentConfig();
  const config = localApiConfig(original, { webOrigin: "http://localhost:15174", assetsDirectory: "/tmp/assets", root: "/repo" });
  const development = config.env.development;
  assert.equal(development.vars.AUTH_TRUSTED_ORIGIN, "http://localhost:15174");
  assert.equal(development.vars.AUTH_EMAIL_DELIVERY, "unavailable");
  assert.equal(development.vars.ORGANIZATION_APPLICATIONS, "open");
  assert.equal(original.env.development.vars.ORGANIZATION_APPLICATIONS, undefined);
  assert.equal(development.d1_databases.every((database) => database.remote === false), true);
  assert.equal(development.r2_buckets.every((bucket) => bucket.remote === false), true);
  assert.equal(config.assets.directory, "/tmp/assets");
  assert.equal(config.observability.enabled, false);
  assert.equal(original.env.development.vars.AUTH_TRUSTED_ORIGIN, "http://localhost:5173");
  assert.equal(DEFAULT_PORTS.web, 15173);
});

test("前提データのSQLは値をエスケープし、未知の役割を拒否する", () => {
  const statements = seedStatements({
    email: "o'neil@example.invalid",
    verified: true,
    garden: "ひまわり'園",
    role: "admin",
    organizationId: "org-1",
    memberId: "mem-1",
    slug: "verify-org",
    now: 1,
  });
  assert.equal(statements.length, 5);
  assert.match(statements[0], /email = 'o''neil@example\.invalid'/u);
  assert.match(statements[1], /'ひまわり''園'/u);
  assert.ok(statements.some((statement) => statement.startsWith("INSERT INTO organization_states")));
  assert.ok(statements.some((statement) => statement.startsWith("INSERT INTO membership_states")));
  assert.deepEqual(seedStatements({ email: "a@example.invalid", verified: false, garden: null }), []);
  assert.throws(() => seedStatements({ email: "a", verified: false, garden: "園", role: "root" }), /owner \/ admin \/ member/u);
  assert.deepEqual(ROLES, ["owner", "admin", "member"]);
});

test("既存の園へ所属を足すSQLは園を作らず、値をエスケープして未知の役割を拒否する", () => {
  const statements = membershipStatements({ email: "o'neil@example.invalid", role: "member", organizationId: "org-'1", memberId: "mem-2", now: 2 });
  assert.equal(statements.length, 2);
  assert.ok(statements[0].startsWith("INSERT INTO member ") && statements[1].startsWith("INSERT INTO membership_states "));
  assert.ok(statements.every((statement) => statement.includes("'org-''1'") && statement.includes("'o''neil@example.invalid'")));
  assert.ok(!statements.some((statement) => statement.includes("INSERT INTO organization")));
  assert.throws(() => membershipStatements({ email: "a", role: "root", organizationId: "org", memberId: "m", now: 1 }), /owner \/ admin \/ member/u);
});

test("cleanup 済みの run は doctor が操作対象として認めない", async () => {
  const results = await doctorChecks({
    runId: "r1",
    cleanedAt: "2026-11-15T00:00:00.000Z",
    processes: { api: 0, web: 0 },
    apiOrigin: "http://127.0.0.1:9",
    webOrigin: "http://127.0.0.1:9",
    git: { head: "a" },
  }, { head: "b", dirty: false });
  assert.equal(results.every((result) => !result.ok), true);
  assert.match(results.find((result) => result.name === "起動時と同じコミット").detail, /launch し直す/u);
});

test("summary は操作・画面・スクリーンショット・エラー・失敗を並べる", () => {
  const summary = renderSummary({
    scenario: "s",
    status: "failed",
    runId: "r1",
    git: { head: "abc", dirty: true },
    viewport: { width: 320, height: 640 },
    startedAt: "t0",
    finishedAt: "t1",
    steps: [{ name: "開く", screen: "home", url: "/", screenshot: "01.png" }],
    consoleErrors: ["boom"],
    serverErrors: [],
    error: "Error: x",
  });
  assert.match(summary, /結果: 失敗/u);
  assert.match(summary, /未コミットの変更あり/u);
  assert.match(summary, /\| 1 \| 開く \| home \| `\/` \| \[01\.png\]\(01\.png\) \|/u);
  assert.match(summary, /- `boom`/u);
  assert.match(summary, /## 失敗/u);
});

test("Playwright が見つからないときは場所の指定方法を示す", () => {
  const missing = () => { throw new Error("Cannot find module"); };
  assert.throws(() => loadPlaywright(missing), /MINORI_PLAYWRIGHT_MODULE/u);
});

test("シナリオは機能マップの画面とレシピに対応し、既定の関数を持つ", async () => {
  const map = JSON.parse(await readFile(path.join(repositoryRoot, "docs/harness/feature-map.json"), "utf8"));
  const screenIds = new Set(map.screens.map((screen) => screen.id));
  const recipeFeatures = new Set(map.recipes.map((recipe) => recipe.feature));
  const readme = await readFile(path.join(repositoryRoot, ".agents/skills/verify/features/README.md"), "utf8");
  const names = (await readdir(path.join(repositoryRoot, scenariosDirectory))).filter((name) => name.endsWith(".mjs"));
  assert.ok(names.length >= 3);
  for (const name of names) {
    const scenario = await import(pathToFileURL(path.join(repositoryRoot, scenariosDirectory, name)).href);
    assert.equal(typeof scenario.default, "function", name);
    for (const screen of scenario.screens) assert.ok(screenIds.has(screen), `${name}: ${screen}`);
    if (scenario.feature !== "screens") assert.ok(recipeFeatures.has(scenario.feature), `${name}: ${scenario.feature}`);
    assert.match(readme, new RegExp(`\\| \`${name.replace(/\.mjs$/u, "")}\` \\|`, "u"), `${name} が README のシナリオ表にない`);
  }
});

test("スモークはパラメータ付きの画面を開かない", async () => {
  const map = JSON.parse(await readFile(path.join(repositoryRoot, "docs/harness/feature-map.json"), "utf8"));
  const targets = smokeTargets(map);
  assert.ok(targets.length > 0);
  assert.equal(targets.some((screen) => /[:*]/u.test(screen.path)), false);
  assert.equal(targets.length, map.screens.filter((screen) => !/[:*]/u.test(screen.path)).length);
});

test("launch は run.json を書いてから設定と秘密値を作り、その後の失敗はすべて cleanup で片付ける", async () => {
  const source = await readFile(path.join(repositoryRoot, "scripts/verify-app.mjs"), "utf8");
  const launch = source.slice(source.indexOf("async function launch("), source.indexOf("async function check("));
  const runWritten = launch.indexOf("await writeRun(run);");
  const guard = launch.indexOf("try {");
  assert.ok(runWritten > 0 && guard > runWritten, "run.json を書く前に try が始まっている、または run.json を書いていない");
  for (const setup of ["loadDevelopmentConfig(", ".dev.vars.development", "startProcesses("]) {
    assert.ok(launch.indexOf(setup) > guard, `${setup} が cleanup の対象外`);
  }
  assert.match(launch.slice(guard), /catch \(error\) \{\s*await cleanup\(\{ "run-id": runId \}\);\s*throw error;/u);
});

test("合成モードのAPI設定は生成した入口を使い、本番の入口とremoteには触れない", async () => {
  const original = await loadDevelopmentConfig();
  const plain = localApiConfig(original, { webOrigin: "http://localhost:15173", assetsDirectory: "/tmp/assets", root: "/repo" });
  const synthetic = localApiConfig(original, { webOrigin: "http://localhost:15173", assetsDirectory: "/tmp/assets", syntheticEntry: "/repo/.artifacts/verify-app/r1/state/synthetic-entry.mjs", root: "/repo" });
  assert.equal(plain.main, "/repo/apps/api/src/index.ts");
  assert.equal(synthetic.main, "/repo/.artifacts/verify-app/r1/state/synthetic-entry.mjs");
  assert.equal(synthetic.env.development.vars.AUTH_EMAIL_DELIVERY, "test-only");
  assert.equal(synthetic.env.development.d1_databases.every((database) => database.remote === false), true);
  assert.equal(synthetic.env.development.r2_buckets.every((bucket) => bucket.remote === false), true);
});

test("合成モードの入口は構文が正しく、外部へ送らず、受信箱と合成Providerだけを差し込む", async () => {
  const source = syntheticEntrySource({ root: "/repo" });
  const directory = await mkdtemp(path.join(tmpdir(), "verify-app-entry-"));
  try {
    const file = path.join(directory, "synthetic-entry.mjs");
    await writeFile(file, source);
    const checked = spawnSync(process.execPath, ["--check", file], { encoding: "utf8" });
    assert.equal(checked.status, 0, checked.stderr);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
  assert.match(source, /from "\/repo\/apps\/api\/src\/index\.ts"/u);
  assert.match(source, /sendVerificationEmail/u);
  assert.match(source, /deliverInvitation/u);
  assert.match(source, /verify_app_outbox/u);
  assert.match(source, /verify-app-synthetic/u);
  assert.doesNotMatch(source, /\bfetch\(\s*["'`]http/u);
  assert.doesNotMatch(source, /API_KEY|SECRET|process\.env/u);
  assert.deepEqual(SYNTHETIC_FEATURES, ["mail", "seisaku", "youroku", "geki", "nurie", "illust"]);
});

test("seed の確認は宛先をエスケープして利用者の件数を数える", () => {
  assert.equal(accountQuery("o'neil@example.invalid"), "SELECT COUNT(*) AS accounts FROM user WHERE email = 'o''neil@example.invalid';");
});

test("seed のメールは API と同じく前後の空白を除いて小文字にそろえ、値のない指定を拒否する", () => {
  assert.equal(normalizeEmail(" Foo@Example.Invalid "), "foo@example.invalid");
  assert.throws(() => normalizeEmail(true), /--email/u);
  assert.throws(() => normalizeEmail("  "), /--email/u);
});

test("シナリオ前の初期化は、マイグレーションが作る登録の回数表を空にする", async () => {
  const [, table] = /^DELETE FROM (\w+);$/u.exec(AUTH_RATE_LIMIT_RESET) ?? [];
  const directory = path.join(repositoryRoot, "packages/db/drizzle");
  const migrations = await Promise.all((await readdir(directory)).filter((file) => file.endsWith(".sql")).sort().map((file) => readFile(path.join(directory, file), "utf8")));
  const schema = migrations.join("\n");
  assert.match(schema, new RegExp(`CREATE TABLE [\`"]?${table}[\`"]? `, "u"));
  assert.doesNotMatch(schema, new RegExp(`(DROP TABLE|RENAME TO) [\`"]?${table}[\`"]?`, "u"));
  assert.equal(table, "auth_rate_limit_counters");
});

test("受信箱の読み取りは種類を限定し、宛先をエスケープして最新の1件だけを返す", () => {
  assert.deepEqual(OUTBOX_KINDS, ["verification", "invitation"]);
  const query = outboxQuery("invitation", "o'neil@example.invalid");
  assert.match(query, /kind = 'invitation'/u);
  assert.match(query, /recipient = 'o''neil@example\.invalid'/u);
  assert.match(query, /LIMIT 1;$/u);
  assert.throws(() => outboxQuery("sms", "a@example.invalid"), /verification \/ invitation/u);
  assert.deepEqual(parseD1Json(JSON.stringify([{ results: [{ url: "/verify-email?token=a" }], success: true }])), [{ url: "/verify-email?token=a" }]);
  assert.deepEqual(parseD1Json(JSON.stringify([{ results: [], success: true }])), []);
});

test("wrangler は pnpm を通さずに動かし、標準出力に wrangler の出力だけを出す", () => {
  const { command, args, cwd } = wranglerCommand(["--version"]);
  assert.equal(command, process.execPath, "シェルのシムを通さず、今の Node で wrangler の入口を動かす");
  assert.match(args[0], /[\\/]wrangler[\\/]bin[\\/]wrangler\.js$/u);
  assert.equal(cwd, path.join(repositoryRoot, "apps/api"));
  const result = spawnSync(command, args, { cwd, encoding: "utf8", env: { ...process.env, WRANGLER_SEND_METRICS: "false" } });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^\d+\.\d+\.\d+\n$/u);
});

test("証跡のURLは確認Tokenを残さない", () => {
  assert.equal(evidenceUrl("http://localhost:15173/verify-email?token=abc&returnTo=%2F"), "/verify-email?token=redacted&returnTo=%2F");
  assert.equal(evidenceUrl("http://localhost:15173/runs?x=1"), "/runs?x=1");
});

test("合成モードが必要なシナリオは、通常の run では理由を示して止まる", async () => {
  for (const name of ["auth-verify-email", "garden-invitation-accept", "garden-invitation-manage", "ai-mail-generate", "ai-mail-regenerate", "ai-mail-source-import", "ai-seisaku-regenerate", "ai-youroku-regenerate", "ai-geki-generate"]) {
    const scenario = await import(pathToFileURL(path.join(repositoryRoot, scenariosDirectory, `${name}.mjs`)).href);
    await assert.rejects(
      scenario.default({ run: { synthetic: false, seeded: [] }, expect: (condition, message) => { if (!condition) throw new Error(message); } }),
      /launch --synthetic/u,
      name,
    );
  }
});

const VERIFY_SCRIPTS = Object.freeze({
  verify: "pnpm lint && pnpm typecheck && pnpm test && pnpm build",
  lint: "oxlint --deny-warnings .",
  typegen: "react-router typegen",
  typecheck: "pnpm typegen && tsc -b --pretty false",
  test: "pnpm test:root && pnpm test:db",
  "test:root": "pnpm typegen && node --test tests/*.test.mjs",
  "test:db": "node --test tests/*.test.mjs",
  build: "tsc -b",
});

const ESC = String.fromCharCode(27);

function nodeTestTotals(tests, pass, fail) {
  return [`ℹ tests ${tests}`, "ℹ suites 0", `ℹ pass ${pass}`, `ℹ fail ${fail}`, "ℹ cancelled 0", "ℹ skipped 0", "ℹ todo 0"];
}

const PASSING_LOG = [
  `$ ${VERIFY_SCRIPTS.verify}`,
  `${ESC}[33m$ ${VERIFY_SCRIPTS.lint}${ESC}[0m`,
  `$ ${VERIFY_SCRIPTS.typecheck}`,
  `$ ${VERIFY_SCRIPTS.typegen}`,
  `$ ${VERIFY_SCRIPTS.test}`,
  `$ ${VERIFY_SCRIPTS["test:root"]}`,
  `$ ${VERIFY_SCRIPTS.typegen}`,
  "✔ a (1ms)",
  ...nodeTestTotals(3, 3, 0),
  `$ ${VERIFY_SCRIPTS["test:db"]}`,
  ...nodeTestTotals(2, 2, 0),
  `$ ${VERIFY_SCRIPTS.build}`,
].join("\n");

const FAILING_LOG = [
  `$ ${VERIFY_SCRIPTS.verify}`,
  `$ ${VERIFY_SCRIPTS.lint}`,
  `$ ${VERIFY_SCRIPTS.typecheck}`,
  `> ${VERIFY_SCRIPTS.test}`,
  `> ${VERIFY_SCRIPTS["test:root"]}`,
  "✔ a (1ms)",
  "✖ opens /verify-email?token=abc123 (2.5ms)",
  ...nodeTestTotals(2, 1, 1),
  "✖ failing tests:",
  "test at tests/a.test.mjs:1:1",
  "✖ opens /verify-email?token=abc123 (2.5ms)",
  " ELIFECYCLE  Test failed. See above for more details.",
].join("\r\n");

test("verify の検査は package.json の verify スクリプトから順に取り出す", () => {
  assert.deepEqual(verifySteps(VERIFY_SCRIPTS), ["lint", "typecheck", "test", "build"]);
  assert.deepEqual(verifySteps({}), []);
});

test("成功した verify のログから検査・テスト件数・内訳を要約する", () => {
  const summary = summarizeVerifyLog(PASSING_LOG, { scripts: VERIFY_SCRIPTS, exitCode: 0 });
  assert.deepEqual(summary.steps.map((step) => `${step.name}:${step.status}`), ["lint:成功", "typecheck:成功", "test:成功", "build:成功"]);
  assert.deepEqual(summary.testRuns.map((run) => `${run.script}:${run.tests}`), ["test:root:3", "test:db:2"]);
  assert.equal(summary.totals.tests, 5);
  assert.equal(summary.totals.fail, 0);
  assert.deepEqual(summary.failedTests, []);
  assert.deepEqual(summary.pnpmErrors, []);
});

test("失敗した verify は最後に始まった検査を失敗、以降を未実行とし、失敗したテスト名の Token を伏せる", () => {
  const summary = summarizeVerifyLog(FAILING_LOG, { scripts: VERIFY_SCRIPTS, exitCode: 1 });
  assert.deepEqual(summary.steps.map((step) => `${step.name}:${step.status}`), ["lint:成功", "typecheck:成功", "test:失敗", "build:未実行"]);
  assert.deepEqual(summary.failedTests, ["opens /verify-email?token=redacted"]);
  assert.deepEqual(summary.pnpmErrors, ["ELIFECYCLE  Test failed. See above for more details."]);
  assert.equal(summary.totals.fail, 1);
});

function tapTotals(tests, pass, fail) {
  return [`# tests ${tests}`, "# suites 0", `# pass ${pass}`, `# fail ${fail}`, "# cancelled 0", "# skipped 0", "# todo 0", "# duration_ms 12.3"];
}

const TAP_PASSING_LOG = [
  `$ ${VERIFY_SCRIPTS.verify}`,
  `$ ${VERIFY_SCRIPTS.lint}`,
  `$ ${VERIFY_SCRIPTS.typecheck}`,
  `$ ${VERIFY_SCRIPTS.test}`,
  `$ ${VERIFY_SCRIPTS["test:root"]}`,
  "TAP version 13",
  "# Subtest: a",
  "ok 1 - a",
  "  ---",
  "  duration_ms: 1.2",
  "  ...",
  "# Subtest: todo later",
  "not ok 2 - todo later # TODO",
  "# Subtest: skipped one",
  "ok 3 - skipped one # SKIP",
  "1..3",
  ...tapTotals(3, 3, 0),
  `$ ${VERIFY_SCRIPTS["test:db"]}`,
  "TAP version 13",
  ...tapTotals(2, 2, 0),
  `$ ${VERIFY_SCRIPTS.build}`,
].join("\n");

const TAP_FAILING_LOG = [
  `$ ${VERIFY_SCRIPTS.verify}`,
  `$ ${VERIFY_SCRIPTS.lint}`,
  `$ ${VERIFY_SCRIPTS.typecheck}`,
  `$ ${VERIFY_SCRIPTS.test}`,
  `$ ${VERIFY_SCRIPTS["test:root"]}`,
  "TAP version 13",
  "# Subtest: tests/a.test.mjs",
  "    # Subtest: opens /verify-email?token=abc123",
  "    not ok 1 - opens /verify-email?token=abc123",
  "      ---",
  "      error: 'boom'",
  "      ...",
  "not ok 1 - tests/a.test.mjs",
  "ok 2 - b",
  ...tapTotals(2, 1, 1),
  " ELIFECYCLE  Test failed. See above for more details.",
].join("\n");

test("ファイルへ流した TAP 形式のログからも、件数と失敗したテスト名を集計する", () => {
  const passing = summarizeVerifyLog(TAP_PASSING_LOG, { scripts: VERIFY_SCRIPTS, exitCode: 0 });
  assert.deepEqual(passing.testRuns.map((run) => `${run.script}:${run.tests}:${run.pass}:${run.fail}`), ["test:root:3:3:0", "test:db:2:2:0"]);
  assert.equal(passing.totals.tests, 5);
  assert.deepEqual(passing.failedTests, [], "TODO と SKIP は失敗に数えない");
  const failing = summarizeVerifyLog(TAP_FAILING_LOG, { scripts: VERIFY_SCRIPTS, exitCode: 1 });
  assert.equal(failing.totals.fail, 1);
  assert.deepEqual(failing.failedTests, ["opens /verify-email?token=redacted", "tests/a.test.mjs"]);
  assert.deepEqual(failing.steps.map((step) => `${step.name}:${step.status}`), ["lint:成功", "typecheck:成功", "test:失敗", "build:未実行"]);
});

test("終了コードがない verify のログは成功として扱わない", () => {
  const summary = summarizeVerifyLog(PASSING_LOG, { scripts: VERIFY_SCRIPTS });
  assert.equal(summary.steps.every((step) => step.status === "実行（結果未確認）"), true);
  const report = renderReport({ run: reportRun(), scenarios: [], verify: summary, verifyLog: ".artifacts/verify.log", root: "/repo" });
  assert.match(report, /- \[ \] `pnpm verify`: 終了コード未指定（`--verify-exit` で渡す。成功として扱わない）/u);
});

test("verify の終了コードは 0〜255 の整数だけを受け付ける", () => {
  assert.equal(parseExitCode(undefined), null);
  assert.equal(parseExitCode("0"), 0);
  assert.equal(parseExitCode("1"), 1);
  assert.throws(() => parseExitCode(true), /0〜255/u);
  assert.throws(() => parseExitCode("-1"), /0〜255/u);
  assert.throws(() => parseExitCode("1000"), /0〜255/u);
});

test("Token はクエリとフラグメントのどちらでも伏せる", () => {
  assert.equal(redactTokens("/a?token=x&b=1 /invitation/i#token=y"), "/a?token=redacted&b=1 /invitation/i#token=redacted");
});

function reportRun() {
  return {
    runId: "20261116T000000Z-abc123",
    git: { head: "0123abc", dirty: false },
    evidenceDirectory: "/repo/.artifacts/verify-app/20261116T000000Z-abc123/evidence",
    seeded: [{ email: "verify-secret@example.invalid", password: "verify-only-supersecret", name: "検証ユーザー" }],
  };
}

function reportScenarios() {
  const base = "/repo/.artifacts/verify-app/20261116T000000Z-abc123/evidence";
  return [
    {
      directory: `${base}/20261116T000001Z-aaaaaa-screens-smoke`,
      result: {
        scenario: "screens-smoke",
        status: "passed",
        viewport: { width: 1280, height: 800 },
        steps: [
          { name: "ログイン画面", screen: "login", url: "/login", screenshot: "01.png" },
          { name: "確認 | 再送", screen: "verify-email", url: "/verify-email?token=leak", screenshot: "02.png" },
        ],
        consoleErrors: [],
        serverErrors: [],
        error: null,
      },
    },
    {
      directory: `${base}/20261116T000002Z-bbbbbb-home-signed-in`,
      result: {
        scenario: "home-signed-in",
        status: "failed",
        viewport: { width: 320, height: 640 },
        steps: [{ name: "ホーム", screen: "home", url: "/", screenshot: "01.png" }],
        consoleErrors: ["GET /invitation/x#token=leak2 failed"],
        serverErrors: ["500 http://localhost:15173/api/x"],
        error: "Error: 見出しがない\n    at scenario.mjs:1:1",
      },
    },
  ];
}

test("report は PR テンプレートの「検証成果物」と同じ見出しを同じ順に出す", async () => {
  const template = await readFile(path.join(repositoryRoot, ".github/PULL_REQUEST_TEMPLATE.md"), "utf8");
  const section = template.slice(template.indexOf("## 検証成果物"), template.indexOf("\n## ", template.indexOf("## 検証成果物") + 1));
  const expected = section.split("\n").filter((line) => /^#{2,3} /u.test(line));
  const verify = summarizeVerifyLog(PASSING_LOG, { scripts: VERIFY_SCRIPTS, exitCode: 0 });
  const report = renderReport({ run: reportRun(), scenarios: reportScenarios(), verify, verifyLog: ".artifacts/verify.log", root: "/repo" });
  assert.deepEqual(report.split("\n").filter((line) => /^#{2,3} /u.test(line)), expected);
  assert.deepEqual(expected, ["## 検証成果物", "### テスト結果", "### 操作手順と結果", "### スクリーンショット", "### 状態遷移図"]);
});

test("report はテスト結果・シナリオごとの操作表・スクリーンショットのパスを出し、秘密値と画像を含めない", () => {
  const verify = summarizeVerifyLog(PASSING_LOG, { scripts: VERIFY_SCRIPTS, exitCode: 0 });
  const report = renderReport({ run: reportRun(), scenarios: reportScenarios(), verify, verifyLog: ".artifacts/verify.log", root: "/repo" });
  const lines = report.split("\n");
  assert.ok(lines.includes("- [x] `pnpm verify`: 終了コード 0（成功）。ログ `.artifacts/verify.log`"));
  assert.ok(lines.includes("- 検査: lint 成功、typecheck 成功、test 成功、build 成功"));
  assert.ok(lines.includes("- テスト件数: 5 件（成功 5 / 失敗 0 / スキップ 0）。内訳 test:root 3、test:db 2"));
  assert.ok(lines.includes("- 失敗した検査: なし"));
  assert.ok(lines.includes("#### screens-smoke（成功、1280x800）"));
  assert.ok(lines.includes("#### home-signed-in（失敗、320x640）"));
  assert.ok(lines.includes("| # | 操作 | 画面 | URL | スクリーンショット |"));
  assert.ok(lines.includes("| 1 | ログイン画面 | login | `/login` | `01.png` |"));
  assert.ok(lines.includes("| 2 | 確認 \\| 再送 | verify-email | `/verify-email?token=redacted` | `02.png` |"));
  assert.ok(lines.includes("- 証跡: `.artifacts/verify-app/20261116T000000Z-abc123/evidence/20261116T000001Z-aaaaaa-screens-smoke/summary.md`"));
  assert.ok(lines.includes("- コンソールエラー: 1 件 / 5xx 応答: 1 件"));
  assert.ok(lines.includes("- `GET /invitation/x#token=redacted failed`"));
  assert.ok(lines.includes("- 失敗: `Error: 見出しがない`"));
  assert.ok(lines.includes("- run / コミット: `20261116T000000Z-abc123` / `0123abc`"));
  assert.ok(lines.includes("- `.artifacts/verify-app/20261116T000000Z-abc123/evidence/20261116T000001Z-aaaaaa-screens-smoke/02.png`"));
  assert.ok(lines.includes("- `.artifacts/verify-app/20261116T000000Z-abc123/evidence/20261116T000002Z-bbbbbb-home-signed-in/failure.png`"));
  assert.doesNotMatch(report, /leak|supersecret|verify-secret@|AUTH_SECRET|password/u);
  assert.doesNotMatch(report, /!\[/u);
  assert.doesNotMatch(report, /\/repo\//u);
});

test("report は verify のログもシナリオもないときに未実行と明示する", () => {
  const report = renderReport({ run: reportRun(), scenarios: [], verify: null, root: "/repo" });
  assert.match(report, /- \[ \] `pnpm verify` のログを渡していない（`--verify-log` で渡す。未実行として扱う）/u);
  assert.match(report, /この run にシナリオの証跡がない/u);
  assert.match(report, /この run で撮ったもの:\n\n- なし/u);
});

const CHANGED_TESTS_DIFF = [
  "diff --git a/tests/a.test.mjs b/tests/a.test.mjs",
  "index 111..222 100644",
  "--- a/tests/a.test.mjs",
  "+++ b/tests/a.test.mjs",
  "@@ -10,1 +10,2 @@",
  "-test('古い名前', () => {",
  "+test(\"新しい名前\", () => {",
  "+  assert.equal(1, 1);",
  "+  const sample = \"+test('文字列の中の名前', () => {})\";",
  "+  await t.test(\"入れ子のテスト\", () => {});",
  "diff --git a/apps/api/tests/b.test.mjs b/apps/api/tests/b.test.mjs",
  "new file mode 100644",
  "--- /dev/null",
  "+++ b/apps/api/tests/b.test.mjs",
  "@@ -0,0 +1,3 @@",
  "+import test from \"node:test\";",
  "+test(`テンプレートの名前`, () => {});",
  "+test(\"引用符 \\\" を含む名前\", async (t) => {});",
  "diff --git a/tests/gone.test.mjs b/tests/gone.test.mjs",
  "deleted file mode 100644",
  "--- a/tests/gone.test.mjs",
  "+++ /dev/null",
  "@@ -1,1 +0,0 @@",
  "-test(\"消したテスト\", () => {});",
  "diff --git a/tests/helpers/min-dom.mjs b/tests/helpers/min-dom.mjs",
  "--- a/tests/helpers/min-dom.mjs",
  "+++ b/tests/helpers/min-dom.mjs",
  "@@ -1 +1 @@",
  "-export const a = 1;",
  "+export const a = 2;",
  "diff --git a/scripts/verify-app.mjs b/scripts/verify-app.mjs",
  "--- a/scripts/verify-app.mjs",
  "+++ b/scripts/verify-app.mjs",
  "@@ -1 +1 @@",
  "+test(\"テストではないファイルの行\")",
].join("\n");

test("差分から、テストのファイルと追加・削除したテスト名をファイルごとに取り出す", () => {
  assert.deepEqual(summarizeChangedTests(CHANGED_TESTS_DIFF), [
    { file: "apps/api/tests/b.test.mjs", status: "added", added: ["テンプレートの名前", "引用符 \\\" を含む名前"], removed: [] },
    { file: "tests/a.test.mjs", status: "modified", added: ["新しい名前", "入れ子のテスト"], removed: ["古い名前"] },
    { file: "tests/gone.test.mjs", status: "deleted", added: [], removed: ["消したテスト"] },
    { file: "tests/helpers/min-dom.mjs", status: "modified", added: [], removed: [] },
  ]);
  assert.deepEqual(summarizeChangedTests(""), []);
});

test("report は追加・変更したテストを一覧にし、起点を取れないときは空欄を成功に見せない", () => {
  const changedTests = summarizeChangedTests(CHANGED_TESTS_DIFF);
  const listed = renderReport({ run: reportRun(), scenarios: [], verify: summarizeVerifyLog(PASSING_LOG, { scripts: VERIFY_SCRIPTS, exitCode: 0 }), verifyLog: ".artifacts/verify.log", changedTests, root: "/repo" });
  assert.match(listed, /- 追加・変更したテスト（origin\/main からの差分）:\n  - `apps\/api\/tests\/b\.test\.mjs`/u);
  assert.match(listed, /  - `tests\/a\.test\.mjs`（変更）: 追加「新しい名前」「入れ子のテスト」、削除「古い名前」/u);
  assert.match(listed, /  - `tests\/gone\.test\.mjs`（削除）: 削除「消したテスト」/u);
  assert.match(listed, /  - `apps\/api\/tests\/b\.test\.mjs`（追加）: 追加「テンプレートの名前」/u);
  assert.match(listed, /  - `tests\/helpers\/min-dom\.mjs`（変更）\n/u);
  const none = renderReport({ run: reportRun(), scenarios: [], verify: summarizeVerifyLog(PASSING_LOG, { scripts: VERIFY_SCRIPTS, exitCode: 0 }), verifyLog: ".artifacts/verify.log", changedTests: [], root: "/repo" });
  assert.match(none, /- 追加・変更したテスト（origin\/main からの差分）: なし/u);
  const unknown = renderReport({ run: reportRun(), scenarios: [], verify: summarizeVerifyLog(PASSING_LOG, { scripts: VERIFY_SCRIPTS, exitCode: 0 }), verifyLog: ".artifacts/verify.log", root: "/repo" });
  assert.match(unknown, /- 追加・変更したテスト: 比較の起点を取れない/u);
});

test("テストを対象外のパスへ移したときも、旧パスで消えたテスト名を出す", async (t) => {
  const { mkdtemp, mkdir, writeFile, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { execFileSync } = await import("node:child_process");
  const root = await mkdtemp(path.join(tmpdir(), "changed-tests-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const run = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd: root });
  run("init", "-q", "-b", "main");
  await mkdir(path.join(root, "tests"));
  await mkdir(path.join(root, "src"));
  const body = 'import test from "node:test";\ntest("移したテスト", () => {});\n' + "// filler\n".repeat(20);
  await writeFile(path.join(root, "tests/foo.test.mjs"), body);
  run("add", ".");
  run("commit", "-q", "-m", "base");
  run("mv", "tests/foo.test.mjs", "src/foo.mjs");
  run("commit", "-q", "-m", "move");
  assert.deepEqual(await collectChangedTests("HEAD~1", { root }), [
    { file: "tests/foo.test.mjs", status: "deleted", added: [], removed: ["移したテスト"] },
  ]);
  assert.equal(await collectChangedTests("no-such-ref", { root }), null);
});

test("suite はシナリオのディレクトリにある全シナリオを名前順に回し、合成モード用の owner を seed する", async () => {
  const files = (await readdir(path.join(repositoryRoot, scenariosDirectory))).filter((file) => file.endsWith(".mjs"));
  const names = await listScenarioNames();
  assert.equal(names.length, files.length);
  assert.deepEqual(names, [...names].sort());
  for (const name of ["ai-mail-generate", "auth-verify-email", "garden-invitation-accept", "screens-smoke"]) assert.ok(names.includes(name), name);
  assert.deepEqual({ ...SUITE_OWNER }, { verified: true, garden: "検証ひまわり園", role: "owner" });
});

test("--ai-env は呼び出し元のAI受付設定だけをAPIの vars へ渡し、足りないときは起動しない", async () => {
  const config = JSON.stringify({ mail: { providerId: "synthetic" } });
  const aiVars = aiEnvVars({ AI_PUBLISHED_FEATURES: "mail", AI_FEATURE_CONFIG: config, OTHER: "x" });
  assert.deepEqual(aiVars, { AI_PUBLISHED_FEATURES: "mail", AI_FEATURE_CONFIG: config });
  const local = localApiConfig(await loadDevelopmentConfig(), { webOrigin: "http://localhost:15174", assetsDirectory: "/tmp/assets", aiVars, root: "/repo" });
  assert.equal(local.main, "/repo/apps/api/src/index.ts");
  assert.equal(local.env.development.vars.AI_PUBLISHED_FEATURES, "mail");
  assert.equal(local.env.development.vars.AI_FEATURE_CONFIG, config);
  const closed = localApiConfig(await loadDevelopmentConfig(), { webOrigin: "http://localhost:15174", assetsDirectory: "/tmp/assets", root: "/repo" });
  assert.equal("AI_PUBLISHED_FEATURES" in closed.env.development.vars, false);
  for (const environment of [{ AI_PUBLISHED_FEATURES: "mail" }, { AI_PUBLISHED_FEATURES: "", AI_FEATURE_CONFIG: config }]) {
    assert.throws(() => aiEnvVars(environment), /--ai-env/u);
  }
});

class FakeLocator {
  async waitFor({ state = "visible" } = {}) {
    if (state === "never") throw new Error("timeout");
    return "waited";
  }
  async click() {
    return "clicked";
  }
  async fill() {
    return "filled";
  }
}

function fakePage() {
  return {
    locator: () => new FakeLocator(),
    async goto() {
      return "navigated";
    },
    async waitForURL() {
      return "url";
    },
    async waitForFunction() {
      return "function";
    },
    async waitForResponse() {
      return "response";
    },
  };
}

test("step の前に判定が1つもなければ、step 名つきで失敗にする", () => {
  const ledger = createCheckLedger();
  assert.throws(() => ledger.settle("home › 最初の画面"), /step「home › 最初の画面」の前に、この画面を確かめた判定が1つもない/u);
  ledger.expect(true, "通る");
  ledger.expect(true, "通る");
  assert.equal(ledger.settle("2つ確かめた画面"), 2);
  assert.throws(() => ledger.settle("続けて撮っただけの画面"), /続けて撮っただけの画面/u);
});

test("expect は数えたうえで、偽なら止める", () => {
  const ledger = createCheckLedger();
  assert.throws(() => ledger.expect(false, "401 のはず"), /^Error: 401 のはず$/u);
  assert.equal(ledger.settle("失敗した判定も数える"), 1);
});

test("操作より前の判定は、操作の後の step の判定に数えない", async () => {
  const page = fakePage();
  await playScenario(page, async (ledger) => {
    await page.locator("h1").waitFor();
    await page.locator("button").click();
    assert.throws(() => ledger.settle("押した後の画面"), /最後の操作（goto・click・fill など）の後に/u);
    await page.goto("/settings");
    await page.locator("input").fill("x");
    ledger.expect(true, "入力の前の判定");
    await page.locator("input").fill("y");
    assert.throws(() => ledger.settle("入力し直した画面"), /入力し直した画面/u);
    await page.locator("h1").waitFor();
    assert.equal(ledger.settle("入力の後に確かめた画面"), 1);
  });
});

test("locator.waitFor・page.waitForURL・page.waitForFunction を成功したときだけ判定として数える", async () => {
  const page = fakePage();
  await playScenario(page, async (ledger) => {
    await page.waitForResponse();
    assert.throws(() => ledger.settle("応答を待っただけ"), /応答を待っただけ/u);
    assert.equal(await page.locator("missing").waitFor({ state: "never" }).then(() => true, () => false), false);
    assert.throws(() => ledger.settle("待ちの失敗を握りつぶした画面"), /待ちの失敗を握りつぶした画面/u);
    assert.equal(await page.locator("h1").waitFor(), "waited");
    assert.equal(await page.waitForURL(), "url");
    assert.equal(await page.waitForFunction(), "function");
    assert.equal(ledger.settle("見出しと URL を確かめた画面"), 3);
  });
});

test("シナリオが終わると、成功でも失敗でも数えるための差し替えを元に戻す", async () => {
  const page = fakePage();
  const originals = { waitFor: FakeLocator.prototype.waitFor, click: FakeLocator.prototype.click, goto: page.goto, waitForURL: page.waitForURL };
  const assertRestored = () => {
    assert.equal(FakeLocator.prototype.waitFor, originals.waitFor);
    assert.equal(FakeLocator.prototype.click, originals.click);
    assert.equal(page.goto, originals.goto);
    assert.equal(page.waitForURL, originals.waitForURL);
  };
  await playScenario(page, async () => {
    assert.notEqual(FakeLocator.prototype.waitFor, originals.waitFor);
  });
  assertRestored();
  await assert.rejects(playScenario(page, async () => {
    throw new Error("シナリオの失敗");
  }), /^Error: シナリオの失敗$/u);
  assertRestored();
});

test("expectSoftly は判定として数え、偽でもその場では止めず、シナリオの最後にまとめて失敗にする", async () => {
  const page = fakePage();
  await assert.rejects(playScenario(page, async (ledger) => {
    ledger.expectSoftly(false, "幅 320 の見出しが孤立している");
    ledger.expectSoftly(true, "幅 1280 は問題ない");
    assert.equal(ledger.settle("2幅を測った画面"), 2);
    ledger.expectSoftly(false, "iPhone の重なり 1 件");
    assert.equal(ledger.settle("端末の画面"), 1);
  }), (error) => {
    assert.equal(error.message, "あとでまとめて確かめた判定のうち 2 件が成り立たなかった:\n幅 320 の見出しが孤立している\niPhone の重なり 1 件");
    return true;
  });
  await playScenario(page, async (ledger) => {
    ledger.expectSoftly(true, "問題ない");
  });
});

test("途中で止まったシナリオも、それまでの expectSoftly の失敗を失わずに出す", async () => {
  await assert.rejects(playScenario(fakePage(), async (ledger) => {
    ledger.expectSoftly(false, "幅 320 の重なり 1 件");
    ledger.settle("撮った画面");
    ledger.settle("判定のない画面");
  }), (error) => {
    assert.match(error.message, /^step「判定のない画面」の前に/u);
    assert.match(error.message, /\n\nあとでまとめて確かめた判定のうち 1 件が成り立たなかった:\n幅 320 の重なり 1 件$/u);
    assert.match(error.cause.message, /^step「判定のない画面」の前に/u);
    return true;
  });
});
