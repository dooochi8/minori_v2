import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { SEISAKU_FIXTURES, SEISAKU_OUTPUT_FIELDS } from "../../packages/contracts/dist/index.js";

const [url, outputDirectory, selectedCase] = process.argv.slice(2);
const origin = new URL(url).origin;
assert.equal(new URL(url).hostname, "127.0.0.1");
assert.equal(new URL(url).protocol, "http:");
assert.ok(path.isAbsolute(outputDirectory));
await mkdir(outputDirectory, { recursive: true });
const sourceVersion = { head: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(), dirty: execFileSync("git", ["status", "--porcelain"], { encoding: "utf8" }).trim() !== "", node: process.version };
const require = createRequire(import.meta.url);
const { chromium } = require("/Users/norihitohirano/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright");
const executablePath = "/Users/norihitohirano/Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell";
const browser = await chromium.launch({ headless: true, executablePath, slowMo: 50 });
const report = { ok: false, sourceVersion, origin, ownerNodePid: process.pid, browserVersion: browser.version(), cases: [] };
const fixture = SEISAKU_FIXTURES[0];
const responseBodies = new WeakMap();
function bufferedJson(response) {
  const body = responseBodies.get(response.request());
  assert.ok(body, "real response body must be collected before browser navigation");
  return JSON.parse(body.toString("utf8"));
}
async function one(name, scenario) {
  if (selectedCase && !name.startsWith(selectedCase)) return;
  if (name.startsWith("quota-") && !selectedCase?.startsWith("quota-")) return;
  const directory = path.join(outputDirectory, name);
  await mkdir(directory, { recursive: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, permissions: ["clipboard-read", "clipboard-write"], recordVideo: { dir: directory, size: { width: 1280, height: 800 } } });
  let closing = false;
  const transportFailures = [];
  await context.route("**/*", async (route) => {
    const request = route.request();
    const target = new URL(request.url());
    try {
      if (target.origin !== origin && !["data:", "blob:"].includes(target.protocol)) return await route.abort("blockedbyclient");
      if (target.origin === origin && target.pathname.startsWith("/api/")) {
        const response = await route.fetch({ timeout: 180000, maxRedirects: 0 });
        const body = await response.body();
        responseBodies.set(request, body);
        console.log(JSON.stringify({ realBufferedResponse: true, method: request.method(), status: response.status(), path: target.pathname, bytes: body.length }));
        return await route.fulfill({ response, body });
      }
      return await route.continue();
    } catch (error) {
      if (!closing) transportFailures.push({ method: request.method(), path: target.pathname, error: String(error) });
      await route.abort("failed").catch(() => undefined);
    }
  });
  const page = await context.newPage();
  page.setDefaultTimeout(selectedCase && /^(?:receipt-|operation-|quota-|unsaved-|saved-)/u.test(selectedCase) ? 15000 : 180000);
  page.on("dialog", (dialog) => { void dialog.accept(); });
  const video = page.video();
  const value = { name, ok: false, sourceVersion };
  const panel = page.getByRole("region", { name: "下書きの編集と保存", exact: true });
  const posts = [];
  const releases = [];
  page.on("request", (request) => { const pathname = new URL(request.url()).pathname; if (request.method() === "POST" && pathname.startsWith("/api/v1/")) posts.push(pathname); });
  async function login(email = "owner@example.test") {
    await page.goto(`${origin}/login`);
    await page.locator("#email").fill(email);
    await page.locator("#password").fill("local-only-preview-password");
    const response = page.waitForResponse((item) => new URL(item.url()).pathname === "/api/auth/sign-in/email");
    await page.getByRole("button", { name: "ログイン", exact: true }).click();
    assert.equal((await response).status(), 200);
  }
  async function input(source = fixture.input.sourceMaterials) {
    await page.locator("#seisaku-source-materials").fill(source);
    await page.locator("#seisaku-target-age").fill(fixture.input.targetAge);
    await page.locator("#seisaku-season").fill(fixture.input.season);
    await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
    await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
  }
  async function prepare(nonFirstGarden = false) {
    await login();
    await page.goto(`${origin}/ai/seisaku`);
    const gardens = page.getByLabel("利用する園を選択");
    await gardens.waitFor();
    if (nonFirstGarden) {
      const options = await gardens.locator("option").evaluateAll((items) => items.map((item) => item.value));
      await gardens.selectOption(options[1]);
    }
    await input();
    const response = page.waitForResponse((item) => item.request().method() === "POST" && /\/artifacts\/[^/]+\/drafts$/u.test(new URL(item.url()).pathname)).then(bufferedJson);
    await page.getByRole("button", { name: "製作レシピを生成", exact: true }).click();
    const draft = await response;
    await panel.getByText("下書きを保存しました。", { exact: true }).waitFor();
    const runId = new URL(page.url()).searchParams.get("runId");
    return { draft, runId, runURL: page.url(), garden: await gardens.inputValue(), gardens };
  }
  async function holdCopy(draft) {
    let enter, release;
    const entered = new Promise((resolve) => { enter = resolve; });
    const released = new Promise((resolve) => { release = resolve; });
    releases.push(release);
    let status;
    await context.route(`**/api/v1/drafts/${draft.id}`, async (route) => {
      if (route.request().method() !== "GET") { await route.continue(); return; }
      const response = await route.fetch({ timeout: 180000 });
      status = response.status();
      assert.equal(status, 200);
      const body = await response.body();
      enter();
      await released;
      await route.fulfill({ response, body }).catch(() => undefined);
    });
    await page.evaluate(() => navigator.clipboard.writeText("late-copy-must-not-replace"));
    await panel.getByRole("button", { name: "コピー", exact: true }).click();
    let timeout;
    try { await Promise.race([entered, new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error("actual draft GET was not reached")), 180000); })]); }
    finally { clearTimeout(timeout); }
    return { release, status: () => status };
  }
  try {
    await scenario({ page, context, panel, posts, login, input, prepare, holdCopy, value });
    assert.deepEqual(transportFailures, []);
    value.ok = true;
  } catch (error) {
    value.error = error.stack;
    console.error(JSON.stringify({ name, failure: value.error }));
    report.ok = false;
    process.exitCode = 1;
    await page.screenshot({ path: path.join(directory, "failure.png"), fullPage: true }).catch(() => undefined);
  } finally {
    closing = true;
    value.transportFailures = transportFailures;
    for (const release of releases) release();
    await context.close();
    value.video = path.join(directory, "continuous.webm");
    await video.saveAs(value.video);
    report.cases.push(value);
    await writeFile(path.join(directory, "result.json"), JSON.stringify(value, null, 2) + "\n");
    console.log(JSON.stringify(value));
  }
}
try {
  for (const regenerate of [false, true]) {
    await one(`receipt-${regenerate ? "regenerated" : "initial"}-read-recovery`, async ({ page, context, panel, posts, prepare, login, input, value }) => {
      const labels = { title: "タイトル", materials: "材料", preparation: "準備", steps: "手順", duration: "時間", aim: "ねらい", safety_notes: "安全注意", how_to_play: "遊び方", arrangement: "アレンジ" };
      const expected = { title: `  ${regenerate ? "再生成" : "初回生成"}の保持するタイトル  `, materials: "材料１\n材料２  ", preparation: "  ", steps: "手順１\n\n手順２  ", duration: "  20分  ", aim: "ねらい\n  続き", safety_notes: "  安全注意  ", how_to_play: "遊び方\n続き  ", arrangement: "" };
      let oldRun = null;
      let garden;
      if (regenerate) {
        const prepared = await prepare(true); oldRun = prepared.runId; garden = prepared.garden;
        for (const field of SEISAKU_OUTPUT_FIELDS) await panel.getByRole("textbox", { name: labels[field], exact: true }).fill(expected[field]);
        await page.waitForTimeout(1200);
        await panel.getByText("下書きを保存しました。", { exact: true }).waitFor();
      } else {
        await login(); await page.goto(`${origin}/ai/seisaku`);
        const gardens = page.getByLabel("利用する園を選択"); await gardens.waitFor();
        const options = await gardens.locator("option").evaluateAll((items) => items.map((item) => item.value));
        await gardens.selectOption(options[1]); garden = await gardens.inputValue();
        for (const field of SEISAKU_OUTPUT_FIELDS) await page.locator(`#seisaku-${field}`).fill(expected[field]);
        await input();
      }
      const runPosts = () => posts.filter((item) => /\/(?:ai-runs|regenerations)$/u.test(item)).length;
      const before = runPosts();
      let aborted = 0;
      await context.route("**/api/v1/ai-runs/*", async (route) => {
        if (route.request().method() === "GET" && new URL(route.request().url()).pathname.split("/").at(-1) !== oldRun && aborted === 0) { aborted += 1; return route.abort("failed"); }
        return route.fallback();
      });
      const accepted = page.waitForResponse((response) => response.request().method() === "POST" && (regenerate ? /\/ai-runs\/[^/]+\/regenerations$/u : /\/organizations\/[^/]+\/ai-runs$/u).test(new URL(response.url()).pathname)).then((response) => ({ status: response.status(), body: bufferedJson(response) }));
      void accepted.catch(() => undefined);
      const generate = page.locator(".seisaku-compose-generate");
      await generate.click();
      const receipt = await accepted; assert.equal(receipt.status, 202);
      const retry = page.getByRole("button", { name: "実行状況を再確認", exact: true });
      await retry.waitFor({ timeout: 8000 });
      assert.equal(aborted, 1);
      assert.equal(new URL(page.url()).searchParams.get("runId"), receipt.body.run_id);
      assert.equal(new URL(page.url()).searchParams.get("organizationId"), garden);
      assert.equal(runPosts(), before + 1);
      assert.equal(await generate.isDisabled(), true);
      await retry.click();
      await panel.getByText("下書きを保存しました。", { exact: true }).waitFor();
      for (const field of SEISAKU_OUTPUT_FIELDS) assert.equal(await panel.getByRole("textbox", { name: labels[field], exact: true }).inputValue(), expected[field], field);
      assert.equal(new URL(page.url()).searchParams.get("runId"), receipt.body.run_id);
      assert.equal(runPosts(), before + 1);
      await page.reload();
      await panel.getByText("下書きを保存しました。", { exact: true }).waitFor();
      for (const field of SEISAKU_OUTPUT_FIELDS) assert.equal(await panel.getByRole("textbox", { name: labels[field], exact: true }).inputValue(), expected[field], `reload ${field}`);
      assert.equal(runPosts(), before + 1);
      value.runId = receipt.body.run_id; value.gardenId = garden; value.regenerate = regenerate; value.preservedFields = expected; value.extraRunPostsDuringRetry = 0;
      value.faultInjection = "abort only first new Run GET after real202; same target GET retry";
    });
  }
  await one("operation-restore-blocks-regeneration-and-history", async ({ page, context, panel, posts, prepare, value }) => {
    const { draft, runId, garden } = await prepare(true);
    const labels = { title: "タイトル", materials: "材料", preparation: "準備", steps: "手順", duration: "時間", aim: "ねらい", safety_notes: "安全注意", how_to_play: "遊び方", arrangement: "アレンジ" };
    const expected = { ...fixture.draft, title: "  復元する版の題  ", steps: "復元する手順\n\n末尾  ", arrangement: "" };
    for (const field of SEISAKU_OUTPUT_FIELDS) await panel.getByRole("textbox", { name: labels[field], exact: true }).fill(expected[field]);
    await page.waitForTimeout(1200); await panel.getByText("下書きを保存しました。", { exact: true }).waitFor();
    await panel.getByRole("button", { name: "版を保存", exact: true }).click();
    await panel.getByRole("button", { name: "この版に戻す", exact: true }).waitFor();
    await panel.getByText("下書きを保存しました。", { exact: true }).waitFor();
    await panel.getByRole("textbox", { name: "手順", exact: true }).fill("復元前に保存した別の手順");
    await page.waitForTimeout(900); await panel.getByText("下書きを保存しました。", { exact: true }).waitFor();
    let entered, release;
    const held = new Promise((resolve) => { entered = resolve; });
    const gate = new Promise((resolve) => { release = resolve; });
    let status;
    await context.route(`**/api/v1/drafts/${draft.id}/versions/*/restore`, async (route) => {
      const response = await route.fetch({ timeout: 180000 }); status = response.status(); assert.equal(status, 200);
      const body = await response.body(); responseBodies.set(route.request(), body); entered();
      await gate; await route.fulfill({ response, body }).catch(() => undefined);
    });
    try {
      await panel.getByRole("button", { name: "この版に戻す", exact: true }).click(); await held;
      const before = posts.length;
      const generate = page.locator(".seisaku-compose-generate");
      assert.equal(await generate.isDisabled(), true);
      await page.locator("form.seisaku-compose-form").evaluate((form) => form.requestSubmit());
      await page.waitForTimeout(200); assert.equal(posts.length, before);
      const runURL = page.url();
      await page.evaluate(() => history.back());
      const dialog = page.getByRole("dialog"); await dialog.waitFor();
      assert.equal(await dialog.getByRole("button", { name: "破棄して移動", exact: true }).isDisabled(), true);
      await dialog.getByRole("button", { name: "破棄して移動", exact: true }).evaluate((button) => { button.disabled = false; button.click(); });
      assert.equal(page.url(), runURL); assert.equal(posts.length, before);
      await dialog.getByRole("button", { name: "編集を続ける", exact: true }).click();
      release(); await panel.getByText("下書きを保存しました。", { exact: true }).waitFor();
      for (const field of SEISAKU_OUTPUT_FIELDS) assert.equal(await panel.getByRole("textbox", { name: labels[field], exact: true }).inputValue(), expected[field], `restored ${field}`);
      await generate.click();
      await page.waitForURL((url) => url.searchParams.get("runId") !== runId);
      await panel.getByText("下書きを保存しました。", { exact: true }).waitFor();
      for (const field of SEISAKU_OUTPUT_FIELDS) assert.equal(await panel.getByRole("textbox", { name: labels[field], exact: true }).inputValue(), expected[field], `regenerated ${field}`);
      value.parentRunId = runId; value.runId = new URL(page.url()).searchParams.get("runId"); value.gardenId = garden; value.restoredDraftId = draft.id; value.actualHeldStatus = status; value.operationBlockedPosts = 0; value.historyDuringRestoreBlocked = true; value.preservedFields = expected;
    } finally { release(); }
  });
  await one("operation-all-six-block-regeneration-and-history", async ({ page, context, panel, posts, prepare, value }) => {
    const { draft, runId, garden } = await prepare(true);
    await panel.getByRole("button", { name: "版を保存", exact: true }).click();
    await panel.getByRole("button", { name: "この版に戻す", exact: true }).waitFor(); await panel.getByText("下書きを保存しました。", { exact: true }).waitFor();
    const statuses = {};
    const runPosts = () => posts.filter((item) => /\/(?:ai-runs|regenerations)$/u.test(item)).length;
    for (const operation of ["autosave", "save", "restore", "copy", "share", "revoke"]) {
      let enter, release, status, intercepted = false;
      const entered = new Promise((resolve) => { enter = resolve; }); const gate = new Promise((resolve) => { release = resolve; });
      const pattern = "**/api/v1/**";
      const handler = async (route) => {
        const request = route.request(); const pathname = new URL(request.url()).pathname;
        const matches = operation === "autosave" || operation === "save" ? request.method() === "PUT" && pathname === `/api/v1/drafts/${draft.id}`
          : operation === "restore" ? request.method() === "POST" && pathname.startsWith(`/api/v1/drafts/${draft.id}/versions/`) && pathname.endsWith("/restore")
          : operation === "copy" ? request.method() === "GET" && pathname === `/api/v1/drafts/${draft.id}`
          : operation === "share" ? request.method() === "POST" && pathname.endsWith("/shares")
          : request.method() === "DELETE" && pathname.startsWith("/api/v1/shared-artifacts/");
        if (!matches || intercepted) return route.fallback(); intercepted = true;
        const response = await route.fetch({ timeout: 180000 }); status = response.status(); assert.ok(status >= 200 && status < 300);
        const body = await response.body(); responseBodies.set(request, body); enter(); await gate; await route.fulfill({ response, body }).catch(() => undefined);
      };
      await context.route(pattern, handler);
      try {
        if (operation === "autosave") await panel.getByRole("textbox", { name: "タイトル", exact: true }).fill("全操作ガードで自動保存する題  ");
        else await panel.getByRole("button", { name: { save: "版を保存", restore: "この版に戻す", copy: "コピー", share: "園内に共有", revoke: "共有を解除" }[operation], exact: true }).last().click();
        await Promise.race([entered, page.waitForTimeout(10000).then(() => { throw new Error(`${operation} actual response was not reached`); })]);
        const before = runPosts(); const runURL = page.url();
        assert.equal(await page.locator(".seisaku-compose-generate").isDisabled(), true, operation);
        await page.locator("form.seisaku-compose-form").evaluate((form) => form.requestSubmit()); await page.waitForTimeout(100); assert.equal(runPosts(), before, operation);
        await page.evaluate(() => history.back()); const dialog = page.getByRole("dialog"); await dialog.waitFor();
        const discard = dialog.getByRole("button", { name: "破棄して移動", exact: true }); assert.equal(await discard.isDisabled(), true, operation);
        await discard.evaluate((button) => { button.disabled = false; button.click(); }); assert.equal(page.url(), runURL, operation);
        await dialog.getByRole("button", { name: "編集を続ける", exact: true }).click();
        release(); await panel.getByText("下書きを保存しました。", { exact: true }).waitFor(); statuses[operation] = status;
        assert.equal(runPosts(), before, operation);
      } finally { release(); await context.unroute(pattern, handler); }
    }
    const labels = { title: "タイトル", materials: "材料", preparation: "準備", steps: "手順", duration: "時間", aim: "ねらい", safety_notes: "安全注意", how_to_play: "遊び方", arrangement: "アレンジ" };
    const expected = Object.fromEntries(await Promise.all(SEISAKU_OUTPUT_FIELDS.map(async (field) => [field, await panel.getByRole("textbox", { name: labels[field], exact: true }).inputValue()])));
    await page.locator(".seisaku-compose-generate").click(); await page.waitForURL((url) => url.searchParams.get("runId") !== runId); await panel.getByText("下書きを保存しました。", { exact: true }).waitFor();
    for (const field of SEISAKU_OUTPUT_FIELDS) assert.equal(await panel.getByRole("textbox", { name: labels[field], exact: true }).inputValue(), expected[field], field);
    value.actualHeldStatuses = statuses; value.extraRunPostsWhileOperating = 0; value.parentRunId = runId; value.runId = new URL(page.url()).searchParams.get("runId"); value.gardenId = garden; value.draftId = draft.id; value.finalInheritedFields = expected;
  });
  await one("quota-initial-and-regeneration", async ({ page, context, panel, posts, prepare, input, value }) => {
    const { draft, runId, garden } = await prepare(true);
    const labels = { title: "タイトル", materials: "材料", preparation: "準備", steps: "手順", duration: "時間", aim: "ねらい", safety_notes: "安全注意", how_to_play: "遊び方", arrangement: "アレンジ" };
    const expected = { ...fixture.draft, title: "  quotaでも保持する題  ", materials: "材料\n末尾  ", preparation: "  ", steps: "手順\n\n末尾  ", duration: "  20分  ", aim: "ねらい\n続き", safety_notes: "  安全注意  ", how_to_play: "遊び方\n続き  ", arrangement: "" };
    for (const field of SEISAKU_OUTPUT_FIELDS) await panel.getByRole("textbox", { name: labels[field], exact: true }).fill(expected[field]);
    await page.waitForTimeout(1200); await panel.getByText("下書きを保存しました。", { exact: true }).waitFor();
    const savedResponse = await context.request.get(`${origin}/api/v1/drafts/${draft.id}`, { headers: { "X-Minori-Organization-Id": garden } });
    assert.equal(savedResponse.status(), 200); assert.deepEqual(JSON.parse((await savedResponse.json()).text), expected);
    const proceed = new Promise((resolve) => process.stdin.once("data", resolve));
    await writeFile(path.join(outputDirectory, "quota-baseline-ready.json"), JSON.stringify({ runId, draftId: draft.id, gardenId: garden, expected }));
    console.log(JSON.stringify({ quotaBaselineReady: true, runId, draftId: draft.id, gardenId: garden }));
    await proceed;
    process.stdin.pause();
    const runPosts = () => posts.filter((item) => /\/(?:ai-runs|regenerations)$/u.test(item)).length;
    async function reject(button) {
      const before = runPosts();
      const response = page.waitForResponse((item) => item.request().method() === "POST" && /\/(?:ai-runs|regenerations)$/u.test(new URL(item.url()).pathname)); void response.catch(() => undefined);
      await button.click(); const rejected = await response;
      assert.equal(rejected.status(), 429); assert.deepEqual(bufferedJson(rejected), { code: "QUOTA_EXCEEDED", message: "利用枠を超えています。" });
      await page.getByRole("alert").filter({ hasText: "利用枠を超えています。入力と編集内容は保持しています。" }).waitFor();
      await page.waitForTimeout(150); assert.equal(runPosts(), before + 1); assert.equal(await button.isEnabled(), true);
    }
    const runURL = page.url();
    const regenerate = page.locator(".seisaku-compose-generate");
    await reject(regenerate); await reject(regenerate);
    assert.equal(page.url(), runURL);
    for (const field of SEISAKU_OUTPUT_FIELDS) assert.equal(await panel.getByRole("textbox", { name: labels[field], exact: true }).inputValue(), expected[field], `regen quota ${field}`);
    await page.reload(); await panel.getByText("下書きを保存しました。", { exact: true }).waitFor();
    for (const field of SEISAKU_OUTPUT_FIELDS) assert.equal(await panel.getByRole("textbox", { name: labels[field], exact: true }).inputValue(), expected[field], `quota reload ${field}`);
    await page.goto(`${origin}/ai/seisaku`);
    const gardens = page.getByLabel("利用する園を選択"); await gardens.waitFor(); await gardens.selectOption(garden);
    const manual = { ...expected, title: "  初回quotaの手動題  " };
    for (const field of SEISAKU_OUTPUT_FIELDS) await page.locator(`#seisaku-${field}`).fill(manual[field]);
    await input();
    const generate = page.locator(".seisaku-compose-generate");
    await reject(generate); await reject(generate);
    assert.equal(new URL(page.url()).searchParams.get("runId"), null);
    for (const field of SEISAKU_OUTPUT_FIELDS) assert.equal(await page.locator(`#seisaku-${field}`).inputValue(), manual[field], `initial quota ${field}`);
    await page.evaluate(() => {
      const original = Storage.prototype.setItem;
      window.restoreTextPendingSet = () => { Storage.prototype.setItem = original; };
      Storage.prototype.setItem = function(key, value) { if (key.includes("text-pending")) throw new DOMException("synthetic storage denial", "QuotaExceededError"); return original.call(this, key, value); };
    });
    const beforeStorage = runPosts(); await generate.click();
    await page.getByRole("alert").filter({ hasText: "送信の準備を保存できませんでした。" }).waitFor();
    assert.equal(runPosts(), beforeStorage); assert.equal(await generate.isEnabled(), true);
    for (const field of SEISAKU_OUTPUT_FIELDS) assert.equal(await page.locator(`#seisaku-${field}`).inputValue(), manual[field]);
    await page.evaluate(() => window.restoreTextPendingSet()); await reject(generate);
    await page.evaluate(() => {
      const original = Storage.prototype.removeItem;
      Storage.prototype.removeItem = function(key) { if (key.includes("text-pending")) throw new DOMException("synthetic cleanup denial", "SecurityError"); return original.call(this, key); };
    });
    const blockedResponse = page.waitForResponse((item) => item.request().method() === "POST" && new URL(item.url()).pathname.endsWith("/ai-runs")); void blockedResponse.catch(() => undefined);
    await generate.click(); assert.equal((await blockedResponse).status(), 429);
    await page.getByRole("alert").filter({ hasText: "送信情報を消去できないため、再送を止めています。" }).waitFor();
    assert.equal(await generate.isDisabled(), true);
    const blockedPosts = runPosts(); await page.locator("form.seisaku-compose-form").evaluate((form) => form.requestSubmit()); await page.waitForTimeout(200); assert.equal(runPosts(), blockedPosts);
    assert.equal((await page.evaluate(() => Object.entries(sessionStorage).filter(([key]) => key.includes("text-pending")))).length, 1);
    value.baseline = { runId, draftId: draft.id, gardenId: garden }; value.regenerationQuotaRequests = 2; value.initialQuotaRequests = 4; value.postBeforeStorageFailure = 0; value.storageRecoveredExplicitRetry = true; value.cleanupFailureKeepsLock = true; value.existingDraftFields = expected; value.initialManualFields = manual;
  });
  for (const fault of ["unknown429", "malformed429", "after-auth401"]) {
    await one(`quota-closed-${fault}`, async ({ page, context, posts, login, input, value }) => {
      await login(); await page.goto(`${origin}/ai/seisaku`);
      const gardens = page.getByLabel("利用する園を選択"); await gardens.waitFor(); const options = await gardens.locator("option").evaluateAll((items) => items.map((item) => item.value)); await gardens.selectOption(options[1]);
      await page.locator("#seisaku-title").fill("未知の拒否から再送しない本文"); await input();
      let realStatus;
      await context.route("**/api/v1/organizations/*/ai-runs", async (route) => {
        const response = await route.fetch({ timeout: 180000 }); realStatus = response.status(); assert.equal(realStatus, 429);
        const realBody = await response.body(); assert.deepEqual(JSON.parse(realBody.toString("utf8")), { code: "QUOTA_EXCEEDED", message: "利用枠を超えています。" });
        if (fault === "after-auth401") await context.clearCookies();
        const body = fault === "unknown429" ? Buffer.from(JSON.stringify({ code: "UNRECOGNIZED", message: "異なる拒否" })) : fault === "malformed429" ? Buffer.from("{broken") : realBody;
        responseBodies.set(route.request(), body); await route.fulfill({ response, body });
      });
      const signedOutProbe = fault === "after-auth401" ? page.waitForResponse(async (response) => new URL(response.url()).pathname === "/api/auth/get-session" && response.status() === 200 && (await response.json()).status === "signed_out") : null;
      if (signedOutProbe) void signedOutProbe.catch(() => undefined);
      await page.getByRole("button", { name: "製作レシピを生成", exact: true }).click();
      if (signedOutProbe) { await signedOutProbe; await page.getByRole("link", { name: "ログイン", exact: true }).waitFor(); }
      else await page.getByText("受付の結果を確認できません。重複を避けるため、もう一度生成する操作を止めています。", { exact: true }).waitFor();
      assert.equal(realStatus, 429); assert.equal(posts.length, 1); assert.equal(new URL(page.url()).searchParams.get("runId"), null);
      assert.equal(await page.getByRole("region", { name: "下書きの編集と保存", exact: true }).count(), 0);
      if (fault !== "after-auth401") { await page.reload(); const restoredGardens = page.getByLabel("利用する園を選択"); await restoredGardens.waitFor(); await restoredGardens.selectOption(options[1]); await page.getByText("受付の結果を確認できません。重複を避けるため、もう一度生成する操作を止めています。", { exact: true }).waitFor(); }
      await page.waitForTimeout(250); assert.equal(posts.length, 1);
      assert.equal((await page.evaluate(() => Object.entries(sessionStorage).filter(([key]) => key.includes("text-pending")))).length, 1);
      value.realRejectedStatus = realStatus; value.faultInjection = fault; value.extraRunPosts = 0; value.pendingReceiptKeyRetained = true;
    });
  }
  await one("unsaved-conflict-keeps-leave-confirmation", async ({ page, context, panel, prepare, value }) => {
    const { draft, runId, garden } = await prepare();
    const runURL = page.url(); await page.reload(); await panel.getByText("下書きを保存しました。", { exact: true }).waitFor();
    for (const id of ["source-materials", "target-age", "season"]) assert.equal(await page.locator(`#seisaku-${id}`).inputValue(), "");
    const remote = await context.request.get(`${origin}/api/v1/drafts/${draft.id}`, { headers: { "X-Minori-Organization-Id": garden } }); assert.equal(remote.status(), 200); const saved = await remote.json();
    const changed = await context.request.put(`${origin}/api/v1/drafts/${draft.id}`, { headers: { origin, "X-Minori-Organization-Id": garden, "Idempotency-Key": `conflict-${crypto.randomUUID()}` }, data: { expected_revision: saved.revision, text: JSON.stringify({ ...JSON.parse(saved.text), title: "別端末から保存した題" }), create_version: false } }); assert.equal(changed.status(), 200);
    const expected = "保存409後にも保護する未保存手順\n末尾  ";
    const conflict = page.waitForResponse((response) => response.request().method() === "PUT" && new URL(response.url()).pathname === `/api/v1/drafts/${draft.id}`); void conflict.catch(() => undefined);
    await panel.getByRole("textbox", { name: "手順", exact: true }).fill(expected);
    const failed = await conflict; assert.equal(failed.status(), 409);
    await panel.getByText("別の端末で下書きが更新されました。内容を確認してから再読込してください。", { exact: true }).waitFor();
    value.runId = runId; value.draftId = draft.id; value.actualSaveStatus = failed.status(); value.uncommittedSteps = expected;
    assert.equal(await panel.getByRole("textbox", { name: "手順", exact: true }).inputValue(), expected);
    await page.getByRole("link", { name: "← ホームへ戻る", exact: true }).click();
    const dialog = page.getByRole("dialog"); await dialog.waitFor();
    await dialog.getByRole("button", { name: "編集を続ける", exact: true }).click();
    assert.equal(page.url(), runURL); assert.equal(await panel.getByRole("textbox", { name: "手順", exact: true }).inputValue(), expected);
    await page.getByRole("link", { name: "← ホームへ戻る", exact: true }).click(); await dialog.getByRole("button", { name: "破棄して移動", exact: true }).click();
    await page.waitForURL(`${origin}/`); await page.goto(`${origin}/ai/seisaku`);
    assert.equal(await page.locator("#seisaku-steps").inputValue(), "");
    value.leaveCancelledPreservesValue = true; value.explicitDiscardClearsValue = true;
  });
  await one("saved-handoff-read-failure-does-not-create-unsaved-confirmation", async ({ page, context, panel, login, input, value }) => {
    await login(); await page.goto(`${origin}/ai/seisaku`); await page.locator("#seisaku-title").fill("保存済みとして解放する手動題"); await input();
    const created = page.waitForResponse((response) => response.request().method() === "POST" && /\/artifacts\/[^/]+\/drafts$/u.test(new URL(response.url()).pathname)).then(bufferedJson); void created.catch(() => undefined);
    await page.locator(".seisaku-compose-generate").click(); const draft = await created; await panel.getByText("下書きを保存しました。", { exact: true }).waitFor();
    assert.equal(await panel.getByRole("textbox", { name: "タイトル", exact: true }).inputValue(), "保存済みとして解放する手動題");
    for (const id of ["source-materials", "target-age", "season"]) await page.locator(`#seisaku-${id}`).fill("");
    let actualGetStatus;
    await context.route(`**/api/v1/drafts/${draft.id}`, async (route) => {
      if (route.request().method() !== "GET") return route.fallback();
      const response = await route.fetch({ timeout: 180000 }); actualGetStatus = response.status(); assert.equal(actualGetStatus, 200); await response.body(); await route.abort("failed");
    });
    await panel.getByRole("button", { name: "コピー", exact: true }).click();
    await panel.getByText("下書きを取得できませんでした。", { exact: true }).waitFor();
    value.actualGetStatus = actualGetStatus; value.draftId = draft.id; value.runId = new URL(page.url()).searchParams.get("runId"); value.faultInjection = "drop authorized actual200 Draft GET before delivery; no synthetic503";
    await page.getByRole("link", { name: "← ホームへ戻る", exact: true }).click();
    assert.equal(await page.getByRole("dialog").count(), 0, "saved handoff must not become unsaved after read failure");
    await page.waitForURL(`${origin}/`); value.noExtraConfirmationAfterSavedHandoff = true;
  });
  await one("accepted-post-auth-failure", async ({ page, posts, login, input, value }) => {
    await login();
    await page.goto(`${origin}/ai/seisaku`);
    await input(`${fixture.input.sourceMaterials} fixture-after-auth-failure`);
    const accepted = page.waitForResponse((response) => response.request().method() === "POST" && /\/organizations\/[^/]+\/ai-runs$/u.test(new URL(response.url()).pathname));
    await page.getByRole("button", { name: "製作レシピを生成", exact: true }).click();
    const response = await accepted;
    assert.equal(response.status(), 202);
    const receipt = await response.json();
    await page.getByText("受付の結果を確認できません。重複を避けるため、もう一度生成する操作を止めています。", { exact: true }).waitFor();
    const receiptEntries = () => page.evaluate(() => Object.entries(sessionStorage).filter(([key]) => key.includes("text-pending")));
    const before = await receiptEntries();
    assert.equal(before.length, 1);
    assert.ok(before[0][1]);
    assert.equal(await page.getByRole("region", { name: "下書きの編集と保存", exact: true }).count(), 0);
    assert.equal(await page.locator("#seisaku-title").count(), 0);
    assert.equal(posts.length, 1);
    await page.reload();
    await page.getByText("受付の結果を確認できません。重複を避けるため、もう一度生成する操作を止めています。", { exact: true }).waitFor();
    await page.waitForTimeout(1200);
    assert.deepEqual(await receiptEntries(), before);
    assert.equal(posts.length, 1);
    value.acceptedRunId = receipt.run_id; value.postCount = 1; value.pendingKeySha256 = createHash("sha256").update(before[0][1]).digest("hex"); value.pendingKeySurvivesReload = true;
  });
  await one("actual-200-delayed-across-garden", async ({ page, panel, prepare, holdCopy, value }) => {
    const { draft, gardens, garden } = await prepare();
    const held = await holdCopy(draft);
    const options = await gardens.locator("option").evaluateAll((items) => items.map((item) => item.value));
    await gardens.selectOption(options.find((item) => item !== garden));
    const leave = page.getByRole("button", { name: "破棄して園を切り替える", exact: true });
    if (await leave.count()) await leave.click();
    held.release();
    await page.waitForTimeout(700);
    await page.locator("#seisaku-title").waitFor();
    assert.equal(await page.locator("#seisaku-title").inputValue(), "");
    assert.equal(await panel.count(), 0);
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "late-copy-must-not-replace");
    value.actualHeldStatus = held.status(); value.oldBodyApplied = false; value.oldCopyApplied = false;
  });
  await one("actual-200-delayed-across-session401", async ({ page, context, panel, prepare, holdCopy, value }) => {
    const { draft, garden } = await prepare();
    const held = await holdCopy(draft);
    await context.clearCookies();
    const response = await context.request.get(`${origin}/api/v1/drafts/${draft.id}`, { headers: { "X-Minori-Organization-Id": garden } });
    assert.equal(response.status(), 401);
    held.release();
    await page.waitForFunction(() => document.querySelector('[aria-label="下書きの編集と保存"]') === null);
    assert.equal(await panel.count(), 0);
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "late-copy-must-not-replace");
    value.actualHeldStatus = held.status(); value.afterClearSessionStatus = response.status(); value.oldBodyApplied = false; value.oldCopyApplied = false;
  });
  await one("actual-200-copy-current-input", async ({ page, panel, prepare, holdCopy, value }) => {
    const { draft } = await prepare();
    const held = await holdCopy(draft);
    const latest = "認可待ち中に入力したタイトル  ";
    await panel.getByRole("textbox", { name: "タイトル", exact: true }).fill(latest);
    held.release();
    await panel.getByRole("button", { name: "コピー", exact: true }).waitFor({ state: "visible" });
    await panel.getByText("下書きを保存しました。", { exact: true }).waitFor();
    assert.equal((await page.evaluate(() => navigator.clipboard.readText())).split("\n\n")[0], latest);
    value.actualHeldStatus = held.status(); value.copiedLatestInput = true;
  });
  await one("actual-200-delayed-across-other-user", async ({ page, context, panel, prepare, holdCopy, value }) => {
    const { draft } = await prepare();
    const held = await holdCopy(draft);
    const response = await context.request.post(`${origin}/api/auth/sign-in/email`, { headers: { origin }, data: { email: "member@example.test", password: "local-only-preview-password" } });
    assert.equal(response.status(), 200);
    held.release();
    await page.waitForFunction(() => document.querySelector('[aria-label="下書きの編集と保存"]') === null);
    assert.equal(await panel.count(), 0);
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "late-copy-must-not-replace");
    value.actualHeldStatus = held.status(); value.otherUserSignInStatus = response.status(); value.oldCopyApplied = false;
  });
  await one("other-user-and-non-member", async ({ page, context, panel, prepare, value }) => {
    const { draft, garden, runId, runURL } = await prepare(true);
    const signIn = await context.request.post(`${origin}/api/auth/sign-in/email`, { headers: { origin }, data: { email: "member@example.test", password: "local-only-preview-password" } });
    assert.equal(signIn.status(), 200);
    const run = await context.request.get(`${origin}/api/v1/ai-runs/${runId}`);
    assert.equal(run.status(), 403);
    await page.goto(runURL);
    await page.getByText("この園・本人で実行結果を確認できません。入力と編集内容を破棄しました。", { exact: true }).waitFor();
    assert.equal(await panel.count(), 0);
    assert.equal(await page.locator("#seisaku-title").count(), 0);
    const document = await context.request.get(`${origin}/api/v1/drafts/${draft.id}`, { headers: { "X-Minori-Organization-Id": garden } });
    assert.ok([403, 404].includes(document.status()));
    value.otherUserRunStatus = run.status(); value.nonMemberDraftStatus = document.status(); value.oldBodyVisible = false;
  });
  await one("draft-loading-and-unavailable-block-regeneration", async ({ page, context, panel, input, prepare, value }) => {
    const { draft, runId } = await prepare();
    const expected = "保存済みの編集を読み出してから再生成する";
    await panel.getByRole("textbox", { name: "タイトル", exact: true }).fill(expected);
    await panel.getByText("下書きを保存しました。", { exact: true }).waitFor();
    let entered, release;
    const waiting = new Promise((resolve) => { entered = resolve; });
    const held = new Promise((resolve) => { release = resolve; });
    const pattern = "**/api/v1/artifacts/*/drafts";
    await context.route(pattern, async (route) => {
      const response = await route.fetch({ timeout: 180000 });
      assert.ok([200, 201].includes(response.status()));
      const body = await response.body(); entered(); await held;
      await route.fulfill({ response, body }).catch(() => undefined);
    });
    try {
      await page.reload(); await waiting; await input();
      assert.equal(await page.getByRole("button", { name: "製作レシピを再生成", exact: true }).isDisabled(), true);
      release();
      await panel.getByText("下書きを保存しました。", { exact: true }).waitFor();
      assert.equal(await panel.getByRole("textbox", { name: "タイトル", exact: true }).inputValue(), expected);
    } finally { release(); }
    await context.unroute(pattern);
    let interrupted = false;
    await context.route(pattern, async (route) => {
      if (!interrupted) { interrupted = true; await route.abort("failed"); return; }
      await route.continue();
    });
    await page.reload();
    await panel.getByRole("button", { name: "保存内容を再読込", exact: true }).waitFor();
    await input();
    assert.equal(await page.getByRole("button", { name: "製作レシピを再生成", exact: true }).isDisabled(), true);
    await panel.getByRole("button", { name: "保存内容を再読込", exact: true }).click();
    await panel.getByText("下書きを保存しました。", { exact: true }).waitFor();
    assert.equal(await panel.getByRole("textbox", { name: "タイトル", exact: true }).inputValue(), expected);
    assert.equal(await page.getByRole("button", { name: "製作レシピを再生成", exact: true }).isEnabled(), true);
    value.runId = runId; value.draftId = draft.id; value.loadingBlocks = true; value.unavailableBlocks = true; value.retryKeepsSavedValue = true;
    value.faultInjection = "hold real Draft response, then abort one existing Draft opening request";
  });
  await one("clipboard-rejection-keeps-editing-and-autosave", async ({ page, context, panel, prepare, holdCopy, posts, value }) => {
    const { draft, runId, garden } = await prepare();
    const held = await holdCopy(draft);
    const expected = "コピー拒否後も保存する製作タイトル  ";
    await panel.getByRole("textbox", { name: "タイトル", exact: true }).fill(expected);
    await page.evaluate(() => {
      navigator.clipboard.writeText = async () => { throw new DOMException("synthetic clipboard denial", "NotAllowedError"); };
    });
    held.release();
    await panel.getByText("コピーできませんでした。本文を選択してコピーしてください。", { exact: true }).waitFor();
    assert.equal(await panel.getByRole("textbox", { name: "タイトル", exact: true }).isEnabled(), true);
    await panel.getByText("下書きを保存しました。", { exact: true }).waitFor();
    assert.equal(await panel.getByRole("button", { name: "版を保存", exact: true }).isEnabled(), true);
    const response = await context.request.get(`${origin}/api/v1/drafts/${draft.id}`, { headers: { "X-Minori-Organization-Id": garden } });
    assert.equal(response.status(), 200);
    const saved = await response.json();
    assert.equal(JSON.parse(saved.text).title, expected);
    assert.ok(saved.revision > draft.revision);
    const versions = await context.request.get(`${origin}/api/v1/drafts/${draft.id}/versions`, { headers: { "X-Minori-Organization-Id": garden } });
    assert.equal(versions.status(), 200); assert.equal((await versions.json()).items.length, 0);
    await page.reload();
    await panel.getByText("下書きを保存しました。", { exact: true }).waitFor();
    assert.equal(await panel.getByRole("textbox", { name: "タイトル", exact: true }).inputValue(), expected);
    assert.equal(posts.filter((item) => item.endsWith("/ai-runs")).length, 1);
    value.runId = runId; value.draftId = draft.id; value.savedRevision = saved.revision; value.savedTitle = expected;
    value.actualHeldStatus = held.status(); value.editingAndAutosaveContinue = true; value.reloadKeepsValue = true; value.versionCount = 0;
    value.faultInjection = "NotAllowedError from writeText after real authorized Draft GET; no OS permission UI";
  });
  await one("known-post-rejection-keeps-unsaved-editor", async ({ page, context, panel, prepare, posts, value }) => {
    const { draft, runId } = await prepare();
    let releaseSave, entered;
    const gate = new Promise((resolve) => { releaseSave = resolve; });
    const held = new Promise((resolve) => { entered = resolve; });
    await context.route(`**/api/v1/drafts/${draft.id}`, async (route) => {
      if (route.request().method() !== "PUT") return route.fallback();
      entered(); await gate; await route.fallback().catch(() => undefined);
    });
    await context.route("**/api/v1/ai-runs/*/regenerations", async (route) => {
      const response = await route.fetch({ postData: JSON.stringify({ input_override: {} }) });
      const body = await response.body(); responseBodies.set(route.request(), body);
      await route.fulfill({ response, body });
    });
    try {
      const expected = "受付を拒否されても残す手順\n ";
      await panel.getByRole("textbox", { name: "手順", exact: true }).fill(expected); await held;
      const before = posts.length;
      const generate = page.locator(".seisaku-compose-generate");
      assert.equal(await generate.isDisabled(), true);
      await page.locator("form.seisaku-compose-form").evaluate((form) => form.requestSubmit());
      await page.waitForTimeout(200); assert.equal(posts.length, before);
      releaseSave(); await panel.getByText("下書きを保存しました。", { exact: true }).waitFor();
      const rejected = page.waitForResponse((response) => response.request().method() === "POST" && new URL(response.url()).pathname.endsWith("/regenerations")); void rejected.catch(() => undefined);
      await generate.click(); const response = await rejected;
      assert.ok([400, 422].includes(response.status()));
      await page.getByText("実行結果を取得できませんでした。時間をおいてページを再読み込みしてください。", { exact: true }).waitFor();
      assert.equal(new URL(page.url()).searchParams.get("runId"), runId);
      assert.equal(await panel.getByRole("textbox", { name: "手順", exact: true }).inputValue(), expected);
      assert.equal(await generate.isDisabled(), true, "invalid does not reopen submission");
      const after = expected + "拒否後の追加入力";
      await panel.getByRole("textbox", { name: "手順", exact: true }).fill(after);
      await panel.getByText("下書きを保存しました。", { exact: true }).waitFor();
      assert.equal(await panel.getByRole("textbox", { name: "手順", exact: true }).inputValue(), after);
      value.actualRejectedStatus = response.status(); value.oldRunId = runId; value.draftId = draft.id; value.autosaveBlockedPosts = 0; value.originalTargetRetained = true; value.invalidSubmissionClosed = true;
    } finally { releaseSave(); }
  });
  for (const [outcome, action] of [["refused", "cancel-regenerate"], ["failed", "discard"]]) {
    await one(`handoff-guard-${outcome}-${action}`, async ({ page, panel, posts, login, input, value }) => {
      await login();
      await page.goto(`${origin}/ai/seisaku`);
      const expected = `入力条件を消しても保持する${outcome}の手動タイトル`;
      await page.locator("#seisaku-title").fill(expected);
      await input(`${fixture.input.sourceMaterials} fixture-${outcome}`);
      const accepted = page.waitForResponse((response) => response.request().method() === "POST" && /\/organizations\/[^/]+\/ai-runs$/u.test(new URL(response.url()).pathname));
      await page.getByRole("button", { name: "製作レシピを生成", exact: true }).click();
      assert.equal((await accepted).status(), 202);
      const message = outcome === "refused" ? "この入力ではレシピを生成できませんでした。素材や条件を見直してください。" : "レシピの生成に失敗しました。時間をおいて再生成してください。";
      await page.getByText(message, { exact: true }).waitFor();
      const runId = new URL(page.url()).searchParams.get("runId");
      value.runId = runId; value.outcome = outcome; value.action = action;
      await page.getByText("編集内容はこの画面で保持しています。次の生成に引き継ぎます。未保存の内容は、再読み込みすると失われます。", { exact: true }).waitFor();
      for (const id of ["source-materials", "target-age", "season"]) await page.locator(`#seisaku-${id}`).fill("");
      const gardens = page.getByLabel("利用する園を選択");
      const oldGarden = await gardens.inputValue();
      const options = await gardens.locator("option").evaluateAll((items) => items.map((item) => item.value));
      await gardens.selectOption(options.find((item) => item !== oldGarden));
      const guarded = await page.getByRole("dialog").count();
      value.emptyInputs = true; value.guarded = guarded === 1;
      assert.equal(guarded, 1, "unsaved handoff must guard leaving after all generation inputs are cleared");
      if (action === "cancel-regenerate") {
        await page.getByRole("button", { name: "編集を続ける", exact: true }).click();
        assert.equal(await gardens.inputValue(), oldGarden);
        assert.equal(new URL(page.url()).searchParams.get("runId"), runId);
        await input();
        const created = page.waitForResponse((response) => response.request().method() === "POST" && /\/artifacts\/[^/]+\/drafts$/u.test(new URL(response.url()).pathname)).then(bufferedJson);
        await page.getByRole("button", { name: "製作レシピを再生成", exact: true }).click();
        const draft = await created;
        await panel.getByText("下書きを保存しました。", { exact: true }).waitFor();
        assert.equal(await panel.getByRole("textbox", { name: "タイトル", exact: true }).inputValue(), expected);
        assert.equal(JSON.parse(draft.text).title, expected);
        value.regeneratedRunId = new URL(page.url()).searchParams.get("runId"); value.draftId = draft.id; value.cancelKeepsHandoffForRegeneration = true;
        for (const id of ["source-materials", "target-age", "season"]) await page.locator(`#seisaku-${id}`).fill("");
        await gardens.selectOption(options.find((item) => item !== oldGarden));
        assert.equal(await page.getByRole("dialog").count(), 0, "saved same-target handoff must not stay dirty forever");
        await page.locator("#seisaku-title").waitFor();
        assert.equal(await page.locator("#seisaku-title").inputValue(), "");
        value.savedReadyHandoffDoesNotKeepLeaveGuard = true;
      } else {
        await page.getByRole("button", { name: "破棄して園を切り替える", exact: true }).click();
        await page.locator("#seisaku-title").waitFor();
        assert.notEqual(await gardens.inputValue(), oldGarden);
        assert.equal(new URL(page.url()).searchParams.get("runId"), null);
        assert.equal(await page.locator("#seisaku-title").inputValue(), "");
        assert.equal(await page.getByText("入力を確認しました", { exact: true }).count(), 0);
        value.confirmedDiscardClearsHandoff = true;
      }
      value.generationPostCount = posts.filter((item) => item.endsWith("/ai-runs") || item.endsWith("/regenerations")).length;
      assert.equal(value.generationPostCount, action === "cancel-regenerate" ? 2 : 1);
    });
  }
  for (const outcome of ["refused", "failed"]) {
    await one(`discard-manual-after-${outcome}`, async ({ page, posts, login, input, value }) => {
      await login();
      await page.goto(`${origin}/ai/seisaku`);
      const expected = `破棄されるべき${outcome}前のタイトル`;
      await page.locator("#seisaku-title").fill(expected);
      await page.getByRole("button", { name: "タイトルをコピー", exact: true }).click();
      await page.getByText("タイトルをコピーしました。", { exact: true }).waitFor();
      assert.equal(await page.evaluate(() => navigator.clipboard.readText()), expected);
      const source = `${fixture.input.sourceMaterials} fixture-${outcome}`;
      await input(source);
      const accepted = page.waitForResponse((response) => response.request().method() === "POST" && /\/organizations\/[^/]+\/ai-runs$/u.test(new URL(response.url()).pathname));
      await page.getByRole("button", { name: "製作レシピを生成", exact: true }).click();
      assert.equal((await accepted).status(), 202);
      const message = outcome === "refused" ? "この入力ではレシピを生成できませんでした。素材や条件を見直してください。" : "レシピの生成に失敗しました。時間をおいて再生成してください。";
      await page.getByText(message, { exact: true }).waitFor();
      const runId = new URL(page.url()).searchParams.get("runId");
      assert.ok(runId);
      await page.evaluate(() => history.back());
      await page.getByRole("dialog").waitFor();
      await page.getByRole("button", { name: "編集を続ける", exact: true }).click();
      assert.equal(new URL(page.url()).searchParams.get("runId"), runId);
      assert.equal(await page.locator("#seisaku-source-materials").inputValue(), source);
      await page.getByText("入力を確認しました", { exact: true }).waitFor();
      await page.evaluate(() => history.back());
      await page.getByRole("dialog").waitFor();
      await page.getByRole("button", { name: "破棄して移動", exact: true }).click();
      await page.locator("#seisaku-title").waitFor();
      assert.equal(new URL(page.url()).searchParams.get("runId"), null);
      const actual = await page.locator("#seisaku-title").inputValue();
      value.runId = runId; value.outcome = outcome; value.cancelKeepsInputs = true; value.expectedDiscardedTitle = ""; value.actualTitleAfterDiscard = actual;
      assert.equal(actual, "", "confirmed history discard must remove manual recipe text");
      for (const field of ["materials", "preparation", "steps", "duration", "aim", "safety_notes", "how_to_play", "arrangement"]) assert.equal(await page.locator(`#seisaku-${field}`).inputValue(), "");
      for (const id of ["source-materials", "target-age", "season"]) assert.equal(await page.locator(`#seisaku-${id}`).inputValue(), "");
      assert.equal(await page.getByText("タイトルをコピーしました。", { exact: true }).count(), 0);
      assert.equal(await page.getByText("入力を確認しました", { exact: true }).count(), 0);
      assert.equal(await page.getByRole("button", { name: "製作レシピを生成", exact: true }).isDisabled(), true);
      await page.getByRole("button", { name: "タイトルをコピー", exact: true }).click();
      await page.getByText("タイトルにコピーする内容がありません。", { exact: true }).waitFor();
      assert.equal(posts.filter((item) => item.endsWith("/ai-runs")).length, 1);
      value.confirmedDiscardClearsTextInputsCheckAndCopy = true;
    });
  }
  await one("history-cancel-keeps-saved-value-for-regeneration", async ({ page, panel, prepare, value }) => {
    const { runId: firstRunId } = await prepare();
    const expected = "保存済みでも履歴取消後に引き継ぐタイトル";
    await panel.getByRole("textbox", { name: "タイトル", exact: true }).fill(expected);
    await panel.getByText("下書きを保存しました。", { exact: true }).waitFor();
    async function regenerate() {
      const created = page.waitForResponse((r) => r.request().method() === "POST" && /\/artifacts\/[^/]+\/drafts$/u.test(new URL(r.url()).pathname)).then(bufferedJson);
      void created.catch(() => undefined);
      await page.getByRole("button", { name: "製作レシピを再生成", exact: true }).click();
      const draft = await created;
      await panel.getByText("下書きを保存しました。", { exact: true }).waitFor();
      assert.equal(await panel.getByRole("textbox", { name: "タイトル", exact: true }).inputValue(), expected);
      return draft;
    }
    const second = await regenerate();
    const secondRunId = new URL(page.url()).searchParams.get("runId");
    await page.evaluate(() => history.back());
    await page.getByRole("dialog").waitFor();
    await page.getByRole("button", { name: "編集を続ける", exact: true }).click();
    assert.equal(new URL(page.url()).searchParams.get("runId"), secondRunId);
    const third = await regenerate();
    assert.notEqual(third.id, second.id);
    value.firstRunId = firstRunId; value.secondRunId = secondRunId; value.thirdRunId = new URL(page.url()).searchParams.get("runId"); value.savedValueRetainedAfterCancelledHistory = true;
  });
  await one("dirty-history-switch-confirms-and-discards", async ({ page, context, panel, prepare, value }) => {
    const { runId: firstRunId } = await prepare();
    const created = page.waitForResponse((r) => r.request().method() === "POST" && /\/artifacts\/[^/]+\/drafts$/u.test(new URL(r.url()).pathname)).then(bufferedJson);
    await page.getByRole("button", { name: "製作レシピを再生成", exact: true }).click();
    const second = await created;
    await panel.getByText("下書きを保存しました。", { exact: true }).waitFor();
    const secondRunId = new URL(page.url()).searchParams.get("runId");
    await page.reload();
    await panel.getByText("下書きを保存しました。", { exact: true }).waitFor();
    let releaseSave;
    const saved = new Promise((resolve) => { releaseSave = resolve; });
    await context.route(`**/api/v1/drafts/${second.id}`, async (route) => {
      if (route.request().method() !== "PUT") return route.continue();
      await saved;
      await route.continue().catch(() => undefined);
    });
    try {
      await panel.getByRole("textbox", { name: "手順", exact: true }).fill("未保存の手順、履歴移動を取り消す");
      await page.evaluate(() => history.back());
      await page.getByRole("dialog").waitFor();
      await page.getByRole("button", { name: "編集を続ける", exact: true }).click();
      assert.equal(new URL(page.url()).searchParams.get("runId"), secondRunId);
      assert.equal(await panel.getByRole("textbox", { name: "手順", exact: true }).inputValue(), "未保存の手順、履歴移動を取り消す");
      await page.evaluate(() => history.back());
      await page.getByRole("dialog").waitFor();
      await page.getByRole("button", { name: "破棄して移動", exact: true }).click();
      await panel.getByText("下書きを保存しました。", { exact: true }).waitFor();
      assert.equal(new URL(page.url()).searchParams.get("runId"), firstRunId);
      assert.notEqual(await panel.getByRole("textbox", { name: "手順", exact: true }).inputValue(), "未保存の手順、履歴移動を取り消す");
      value.firstRunId = firstRunId; value.secondRunId = secondRunId; value.cancelledKeepsCurrentValue = true; value.confirmedDiscardChangesTarget = true;
    } finally { releaseSave(); }
  });
  await one("manual-seed-codepoint-limit", async ({ page, panel, posts, login, input, value }) => {
    await login();
    await page.goto(`${origin}/ai/seisaku`);
    const excessive = "🌱".repeat(4097);
    await page.locator("#seisaku-title").fill(excessive);
    await input();
    await page.getByRole("button", { name: "製作レシピを生成", exact: true }).click();
    await page.getByRole("alert").filter({ hasText: "タイトルは4096文字以内で入力してください。" }).waitFor();
    assert.equal(await page.locator("#seisaku-title").inputValue(), excessive);
    assert.equal(posts.length, 0);
    const maximum = "🌱".repeat(4096);
    await page.locator("#seisaku-title").fill(maximum);
    const created = page.waitForResponse((r) => r.request().method() === "POST" && /\/artifacts\/[^/]+\/drafts$/u.test(new URL(r.url()).pathname)).then(bufferedJson);
    await page.getByRole("button", { name: "製作レシピを生成", exact: true }).click();
    const draft = await created;
    await panel.getByText("下書きを保存しました。", { exact: true }).waitFor();
    assert.equal(await panel.getByRole("textbox", { name: "タイトル", exact: true }).inputValue(), maximum);
    assert.equal(JSON.parse(draft.text).title, maximum);
    assert.equal(posts.filter((p) => p.endsWith("/ai-runs")).length, 1);
    value.rejectedCodepoints = 4097; value.acceptedCodepoints = 4096; value.noTruncation = true; value.draftId = draft.id;
  });
  await one("revision409-keeps-local-edit", async ({ page, context, panel, prepare, value }) => {
    const { draft, garden } = await prepare();
    const external = { ...JSON.parse(draft.text), title: "別端末で保存したタイトル" };
    const saved = await context.request.put(`${origin}/api/v1/drafts/${draft.id}`, { headers: { origin, "X-Minori-Organization-Id": garden, "Idempotency-Key": `external-${crypto.randomUUID()}` }, data: { expected_revision: draft.revision, text: JSON.stringify(external), create_version: false } });
    assert.equal(saved.status(), 200);
    await panel.getByRole("textbox", { name: "手順", exact: true }).fill("競合でも保持する手順");
    const conflict = page.waitForResponse((response) => response.request().method() === "PUT" && new URL(response.url()).pathname === `/api/v1/drafts/${draft.id}` && response.status() === 409);
    await panel.getByRole("button", { name: "版を保存", exact: true }).click();
    await conflict;
    await panel.getByText("別の端末で下書きが更新されました。内容を確認してから再読込してください。", { exact: true }).waitFor();
    assert.equal(await panel.getByRole("textbox", { name: "手順", exact: true }).inputValue(), "競合でも保持する手順");
    assert.equal(await panel.getByRole("button", { name: "園内に共有", exact: true }).isDisabled(), true);
    const current = await context.request.get(`${origin}/api/v1/drafts/${draft.id}`, { headers: { "X-Minori-Organization-Id": garden } });
    assert.deepEqual(JSON.parse((await current.json()).text), external);
    value.status = 409; value.localEditPreserved = true; value.serverEditPreserved = true; value.shareDisabled = true;
  });
  report.ok = report.cases.every((value) => value.ok);
} finally {
  await browser.close();
  await writeFile(path.join(outputDirectory, "result.json"), JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify({ ok: report.ok, sourceVersion, cases: report.cases.map(({ name, ok }) => ({ name, ok })) }));
}
