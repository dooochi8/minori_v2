import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { SEISAKU_FIXTURES, SEISAKU_OUTPUT_FIELDS } from "../../packages/contracts/dist/index.js";

const [url, inputSHA, outputDirectory] = process.argv.slice(2);
const origin = new URL(url).origin;
assert.equal(new URL(url).hostname, "127.0.0.1");
assert.equal(new URL(url).protocol, "http:");
assert.match(inputSHA, /^[a-f0-9]{40}$/u);
assert.ok(path.isAbsolute(outputDirectory));
const require = createRequire(import.meta.url);
const packageRoot = "/Users/norihitohirano/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules";
const { chromium } = require(`${packageRoot}/playwright`);
const executablePath = "/Users/norihitohirano/Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell";
await mkdir(path.join(outputDirectory, "videos"), { recursive: true });
const steps = [];
const note = (name, value = {}) => { const item = { name, at: new Date().toISOString(), ...value }; steps.push(item); console.log(JSON.stringify(item)); };
const report = { ok: false, inputSHA, origin, stage: "Run接続前半。保存・共有の検証ではない", recording: { continuous: true, montage: false, width: 1280, height: 800 }, steps };
const browser = await chromium.launch({ headless: true, executablePath, slowMo: 60 });
let context;
try {
  report.browserVersion = browser.version();
  context = await browser.newContext({ viewport: { width: 1280, height: 800 }, permissions: ["clipboard-read", "clipboard-write"], recordVideo: { dir: path.join(outputDirectory, "videos"), size: { width: 1280, height: 800 } } });
  await context.route("**/*", (route) => {
    const target = new URL(route.request().url());
    return target.origin === origin || ["blob:", "data:"].includes(target.protocol) ? route.continue() : route.abort("blockedbyclient");
  });
  const page = await context.newPage();
  const video = page.video();
  const errors = [];
  const posts = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("dialog", (dialog) => { void dialog.accept(); });
  page.on("request", (request) => {
    const target = new URL(request.url());
    if (request.method() === "POST" && target.pathname.startsWith("/api/v1/")) posts.push({ path: target.pathname, body: request.postDataJSON() });
  });
  page.setDefaultTimeout(20000);
  await page.goto(`${origin}/login`);
  await page.locator("#email").fill("owner@example.test");
  await page.locator("#password").fill("local-only-preview-password");
  const login = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/auth/sign-in/email");
  await page.getByRole("button", { name: "ログイン", exact: true }).click();
  assert.equal((await login).status(), 200);
  await page.goto(`${origin}/ai/seisaku`);
  const gardens = page.getByLabel("利用する園を選択");
  await gardens.waitFor();
  const options = await gardens.locator("option").evaluateAll((entries) => entries.map((entry) => ({ value: entry.value, text: entry.textContent })));
  assert.equal(options.length, 2);
  const selectedGarden = options[1].value;
  await gardens.selectOption(selectedGarden);
  note("non-first-garden", { options, selectedGarden });
  const fixture = SEISAKU_FIXTURES[0];
  const fields = () => SEISAKU_OUTPUT_FIELDS.map((field) => page.locator(`#seisaku-${field}`).inputValue());
  async function confirm(source = fixture.input.sourceMaterials) {
    await page.locator("#seisaku-source-materials").fill(source);
    await page.locator("#seisaku-target-age").fill(fixture.input.targetAge);
    await page.locator("#seisaku-season").fill(fixture.input.season);
    await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
    await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
  }
  async function completed() {
    await page.waitForFunction(() => document.querySelector("#seisaku-title")?.value.length > 0);
    await page.getByText("AIの下書きを取得しました。内容と安全注意を確認して編集してください。", { exact: true }).waitFor();
    const runId = new URL(page.url()).searchParams.get("runId");
    assert.ok(runId);
    const response = await context.request.get(`${origin}/api/v1/ai-runs/${runId}`);
    assert.equal(response.status(), 200);
    const run = await response.json();
    assert.equal(run.status, "succeeded");
    return run;
  }
  assert.equal(posts.length, 0);
  await confirm();
  assert.equal(posts.length, 0, "確認だけでは受付しない");
  await page.getByRole("button", { name: "製作レシピを生成", exact: true }).click();
  const first = await completed();
  assert.equal(first.organization_id, selectedGarden);
  assert.deepEqual(JSON.parse(first.result.content), fixture.draft);
  assert.deepEqual(await Promise.all(fields()), SEISAKU_OUTPUT_FIELDS.map((field) => fixture.draft[field]));
  assert.equal(posts.length, 1);
  note("generated-nine-fields", { runId: first.run_id, reference: first.result.reference, organizationId: selectedGarden, status: first.status, settlement: first.settlement_status });
  const edited = { ...fixture.draft, title: "先生が整えた製作", steps: " \n一緒に丸める\n並べて遊ぶ\n ", arrangement: "" };
  for (const field of ["title", "steps", "arrangement"]) await page.locator(`#seisaku-${field}`).fill(edited[field]);
  await page.getByRole("button", { name: "入力に戻る", exact: true }).click();
  assert.deepEqual(await Promise.all(fields()), SEISAKU_OUTPUT_FIELDS.map((field) => edited[field]));
  await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
  await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
  await page.getByRole("button", { name: "製作レシピを再生成", exact: true }).click();
  await page.waitForFunction((oldRun) => new URL(location.href).searchParams.get("runId") !== oldRun, first.run_id);
  const regenerated = await completed();
  assert.notEqual(regenerated.run_id, first.run_id);
  assert.deepEqual(await Promise.all(fields()), SEISAKU_OUTPUT_FIELDS.map((field) => edited[field]));
  assert.equal(posts.length, 2);
  assert.match(posts[1].path, new RegExp(`/ai-runs/${first.run_id}/regenerations$`, "u"));
  await page.getByRole("button", { name: "タイトルをコピー", exact: true }).click();
  await page.getByText("タイトルをコピーしました。", { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), edited.title);
  note("regeneration-preserved-edits-and-copy", { runId: regenerated.run_id, parentRunId: first.run_id, edited });
  await page.screenshot({ path: path.join(outputDirectory, "edited-after-regeneration.png"), fullPage: true });
  const restoreURL = page.url();
  await page.reload();
  const reloaded = await completed();
  assert.equal(await gardens.inputValue(), selectedGarden);
  assert.equal(reloaded.run_id, regenerated.run_id);
  assert.deepEqual(await Promise.all(fields()), SEISAKU_OUTPUT_FIELDS.map((field) => fixture.draft[field]), "未保存の手動編集はreloadで復元したと主張しない");
  note("reload-restored-authorized-run-in-non-first-garden", { url: restoreURL, runId: reloaded.run_id });
  await gardens.selectOption(options[0].value);
  await page.getByRole("button", { name: "編集を続ける", exact: true }).click();
  assert.equal(await gardens.inputValue(), selectedGarden);
  await gardens.selectOption(options[0].value);
  await page.getByRole("button", { name: "破棄して園を切り替える", exact: true }).click();
  await page.waitForFunction(() => document.querySelector("#seisaku-title")?.value === "");
  assert.equal(new URL(page.url()).searchParams.has("runId"), false);
  assert.equal(new URL(page.url()).searchParams.has("organizationId"), false);
  assert.equal(await page.locator("#seisaku-source-materials").inputValue(), "");
  note("garden-switch-cleared-body-and-run-locator");
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.screenshot({ path: path.join(outputDirectory, "narrow.png"), fullPage: true });
  await page.setViewportSize({ width: 1280, height: 800 });
  for (const kind of ["refused", "empty", "failed", "unknown", "max"]) {
    await page.goto(`${origin}/ai/seisaku`);
    await page.locator("#seisaku-source-materials").waitFor();
    const count = posts.length;
    await confirm(`${fixture.input.sourceMaterials} fixture-${kind}`);
    await page.getByRole("button", { name: "製作レシピを生成", exact: true }).click();
    if (kind === "max") {
      const result = await completed();
      assert.ok(SEISAKU_OUTPUT_FIELDS.every((field) => JSON.parse(result.result.content)[field].length === 4096));
      assert.ok((await Promise.all(fields())).every((value) => value.length === 4096));
    } else {
      const message = { refused: "この入力ではレシピを生成できませんでした。素材や条件を見直してください。", empty: "レシピの本文が空でした。素材や条件を確認してください。", failed: "レシピの生成に失敗しました。時間をおいて再生成してください。", unknown: "生成の受付状況を確認中です。再送や再生成はできません。" }[kind];
      await page.getByText(message, { exact: true }).waitFor();
      assert.ok((await Promise.all(fields())).every((value) => value === ""));
    }
    if (kind === "unknown") {
      assert.equal(await page.locator(".seisaku-compose-generate").isDisabled(), true);
      await page.waitForTimeout(1100);
    }
    assert.equal(posts.length, count + 1);
    note(`seisaku-${kind}`, { runId: new URL(page.url()).searchParams.get("runId"), postCount: posts.length - count });
  }
  assert.equal(posts.some((entry) => /drafts|shares/u.test(entry.path)), false);
  assert.deepEqual(errors, []);
  report.posts = posts;
  report.restoreURL = restoreURL;
  report.firstRunId = first.run_id;
  report.regeneratedRunId = regenerated.run_id;
  await context.close(); context = null;
  report.video = path.join(outputDirectory, "continuous-run.webm");
  await video.saveAs(report.video);
  const playerPath = path.join(outputDirectory, "player.html");
  await writeFile(playerPath, '<video src="continuous-run.webm" controls muted></video>');
  const playerContext = await browser.newContext();
  const player = await playerContext.newPage();
  await player.goto(pathToFileURL(playerPath).href);
  await player.locator("video").evaluate((element) => element.play());
  await player.waitForFunction(() => document.querySelector("video").currentTime > 1);
  report.playback = await player.locator("video").evaluate((element) => ({ duration: element.duration, currentTime: element.currentTime, width: element.videoWidth, height: element.videoHeight, error: element.error?.message ?? null }));
  await playerContext.close();
  report.ok = true;
} catch (error) {
  report.error = error.stack;
  process.exitCode = 1;
  note("failed", { message: error.message });
} finally {
  if (context) await context.close();
  await browser.close();
  await writeFile(path.join(outputDirectory, "result.json"), JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify({ ok: report.ok, video: report.video, error: report.error }));
}
