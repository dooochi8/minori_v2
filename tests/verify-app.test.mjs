import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

import { loadDevelopmentConfig } from "../scripts/cloudflare-dev.mjs";
import {
  DEFAULT_PORTS,
  ROLES,
  doctorChecks,
  loadPlaywright,
  localApiConfig,
  newRunId,
  parseArgs,
  parseViewport,
  renderSummary,
  repositoryRoot,
  runPaths,
  scenariosDirectory,
  seedStatements,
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
  assert.equal(targets.some((screen) => screen.path.includes(":")), false);
  assert.equal(targets.length, map.screens.filter((screen) => !screen.path.includes(":")).length);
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
