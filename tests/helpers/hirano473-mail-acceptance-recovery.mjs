import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { compileFunction } from "node:vm";

const { values } = parseArgs({ options: {
  head: { type: "string" }, output: { type: "string" },
  "require-recovery-action": { type: "boolean", default: false },
  "browser-loss": { type: "boolean", default: false },
  origin: { type: "string" }, playwright: { type: "string" }, executable: { type: "string" },
  d1: { type: "string" }, "browser-result": { type: "string" },
} });
assert.match(values.head ?? "", /^[a-f0-9]{40}$/u, "Pass --head with the fixed input SHA");
assert.ok(values.output, "Pass a local evidence directory with --output");
const root = fileURLToPath(new URL("../../", import.meta.url));
const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
assert.equal(head, values.head, "The inspected HEAD must match the fixed input");
assert.equal(Number(values["browser-loss"]) + Number(Boolean(values.d1)) <= 1, true);
if (values["browser-loss"]) await captureBrowserLoss();
else if (values.d1) await checkD1();
else await inspectSSR();

async function inspectSSR() {
  const sourcePath = path.join(root, "apps/client/app/mail-compose/generation-result.tsx");
  const source = await readFile(sourcePath, "utf8");
  const fixedSource = execFileSync("git", ["show", `${head}:apps/client/app/mail-compose/generation-result.tsx`], { cwd: root, encoding: "utf8" });
  assert.equal(source, fixedSource, "Inspect the exact committed product source");
  const rootRequire = createRequire(path.join(root, "package.json"));
  const clientRequire = createRequire(path.join(root, "apps/client/package.json"));
  const ts = rootRequire("typescript");
  const React = clientRequire("react");
  const { renderToStaticMarkup } = clientRequire("react-dom/server");
  const compiled = ts.transpileModule(source, { fileName: sourcePath, reportDiagnostics: true, compilerOptions: {
    jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } });
  assert.equal((compiled.diagnostics ?? []).filter((entry) => entry.category === ts.DiagnosticCategory.Error).length, 0);
  const compiledModule = { exports: {} };
  compileFunction(compiled.outputText, ["require", "exports", "module"], { filename: sourcePath })(clientRequire, compiledModule.exports, compiledModule);
  const { MailGenerationResult } = compiledModule.exports;
  const buttons = (node) => {
    if (Array.isArray(node)) return node.flatMap(buttons);
    if (!React.isValidElement(node)) return [];
    return [...(node.type === "button" ? [node] : []), ...buttons(node.props.children)];
  };
  const text = (node) => Array.isArray(node) ? node.map(text).join("")
    : React.isValidElement(node) ? text(node.props.children) : node == null ? "" : String(node);
  let retries = 0;
  let confirmations = 0, discards = 0;
  const inspect = (observation, unknownRecovery = null, recoveryPending = false) => {
    const element = MailGenerationResult({ observation, unknownRecovery, recoveryPending, onConfirmUnknown: () => { confirmations++; }, onDiscardUnknown: () => { discards++; }, onRetryObservation: () => { retries++; } });
    return { element, html: renderToStaticMarkup(element), actions: buttons(element) };
  };
  const unknown = inspect({ kind: "acceptance_unknown", runId: null }, "confirm");
  const discard = inspect({ kind: "acceptance_unknown", runId: null }, "discard");
  const pending = inspect({ kind: "acceptance_unknown", runId: null }, "confirm", true);
  const acceptedUnknown = inspect({ kind: "acceptance_unknown", runId: "synthetic-accepted-run" });
  const observed = inspect({ kind: "observation_failed", runId: "synthetic-accepted-run" });
  assert.equal(retries, 0, "Rendering must not perform recovery");
  assert.match(unknown.html, /受付・処理結果を確認できません/u);
  assert.match(unknown.html, /自動で再送しません/u);
  assert.equal(acceptedUnknown.actions.length, 0, "A known Run's settlement uncertainty is not an acceptance recovery action");
  assert.equal(observed.actions.length, 1);
  assert.equal(text(observed.actions[0]), "実行結果を再確認");
  observed.actions[0].props.onClick();
  assert.equal(retries, 1, "The accepted-result action must call the supplied observation retry");
  const result = {
    head, sourceSha256: createHash("sha256").update(source).digest("hex"),
    node: process.version, react: React.version, typescript: ts.version,
    mode: values["require-recovery-action"] ? "require-recovery-action" : "contract-recovery-controls",
    unknown: { runId: null, actionCount: unknown.actions.length, actions: unknown.actions.map(text) },
    acceptedUnknown: { runId: "synthetic-accepted-run", actionCount: acceptedUnknown.actions.length },
    observationFailed: { actionCount: observed.actions.length, actions: observed.actions.map(text), callbackCountAfterExplicitClick: retries },
    acceptanceRecoveryImplemented: unknown.actions.length === 1,
    notice: "固定ソースのコンポーネント実行・SSR。通常ブラウザ、HTTP、GET-only、Provider件数、local D1、復旧成功の証拠ではない。",
  };
  const output = path.resolve(values.output);
  await mkdir(output, { recursive: true });
  for (const [name, rendered] of [["unknown", unknown], ["accepted-unknown", acceptedUnknown], ["observation-failed", observed]]) await writeFile(path.join(output, `${name}.html`), `${rendered.html}\n`);
  await writeFile(path.join(output, "result.json"), `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify(result));
  assert.equal(unknown.actions.length, 1, "受付不明には同じ内容で受付を確認する明示操作が必要");
  assert.equal(text(unknown.actions[0]), "同じ内容で受付を確認");
  assert.equal(confirmations, 0); unknown.actions[0].props.onClick(); assert.equal(confirmations, 1);
  assert.equal(discards, 0); assert.equal(discard.actions.length, 1);
  assert.match(discard.html, /重複/u); assert.match(discard.html, /取り消/u);
  discard.actions[0].props.onClick(); assert.equal(discards, 1);
  assert.equal(pending.actions[0].props.disabled, true);

}

async function captureBrowserLoss() {
  assert.equal(execFileSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" }).trim(), "", "Capture a fixed clean source version");
  assert.ok(values.origin && values.playwright, "Pass the existing local fixture origin and Playwright module");
  const origin = new URL(values.origin);
  assert.equal(origin.protocol, "http:"); assert.equal(origin.hostname, "127.0.0.1");
  assert.equal(origin.href, origin.origin + "/", "Pass an origin without a path or credentials");
  const output = path.resolve(values.output); await mkdir(output, { recursive: true });
  const { chromium } = await import(values.playwright);
  const browser = await chromium.launch({ headless: true, ...(values.executable ? { executablePath: values.executable } : {}) });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, recordVideo: { dir: output, size: { width: 1280, height: 800 } } });
  context.setDefaultTimeout(120000);
  const page = await context.newPage(), video = page.video();
  const result = { head, origin: origin.origin, stage: "loss-capture-only", acceptanceRecoveryVerified: false, requests: [], http: [], steps: [], errors: [] };
  const manual = { subject: "  【確認済み】園庭開放🌱  ", body: "\n園庭開放の中止を了解しました。\n振替日は未定です。\n" };
  let armed = false;
  const digest = (value) => createHash("sha256").update(value).digest("hex");
  const note = (name) => result.steps.push({ name, at: new Date().toISOString() });
  page.on("dialog", (dialog) => dialog.type() === "beforeunload" ? dialog.accept() : dialog.dismiss());
  page.on("pageerror", (error) => result.errors.push(error.message));
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (request.method() === "POST" && /\/(ai-runs|regenerations)$/u.test(url.pathname)) result.requests.push({ path: url.pathname, key: request.headers()["idempotency-key"], body: request.postDataJSON(), bodySha256: digest(request.postData() ?? "") });
  });
  await context.route("**/*", async (route) => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== origin.origin && !["data:", "blob:"].includes(url.protocol)) return route.abort("blockedbyclient");
    if (!armed || request.method() !== "POST" || !url.pathname.endsWith("/ai-runs")) return route.continue();
    armed = false;
    try {
      const upstream = await route.fetch({ maxRetries: 0, maxRedirects: 0 });
      assert.equal(upstream.status(), 202, "Lose a real accepted response, not an unsubmitted request");
      const receipt = await upstream.json(); assert.ok(receipt.run_id);
      result.loss = { path: url.pathname, key: request.headers()["idempotency-key"], body: request.postDataJSON(), bodySha256: digest(request.postData() ?? ""), status: 202, receipt };
      note("server-returned-202-before-browser-response-loss");
    } catch (error) { result.errors.push(error.stack); }
    return route.abort("failed");
  });
  try {
    const marker = await context.request.get(origin.origin + "/_preview");
    assert.equal(marker.status(), 200); assert.match(await marker.text(), /使い捨てテキストローカル検証/u);
    await page.goto(origin.origin + "/login");
    await page.getByLabel("メールアドレス", { exact: true }).fill("owner@example.test");
    await page.getByLabel("パスワード", { exact: true }).fill("local-only-preview-password");
    await page.getByRole("button", { name: "ログイン", exact: true }).click();
    await page.getByRole("heading", { name: "プレビュー園長さん", exact: true }).waitFor();
    await page.goto(origin.origin + "/ai/mail");
    const selector = page.getByLabel("利用する園を選択", { exact: false });
    await selector.waitFor({ state: "visible" });
    const gardens = await selector.locator("option").evaluateAll((options) => options.map((option) => option.value));
    assert.ok(gardens.length >= 2); result.gardenId = gardens[1]; await selector.selectOption(result.gardenId);
    await page.getByRole("button", { name: "件名と本文を自分で書く", exact: true }).click(); await page.locator("#mail-subject").fill(manual.subject); await page.locator("#mail-body").fill(manual.body);
    await page.locator("#mail-original-email").fill("園庭開放は中止です。振替日は未定です。");
    await page.locator("#mail-reply-points").fill("了解した。振替日が決まってから案内する。");
    await page.locator("#mail-tone").selectOption("ビジネス（敬語）"); await page.locator("#mail-language").selectOption("日本語");
    await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
    await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
    assert.equal(result.requests.length, 0); armed = true;
    await page.getByRole("button", { name: "返信文面を生成", exact: true }).click();
    await page.getByRole("button", { name: "編集を引き継いで生成", exact: true }).click();
    await page.getByRole("heading", { name: "受付・処理結果を確認できません", exact: true }).waitFor();
    assert.deepEqual(result.errors, []); assert.ok(result.loss); assert.ok(result.loss.key);
    assert.equal(new URL(page.url()).searchParams.get("runId"), null); assert.equal(result.requests.length, 1);
    result.manualFieldsMounted = await page.locator("#mail-subject").count();
    if (result.manualFieldsMounted) {
      result.manualVisible = { subject: await page.locator("#mail-subject").inputValue(), body: await page.locator("#mail-body").inputValue() };
      assert.deepEqual(result.manualVisible, manual);
    }
    const notice = page.getByRole("heading", { name: "受付・処理結果を確認できません", exact: true }).locator("..");
    result.unknownActions = await notice.getByRole("button").allTextContents();
    for (let attempt = 0; attempt < 120; attempt++) {
      const response = await context.request.get(origin.origin + "/api/v1/ai-runs/" + encodeURIComponent(result.loss.receipt.run_id), { headers: { origin: origin.origin, "x-minori-organization-id": result.gardenId } });
      assert.equal(response.status(), 200); result.run = await response.json();
      result.http.push({ method: "GET", runId: result.run.run_id, status: response.status(), runStatus: result.run.status });
      if (result.run.status === "succeeded") break;
      assert.ok(["queued", "running", "streaming"].includes(result.run.status));
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    assert.equal(result.run.status, "succeeded"); result.lossCaptured = true;
    note("same-accepted-run-readable-after-response-loss");
    if (values["require-recovery-action"]) assert.ok(result.unknownActions.length > 0, "明示受付確認の操作がない。初回応答喪失を再現した段階のRED");
  } catch (error) { result.error = error.stack; process.exitCode = 1; }
  finally {
    await page.screenshot({ path: path.join(output, "loss.png"), fullPage: true }).catch(() => undefined);
    await context.close(); await video.saveAs(path.join(output, "loss-continuous.webm")); await browser.close();
    result.video = path.join(output, "loss-continuous.webm");
    await writeFile(path.join(output, "browser-result.json"), JSON.stringify(result, null, 2) + "\n");
    console.log(JSON.stringify({ lossCaptured: result.lossCaptured ?? false, acceptanceRecoveryVerified: false, error: result.error, output }));
  }
}

async function checkD1() {
  assert.ok(values["browser-result"], "Pass the result of the same loss-capture browser run");
  const browser = JSON.parse(await readFile(values["browser-result"], "utf8"));
  const raw = JSON.parse(await readFile(values.d1, "utf8"));
  const d1 = raw.browserD1Evidence ?? raw;
  assert.equal(browser.head, head); assert.equal(d1.sourceVersion.head, head);
  assert.equal(d1.sourceVersion.dirty, false); assert.equal(browser.lossCaptured, true);
  assert.equal(browser.requests.length, 1); assert.ok(browser.loss.key);
  assert.equal(browser.requests[0].key, browser.loss.key); assert.equal(browser.requests[0].bodySha256, browser.loss.bodySha256);
  assert.equal(d1.providerCalls, 1); assert.equal(d1.values.ai_runs.length, 1, "Use a fresh dedicated fixture");
  const run = d1.values.ai_runs[0]; assert.equal(run.id, browser.loss.receipt.run_id); assert.equal(run.feature_id, "mail"); assert.equal(run.organization_id, browser.gardenId);
  const reservations = d1.values.quota_reservations.filter((row) => row.run_id === run.id); assert.equal(reservations.length, 1);
  assert.equal(reservations[0].consumed_user_credits, 1); assert.equal(reservations[0].held_user_credits, 0);
  const originals = d1.values.ai_run_results.filter((row) => row.run_id === run.id); assert.equal(originals.length, 1);
  assert.equal(originals[0].content, browser.run.result.content);
  const result = { head, runId: run.id, providerCalls: 1, credits: 1, heldCredits: 0, observedGenerationPosts: 1, lossCaptureD1Matched: true, acceptanceRecoveryVerified: false, notice: "初回応答喪失の証拠照合だけ。明示確認後の同Run/編集引継ぎ/再生成quota復帰は別途検証する。" };
  await mkdir(path.resolve(values.output), { recursive: true });
  await writeFile(path.join(path.resolve(values.output), "d1-match.json"), JSON.stringify(result, null, 2) + "\n");
  console.log(JSON.stringify(result));
}
