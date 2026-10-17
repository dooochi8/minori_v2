import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { SEISAKU_FIXTURES } from "../../packages/contracts/dist/index.js";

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
  page.setDefaultTimeout(180000);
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
  await one("known-post-rejection-keeps-unsaved-editor", async ({ page, context, panel, prepare, value }) => {
    const { draft, runId } = await prepare();
    let releaseSave;
    const saved = new Promise((resolve) => { releaseSave = resolve; });
    await context.route(`**/api/v1/drafts/${draft.id}`, async (route) => {
      if (route.request().method() !== "PUT") return route.continue();
      await saved;
      await route.continue().catch(() => undefined);
    });
    await context.route("**/api/v1/ai-runs/*/regenerations", (route) => route.continue({ postData: JSON.stringify({ input_override: {} }) }));
    try {
      const expected = "受付を拒否されても残す未保存の手順\n ";
      await panel.getByRole("textbox", { name: "手順", exact: true }).fill(expected);
      const rejected = page.waitForResponse((response) => response.request().method() === "POST" && new URL(response.url()).pathname.endsWith("/regenerations"));
      await page.getByRole("button", { name: "製作レシピを再生成", exact: true }).click();
      const response = await rejected;
      assert.ok([400, 422].includes(response.status()));
      await page.getByText("実行結果を取得できませんでした。時間をおいてページを再読み込みしてください。", { exact: true }).waitFor();
      assert.equal(new URL(page.url()).searchParams.get("runId"), runId);
      assert.equal(await panel.getByRole("textbox", { name: "手順", exact: true }).inputValue(), expected);
      assert.equal(await panel.getByRole("textbox", { name: "手順", exact: true }).isEnabled(), true);
      releaseSave();
      await panel.getByText("下書きを保存しました。", { exact: true }).waitFor();
      value.actualRejectedStatus = response.status(); value.faultInjection = "regeneration input_override replaced with invalid input before real server validation"; value.originalTargetRetained = true; value.unsavedTextRetained = true;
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
        const created = page.waitForResponse((response) => response.request().method() === "POST" && /\/artifacts\/[^/]+\/drafts$/u.test(new URL(response.url()).pathname)).then((response) => response.json());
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
