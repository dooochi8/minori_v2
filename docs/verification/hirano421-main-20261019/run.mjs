import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, writeFile, stat } from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const directory = fileURLToPath(new URL("./", import.meta.url));
const root = fileURLToPath(new URL("../../../", import.meta.url));
const source = "17e8a17a021d08a527d5086ec4854253194e68f7";
const label = process.argv[2];
assert.match(label ?? "", /^[a-z0-9-]+$/u);
const rawDirectory = path.join(directory, "evidence/raw", label);
await mkdir(rawDirectory);
const screenshots = path.join(directory, "evidence/screenshots", label);
const videos = path.join(directory, "evidence/video", label);
await mkdir(screenshots, { recursive: true });
await mkdir(videos, { recursive: true });
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
assert.equal(git("diff", source, "--", ".", ":(exclude)docs/verification/hirano421-main-20261019"), "", "product source must remain fixed");
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const report = {
  source, harnessHead: git("rev-parse", "HEAD"), startedAt: new Date().toISOString(),
  node: process.version, platform: process.platform, architecture: process.arch,
  sourceFiles: {}, cases: [], browserExternalAttempts: [], pageErrors: [], videos: [],
  runtimeBoundary: "real createApp and built SPA via fixture HTTP bridge; actual temporary D1/R2 and cookies; memory email; no AI services injected",
};
for (const name of ["run.mjs", "fixture.mjs", "cases.md"]) {
  report.sourceFiles[name] = hash(await readFile(path.join(directory, name)));
}
const forms = [
  { id: "mail", name: "メール返信", heading: "メール返信を整える", input: "#mail-original-email" },
  { id: "seisaku", name: "製作レシピ", heading: "製作レシピを整える", input: "#seisaku-source-materials" },
  { id: "nurie", name: "ぬりえ", heading: "ぬりえを整える", input: "#nurie-theme" },
  { id: "illust", name: "イラスト", heading: "イラストを整える", input: "#illust-content" },
  { id: "youroku", name: "指導要録", heading: "指導要録を整える", input: "#youroku-episode" },
].map((form) => ({ ...form, pathname: `/ai/${form.id}` }));
const pages = [
  { id: "home", pathname: "/", heading: /おかえりなさい/u, target: ".ai-app-card--mail a" },
  ...forms.map((form) => ({ ...form, target: form.input })),
  { id: "image", pathname: "/image-prep", heading: "画像を準備する", target: "#image-upload-input" },
];
let fixture;
let browser;
const contexts = [];
const observations = {};
let ownerPage;
async function check(id, group, expected, action, page = ownerPage, classification = "unclassified") {
  const row = { id, group, expected, startedAt: new Date().toISOString(), status: "running" };
  try {
    row.observed = await action();
    row.status = "passed";
  } catch (error) {
    row.status = "failed";
    row.classification = typeof classification === "function" ? classification(error) : classification;
    row.error = { name: error.name, message: error.message, stack: error.stack };
    if (page && !page.isClosed()) {
      row.url = page.url();
      row.screenshot = path.join(screenshots, `${id}.png`);
      await page.screenshot({ path: row.screenshot, fullPage: true }).catch((failure) => { row.screenshotError = String(failure); });
    }
  }
  row.finishedAt = new Date().toISOString();
  report.cases.push(row);
  console.log(JSON.stringify(row));
  await writeFile(path.join(rawDirectory, "progress.json"), JSON.stringify(report, null, 2));
}
async function newPage(viewport = { width: 375, height: 900 }) {
  const context = await browser.newContext({ viewport, recordVideo: { dir: videos, size: { width: 640, height: 960 } }, serviceWorkers: "block" });
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== fixture.origin) {
      report.browserExternalAttempts.push({ origin: url.origin, pathname: url.pathname, method: route.request().method() });
      await route.abort("blockedbyclient");
      return;
    }
    await route.continue();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(8_000);
  page.on("pageerror", (error) => report.pageErrors.push({ message: error.message, url: page.url() }));
  contexts.push({ context, page });
  return page;
}
async function login(page, user) {
  await page.goto(fixture.origin + "/login");
  await page.locator("#email").fill(user.email);
  await page.locator("#password").fill(fixture.password);
  await page.getByRole("button", { name: "ログイン", exact: true }).click();
  await page.getByRole("button", { name: "この端末からログアウト", exact: true }).waitFor();
  const session = await page.evaluate(async () => {
    const response = await fetch("/api/auth/get-session");
    return { status: response.status, body: await response.json() };
  });
  assert.equal(session.status, 200);
  assert.equal(session.body.user.id, user.id);
  return { status: session.status, identityMatchedSameD1: true };
}
async function open(page, definition) {
  await page.goto(fixture.origin + definition.pathname);
  await page.getByRole("heading", { name: definition.heading, exact: typeof definition.heading === "string" }).waitFor();
  await page.locator(".garden-panel__selected strong").waitFor();
}
function homeLink(page) { return page.locator('.bottom-navigation a[href="/"]'); }
async function buildManifest() {
  const files = [];
  async function visit(relative) {
    for (const entry of (await readdir(path.join(root, relative), { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name, "en"))) {
      const name = path.join(relative, entry.name);
      if (entry.isDirectory()) await visit(name);
      else {
        assert.equal(entry.isFile(), true, `build artifact must be a regular file: ${name}`);
        const bytes = await readFile(path.join(root, name));
        files.push({ path: name, size: bytes.length, sha256: hash(bytes) });
      }
    }
  }
  for (const name of ["apps/api/dist", "apps/client/build/client"]) await visit(name);
  assert.ok(files.some((file) => file.path === "apps/api/dist/index.js"));
  assert.ok(files.some((file) => file.path === "apps/client/build/client/index.html"));
  return files;
}
async function layout(page, definition, width, percent) {
  await page.setViewportSize({ width, height: 900 });
  await open(page, definition);
  await page.evaluate((value) => { document.documentElement.style.fontSize = `${value}%`; }, percent);
  const dimensions = await page.evaluate(() => ({
    width: document.documentElement.clientWidth, scrollWidth: document.documentElement.scrollWidth,
    fontSize: getComputedStyle(document.documentElement).fontSize,
    overflowElements: [...document.querySelectorAll("body *")].map((element) => {
      const box = element.getBoundingClientRect();
      return { tag: element.tagName, id: element.id, className: String(element.className), left: box.left, right: box.right, width: box.width };
    }).filter((box) => box.right > document.documentElement.clientWidth + 1 && box.width > 0).slice(0, 25),
  }));
  const targets = definition.id === "home"
    ? [...await page.locator('.ai-app-card a, a[href="/image-prep"]').all(), page.getByLabel(/利用する園を選択/u), homeLink(page)]
    : [page.locator(definition.target).first(), page.getByRole("link", { name: definition.id === "image" ? "← ホームへ戻る" : "← AI結果へ戻る", exact: true }), page.getByLabel(/利用する園を選択/u), homeLink(page)];
  const reachability = [];
  for (const target of targets) {
  await target.scrollIntoViewIfNeeded();
  const measureTarget = (element) => {
    const box = element.getBoundingClientRect();
    const fragments = [...element.getClientRects()].filter((rect) => rect.width > 0 && rect.height > 0).map((rect) => {
      const x = rect.x + rect.width / 2;
      const y = rect.y + rect.height / 2;
      const top = document.elementFromPoint(x, y);
      return { x, y, width: rect.width, height: rect.height, hitElement: top ? { tag: top.tagName, className: String(top.className) } : null, reachable: x >= 0 && x <= innerWidth && y >= 0 && y <= innerHeight && !!top && (element === top || element.contains(top)) };
    });
    return { element: { tag: element.tagName, id: element.id, href: element.getAttribute("href") }, box: { x: box.x, y: box.y, width: box.width, height: box.height }, fragments, reachable: fragments.some((fragment) => fragment.reachable), viewport: { width: innerWidth, height: innerHeight } };
  };
  const nearestScroll = await target.evaluate(measureTarget);
  await target.evaluate((element) => element.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" }));
  const centeredScroll = await target.evaluate(measureTarget);
  reachability.push({ ...centeredScroll, nearestScroll });
  }
  observations[`${definition.id}-${width}-${percent}`] = { dimensions, reachability };
  await page.screenshot({ path: path.join(screenshots, `${definition.id}-${width}-${percent}.png`), fullPage: true });
  assert.ok(dimensions.scrollWidth <= dimensions.width + 1, JSON.stringify(dimensions));
  assert.ok(reachability.every((item) => item.reachable), JSON.stringify(reachability));
  if (percent === 200) assert.equal(dimensions.fontSize, "32px");
  return { dimensions, reachability };
}
async function assertSignedOut(page) {
  const text = await page.locator("body").innerText();
  assert.ok(!text.includes(fixture.owner.name));
  assert.ok(!text.includes("あおば園A（合成）") && !text.includes("さくら園B（合成）"));
  for (const form of forms) assert.equal(await page.locator(form.input).count(), 0);
  assert.equal(await page.locator("#image-upload-input").count(), 0);
  return { oldIdentityAbsent: true, oldGardensAbsent: true, formsAbsent: true };
}
try {
  const receiptPath = process.env.HIRANO421_BUILD_RECEIPT;
  assert.ok(receiptPath && path.isAbsolute(receiptPath), "provide the completed fixed-source build or verify receipt");
  const receiptBytes = await readFile(receiptPath);
  const receipt = JSON.parse(receiptBytes);
  assert.equal(receipt.exitCode, 0);
  assert.equal(receipt.cwd, root.replace(/\/$/u, ""));
  assert.deepEqual(receipt.command, ["pnpm", receipt.command[1]]);
  assert.ok(["build", "verify"].includes(receipt.command[1]));
  assert.ok(Date.parse(receipt.finishedAt) <= Date.parse(report.startedAt));
  assert.equal(git("diff", source, receipt.head, "--", ".", ":(exclude)docs/verification/hirano421-main-20261019"), "", "build receipt must use the same product source");
  const buildLog = await readFile(receipt.logPath);
  report.buildArtifacts = { receiptPath, receiptSha256: hash(receiptBytes), receipt, logSha256: hash(buildLog), before: await buildManifest() };
  fixture = await import("./fixture.mjs");
  report.origin = fixture.origin;
  report.d1Before = await fixture.correlation();
  const modulePath = process.env.HIRANO421_PLAYWRIGHT_MODULE;
  assert.ok(modulePath && path.isAbsolute(modulePath), "provide an existing Playwright module without installing dependencies");
  const { chromium } = await import(pathToFileURL(modulePath));
  browser = await chromium.launch({ channel: "chrome", headless: true });
  report.browserVersion = browser.version();
  ownerPage = await newPage();
  await check("session-login", "session", "実ブラウザログインと同D1本人照合", () => login(ownerPage, fixture.owner), ownerPage, "fixture-or-product");
  for (const form of forms) {
    await check(`entry-${form.id}`, "entry", "ホーム表示名と実href、空入力、/runs戻り、ホームnav、browser Back", async () => {
      await open(ownerPage, pages[0]);
      const card = ownerPage.locator(`.ai-app-card--${form.id}`);
      assert.equal(await card.locator("h3").innerText(), form.name);
      await card.getByRole("link", { name: "入力画面を開く", exact: true }).click();
      await ownerPage.locator(form.input).waitFor();
      assert.equal(new URL(ownerPage.url()).pathname, form.pathname);
      assert.equal(await ownerPage.getByRole("heading", { level: 1 }).innerText(), form.heading);
      assert.equal(await ownerPage.locator(form.input).inputValue(), "");
      const back = ownerPage.getByRole("link", { name: "← AI結果へ戻る", exact: true });
      assert.equal(await back.getAttribute("href"), "/runs");
      await back.click();
      await ownerPage.waitForURL(fixture.origin + "/runs");
      await homeLink(ownerPage).click();
      await ownerPage.waitForURL(fixture.origin + "/");
      await card.getByRole("link", { name: "入力画面を開く", exact: true }).click();
      await ownerPage.locator(form.input).waitFor();
      await ownerPage.goBack();
      await ownerPage.waitForURL(fixture.origin + "/");
      return { pathname: form.pathname, heading: form.heading, emptyInput: true, topBack: "/runs", navigationHomeAndBrowserBack: "/" };
    });
    await check(`guard-${form.id}`, "guard", "離脱dialog初期focus、Escape、入力保持とfocus復帰、明示破棄", async () => {
      await open(ownerPage, form);
      await ownerPage.locator(form.input).fill(`合成の入力 ${form.id}`);
      await homeLink(ownerPage).click();
      const dialog = ownerPage.getByRole("dialog", { name: "入力内容を破棄しますか？", exact: true });
      await dialog.waitFor();
      assert.equal(await ownerPage.locator(":focus").innerText(), "編集を続ける");
      await ownerPage.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      assert.equal(await ownerPage.locator(form.input).inputValue(), `合成の入力 ${form.id}`);
      assert.equal(await homeLink(ownerPage).evaluate((element) => document.activeElement === element), true);
      await homeLink(ownerPage).click();
      await dialog.getByRole("button", { name: "破棄して移動", exact: true }).click();
      await ownerPage.waitForURL(fixture.origin + "/");
      return { escapeRetainedInput: true, focusReturnedToInitiator: true, explicitDiscardNavigated: true };
    });
  }
  await check("disabled-minori-ai", "disabled", "minori AIは準備中disabled、aria-disabled、linkなし。未登録URLと区別", async () => {
    await open(ownerPage, pages[0]);
    const card = ownerPage.locator(".ai-app-card--unlimited");
    assert.equal(await card.locator("h3").innerText(), "minori AI");
    const button = card.getByRole("button", { name: "準備中", exact: true });
    assert.equal(await button.isDisabled(), true);
    assert.equal(await button.getAttribute("aria-disabled"), "true");
    assert.equal(await card.locator("a").count(), 0);
    const response = await ownerPage.goto(fixture.origin + "/ai/unlimited");
    const body = await ownerPage.locator("body").innerText();
    assert.match(body, /404|not found|見つかりません/iu);
    return { disabled: true, links: 0, directUrlHttpStatus: response.status(), directUrlBody: body, boundary: "fixture SPA fallback responds HTTP200; this is router missing-page evidence, not actual HTTP404" };
  });
  await check("image-entry", "image", "画像準備入口、未選択upload無効、ホームへ戻る", async () => {
    await open(ownerPage, pages[0]);
    await ownerPage.getByRole("link", { name: "画像を準備する", exact: true }).click();
    await ownerPage.locator("#image-upload-input").waitFor();
    assert.equal(await ownerPage.getByRole("button", { name: "この園へアップロード", exact: true }).isDisabled(), true);
    await ownerPage.getByRole("link", { name: "← ホームへ戻る", exact: true }).click();
    await ownerPage.waitForURL(fixture.origin + "/");
    return { uploadAttempted: false, uploadInitiallyDisabled: true, returnedHome: true };
  });
  for (const definition of pages) {
    await check(`garden-${definition.id}`, "garden", "園A→非先頭園B→reload後もB", async () => {
      await open(ownerPage, definition);
      const select = ownerPage.getByLabel(/利用する園を選択/u);
      await select.selectOption(fixture.gardenA);
      await select.selectOption(fixture.gardenB);
      assert.equal(await select.inputValue(), fixture.gardenB);
      await ownerPage.reload();
      await ownerPage.getByLabel(/利用する園を選択/u).waitFor();
      const actual = await ownerPage.getByLabel(/利用する園を選択/u).inputValue();
      observations[`garden-${definition.id}`] = { beforeReload: fixture.gardenB, afterReload: actual };
      assert.equal(actual, fixture.gardenB);
      return observations[`garden-${definition.id}`];
    }, ownerPage, () => observations[`garden-${definition.id}`]?.afterReload === fixture.gardenA
      ? "known-product-gap-garden-query-persistence" : "fixture-or-product-unclassified");
    for (const [width, percent] of [[375, 100], [320, 200]]) {
      await check(`layout-${definition.id}-${width}-${percent}`, "layout", "横溢れなし、対象操作がviewport内で他要素に隠れず到達可能", () => layout(ownerPage, definition, width, percent));
    }
  }
  await ownerPage.setViewportSize({ width: 375, height: 900 });
  for (const definition of [...forms, pages.at(-1)]) {
    await check(`keyboard-${definition.id}`, "keyboard", "ホームからTabで入口へ到達しfocus-visible、Enterで専用画面", async () => {
      await open(ownerPage, pages[0]);
      const targetPath = definition.pathname;
      let reached = false;
      const tabOrder = [];
      for (let index = 0; index < 70; index += 1) {
        await ownerPage.keyboard.press("Tab");
        const focused = await ownerPage.evaluate(() => ({ tag: document.activeElement?.tagName, href: document.activeElement?.getAttribute("href"), disabled: document.activeElement?.matches(":disabled"), visible: document.activeElement?.matches(":focus-visible") }));
        tabOrder.push(focused);
        assert.equal(focused.disabled, false);
        if (focused.href === targetPath) { assert.equal(focused.visible, true); reached = true; break; }
      }
      assert.equal(reached, true, JSON.stringify(tabOrder));
      await ownerPage.keyboard.press("Enter");
      await ownerPage.waitForURL(fixture.origin + targetPath);
      await ownerPage.getByRole("heading", { name: definition.heading, exact: true }).waitFor();
      return { tabOrder, entered: targetPath };
    });
  }
  for (const [role, user, expected] of [["owner", fixture.owner, 200], ["admin", fixture.admin, 200], ["member", fixture.member, 403], ["outsider", fixture.outsider, 403], ["anonymous", null, 401]]) {
    await check(`role-http-${role}`, "role-http", `同D1の実HTTP管理APIは${expected}`, async () => {
      const response = await fetch(`${fixture.origin}/api/v1/organizations/${fixture.gardenA}/management/members`, { headers: { origin: fixture.origin, ...(user ? { cookie: user.cookie } : {}) } });
      const body = await response.json();
      assert.equal(response.status, expected);
      if (expected !== 200) assert.equal(Array.isArray(body.members) || Array.isArray(body.items), false);
      return { status: response.status, responseKeys: Object.keys(body) };
    });
  }
  const memberPage = await newPage();
  await check("role-ui-member", "role-ui", "memberは5フォームと画像入口へ到達、管理は権限alertで招待フォームなし", async () => {
    await login(memberPage, fixture.member);
    for (const definition of [...forms, pages.at(-1)]) await open(memberPage, definition);
    await memberPage.locator('.bottom-navigation a[href="/members"]').click();
    await memberPage.getByRole("alert").filter({ hasText: "ownerまたはadminのみ利用できます" }).waitFor();
    assert.equal(await memberPage.locator(".management-invite-form").count(), 0);
    return { formsVisited: forms.map((form) => form.id), imageVisited: true, managementForbidden: true, invitationFormAbsent: true };
  }, memberPage);
  await check("session-reload", "session", "実Cookieを保持したreloadで同本人と園を復元", async () => {
    await open(ownerPage, pages[0]);
    await ownerPage.reload();
    await ownerPage.locator(".garden-panel__selected strong").waitFor();
    assert.ok((await ownerPage.locator("body").innerText()).includes(fixture.owner.name));
    const session = await ownerPage.evaluate(async () => (await fetch("/api/auth/get-session")).json());
    assert.equal(session.user.id, fixture.owner.id);
    return { identityMatchedSameD1: true, gardenDisplayed: await ownerPage.locator(".garden-panel__selected strong").innerText() };
  });
  await check("session-logout", "session", "実UIログアウト後に旧本人/園/フォームが復活しない", async () => {
    await ownerPage.goto(fixture.origin + "/login");
    await ownerPage.getByRole("button", { name: "この端末からログアウト", exact: true }).click();
    await ownerPage.locator("#email").waitFor();
    const immediate = await assertSignedOut(ownerPage);
    await ownerPage.goto(fixture.origin + "/ai/mail");
    await ownerPage.getByRole("link", { name: "ログイン", exact: true }).waitFor();
    return { immediate, revisited: await assertSignedOut(ownerPage) };
  });
  await check("session-expired-401", "session", "同D1でSession失効後、実401→旧本人/園/フォームが復活しない", async () => {
    await login(ownerPage, fixture.owner);
    await open(ownerPage, forms[0]);
    await fixture.expireUser(fixture.owner);
    await ownerPage.reload();
    await ownerPage.getByRole("link", { name: "ログイン", exact: true }).waitFor();
    const status = await ownerPage.evaluate(async () => (await fetch("/api/auth/get-session")).status);
    assert.equal(status, 401);
    const immediate = await assertSignedOut(ownerPage);
    await ownerPage.goto(fixture.origin + "/image-prep");
    await ownerPage.getByRole("link", { name: "ログイン", exact: true }).waitFor();
    return { status, immediate, revisited: await assertSignedOut(ownerPage) };
  });
  report.d1After = await fixture.correlation();
  await check("safety-boundary", "boundary", "同D1、AI Run0、Provider無注入、観測した外部通信試行0", async () => {
    report.buildArtifacts.after = await buildManifest();
    assert.deepEqual(report.buildArtifacts.after, report.buildArtifacts.before, "executed and served build artifacts must remain unchanged");
    assert.equal(report.d1After.instanceId, report.d1Before.instanceId);
    assert.equal(report.d1After.aiRuns, 0);
    assert.equal(fixture.audit.providerConfigured, false);
    assert.deepEqual(fixture.audit.externalFetchAttempts, []);
    assert.deepEqual(report.browserExternalAttempts, []);
    const unexpectedPageErrors = report.pageErrors.filter((error) => !(new URL(error.url).pathname === "/ai/unlimited" && error.message.includes("React error #418")));
    assert.deepEqual(unexpectedPageErrors, [], "unexpected browser errors must not be silently accepted");
    return { sameD1: true, aiRuns: 0, providerConfigured: false, nodeFetchExternalAttempts: 0, browserExternalAttempts: 0, boundary: "instrumented Node global fetch and dedicated browser route only; not an OS-wide packet audit" };
  });
} catch (error) {
  report.fatal = { name: error.name, message: error.message, stack: error.stack };
  console.error(error);
} finally {
  report.cleanupErrors = [];
  for (const { context, page } of contexts) {
    const video = page.video();
    await context.close().catch((error) => { report.cleanupErrors.push({ phase: "context-close", error: String(error) }); });
    if (video) {
      try {
      const videoPath = await video.path();
      const bytes = await readFile(videoPath);
      report.videos.push({ path: videoPath, sha256: hash(bytes), size: (await stat(videoPath)).size, d1Instance: report.d1Before?.instanceId, source });
      } catch (error) { report.cleanupErrors.push({ phase: "video-evidence", error: String(error) }); }
    }
  }
  if (browser) await browser.close().catch((error) => { report.cleanupErrors.push({ phase: "browser-close", error: String(error) }); });
  if (fixture) {
    await fixture.stop().catch((error) => { report.cleanupErrors.push({ phase: "fixture-stop", error: String(error) }); });
    report.fixtureAudit = fixture.audit;
    report.cleanup = { stoppedAt: fixture.audit.stoppedAt, serverListening: fixture.server.listening };
    report.cleanup.portClosed = await new Promise((resolve) => {
      const socket = net.createConnection({ host: "127.0.0.1", port: fixture.port });
      socket.once("connect", () => { socket.destroy(); resolve(false); });
      socket.once("error", () => { socket.destroy(); resolve(true); });
    });
  }
  report.observations = observations;
  report.finishedAt = new Date().toISOString();
  report.counts = { passed: report.cases.filter((row) => row.status === "passed").length, failed: report.cases.filter((row) => row.status === "failed").length };
  report.ok = !report.fatal && report.counts.failed === 0 && report.cleanup?.portClosed === true && report.cleanupErrors.length === 0;
  await writeFile(path.join(rawDirectory, "results.json"), JSON.stringify(report, null, 2), { flag: "wx" });
  console.log(JSON.stringify({ counts: report.counts, fatal: report.fatal, cleanup: report.cleanup, results: path.join(rawDirectory, "results.json") }));
  process.exitCode = report.ok ? 0 : 1;
}
