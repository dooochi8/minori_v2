import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { createInterface } from "node:readline";
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE_PATH);
const quota = process.argv.includes("--quota");
const origin = process.env.HIRANO473_PREVIEW_ORIGIN ?? "http://127.0.0.1:5493";
assert.equal(new URL(origin).hostname, "127.0.0.1");
const sourceVersion = { head: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(), dirty: execFileSync("git", ["status", "--porcelain"], { encoding: "utf8" }).trim() !== "", upstream: "5b7dd69f64b0f734231998a70fd46c68173aedfa", node: process.version };
assert.equal(sourceVersion.dirty, false);
const output = path.resolve(`tmp/hirano473-evidence/checkpoint-${quota ? "quota" : "recovery"}-${new Date().toISOString().replaceAll(":", "-")}`);
await fs.mkdir(output, { recursive: true });
const result = { sourceVersion, origin, output, mode: quota ? "quota" : "recovery", expected: quota ? { acceptedRuns: 1, rejectedPosts: 4, providerCalls: 1, rejectedSideEffects: 0 } : { acceptedRuns: 2, observationRetries: 2, extraGenerationPostsOnRetry: 0 }, steps: [], http: [], validationHelper: process.env.HIRANO473_VALIDATION_SHA, notice: "合成データ・server-owned local Mock。実Provider未使用。202後GET通信切断と実HTTP応答の保留を注入する。quotaは実APIの枯渇。" };
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, recordVideo: { dir: output, size: { width: 1280, height: 800 } } });
context.setDefaultTimeout(120000);
await context.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
const page = await context.newPage(), video = page.video();
page.on("dialog", dialog => dialog.type() === "beforeunload" ? dialog.accept() : dialog.dismiss());
const note = (name, values = {}) => { result.steps.push({ name, ...values }); console.log(JSON.stringify({ step: name, ...values })); };
const heading = name => page.getByRole("heading", { name, exact: true }).waitFor();
const editor = () => page.locator("section[aria-label='下書きの編集と保存']");
const field = name => editor().getByLabel(name, { exact: false });
const generate = () => page.getByRole("button", { name: new URL(page.url()).searchParams.has("runId") ? "返信文面を再生成" : "返信文面を生成", exact: true });
const posts = () => result.http.filter(r => r.method === "POST" && /\/(ai-runs|regenerations)$/.test(r.path));
page.on("response", response => { const pathname = new URL(response.url()).pathname; if (pathname.startsWith("/api/v1/")) result.http.push({ path: pathname, method: response.request().method(), status: response.status() }); });
const headers = () => ({ origin, "x-minori-organization-id": result.gardenId });
const get = async pathname => { const response = await context.request.get(origin + pathname, { headers: headers() }); assert.equal(response.status(), 200); return response.json(); };
const values = async expected => { await page.waitForFunction(value => { const fields = document.querySelectorAll("section[aria-label='下書きの編集と保存'] textarea"); return fields[0]?.value === value.subject && fields[1]?.value === value.body; }, expected); };
const saved = () => editor().getByText("下書きを保存しました。", { exact: true }).waitFor();
const saveValue = async (draftId, value) => {
  let actual; const deadline = Date.now() + 120000;
  do { actual = await get(`/api/v1/drafts/${draftId}`); if (actual.text === JSON.stringify(value)) break; await new Promise(resolve => setTimeout(resolve, 100)); } while (Date.now() < deadline);
  assert.deepEqual(JSON.parse(actual.text), value); await saved(); return actual;
};
const document = async runId => {
  const run = await get(`/api/v1/ai-runs/${runId}`); assert.equal(run.status, "succeeded");
  const response = await context.request.post(`${origin}/api/v1/artifacts/${encodeURIComponent(run.result.reference)}/drafts`, { headers: { ...headers(), "idempotency-key": crypto.randomUUID() } });
  assert.equal(response.status(), 201); const draft = await response.json();
  result.documents ??= []; result.documents.push({ runId, artifactId: run.result.reference, draftId: draft.id, revision: draft.revision, value: JSON.parse(draft.text) }); return draft;
};
const material = { original: "園庭開放は中止です。振替日は未定です。", points: "了解した。振替日が決まってから案内する。" };
const confirm = async () => {
  await page.locator("#mail-original-email").fill(material.original); await page.locator("#mail-reply-points").fill(material.points);
  await page.locator("#mail-tone").selectOption("ビジネス（敬語）"); await page.locator("#mail-language").selectOption("日本語");
  await page.getByRole("button", { name: "確認へ進む", exact: true }).click(); await page.getByRole("button", { name: "確認して続ける", exact: true }).click(); await heading("入力内容を確認しました");
};
const capture = () => page.evaluate(() => ({ url: location.href, inputs: ["mail-original-email", "mail-reply-points", "mail-tone", "mail-language", "mail-subject", "mail-body"].map(id => ({ id, value: document.getElementById(id)?.value ?? null })), draft: [...document.querySelectorAll("section[aria-label='下書きの編集と保存'] textarea")].map(e => e.value) }));
const start = async () => { await generate().click(); await heading("編集内容を引き継ぎますか？"); await page.getByRole("button", { name: "編集を引き継いで生成", exact: true }).click(); };
const hold = async (pattern, method, expectedStatus, beforeFetch = false) => {
  let release, reached; const waiting = new Promise(resolve => { release = resolve; }); const ready = new Promise(resolve => { reached = resolve; }); let used = false; const observed = {};
  const handler = async route => { if (used || route.request().method() !== method) return route.continue(); used = true; if (beforeFetch) { reached(); await waiting; } const response = await route.fetch(); observed.status = response.status(); assert.equal(observed.status, expectedStatus); observed.body = await response.json(); if (!beforeFetch) { reached(); await waiting; } await route.fulfill({ response }).catch(() => undefined); };
  await context.route(pattern, handler);
  return { release, observed, ready: async () => { let timer; try { await Promise.race([ready, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("Held real HTTP was not reached")), 120000); })]); } finally { clearTimeout(timer); } }, close: () => context.unroute(pattern, handler) };
};
let openHold;
try {
  await page.goto(origin + "/login"); await page.getByLabel("メールアドレス", { exact: true }).fill("owner@example.test"); await page.getByLabel("パスワード", { exact: true }).fill("local-only-preview-password"); await page.getByRole("button", { name: "ログイン", exact: true }).click(); await heading("プレビュー園長さん");
  await page.goto(origin + "/ai/mail"); await heading("返信の材料を入力"); const gardens = page.getByLabel("利用する園を選択", { exact: false }); await gardens.waitFor(); const options = await gardens.locator("option").evaluateAll(entries => entries.map(e => e.value)); result.gardenId = options[1]; assert.ok(result.gardenId); await gardens.selectOption(result.gardenId);
  await confirm();
  const initial = { subject: "", body: " \n受付後も保持する合成本文🌱\n  " }; await page.getByRole("button", { name: "件名と本文を自分で書く", exact: true }).click(); await page.locator("#mail-subject").fill(initial.subject); await page.locator("#mail-body").fill(initial.body);
  note("initial-manual-values-confirmed", { value: initial });
  if (quota) {
    await start(); await values(initial); await saved(); result.initialRunId = new URL(page.url()).searchParams.get("runId"); const parent = await document(result.initialRunId); result.parentDraftId = parent.id;
    note("quota-baseline-ready", { runId: result.initialRunId, draftId: parent.id, value: initial });
    await fs.writeFile(path.join(output, "baseline-ready.json"), JSON.stringify({ runId: result.initialRunId, draftId: parent.id }));
    if (process.env.HIRANO473_CHECKPOINT_CONTROL === "stdin") {
      const input = createInterface({ input: process.stdin }); let timer;
      try { await Promise.race([new Promise(resolve => input.once("line", line => { assert.equal(line.trim(), "continue"); resolve(); })), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("Baseline evidence not acknowledged")), 180000); })]); } finally { clearTimeout(timer); input.close(); }
    }
    for (const phase of ["regenerate", "initial"]) {
      if (phase === "initial") { await page.goto(origin + "/ai/mail"); await heading("返信の材料を入力"); await page.getByLabel("利用する園を選択", { exact: false }).selectOption(result.gardenId); await confirm(); await page.locator("#mail-body").fill(initial.body); }
      const before = await capture(); const count = posts().length; const pattern = phase === "regenerate" ? "**/api/v1/ai-runs/*/regenerations" : "**/api/v1/organizations/*/ai-runs";
      openHold = await hold(pattern, "POST", 429); await start(); await openHold.ready();
      if (phase === "regenerate") assert.deepEqual(await capture(), before); else { const pending = await capture(); assert.equal(pending.url, before.url); assert.deepEqual(pending.inputs.slice(0, 4), before.inputs.slice(0, 4)); } assert.equal(await generate().isDisabled(), true); if (phase === "regenerate") { await values(initial); assert.equal(await editor().count(), 1); }
      openHold.release(); await openHold.close(); openHold = null;
      await page.getByText(/^利用枠を超えています。入力と現在の下書きは保持しています。/).waitFor(); assert.deepEqual(await capture(), before); assert.equal(await generate().isEnabled(), true); assert.equal(posts().length, count + 1);
      assert.equal(await page.getByRole("button", { name: "実行結果を再確認", exact: true }).count(), 0);
      const retry = posts().length; await generate().click(); await page.getByRole("button", { name: "編集を引き継いで生成", exact: true }).evaluate(button => { button.click(); button.click(); });
      await page.waitForFunction(() => !document.querySelector('.mail-compose-generate').disabled); await page.getByText(/^利用枠を超えています。入力と現在の下書きは保持しています。/).waitFor();
      assert.deepEqual(await capture(), before); assert.equal(posts().length, retry + 1);
      note(`real-quota-${phase}-preserves-all-values-and-explicit-retry-posts-once`, { before, rejectedStatus: 429 });
    }
    const after = await get(`/api/v1/drafts/${parent.id}`); assert.equal(after.text, parent.text); assert.equal(after.revision, parent.revision); result.parentDocumentAfter = after;
  } else {
    const fail = new Set(); const accepted = []; let acceptanceHold = null;
    const accept = async route => { if (route.request().method() !== "POST") return route.continue(); const response = await route.fetch(); assert.equal(response.status(), 202); const receipt = await response.json(); accepted.push(receipt); fail.add(receipt.run_id); if (acceptanceHold) { acceptanceHold.reached(); await acceptanceHold.waiting; } await route.fulfill({ response }); };
    const getRun = async route => { const id = new URL(route.request().url()).pathname.split("/").pop(); if (route.request().method() === "GET" && fail.delete(id)) return route.abort("failed"); return route.continue(); };
    await context.route("**/api/v1/organizations/*/ai-runs", accept); await context.route("**/api/v1/ai-runs/*/regenerations", accept); await context.route("**/api/v1/ai-runs/*", getRun);
    await start(); await heading("受付済みの返信文面を確認できません"); const first = accepted[0].run_id; assert.equal(new URL(page.url()).searchParams.get("runId"), first); assert.equal(await generate().isDisabled(), true); assert.equal(await editor().count(), 0); const count = posts().length;
    openHold = await hold("**/api/v1/artifacts/*/drafts", "POST", 201, true);
    await page.getByRole("button", { name: "実行結果を再確認", exact: true }).click(); await openHold.ready();
    assert.equal(await page.getByRole("navigation", { name: "この画面で保持している編集" }).count(), 0);
    await page.evaluate(() => history.back()); await page.getByRole("dialog").waitFor(); assert.equal(await page.getByRole("button", { name: "破棄して移動", exact: true }).isDisabled(), true); await page.getByRole("button", { name: "編集を続ける", exact: true }).click(); assert.equal(new URL(page.url()).searchParams.get("runId"), first);
    openHold.release(); await openHold.close(); openHold = null;
    await values(initial); await saved(); assert.equal(posts().length, count); const parent = await document(first); assert.deepEqual(JSON.parse(parent.text), initial); result.initialRunId = first;
    await page.reload(); await values(initial); assert.equal(posts().length, count); await confirm(); note("initial-202-get-loss-retries-get-only-and-reloads-exact-seed", { runId: first, draftId: parent.id, value: initial });
    await editor().getByRole("button", { name: "版を保存", exact: true }).click(); await saved();
    const changed = { subject: "復元前の合成件名", body: "復元前の合成本文" }; await field("件名").fill(changed.subject); await field("本文").fill(changed.body); await saveValue(parent.id, changed);
    openHold = await hold(`**/api/v1/drafts/${parent.id}/versions/1/restore`, "POST", 200); await editor().getByRole("button", { name: "この版に戻す", exact: true }).click(); await openHold.ready();
    const restoreCount = posts().length; assert.equal(await generate().isDisabled(), true); await page.locator(".mail-compose-form").evaluate(form => form.requestSubmit()); assert.equal(posts().length, restoreCount); assert.equal(await page.getByRole("heading", { name: "編集内容を引き継ぎますか？", exact: true }).count(), 0);
    await page.evaluate(() => history.back()); await page.getByRole("dialog").waitFor(); assert.equal(await page.getByRole("button", { name: "破棄して移動", exact: true }).isDisabled(), true); await page.getByRole("button", { name: "編集を続ける", exact: true }).click(); assert.equal(new URL(page.url()).searchParams.get("runId"), first);
    openHold.release(); await openHold.close(); openHold = null; await values(initial); await saved(); assert.equal(await generate().isEnabled(), true); note("real-restore-200-pending-blocks-button-handler-and-history-until-latest-value", { runId: first, value: initial, posts: restoreCount });
    const draftPattern = `**/api/v1/drafts/${parent.id}`;
    const rejectSave = route => route.request().method() === "PUT" ? route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ code: "SERVICE_UNAVAILABLE", message: "合成保存失敗" }) }) : route.continue();
    await context.route(draftPattern, rejectSave); const unsaved = { ...initial, body: "保存失敗でも消してはいけない合成本文" }; await field("本文").fill(unsaved.body); await editor().getByText("保存結果を確認できません。再読込して確認してください。", { exact: true }).waitFor(); await values(unsaved);
    assert.equal(await page.getByRole("navigation", { name: "この画面で保持している編集" }).count(), 0);
    await page.evaluate(() => history.back()); await page.getByRole("dialog").waitFor(); assert.equal(await page.getByRole("button", { name: "破棄して移動", exact: true }).isEnabled(), true); await page.getByRole("button", { name: "編集を続ける", exact: true }).click(); await values(unsaved); assert.equal(new URL(page.url()).searchParams.get("runId"), first);
    await context.unroute(draftPattern, rejectSave); await editor().getByRole("button", { name: "保存内容を再読込", exact: true }).click(); await values(initial); await saved();
    note("autosave-503-keeps-unsaved-value-and-requires-explicit-discard-before-history");
    let releaseAcceptance, reachedAcceptance; const waiting = new Promise(resolve => { releaseAcceptance = resolve; }); const reached = new Promise(resolve => { reachedAcceptance = resolve; }); acceptanceHold = { waiting, reached: reachedAcceptance };
    const restores = result.http.filter(r => r.method === "POST" && r.path.endsWith("/restore")).length;
    await start(); await reached; assert.equal(await editor().getByRole("button", { name: "この版に戻す", exact: true }).isDisabled(), true); assert.equal(await field("本文").isDisabled(), true);
    await editor().getByRole("button", { name: "この版に戻す", exact: true }).evaluate(button => button.click()); assert.equal(result.http.filter(r => r.method === "POST" && r.path.endsWith("/restore")).length, restores); await values(initial);
    releaseAcceptance(); acceptanceHold = null;
    await heading("受付済みの返信文面を確認できません"); const next = accepted[1].run_id; assert.notEqual(next, first); assert.equal(new URL(page.url()).searchParams.get("runId"), next); const regenCount = posts().length;
    await page.getByRole("button", { name: "実行結果を再確認", exact: true }).click(); await values(initial); await saved(); assert.equal(posts().length, regenCount); const child = await document(next); assert.deepEqual(JSON.parse(child.text), initial); result.regeneratedRunId = next;
    await page.reload(); await values(initial); assert.equal(posts().length, regenCount); note("regen-202-get-loss-retries-get-only-and-reloads-restored-current-seed", { runId: next, draftId: child.id, value: initial });
    result.accepted = accepted;
  }
  result.postCount = posts().length; result.ok = true; await page.screenshot({ path: path.join(output, "final.png"), fullPage: true });
} catch (error) { result.ok = false; result.error = error.stack; process.exitCode = 1; await page.screenshot({ path: path.join(output, "failure.png"), fullPage: true }).catch(() => undefined); }
finally { openHold?.release(); await context.close(); result.video = path.join(output, "checkpoint-continuous.webm"); await video.saveAs(result.video); await browser.close(); await fs.writeFile(path.join(output, "result.json"), JSON.stringify(result, null, 2) + "\n"); console.log(JSON.stringify({ ok: result.ok, output, error: result.error })); }
