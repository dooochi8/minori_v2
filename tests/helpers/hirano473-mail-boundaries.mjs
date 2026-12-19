import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
const require = createRequire(import.meta.url);
assert.ok(process.env.HIRANO473_BROWSER_RESULT);
assert.ok(process.env.PLAYWRIGHT_MODULE_PATH);
const prior = JSON.parse(await fs.readFile(process.env.HIRANO473_BROWSER_RESULT, "utf8"));
assert.equal(prior.ok, true);
assert.equal(execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(), prior.sourceVersion.head);
assert.equal(execFileSync("git", ["status", "--porcelain"], { encoding: "utf8" }).trim(), "");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE_PATH);
const output = path.join(prior.output, "boundaries"); await fs.mkdir(output, { recursive: true });
const result = { validationHelper: process.env.HIRANO473_VALIDATION_SHA, sourceVersion: prior.sourceVersion, origin: prior.origin, output, notice: "ローカル検証・合成データ・実Provider未使用。遅延応答は同じ実HTTP200を保持して返す。401は同じローカルAPIへCookieなしで要求した実応答。返す前にこのcontextのCookieも破棄し、Session再確認を実未認証に揃える。", steps: [], http: [], errors: [] };
const note = (name, values = {}) => { result.steps.push({ name, ...values }); console.log(name); };
const browser = await chromium.launch({ headless: true, slowMo: 50 });
const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, recordVideo: { dir: output, size: { width: 1280, height: 800 } } });
context.setDefaultTimeout(120000);
await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: prior.origin });
await context.route("**/*", (route) => new URL(route.request().url()).origin === prior.origin ? route.continue() : route.abort());
const page = await context.newPage(), video = page.video();
page.on("pageerror", (error) => result.errors.push(error.message));
page.on("dialog", (dialog) => dialog.type() === "beforeunload" ? dialog.accept() : dialog.dismiss());
const responses = [];
page.on("response", (response) => {
  const url = new URL(response.url()); if (!url.pathname.startsWith("/api/v1/")) return;
  responses.push((async () => { let captureError; const body = await response.json().catch((error) => { captureError = error.message; return null; }); if (captureError) { result.bodyCaptureErrors ??= []; result.bodyCaptureErrors.push({ path: url.pathname, error: captureError }); } result.http.push({ path: url.pathname, method: response.request().method(), status: response.status(), body }); })());
});
const heading = (name) => page.getByRole("heading", { name, exact: true }).waitFor({ timeout: 120000 });
const editor = () => page.getByRole("region", { name: "下書きの編集と保存", exact: true });
const field = (name) => editor().getByLabel(name, { exact: false });
const values = async (expected) => {
  await page.waitForFunction((value) => { const fields = document.querySelectorAll("section[aria-label='下書きの編集と保存'] textarea"); return fields[0]?.value === value.subject && fields[1]?.value === value.body; }, expected, { timeout: 120000 });
};
const clipboard = async (expected) => {
  let text; const deadline = Date.now() + 120000;
  do { text = await page.evaluate(() => navigator.clipboard.readText());
    if (text === expected) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  } while (Date.now() < deadline);
  assert.equal(text, expected); result.clipboardReads ??= []; result.clipboardReads.push(text);
};
const readActual = async (pathname) => {
  const response = await context.request.get(prior.origin + pathname, { headers: { origin: prior.origin, "x-minori-organization-id": prior.gardenId } });
  assert.equal(response.status(), 200); const body = await response.json();
  result.supplementalHttp ??= []; result.supplementalHttp.push({ path: pathname, status: response.status(), body }); return body;
};
const savedValue = async (expected) => {
  let actual; const deadline = Date.now() + 120000;
  do {
    actual = await readActual(`/api/v1/drafts/${prior.draftId}`);
    if (JSON.parse(actual.text).subject === expected.subject && JSON.parse(actual.text).body === expected.body) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  } while (Date.now() < deadline);
  assert.deepEqual(JSON.parse(actual.text), expected); await saved();
};
const settle = () => Promise.allSettled(responses);
const saved = () => editor().getByText("下書きを保存しました。", { exact: true }).waitFor({ timeout: 120000 });
const confirm = async (points) => {
  await page.locator("#mail-original-email").fill("園庭開放は中止です。振替日は未定です。"); await page.locator("#mail-reply-points").fill(points);
  await page.getByRole("button", { name: "確認へ進む", exact: true }).click(); await heading("個人情報の確認");
  await page.getByRole("button", { name: "確認して続ける", exact: true }).click(); await heading("入力内容を確認しました");
};
async function holdDraft(id) {
  let release, held, rawStatus; const wait = new Promise((resolve) => { release = resolve; });
  const reached = new Promise((resolve) => { held = resolve; }); let used = false;
  const pattern = `**/api/v1/drafts/${id}`;
  const handler = async (route) => {
    if (used || route.request().method() !== "GET") return route.continue();
    used = true; const response = await route.fetch(); rawStatus = response.status(); assert.equal(rawStatus, 200); held(); await wait;
    await route.fulfill({ response }).catch(() => undefined);
  };
  await context.route(pattern, handler);
  return { reached: () => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Draft authorization was not reached")), 120000);
    reached.then(() => { clearTimeout(timer); resolve(); });
  }), release, status: () => rawStatus, close: () => context.unroute(pattern, handler) };
}
try {
  await page.goto(prior.origin + "/login"); await page.getByLabel("メールアドレス", { exact: true }).fill("owner@example.test"); await page.getByLabel("パスワード", { exact: true }).fill("local-only-preview-password");
  await page.getByRole("button", { name: "ログイン", exact: true }).click(); await heading("プレビュー園長さん");
  await page.goto(`${prior.origin}/ai/mail?${new URLSearchParams({ sourceRunId: prior.runId, organizationId: prior.gardenId })}`); await heading("確認済みの元出力");
  const gardens = page.getByLabel("利用する園を選択", { exact: false }); assert.equal(await gardens.inputValue(), prior.gardenId);
  await page.locator("#mail-original-email").fill("取消で保持する合成入力"); const before = page.url(); const other = prior.gardens.find((garden) => garden.id !== prior.gardenId).id;
  await gardens.selectOption(other); await page.getByRole("dialog").waitFor(); await page.getByRole("button", { name: "編集を続ける", exact: true }).click();
  assert.equal(page.url(), before); assert.equal(await gardens.inputValue(), prior.gardenId); assert.equal(await page.locator("#mail-original-email").inputValue(), "取消で保持する合成入力");
  await gardens.selectOption(other); await page.getByRole("button", { name: "破棄して園を切り替える", exact: true }).click();
  await page.waitForFunction((id) => [...document.querySelectorAll("select")].some((select) => select.value === id), other);
  assert.equal(await page.getByRole("dialog").count(), 0); assert.equal(await page.locator("#mail-original-email").inputValue(), "");
  for (const key of ["sourceRunId", "runId", "organizationId"]) assert.equal(new URL(page.url()).searchParams.has(key), false);
  note("source-garden-cancel-preserves-and-single-confirm-switches");
  await page.goto(prior.runUrl); await values(prior.edited);
  await page.evaluate(() => navigator.clipboard.writeText("コピー待機前"));
  const same = await holdDraft(prior.draftId); await editor().getByRole("button", { name: "件名をコピー", exact: true }).click(); await same.reached();
  const latest = "  認可待ちの最新件名🌱  "; await field("件名").fill(latest); same.release(); await clipboard(latest); await same.close();
  note("real-200-delayed-copy-uses-latest-input", { httpStatus: same.status(), copied: latest });
  await field("件名").fill(prior.edited.subject); await editor().getByRole("button", { name: "版を保存", exact: true }).click(); await saved();
  const inherited = { subject: "", body: " \n引継ぎ内容🌱\n " };
  await field("件名").fill(inherited.subject); await field("本文").fill(inherited.body); await savedValue(inherited);
  note("autosave-acknowledged-exact-value-before-regeneration", { value: inherited });
  await confirm("了解した。振替日が決まってから案内する。");
  await page.getByRole("button", { name: "返信文面を再生成", exact: true }).click(); await heading("編集内容を引き継ぎますか？");
  await page.getByRole("button", { name: "編集を引き継いで生成", exact: true }).click();
  await page.waitForFunction((old) => { const id = new URL(location.href).searchParams.get("runId"); return id && id !== old; }, prior.runId);
  await values(inherited); await settle();
  result.regeneratedRunId = new URL(page.url()).searchParams.get("runId");
  const created = result.http.findLast((event) => event.method === "POST" && event.path.endsWith("/drafts")); assert.equal(created.status, 201);
  const versionRequest = result.http.findLast((event) => event.method === "GET" && /^\/api\/v1\/drafts\/[^/]+\/versions$/.test(event.path));
  assert.ok(versionRequest); result.regeneratedDraftId = versionRequest.path.split("/")[4];
  const actualDraft = await readActual(`/api/v1/drafts/${result.regeneratedDraftId}`);
  assert.equal(actualDraft.artifact_id, decodeURIComponent(created.path.split("/")[4]));
  assert.deepEqual(JSON.parse(actualDraft.text), inherited); note("explicit-regeneration-seed-preserves-blank-whitespace-newlines", { runId: result.regeneratedRunId, draftId: result.regeneratedDraftId, value: inherited });
  await page.evaluate(() => navigator.clipboard.writeText("対象変更ではコピーしない"));
  const old = await holdDraft(result.regeneratedDraftId); await editor().getByRole("button", { name: "本文をコピー", exact: true }).click(); await old.reached();
  assert.deepEqual(await page.getByRole("navigation", { name: "この画面で保持している編集" }).getByRole("link").evaluateAll((links, runId) => links.filter((link) => new URL(link.href).searchParams.get("runId") === runId).map((link) => link.textContent), prior.runId), []);
  await page.goto(prior.runUrl);
  await page.waitForFunction((id) => new URL(location.href).searchParams.get("runId") === id, prior.runId); old.release(); await values(inherited); await old.close();
  const returnedDraft = await readActual(`/api/v1/drafts/${prior.draftId}`);
  await editor().getByText(new RegExp(`^下書き 改訂 ${returnedDraft.revision}・保存した版`)).waitFor();
  await saved();
  await new Promise((resolve) => setTimeout(resolve, 1000)); await clipboard("対象変更ではコピーしない"); note("explicit-browser-navigation-aborts-held-old-copy-without-clipboard-write", { httpStatus: old.status() });
  await page.evaluate(() => navigator.clipboard.writeText("401ではコピーしない"));
  const pattern = `**/api/v1/drafts/${prior.draftId}`; let denied = false;
  const deny = async (route) => { if (denied || route.request().method() !== "GET") return route.continue(); denied = true; const response = await fetch(route.request().url(), { headers: { origin: prior.origin, "x-minori-organization-id": prior.gardenId } }); assert.equal(response.status, 401); result.actualDeniedHttp = { path: new URL(route.request().url()).pathname, status: response.status }; await context.clearCookies(); await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() }); };
  await context.route(pattern, deny); await editor().getByRole("button", { name: "本文をコピー", exact: true }).click(); await page.waitForFunction(() => document.querySelectorAll("section[aria-label='下書きの編集と保存']").length === 0);
  assert.equal(await page.locator("section[aria-label='下書きの編集と保存']").count(), 0); await clipboard("401ではコピーしない"); await context.unroute(pattern, deny); note("actual-local-401-clears-editor-and-never-copies");
  await page.goto(prior.origin + "/login"); await page.getByLabel("メールアドレス", { exact: true }).fill("owner@example.test"); await page.getByLabel("パスワード", { exact: true }).fill("local-only-preview-password"); await page.getByRole("button", { name: "ログイン", exact: true }).click(); await heading("プレビュー園長さん");
  const titles = { empty: "返信文面は空の結果でした", refused: "返信文面の作成が拒否されました", failed: "返信文面を作成できませんでした", unknown: "受付されたか確認できません", "after-auth-failure": "受付されたか確認できません" };
  for (const [kind, title] of Object.entries(titles)) {
    await page.goto(prior.origin + "/ai/mail"); await heading("返信の材料を入力"); await confirm(`fixture-${kind}`);
    await page.getByRole("button", { name: "返信文面を生成", exact: true }).click(); await heading(title); await settle();
    assert.equal(await page.locator("section[aria-label='下書きの編集と保存']").count(), 0);
    const runId = new URL(page.url()).searchParams.get("runId");
    const posts = result.http.filter((event) => event.method === "POST" && /\/(ai-runs|regenerations)$/.test(event.path)).length;
    if (kind === "unknown" || kind === "after-auth-failure") {
      const generate = page.getByRole("button", { name: runId ? "返信文面を再生成" : "返信文面を生成", exact: true }); assert.equal(await generate.isDisabled(), true);
      await page.reload(); await heading(title); await settle(); assert.equal(new URL(page.url()).searchParams.get("runId"), runId);
      assert.equal(result.http.filter((event) => event.method === "POST" && /\/(ai-runs|regenerations)$/.test(event.path)).length, posts);
    }
    note(`actual-ui-${kind}-is-not-completed`, { runId, postCount: posts });
    if (kind === "after-auth-failure") { await page.evaluate(() => sessionStorage.clear()); }
  }
  await page.screenshot({ path: path.join(output, "final.png"), fullPage: true }); await settle(); assert.deepEqual(result.errors, []); result.ok = true;
} catch (error) { result.ok = false; result.error = error.stack; process.exitCode = 1; await page.screenshot({ path: path.join(output, "failure.png"), fullPage: true }).catch(() => undefined); }
finally {
  await fs.writeFile(path.join(output, "result.json"), JSON.stringify(result, null, 2) + "\n");
  await context.close(); result.video = path.join(output, "boundaries-continuous.webm"); await video.saveAs(result.video); await browser.close(); await settle();
  await fs.writeFile(path.join(output, "result.json"), JSON.stringify(result, null, 2) + "\n"); console.log(JSON.stringify({ ok: result.ok, output, error: result.error }));
}
