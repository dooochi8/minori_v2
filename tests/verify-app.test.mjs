import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

import { DRIVE_SECONDS, REMEASURE_RUNS } from "../scripts/drive-shards.mjs";
import { loadDevelopmentConfig } from "../scripts/cloudflare-dev.mjs";
import {
  AUTH_RATE_LIMIT_RESET,
  CLIENT_ERROR_REPORT_LIMIT_RESET,
  DEFAULT_PORTS,
  OUTBOX_KINDS,
  ROLES,
  accountQuery,
  normalizeEmail,
  doctorChecks,
  evidenceUrl,
  loadPlaywright,
  localApiConfig,
  newRunId,
  outboxQuery,
  parseArgs,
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
  parseVerifyLog,
  assertKnownOptions,
  localEntrySource,
  verifySteps,
  aiEnvVars,
  syntheticAiVars,
  writeDurations,
} from "../scripts/verify-app.mjs";
import { parseAiWorkerConfig } from "../apps/api/dist/transport/ai-runs/worker-runtime.js";
import { smokeTargets } from "../.agents/skills/verify/scenarios/screens-smoke.mjs";
import { HOME_RESTART, consoleProblem, createRandom, distinctProblems, failureDisplayTexts, fingerprint, linkTargets, parseWalkOptions, pickLink, randomWalk, renderWalk, screenMatcher, uiProblem } from "../.agents/skills/verify/scenarios/support/random-walk.mjs";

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
  const config = localApiConfig(original, { webOrigin: "http://localhost:15174", assetsDirectory: "/tmp/assets", entry: "/repo/.artifacts/verify-app/r1/state/local-entry.mjs", root: "/repo" });
  const development = config.env.development;
  assert.equal(config.main, "/repo/.artifacts/verify-app/r1/state/local-entry.mjs");
  assert.deepEqual(development.secrets.required, ["AUTH_SECRET", "VERIFY_APP_D1_TOKEN"]);
  assert.deepEqual(original.env.development.secrets.required, ["AUTH_SECRET"]);
  const synthetic = localApiConfig(original, { webOrigin: "http://localhost:15174", assetsDirectory: "/tmp/assets", entry: "/repo/entry.mjs", synthetic: true, root: "/repo" });
  assert.deepEqual(synthetic.env.development.secrets.required, ["AUTH_SECRET", "VERIFY_APP_D1_TOKEN", "AI_KEY_ENCRYPTION_KEY_V1"], "園の API キーの登録は、外部へ出ない合成モードでだけ開く");
  assert.equal("VERIFY_APP_D1_TOKEN" in development.vars, false);
  assert.throws(() => localApiConfig(original, { webOrigin: "http://localhost:15174", assetsDirectory: "/tmp/assets", root: "/repo" }), /entry/u);
  assert.equal(development.vars.AUTH_TRUSTED_ORIGIN, "http://localhost:15174");
  assert.equal(development.vars.AUTH_EMAIL_DELIVERY, "unavailable");
  assert.equal(development.vars.ORGANIZATION_APPLICATIONS, "open");
  assert.equal(original.env.development.vars.ORGANIZATION_APPLICATIONS, undefined);
  assert.equal(development.vars.IOS_MIN_APP_RELEASE, "1.2 (30)");
  assert.equal(original.env.development.vars.IOS_MIN_APP_RELEASE, undefined);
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
    viewport: { width: 393, height: 659 },
    device: "iPhone 16",
    matrix: "webkit-iphone",
    browser: { name: "webkit", version: "26.6" },
    startedAt: "t0",
    finishedAt: "t1",
    steps: [{ name: "開く", screen: "home", url: "/", screenshot: "01.png" }],
    retakeOf: "20261116T000001Z-aaaaaa-s",
    recording: { trace: "trace.zip", videos: ["video.webm", "video-2.webm"] },
    consoleErrors: ["boom"],
    serverErrors: [],
    notes: [{ heading: "たどった経路", lines: ["- seed: 7"] }],
    error: "Error: x",
  });
  assert.match(summary, /結果: 失敗/u);
  assert.match(summary, /- 画面サイズ: 393x659（端末 iPhone 16）（リリースマトリクスの行 webkit-iphone）\n- ブラウザ: webkit 26\.6\n/u);
  assert.match(summary, /- 撮り直し: 判定に使わない。判定した実行は `\.\.\/20261116T000001Z-aaaaaa-s\/summary\.md`/u);
  assert.match(summary, /- trace: \[trace\.zip\]\(trace\.zip\)（https:\/\/trace\.playwright\.dev に落とすか、`npx playwright show-trace trace\.zip` で開く）/u);
  assert.match(summary, /- 動画: \[video\.webm\]\(video\.webm\)、\[video-2\.webm\]\(video-2\.webm\)/u);
  assert.match(summary, /未コミットの変更あり/u);
  assert.match(summary, /\| 1 \| 開く \| home \| `\/` \| \[01\.png\]\(01\.png\) \|/u);
  assert.match(summary, /- `boom`/u);
  assert.match(summary, /## たどった経路\n\n- seed: 7\n\n## 失敗/u);
});

function axeResult() {
  return {
    scenario: "s",
    status: "passed",
    runId: "r1",
    git: { head: "abc", dirty: false },
    viewport: { width: 1280, height: 800 },
    browser: { name: "chromium", version: "153.0" },
    startedAt: "t0",
    finishedAt: "t1",
    steps: [
      { name: "開く", screen: "home", url: "/", screenshot: "01.png", axe: { file: "01.axe.json", counts: { critical: 0, serious: 1, moderate: 1, minor: 0, unknown: 0 }, rules: [{ id: "color-contrast", impact: "serious", help: "色", nodes: 2 }, { id: "region", impact: "moderate", help: "領域", nodes: 1 }] } },
      { name: "設定", screen: "settings", url: "/settings", screenshot: "02.png", axe: { file: "02.axe.json", counts: { critical: 0, serious: 0, moderate: 0, minor: 0, unknown: 0 }, rules: [] } },
    ],
    retakeOf: null,
    recording: null,
    axe: { version: "4.14.1" },
    consoleErrors: [],
    serverErrors: [],
    notes: [],
    error: null,
  };
}

test("--axe で回した summary は step ごとの違反件数と axe.json へのリンク、規則ごとの節を出す", () => {
  const lines = renderSummary(axeResult()).split("\n");
  assert.ok(lines.includes("- a11y 違反（axe-core 4.14.1、検査 2 step、step ごとの規則の延べ数）: serious 1・moderate 1"));
  assert.ok(lines.includes("| # | 操作 | 画面 | URL | スクリーンショット | a11y 違反 |"));
  assert.ok(lines.includes("| 1 | 開く | home | `/` | [01.png](01.png) | [serious 1・moderate 1](01.axe.json) |"));
  assert.ok(lines.includes("| 2 | 設定 | settings | `/settings` | [02.png](02.png) | [0](02.axe.json) |"));
  assert.ok(lines.includes("## a11y 違反（axe-core 4.14.1）"));
  assert.ok(lines.includes("| serious | `color-contrast` | 2 | 1 | 色 |"));
});

test("--axe なしの summary と report は a11y の列も行も出さない", () => {
  const checked = axeResult();
  const plain = { ...checked, axe: null, steps: checked.steps.map((step) => ({ name: step.name, screen: step.screen, url: step.url, screenshot: step.screenshot })) };
  const summary = renderSummary(plain);
  assert.doesNotMatch(summary, /a11y/u);
  assert.ok(summary.split("\n").includes("| # | 操作 | 画面 | URL | スクリーンショット |"));
  const report = renderReport({ run: reportRun(), scenarios: [{ directory: "/repo/.artifacts/verify-app/r/evidence/x-s", result: plain }], verify: null, root: "/repo" });
  assert.doesNotMatch(report, /a11y/u);
});

test("report は --axe で回したシナリオの違反件数と一覧の出し方を示す", () => {
  const report = renderReport({ run: reportRun(), scenarios: [{ directory: "/repo/.artifacts/verify-app/r/evidence/x-s", result: axeResult() }], verify: null, root: "/repo" });
  assert.ok(report.split("\n").includes("- a11y 違反（axe-core 4.14.1、検査 2 step、step ごとの規則の延べ数）: serious 1・moderate 1。一覧は `pnpm drive axe`"));
});

test("Playwright が見つからないときは場所の指定方法を示す", () => {
  const missing = () => { throw new Error("Cannot find module"); };
  assert.throws(() => loadPlaywright(missing), /MINORI_PLAYWRIGHT_MODULE/u);
});

async function readFeatureMap() {
  return JSON.parse(await readFile(path.join(repositoryRoot, "docs/harness/feature-map.json"), "utf8"));
}

const EXPLORE_DIRECTORY = "explore";

async function scenarioFiles(directory) {
  return (await readdir(path.join(repositoryRoot, scenariosDirectory, directory))).filter((name) => name.endsWith(".mjs")).map((name) => path.posix.join(directory, name));
}

test("シナリオは機能マップの画面とレシピに対応し、既定の関数を持つ", async () => {
  const map = await readFeatureMap();
  const screenIds = new Set(map.screens.map((screen) => screen.id));
  const recipeFeatures = new Set(map.recipes.map((recipe) => recipe.feature));
  const readme = await readFile(path.join(repositoryRoot, ".agents/skills/verify/features/README.md"), "utf8");
  const fuzzing = await readFile(path.join(repositoryRoot, "docs/harness/fuzzing.md"), "utf8");
  const suiteNames = await scenarioFiles("");
  const exploreNames = await scenarioFiles(EXPLORE_DIRECTORY);
  assert.ok(suiteNames.length >= 3);
  assert.ok(exploreNames.length >= 1);
  for (const name of [...suiteNames, ...exploreNames]) {
    const scenario = await import(pathToFileURL(path.join(repositoryRoot, scenariosDirectory, name)).href);
    assert.equal(typeof scenario.default, "function", name);
    for (const screen of scenario.screens) assert.ok(screenIds.has(screen), `${name}: ${screen}`);
    if (scenario.feature !== "screens") assert.ok(recipeFeatures.has(scenario.feature), `${name}: ${scenario.feature}`);
    const listing = exploreNames.includes(name) ? { text: fuzzing, where: "docs/harness/fuzzing.md の表" } : { text: readme, where: "README のシナリオ表" };
    assert.match(listing.text, new RegExp(`\\| \`${name.replace(/\.mjs$/u, "")}\` \\|`, "u"), `${name} が ${listing.where}にない`);
  }
});

test("探索シナリオは suite と CI の drive に入らず、run で名前を指定して回す", async () => {
  const names = await listScenarioNames();
  assert.equal(names.some((name) => name.startsWith(EXPLORE_DIRECTORY)), false);
  assert.ok(!names.includes("ui-random-walk"));
  const walk = await import(pathToFileURL(path.join(repositoryRoot, scenariosDirectory, EXPLORE_DIRECTORY, "ui-random-walk.mjs")).href);
  await assert.rejects(
    walk.default({ run: { synthetic: false }, options: {}, expect: (condition, message) => { if (!condition) throw new Error(message); } }),
    /launch --synthetic/u,
  );
});

function featureMapGraph(map, extraLinks = {}) {
  const shell = map.navigation.flatMap((navigation) => navigation.items.map((item) => item.to));
  const links = new Map(map.screens.map((screen) => [screen.path, [...new Set([...shell, ...screen.ui.links, ...(extraLinks[screen.path] ?? [])])]]));
  return (pathname) => (links.get(pathname) ?? []).map((href) => ({ href, name: href }));
}

async function walkGraph({ seed, steps, linksOf, matcher, shuffle = false }) {
  let current = "/";
  const route = [];
  await randomWalk({
    seed,
    steps,
    route,
    look: async () => {
      const candidates = linksOf(current);
      return { path: current, late: [], candidates: shuffle ? [...candidates].reverse() : candidates };
    },
    follow: async (link) => {
      const from = matcher(current);
      current = link.href;
      const screen = matcher(current);
      return { to: current, screen, problems: screen === null ? [uiProblem("off-map", from, current)] : [] };
    },
  });
  return route;
}

test("ランダムウォークは同じ seed なら機能マップの上で同じ経路をたどり、リンクの並び順に左右されない", async () => {
  const map = await readFeatureMap();
  const linksOf = featureMapGraph(map);
  const matcher = screenMatcher(map.screens);
  const route = (entries) => entries.map((entry) => `${entry.from}→${entry.to}`);
  const first = await walkGraph({ seed: 20261216, steps: 40, linksOf, matcher });
  const second = await walkGraph({ seed: 20261216, steps: 40, linksOf, matcher, shuffle: true });
  const other = await walkGraph({ seed: 20261217, steps: 40, linksOf, matcher });
  assert.equal(first.length, 40);
  assert.deepEqual(route(second), route(first));
  assert.notDeepEqual(route(other), route(first));
  assert.ok(new Set(first.map((entry) => entry.screen)).size >= 4, "40 歩で4画面以上を訪れる");
  assert.deepEqual(first.flatMap((entry) => entry.problems), []);
});

test("ランダムウォークは機能マップにない画面への到達を元の画面の問題にし、リンクのない画面からはホームへ戻る", async () => {
  const map = await readFeatureMap();
  const matcher = screenMatcher(map.screens);
  const broken = await walkGraph({ seed: 1, steps: 30, linksOf: () => [{ kind: "click", href: "/no-such-screen", name: "壊れたリンク" }], matcher });
  assert.deepEqual(broken[0].problems, [{ token: "off-map", screen: "home", detail: "/no-such-screen" }]);
  assert.equal(fingerprint(broken[0].problems[0]), "ui home;off-map;-");
  assert.equal(fingerprint(broken[1].problems[0]), "ui -;off-map;-");
  assert.throws(() => uiProblem("timeout", "home", "x"), /UI の失敗のトークンではない: timeout/u);
  assert.deepEqual(distinctProblems([uiProblem("console-error", "home", "a"), uiProblem("console-error", "home", "a"), uiProblem("console-error", "runs", "a")]), [uiProblem("console-error", "home", "a"), uiProblem("console-error", "runs", "a")]);
  const stranded = await walkGraph({ seed: 1, steps: 2, linksOf: () => [], matcher });
  assert.deepEqual(stranded.map((entry) => entry.link), [HOME_RESTART, HOME_RESTART]);
  assert.deepEqual(stranded.map((entry) => entry.screen), ["home", "home"]);
});

test("歩いたあとに届いた問題は、その前の歩に足す", async () => {
  const route = [];
  const late = [[], [uiProblem("console-error", "home", "遅れたエラー")]];
  let looks = 0;
  await randomWalk({
    seed: 3,
    steps: 2,
    route,
    look: async () => ({ path: "/", late: late[looks++], candidates: [] }),
    follow: async () => ({ to: "/", screen: "home", problems: [] }),
  });
  assert.deepEqual(route.map((entry) => entry.problems.map((problem) => problem.detail)), [["遅れたエラー"], []]);
});

test("候補のリンクは同じオリジンで、別ウィンドウ・ダウンロード・同じページの見出しへのリンクを除く", () => {
  const here = new URL("http://localhost:15173/settings?tab=a");
  const anchor = (index, url, extra = {}) => ({ index, url, name: `L${index}`, newWindow: false, download: false, ...extra });
  assert.deepEqual(linkTargets([
    anchor(0, "http://localhost:15173/runs?x=1#top"),
    anchor(1, "https://example.com/"),
    anchor(2, "http://localhost:15173/legal/terms", { newWindow: true }),
    anchor(3, "http://localhost:15173/export", { download: true }),
    anchor(4, "http://localhost:15173/settings?tab=a#main"),
    anchor(5, "http://localhost:15173/settings?tab=b#main"),
    anchor(6, ""),
  ], here), [
    { kind: "click", href: "/runs?x=1", name: "L0", index: 0 },
    { kind: "click", href: "/settings?tab=b", name: "L5", index: 5 },
  ]);
});

test("失敗表示は error で終わる class の見えている要素のうち、role=alert の内にも外にもないもの", () => {
  const element = (text, extra = {}) => ({ classes: ["form-message", "form-message--error"], visible: true, text, insideAlert: false, containsAlert: false, ...extra });
  assert.deepEqual(failureDisplayTexts([
    element("知らせない失敗"),
    element("alert の中", { insideAlert: true }),
    element("alert を含む", { containsAlert: true }),
    element("隠れている", { visible: false }),
    element(""),
    element("区切りが違う", { classes: ["errors-list"] }),
    element("ブロック要素", { classes: ["ai-history-entry__error"] }),
    element("単語の終わり", { classes: ["shared-artifacts-inline-error"] }),
    element("危険ボタン", { classes: ["danger-button"] }),
  ]), ["知らせない失敗", "ブロック要素", "単語の終わり"]);
});

test("コンソールのエラーは数え、ブラウザが出す 4xx の読み込み失敗と error 以外は数えない", () => {
  assert.deepEqual(consoleProblem("error", "boom", "home"), uiProblem("console-error", "home", "boom"));
  assert.equal(consoleProblem("error", "Failed to load resource: the server responded with a status of 403 (Forbidden)", "members"), null);
  assert.deepEqual(consoleProblem("error", "Failed to load resource: the server responded with a status of 500 (Internal Server Error)", "runs")?.token, "console-error");
  assert.equal(consoleProblem("warning", "boom", "home"), null);
});

test("画面の照合は固定の区切りを引数より優先し、該当がなければ null（/* の画面には当てない）", () => {
  const matcher = screenMatcher([
    { id: "home", path: "/" },
    { id: "run", path: "/runs/:runId" },
    { id: "runs", path: "/runs" },
    { id: "shared-form", path: "/ai/shared-form" },
    { id: "feature", path: "/ai/:featureId" },
    { id: "not-found", path: "/*" },
  ]);
  assert.equal(matcher("/"), "home");
  assert.equal(matcher("/runs/"), "runs");
  assert.equal(matcher("/runs/abc"), "run");
  assert.equal(matcher("/ai/shared-form"), "shared-form");
  assert.equal(matcher("/ai/mail"), "feature");
  assert.equal(matcher("/runs/abc/extra"), null);
  assert.equal(matcher("/x.y"), null);
  const tie = screenMatcher([{ id: "a", path: "/:kind/new" }, { id: "b", path: "/runs/:runId" }]);
  assert.equal(tie("/runs/new"), "b");
});

test("乱数は seed で決まり、リンクは名前と行き先で重複を除いて（先に出たものを残して）から選ぶ", () => {
  const draw = (seed) => Array.from({ length: 5 }, createRandom(seed));
  assert.deepEqual(draw(42), draw(42));
  assert.notDeepEqual(draw(42), draw(43));
  assert.ok(draw(7).every((value) => value >= 0 && value < 1));
  const fixed = () => 0.99;
  const picked = pickLink(fixed, [{ href: "/b", name: "B", index: 0 }, { href: "/a", name: "A", index: 1 }, { href: "/b", name: "B", index: 3 }]);
  assert.deepEqual(picked, { href: "/b", name: "B", index: 0 });
  assert.equal(pickLink(fixed, []), null);
});

test("ランダムウォークの引数は seed・歩数・役割を検査し、seed を省くと時刻から作る", () => {
  assert.deepEqual(parseWalkOptions({}, { now: () => 2 ** 32 + 5 }), { seed: 5, steps: 30, role: "owner" });
  assert.deepEqual(parseWalkOptions({ seed: "0", steps: "500", role: "member" }), { seed: 0, steps: 500, role: "member" });
  for (const [options, message] of [
    [{ seed: true }, /--seed/u],
    [{ seed: "-1" }, /--seed/u],
    [{ seed: String(2 ** 32) }, /--seed/u],
    [{ steps: "0" }, /--steps/u],
    [{ steps: "501" }, /--steps/u],
    [{ role: "operator" }, /--role/u],
  ]) assert.throws(() => parseWalkOptions(options), message, JSON.stringify(options));
});

test("ランダムウォークの記録は seed・画面サイズ・再実行のコマンド・画面 ID の列と、歩ごとの経路と fingerprint を表にする", () => {
  const lines = renderWalk({ seed: 9, steps: 2, role: "admin", viewport: { width: 320, height: 640 }, startScreen: "home" }, [
    { index: 1, from: "/", link: { href: "/runs", name: "AI結果" }, to: "/runs", screen: "runs", problems: [] },
    { index: 2, from: "/runs", link: { href: "/x|y", name: "壊れた" }, to: "/x|y", screen: null, problems: [uiProblem("off-map", "runs", "/x|y"), uiProblem("console-error", null, "boom")] },
  ]);
  assert.equal(lines[0], "- seed: `9` / 役割: admin / 歩数: 2 / 画面サイズ: 320x640");
  assert.equal(lines[1], "- 再実行: `node scripts/verify-app.mjs run explore/ui-random-walk --seed 9 --steps 2 --role admin --viewport 320x640`");
  assert.equal(lines[2], "- 画面 ID の列: home → runs → ?");
  assert.equal(lines[3], "- 問題のあった歩: 1 / 2");
  assert.equal(lines.at(-2), "| 1 | `/` | AI結果（`/runs`） | `/runs` | runs | — |");
  assert.equal(lines.at(-1), "| 2 | `/runs` | 壊れた（`/x\\|y`） | `/x\\|y` | — | `ui runs;off-map;-` /x\\|y<br>`ui -;console-error;-` boom |");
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
  for (const setup of ["loadDevelopmentConfig(", "LOCAL_DEV_VARS_FILE", "startProcesses("]) {
    assert.ok(launch.indexOf(setup) > guard, `${setup} が cleanup の対象外`);
  }
  assert.match(launch.slice(guard), /catch \(error\) \{\s*await cleanup\(\{ "run-id": runId \}\);\s*throw error;/u);
});

test("合成モードのAPI設定はメールを run の受信箱へ書き、remoteには触れない", async () => {
  const original = await loadDevelopmentConfig();
  const synthetic = localApiConfig(original, { webOrigin: "http://localhost:15173", assetsDirectory: "/tmp/assets", entry: "/repo/.artifacts/verify-app/r1/state/local-entry.mjs", synthetic: true, root: "/repo" });
  assert.equal(synthetic.main, "/repo/.artifacts/verify-app/r1/state/local-entry.mjs");
  assert.equal(synthetic.env.development.vars.AUTH_EMAIL_DELIVERY, "test-only");
  assert.equal(synthetic.env.development.d1_databases.every((database) => database.remote === false), true);
  assert.equal(synthetic.env.development.r2_buckets.every((bucket) => bucket.remote === false), true);
});

async function assertEntrySyntax(source) {
  const directory = await mkdtemp(path.join(tmpdir(), "verify-app-entry-"));
  try {
    const file = path.join(directory, "local-entry.mjs");
    await writeFile(file, source);
    const checked = spawnSync(process.execPath, ["--check", file], { encoding: "utf8" });
    assert.equal(checked.status, 0, checked.stderr);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test("通常の入口は本番の入口をそのまま使い、D1 の窓口だけを先に受ける", async () => {
  const source = localEntrySource({ synthetic: false, root: "/repo" });
  await assertEntrySyntax(source);
  assert.match(source, /import worker from "\/repo\/apps\/api\/src\/index\.ts"/u);
  assert.match(source, /import \{ withVerifyAppD1 \} from "\/repo\/scripts\/verify-app-d1\.mjs"/u);
  assert.match(source, /export default withVerifyAppD1\(worker\);\n$/u);
  assert.match(source, /^export \* from "\/repo\/apps\/api\/src\/index\.ts";$/mu, "deploy と同じ Durable Object を出す");
  assert.doesNotMatch(source, /createApp|verify_app_outbox|process\.env/u);
});

test("合成モードの入口は構文が正しく、外部へ送らず、deploy と同じ Worker に受信箱と D1 の窓口だけを差し込む", async () => {
  const source = localEntrySource({ synthetic: true, root: "/repo" });
  await assertEntrySyntax(source);
  assert.match(source, /import \{ createWorker \} from "\/repo\/apps\/api\/src\/index\.ts"/u);
  assert.match(source, /const worker = createWorker\(\{ outbox \}, \(\) => "outbox", createLocalAiKeyServices\(\)\);\n/u);
  assert.match(source, /import \{ createLocalAiKeyServices \} from "\/repo\/scripts\/verify-app-ai-keys\.mjs"/u);
  assert.match(source, /export default withVerifyAppD1\(worker\);\n$/u);
  assert.match(source, /^export \* from "\/repo\/apps\/api\/src\/index\.ts";$/mu, "deploy と同じ Durable Object を出す");
  assert.match(source, /sendVerificationEmail/u);
  assert.match(source, /deliverInvitation/u);
  assert.match(source, /verify_app_outbox/u);
  assert.doesNotMatch(source, /createApp|Provider|provider|dispatch|Dispatch|FIXTURES|publishFeatures|aiAcceptance/u);
  assert.doesNotMatch(source, /\bfetch\(\s*["'`]http/u);
  assert.doesNotMatch(source, /API_KEY|SECRET|process\.env/u);
});

test("--dispatch-hold を付けた合成モードの入口だけが、同じ Worker を結果の保存の保留で包む", async () => {
  const source = localEntrySource({ synthetic: true, dispatchHold: true, root: "/repo" });
  await assertEntrySyntax(source);
  assert.match(source, /import \{ withDispatchHold \} from "\/repo\/scripts\/dispatch-hold\.mjs";\n/u);
  assert.match(source, /export default withVerifyAppD1\(withDispatchHold\(worker\)\);\n$/u);
  assert.doesNotMatch(source, /createApp|Provider|provider|FIXTURES|publishFeatures|aiAcceptance|process\.env/u);
  assert.throws(() => localEntrySource({ synthetic: false, dispatchHold: true, root: "/repo" }), /--dispatch-hold は --synthetic と一緒に使う/u);
});

test("合成モードのAI設定は apps/api をビルドしてから作り、--ai-env と同じ vars へ入れる", async () => {
  const built = [];
  const aiVars = await syntheticAiVars(repositoryRoot, { build: (root) => built.push(root) });
  assert.deepEqual(built, [repositoryRoot]);
  assert.deepEqual(Object.keys(aiVars).sort(), ["AI_FEATURE_CONFIG", "AI_PUBLISHED_FEATURES"]);
  const local = localApiConfig(await loadDevelopmentConfig(), { webOrigin: "http://localhost:15173", assetsDirectory: "/tmp/assets", entry: "/repo/state/local-entry.mjs", synthetic: true, aiVars, root: "/repo" });
  const { AI_PUBLISHED_FEATURES, AI_FEATURE_CONFIG } = local.env.development.vars;
  assert.deepEqual({ AI_PUBLISHED_FEATURES, AI_FEATURE_CONFIG }, aiVars);
  assert.equal(parseAiWorkerConfig({ ...local.env.development.vars, FILES: {} }).kind, "configured");
});

test("合成モードのAI設定は apps/api の dist がない・古いと作り方を示して止まる", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "verify-app-no-dist-"));
  const skipBuild = { build: () => {} };
  try {
    await assert.rejects(syntheticAiVars(root, skipBuild), /pnpm typegen && pnpm exec tsc -b/u);
    const stale = path.join(root, "apps/api/dist/transport/ai-runs/worker-runtime.js");
    await mkdir(path.dirname(stale), { recursive: true });
    await writeFile(stale, "export function parseAiWorkerConfig() {}\n");
    await assert.rejects(syntheticAiVars(root, skipBuild), /dist が古い.*pnpm typegen && pnpm exec tsc -b/u);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("seed の確認は宛先をエスケープして利用者の件数を数える", () => {
  assert.equal(accountQuery("o'neil@example.invalid"), "SELECT COUNT(*) AS accounts FROM user WHERE email = 'o''neil@example.invalid';");
});

test("seed のメールは API と同じく前後の空白を除いて小文字にそろえ、値のない指定を拒否する", () => {
  assert.equal(normalizeEmail(" Foo@Example.Invalid "), "foo@example.invalid");
  assert.throws(() => normalizeEmail(true), /--email/u);
  assert.throws(() => normalizeEmail("  "), /--email/u);
});

test("シナリオ前の初期化は、マイグレーションが作る登録の回数表と画面のエラーの送信回数表を空にする", async () => {
  const directory = path.join(repositoryRoot, "packages/db/drizzle");
  const migrations = await Promise.all((await readdir(directory)).filter((file) => file.endsWith(".sql")).sort().map((file) => readFile(path.join(directory, file), "utf8")));
  const schema = migrations.join("\n");
  const tables = [AUTH_RATE_LIMIT_RESET, CLIENT_ERROR_REPORT_LIMIT_RESET].map((statement) => (/^DELETE FROM (\w+);$/u.exec(statement) ?? [])[1]);
  for (const table of tables) {
    assert.match(schema, new RegExp(`CREATE TABLE [\`"]?${table}[\`"]? `, "u"));
    assert.doesNotMatch(schema, new RegExp(`(DROP TABLE|RENAME TO) [\`"]?${table}[\`"]?`, "u"));
  }
  assert.deepEqual(tables, ["auth_rate_limit_counters", "client_error_report_limits"]);
});

test("受信箱の読み取りは種類を限定し、宛先をエスケープして最新の1件だけを返す", () => {
  assert.deepEqual(OUTBOX_KINDS, ["verification", "invitation"]);
  const query = outboxQuery("invitation", "o'neil@example.invalid");
  assert.match(query, /kind = 'invitation'/u);
  assert.match(query, /recipient = 'o''neil@example\.invalid'/u);
  assert.match(query, /LIMIT 1;$/u);
  assert.throws(() => outboxQuery("sms", "a@example.invalid"), /verification \/ invitation/u);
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
  for (const name of ["auth-verify-email", "garden-invitation-accept", "garden-invitation-manage", "garden-invitation-refusals", "ai-mail-generate", "ai-mail-regenerate", "ai-mail-source-import", "ai-seisaku-regenerate", "ai-youroku-regenerate", "ai-geki-generate", "ai-kotoba-generate", "ai-otayori-generate", "ai-denwa-generate", "ai-hiyari-generate", "ai-asobi-generate", "ai-hattatsu-generate", "ai-ehon-generate"]) {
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
        browser: { name: "chromium", version: "153.0" },
        steps: [
          { name: "ログイン画面", screen: "login", url: "/login", screenshot: "01.png" },
          { name: "確認 | 再送", screen: "verify-email", url: "/verify-email?token=leak", screenshot: "02.png" },
        ],
        retakeOf: "20261116T000000Z-zzzzzz-screens-smoke",
        recording: { trace: "trace.zip", videos: ["video.webm"] },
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
        browser: { name: "chromium", version: "153.0" },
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
  assert.ok(lines.includes("- 撮り直し: 判定に使わない（判定した実行は `20261116T000000Z-zzzzzz-screens-smoke`）"));
  assert.ok(lines.includes("- trace と動画: `trace.zip`・`video.webm`（summary.md と同じ場所）"));
  assert.equal(lines.filter((line) => line.startsWith("- trace と動画")).length, 1, "撮っていないシナリオには行を出さない");
  assert.equal(lines.filter((line) => line.startsWith("- 撮り直し")).length, 1, "判定した実行には撮り直しの行を出さない");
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

test("summary は撮っていない run に trace と動画の行を出さない", () => {
  const summary = renderSummary({
    scenario: "s",
    status: "passed",
    runId: "r1",
    git: { head: "abc", dirty: false },
    viewport: { width: 1280, height: 800 },
    browser: { name: "chromium", version: "153.0" },
    startedAt: "t0",
    finishedAt: "t1",
    steps: [],
    retakeOf: null,
    recording: null,
    consoleErrors: [],
    serverErrors: [],
    notes: [],
    error: null,
  });
  assert.doesNotMatch(summary, /trace|動画|撮り直し/u);
});

test("--ai-env は呼び出し元のAI受付設定だけをAPIの vars へ渡し、足りないときは起動しない", async () => {
  const config = JSON.stringify({ mail: { providerId: "synthetic" } });
  const aiVars = aiEnvVars({ AI_PUBLISHED_FEATURES: "mail", AI_FEATURE_CONFIG: config, OTHER: "x" });
  assert.deepEqual(aiVars, { AI_PUBLISHED_FEATURES: "mail", AI_FEATURE_CONFIG: config });
  const local = localApiConfig(await loadDevelopmentConfig(), { webOrigin: "http://localhost:15174", assetsDirectory: "/tmp/assets", entry: "/repo/state/local-entry.mjs", aiVars, root: "/repo" });
  assert.equal(local.env.development.vars.AI_PUBLISHED_FEATURES, "mail");
  assert.equal(local.env.development.vars.AI_FEATURE_CONFIG, config);
  const closed = localApiConfig(await loadDevelopmentConfig(), { webOrigin: "http://localhost:15174", assetsDirectory: "/tmp/assets", entry: "/repo/state/local-entry.mjs", root: "/repo" });
  assert.equal("AI_PUBLISHED_FEATURES" in closed.env.development.vars, false);
  for (const environment of [{ AI_PUBLISHED_FEATURES: "mail" }, { AI_PUBLISHED_FEATURES: "", AI_FEATURE_CONFIG: config }]) {
    assert.throws(() => aiEnvVars(environment), /--ai-env/u);
  }
});

test("--verify-log が pnpm verify の出力に見えなければ読めない入力にし、最初の手順で落ちたログは終了コードを渡せば受ける", () => {
  assert.throws(() => parseVerifyLog("関係のないログ\n", { scripts: VERIFY_SCRIPTS, exitCode: null }), /pnpm verify の出力に見えない/u);
  assert.throws(() => parseVerifyLog("関係のないログ\n", { scripts: VERIFY_SCRIPTS, exitCode: 0 }), /--verify-exit に終了コードを渡す/u);
  assert.equal(parseVerifyLog("ELIFECYCLE Command failed.\n", { scripts: VERIFY_SCRIPTS, exitCode: 1 }).testRuns.length, 0);
  assert.equal(parseVerifyLog(PASSING_LOG, { scripts: VERIFY_SCRIPTS, exitCode: null }).testRuns.length > 0, true);
});

test("--evidence の result.json が JSON として読めても結果の形でなければ、黙って除かず止まる", async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), "verify-app-result-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  for (const name of ["good", "bad"]) await mkdir(path.join(directory, name));
  await writeFile(path.join(directory, "good/result.json"), '{"scenario":"good","status":"passed","durationMs":1,"steps":[]}');
  for (const content of ["null", "{}", "[]", '{"scenario":"bad","status":"passed"}', '{"scenario":"bad","status":"passed","steps":[]}',
    '{"scenario":"bad","status":"passed","durationMs":1,"steps":[null]}',
    '{"scenario":"bad","status":"passed","durationMs":1,"steps":["home"]}',
    '{"scenario":"bad","status":"passed","durationMs":1,"steps":[{"name":"home"}]}',
    '{"scenario":"bad","status":"passed","durationMs":1,"steps":[{"name":1,"screenshot":"01.png"}]}',
    '{"scenario":"bad","status":"passed","durationMs":1,"steps":[{"name":"home","screenshot":"01.png","axe":{}}]}',
    '{"scenario":"bad","status":"passed","durationMs":1,"steps":[{"name":"home","screenshot":"01.png","axe":{"counts":{}}}]}',
    '{"scenario":"bad","status":"passed","durationMs":1,"steps":[],"axe":true}',
    '{"scenario":"bad","status":"passed","durationMs":1,"steps":[],"axe":{}}',
  ]) {
    await writeFile(path.join(directory, "bad/result.json"), content);
    for (const command of ["axe", "durations"]) {
      const result = spawnSync(process.execPath, [path.join(repositoryRoot, "scripts/verify-app.mjs"), command, "--evidence", directory], { encoding: "utf8" });
      assert.equal(result.status, 1, `${command} ${content}`);
      assert.match(result.stderr, /入力を読めない: .*bad\/result\.json（--evidence）: シナリオの結果の形ではない/u, `${command} ${content}`);
    }
  }
});

async function durationsFixture(t, results) {
  const directory = await mkdtemp(path.join(tmpdir(), "verify-app-durations-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const evidence = path.join(directory, "evidence");
  for (const [index, result] of results.entries()) {
    await mkdir(path.join(evidence, `run-${index}`), { recursive: true });
    await writeFile(path.join(evidence, `run-${index}/result.json`), JSON.stringify({ status: "passed", durationMs: 321_000, retakeOf: null, steps: [], ...result }));
  }
  const cli = (...args) => spawnSync(process.execPath, [path.join(repositoryRoot, "scripts/verify-app.mjs"), "durations", "--evidence", evidence, ...args], { encoding: "utf8" });
  return { cli, evidence, out: path.join(directory, "table.json") };
}

test("durations は --out のファイルに、測り直したシナリオの秒を入れた表を書き、測っていないシナリオの秒を残す", async (t) => {
  const { cli, out } = await durationsFixture(t, Array.from({ length: REMEASURE_RUNS }, () => ({ scenario: "ai-mail-order" })));
  const written = cli("--out", out);
  assert.equal(written.status, 0, written.stderr);
  assert.equal(written.stdout, "");
  const table = await readFile(out, "utf8");
  assert.deepEqual(JSON.parse(table), { ...DRIVE_SECONDS, "ai-mail-order": 321 });
  assert.equal(cli().stdout, table, "--out がなければ同じ表を標準出力に出す");
  for (const args of [["--out"], ["--out="]]) {
    const missing = cli(...args);
    assert.equal(missing.status, 1);
    assert.match(missing.stderr, /--out は書き出すファイルのパスを指定する/u);
  }
});

test("durations は、測った回数が足りず変えなかったシナリオを知らせ、同じ証跡を2回数えない", async (t) => {
  const { cli, evidence } = await durationsFixture(t, [{ scenario: "ai-mail-order" }]);
  const once = cli();
  assert.equal(once.status, 0, once.stderr);
  assert.deepEqual(JSON.parse(once.stdout), DRIVE_SECONDS);
  assert.match(once.stderr, /表の秒を変えなかったシナリオ（3 回以上要る）: ai-mail-order 1 回/u);
  const doubled = cli("--evidence", `${evidence},${evidence}/`);
  assert.equal(doubled.status, 1);
  assert.match(doubled.stderr, /--evidence に同じディレクトリが2回ある/u);
});

test("durations は、表に足せなかったシナリオが残れば名前を出して失敗し、足せたら終わる", async (t) => {
  const scenario = "not-in-table";
  const failed = await durationsFixture(t, [{ scenario, status: "failed" }]);
  const passed = await durationsFixture(t, [{ scenario }]);
  await assert.rejects(writeDurations({ evidence: failed.evidence, out: failed.out }, [scenario]), /所要時間の表にないシナリオ: not-in-table。撮り直しと --axe を除いて、成功した実行が1回要る/u);
  await writeDurations({ evidence: passed.evidence, out: passed.out }, [scenario]);
  assert.deepEqual(JSON.parse(await readFile(passed.out, "utf8")), { [scenario]: 321 });
});

test("run の記録が JSON として読めても形が違えば止まり、UTF-8 でないバイトを含む verify のログは読む", async (t) => {
  const runId = `shape-${process.pid}`;
  const directory = path.join(repositoryRoot, ".artifacts/verify-app", runId);
  t.after(() => rm(directory, { recursive: true, force: true }));
  await mkdir(directory, { recursive: true });
  const cli = (...args) => spawnSync(process.execPath, [path.join(repositoryRoot, "scripts/verify-app.mjs"), ...args], { encoding: "utf8" });
  for (const content of ["null", "{}", '{"runId":"x"}', '{"runId":"x","git":{}}']) {
    await writeFile(path.join(directory, "run.json"), content);
    const result = cli("report", "--run-id", runId);
    assert.equal(result.status, 1, content);
    assert.match(result.stderr, /入力を読めない: .*run\.json（--run-id shape-\d+）: run の記録の形ではない/u, content);
  }
  const log = path.join(directory, "verify.log");
  await writeFile(log, Buffer.concat([Buffer.from([0xff, 0x0a]), Buffer.from(PASSING_LOG)]));
  assert.match(cli("report", "--run-id", runId, "--verify-log", log).stderr, /run の記録の形ではない/u);
});

test("--help はどのコマンドでも使い方だけを出し、知らない引数は CLI の入口で止まる", () => {
  const cli = (...args) => spawnSync(process.execPath, [path.join(repositoryRoot, "scripts/verify-app.mjs"), ...args], { encoding: "utf8" });
  const help = cli("launch", "--help");
  assert.equal(help.status, 0);
  assert.match(help.stdout, /^使い方: /u);
  const unknown = cli("axe", "--evidnce", "x");
  assert.equal(unknown.status, 1);
  assert.match(unknown.stderr, /知らない引数: --evidnce/u);
});

test("知らない引数は、シナリオに渡す run を除いて止める", () => {
  assert.throws(() => assertKnownOptions("axe", { evidnce: "dir" }), /知らない引数: --evidnce/u);
  assertKnownOptions("run", { seed: "42" });
  assertKnownOptions("report", { "verify-log": "log", "run-id": "x" });
});

test("--evidence のカンマ区切りに空の要素があれば、残りの証跡だけで成功にせず使い方の誤りで止まる", async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), "verify-app-evidence-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  for (const evidence of [`${directory},`, `,${directory}`, `${directory},,${directory}`]) {
    const result = spawnSync(process.execPath, [path.join(repositoryRoot, "scripts/verify-app.mjs"), "axe", "--evidence", evidence], { encoding: "utf8" });
    assert.equal(result.status, 1, evidence);
    assert.match(result.stderr, /--evidence に空の要素がある/u, evidence);
  }
});
