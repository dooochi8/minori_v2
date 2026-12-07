import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
assert.ok(process.env.PLAYWRIGHT_MODULE_PATH, "Use an existing Playwright installation");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE_PATH);
const origin = process.env.HIRANO473_PREVIEW_ORIGIN ?? "http://127.0.0.1:5493";
assert.equal(new URL(origin).hostname, "127.0.0.1");
assert.equal(new URL(origin).protocol, "http:");
const root = process.env.HIRANO473_EVIDENCE_DIR ?? path.resolve("tmp/hirano473-evidence");
const output = path.join(root, `browser-${new Date().toISOString().replaceAll(":", "-")}`);
await fs.mkdir(path.join(output, "raw"), { recursive: true });
const sourceVersion = {
  head: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
  dirty: execFileSync("git", ["status", "--porcelain"], { encoding: "utf8" }).trim() !== "",
  upstream: process.env.HIRANO473_UPSTREAM_SHA ?? "5b7dd69f64b0f734231998a70fd46c68173aedfa",
  node: process.version,
};
assert.equal(sourceVersion.dirty, false, "Record a fixed clean source version");
const intermediate = process.argv.includes("--until-reload");
assert.equal(process.argv.includes("--initial-keep") && process.argv.includes("--initial-discard"), false);
const initialManualChoice = process.argv.includes("--initial-keep") ? "keep" : process.argv.includes("--initial-discard") ? "discard" : null;
const initialManual = { subject: "  生成前の手動件名🌱  ", body: "\n生成前の手動本文を保持します。\n" };
const original = { subject: "園庭開放の中止について", body: "園庭開放の中止を了解しました。振替日は未定のため、決まってから案内します。" };
const edited = { subject: "【確認済み】園庭開放の中止について", body: `${original.body}（内容を確認しました。）` };
const result = { coverage: intermediate ? "input-confirm-generate-edit-save-reload-only" : "input-confirm-generate-edit-save-reload-restore-separate-copy-share", notice: "ローカル検証・合成データ・server-owned Mock・実Provider未使用", initialManualChoice, sourceVersion, origin, output, recording: { method: "Playwright BrowserContext recordVideo", continuous: true, montage: false, audio: false, viewport: { width: 1280, height: 800 } }, steps: [], http: [], errors: [] };
const note = (name, values = {}) => { result.steps.push({ name, at: new Date().toISOString(), ...values }); console.log(name); };
let browser, context, page, video;
const pendingResponses = [];
try {
  browser = await chromium.launch({ headless: true, slowMo: 80, artifactsDir: output });
  result.browserVersion = browser.version();
  context = await browser.newContext({ viewport: result.recording.viewport, recordVideo: { dir: path.join(output, "raw"), size: result.recording.viewport } });
  context.setDefaultTimeout(120000);
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin });
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin === origin || ["data:", "blob:"].includes(url.protocol)) return route.continue();
    result.errors.push(`Blocked unexpected external request to ${url.origin}`);
    return route.abort("blockedbyclient");
  });
  page = await context.newPage(); video = page.video();
  page.on("dialog", async (dialog) => {
    if (dialog.type() === "beforeunload") { note("confirmed-discard-of-unsaved-input-on-reload"); await dialog.accept(); }
    else { result.errors.push(`Unexpected dialog: ${dialog.type()}`); await dialog.dismiss(); }
  });
  page.on("pageerror", (error) => result.errors.push(error.message));
  page.on("response", (response) => {
    const url = new URL(response.url());
    if (!url.pathname.startsWith("/api/v1/")) return;
    const request = response.request();
    const task = (async () => {
      let timer, captureError;
      const body = await Promise.race([
        response.json(), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("Response capture exceeded 15 seconds")), 15000); }),
      ]).catch((error) => { captureError = error.message; return null; }).finally(() => clearTimeout(timer));
      if (captureError) { result.bodyCaptureErrors ??= []; result.bodyCaptureErrors.push({ path: url.pathname, method: request.method(), error: captureError }); }
      result.http.push({ path: url.pathname, method: request.method(), status: response.status(), startedAtMs: request.timing().startTime, receivedAt: new Date().toISOString(), ...(request.method() === "GET" ? {} : { request: request.postDataJSON() }), body });
    })(); pendingResponses.push(task);
  });
  const visible = (role, name) => page.getByRole(role, { name, exact: true }).waitFor({ state: "visible", timeout: 120000 });
  const editor = () => page.locator('.mail-compose-persistent:not([hidden])').getByRole("region", { name: "下書きの編集と保存", exact: true });
  const readActual = async (pathname, garden) => {
    const response = await context.request.get(origin + pathname, { headers: { origin, "x-minori-organization-id": garden } });
    assert.equal(response.status(), 200); const body = await response.json();
    result.supplementalHttp ??= []; result.supplementalHttp.push({ path: pathname, status: response.status(), body }); return body;
  };
  const generatedPosts = () => result.http.filter((event) => event.method === "POST" && /\/(ai-runs|regenerations)$/.test(event.path));
  const settleNetwork = async () => { await Promise.allSettled(pendingResponses); };
  await page.goto(`${origin}/login`); await visible("textbox", "メールアドレス");
  await page.getByLabel("メールアドレス", { exact: true }).fill("owner@example.test");
  await page.getByLabel("パスワード", { exact: true }).fill("local-only-preview-password");
  await page.getByRole("button", { name: "ログイン", exact: true }).click();
  await visible("heading", "プレビュー園長さん"); note("signed-in-synthetic-owner");
  await page.goto(`${origin}/ai/mail`); await visible("heading", "返信の材料を入力");
  const gardenSelect = page.getByLabel("利用する園を選択", { exact: false });
  await gardenSelect.waitFor({ state: "visible", timeout: 120000 });
  result.gardens = await gardenSelect.locator("option").evaluateAll((options) => options.map((option) => ({ id: option.value, label: option.textContent })));
  assert.ok(result.gardens.length >= 2);
  const gardenId = result.gardens[1].id; result.gardenId = gardenId;
  await gardenSelect.selectOption(gardenId); note("selected-non-first-garden", { gardenId });
  await page.locator("#mail-original-email").fill("園庭開放は中止です。振替日は未定です。");
  await page.locator("#mail-reply-points").fill("了解した。振替日が決まってから案内する。");
  await page.locator("#mail-tone").selectOption("ビジネス（敬語）");
  await page.locator("#mail-language").selectOption("日本語");
  await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
  await visible("heading", "個人情報の確認");
  await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
  await visible("heading", "入力内容を確認しました"); await settleNetwork();
  assert.equal(generatedPosts().length, 0); note("privacy-confirmation-post-count-zero");
  if (initialManualChoice) {
    await page.getByRole("button", { name: "件名と本文を自分で書く", exact: true }).click(); await page.locator("#mail-subject").fill(initialManual.subject); await page.locator("#mail-body").fill(initialManual.body);
  }
  await page.getByRole("button", { name: "返信文面を生成", exact: true }).click();
  if (initialManualChoice) {
    await visible("heading", "編集内容を引き継ぎますか？");
    await page.getByRole("button", { name: initialManualChoice === "keep" ? "編集を引き継いで生成" : "新しい生成結果を使う", exact: true }).click();
  }
  await visible("heading", "生成した返信文面");
  await editor().getByLabel("件名", { exact: false }).waitFor({ state: "visible", timeout: 120000 });
  result.runId = new URL(page.url()).searchParams.get("runId");
  assert.ok(result.runId); assert.equal(new URL(page.url()).searchParams.get("organizationId"), gardenId);
  const initialExpected = initialManualChoice === "keep" ? initialManual : original;
  assert.equal(await editor().getByLabel("件名", { exact: false }).inputValue(), initialExpected.subject);
  assert.equal(await editor().getByLabel("本文", { exact: false }).inputValue(), initialExpected.body);
  if (initialManualChoice) note(`initial-manual-${initialManualChoice}-is-explicit-and-exact`, { initialManual, initialExpected });
  await editor().getByLabel("件名", { exact: false }).fill(edited.subject);
  await editor().getByLabel("本文", { exact: false }).fill(edited.body);
  await editor().getByRole("button", { name: "版を保存", exact: true }).waitFor({ state: "visible" });
  await page.waitForFunction(() => [...document.querySelectorAll('.mail-compose-persistent:not([hidden]) button')].some((button) => button.textContent === "版を保存" && !button.disabled));
  await editor().getByRole("button", { name: "版を保存", exact: true }).click();
  await editor().getByText("保存版 1", { exact: false }).waitFor();
  await page.getByText("元の件名・本文を確認する", { exact: true }).click();
  assert.equal(await page.locator("#mail-generated-subject").textContent(), original.subject);
  assert.equal(await page.locator("#mail-generated-body").textContent(), original.body);
  await settleNetwork();
  const created = result.http.find((event) => event.method === "POST" && event.path.endsWith("/drafts"));
  assert.equal(created?.status, 201);
  const versionRequest = result.http.find((event) => event.method === "GET" && /^\/api\/v1\/drafts\/[^/]+\/versions$/.test(event.path));
  assert.ok(versionRequest); result.draftId = versionRequest.path.split("/")[4];
  const actualDraft = await readActual(`/api/v1/drafts/${result.draftId}`, gardenId);
  assert.equal(actualDraft.id, result.draftId); assert.equal(actualDraft.feature_id, "mail");
  assert.equal(actualDraft.artifact_id, decodeURIComponent(created.path.split("/")[4]));
  assert.deepEqual(JSON.parse(actualDraft.text), edited); result.artifactId = actualDraft.artifact_id;
  note("edited-and-saved-with-original-unchanged", { runId: result.runId, draftId: result.draftId, original, edited });
  const postCount = generatedPosts().length; const runUrl = page.url();
  await page.reload(); await visible("heading", "生成した返信文面");
  await editor().getByLabel("件名", { exact: false }).waitFor({ state: "visible", timeout: 120000 });
  assert.equal(await page.getByLabel("利用する園を選択", { exact: false }).inputValue(), gardenId);
  assert.equal(new URL(page.url()).searchParams.get("runId"), result.runId);
  assert.equal(await editor().getByLabel("件名", { exact: false }).inputValue(), edited.subject);
  assert.equal(await editor().getByLabel("本文", { exact: false }).inputValue(), edited.body);
  assert.equal(await page.locator("#mail-original-email").inputValue(), "");
  await settleNetwork(); assert.equal(generatedPosts().length, postCount);
  note("reload-restored-same-garden-run-and-draft-without-resubmission");
  if (!intermediate) {
  await editor().getByLabel("件名", { exact: false }).fill("復元前の一時変更");
  await editor().getByLabel("本文", { exact: false }).fill("この編集は保存版から戻します。");
  await editor().getByRole("button", { name: "この版に戻す", exact: true }).click();
  await page.waitForFunction((expected) => {
    const fields = document.querySelectorAll('.mail-compose-persistent textarea');
    return fields[0]?.value === expected.subject && fields[1]?.value === expected.body;
  }, edited);
  await settleNetwork();
  const restored = result.http.findLast((event) => event.method === "POST" && event.path.endsWith("/versions/1/restore"));
  assert.equal(restored.status, 200); result.restoredVersion = 1;
  const restoredDraft = await readActual(`/api/v1/drafts/${result.draftId}`, gardenId);
  assert.deepEqual(JSON.parse(restoredDraft.text), edited); result.restoredRevision = restoredDraft.revision;
  note("saved-version-restored-without-new-explicit-version", { version: 1, draftRevision: result.restoredRevision });
  for (const field of ["subject", "body"]) {
    await page.evaluate((value) => navigator.clipboard.writeText(value), `コピー前:${field}`);
    await editor().getByRole("button", { name: field === "subject" ? "件名をコピー" : "本文をコピー", exact: true }).click();
    let text; const deadline = Date.now() + 120000;
    do {
      text = await page.evaluate(() => navigator.clipboard.readText());
      if (text === edited[field]) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    } while (Date.now() < deadline);
    assert.equal(text, edited[field]); result.clipboard ??= {}; result.clipboard[field] = text;
  }
  note("subject-and-body-copied-separately-exactly");
  await editor().getByRole("button", { name: "園内に共有", exact: true }).click();
  await editor().getByRole("region", { name: "共有snapshot", exact: true }).waitFor({ state: "visible", timeout: 120000 });
  await settleNetwork();
  const shared = result.http.findLast((event) => event.method === "POST" && event.path.endsWith("/shares"));
  assert.equal(shared.status, 201);
  const snapshotLabel = await editor().getByRole("region", { name: "共有snapshot", exact: true }).getByText(/^共有ID /).textContent();
  result.snapshotId = snapshotLabel.slice("共有ID ".length); result.sharedRevision = shared.request.draft_revision;
  const actualSnapshot = await readActual(`/api/v1/shared-artifacts/${result.snapshotId}`, gardenId);
  assert.deepEqual(JSON.parse(actualSnapshot.content), edited); assert.equal(actualSnapshot.visibility, "organization");
  assert.equal(actualSnapshot.content.includes("返信で伝える要点"), false);
  note("current-draft-shared-as-immutable-snapshot", { snapshotId: result.snapshotId, draftRevision: result.sharedRevision });
  await page.screenshot({ path: path.join(output, "saved-shared.png"), fullPage: true });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  await page.screenshot({ path: path.join(output, "narrow.png"), fullPage: true });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.keyboard.press("Tab");
  result.keyboardFocus = await page.evaluate(() => ({ tag: document.activeElement?.tagName, text: document.activeElement?.textContent }));
  assert.notEqual(result.keyboardFocus.tag, "BODY"); note("narrow-layout-and-keyboard-focus");
  result.runUrl = runUrl; result.original = original; result.edited = edited;
  await settleNetwork(); assert.equal(generatedPosts().length, 1);
  assert.equal(generatedPosts()[0].status, 202); assert.deepEqual(result.errors, []);
  await context.close(); context = null;
  result.video = path.join(output, "mail-continuous.webm"); await video.saveAs(result.video);
  const playback = await browser.newContext(); const player = await playback.newPage();
  const playerPath = path.join(output, "player.html");
  await fs.writeFile(playerPath, '<!doctype html><meta charset="utf-8"><p>ローカル検証・合成データ・実Provider未使用</p><video src="mail-continuous.webm" controls muted width="1024"></video>');
  await player.goto(pathToFileURL(playerPath).href);
  await player.locator("video").evaluate(async (element) => {
    if (element.readyState < 1) await new Promise((resolve, reject) => { element.addEventListener("loadedmetadata", resolve, { once: true }); element.addEventListener("error", reject, { once: true }); });
    await element.play();
  });
  await player.waitForFunction(() => document.querySelector("video").currentTime > 1.5);
  result.playback = await player.locator("video").evaluate((element) => ({ duration: element.duration, currentTime: element.currentTime, readyState: element.readyState, error: element.error?.message ?? null, width: element.videoWidth, height: element.videoHeight }));
  await playback.close(); result.ok = true;
} catch (error) {
  result.ok = false; result.error = error.stack; process.exitCode = 1;
  await fs.writeFile(path.join(output, "failure-immediate.json"), JSON.stringify(result, null, 2) + "\n");
  if (page) await page.screenshot({ path: path.join(output, "failure.png"), fullPage: true }).catch(() => undefined);
} finally {
  if (context) { console.log("cleanup-context-start"); await context.close().catch(() => undefined); console.log("cleanup-context-closed"); if (video) { result.partialVideo = path.join(output, "partial.webm"); await video.saveAs(result.partialVideo).catch(() => undefined); } }
  if (browser) { console.log("cleanup-browser-start"); await browser.close(); console.log("cleanup-browser-closed"); } await Promise.allSettled(pendingResponses);
  await fs.writeFile(path.join(output, "result.json"), `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify({ ok: result.ok, coverage: result.coverage, sourceVersion, output, video: result.video ?? result.partialVideo, error: result.error }));
}
