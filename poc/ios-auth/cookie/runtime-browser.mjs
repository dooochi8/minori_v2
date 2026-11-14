import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { request } from "node:https";
import { chmod, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { origin, otherOrigin, startFixture } from "./runtime-fixture.mjs";
import { assertBrowserCrossOrigin, stopRuntime } from "./runtime-checks.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const [output] = process.argv.slice(2);
assert.ok(output && path.isAbsolute(output), "絶対pathの新規出力directoryを指定する");
assert.equal(path.resolve(output), output, "出力pathは正規化済みであること");
assert.ok(output.startsWith(path.join(root, "tmp") + path.sep), "出力は専用WTのtmp配下のみ");
await mkdir(output, { mode: 0o700 });
const privateDirectory = path.join(output, "private");
await mkdir(privateDirectory, { mode: 0o700 });
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE ?? "/Users/norihitohirano/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright");
const executablePath = process.env.CHROMIUM_EXECUTABLE ?? "/Users/norihitohirano/Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell";
const inputSHA = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
const trackedDiffHash = createHash("sha256").update(execFileSync("git", ["diff", "HEAD", "--", "poc/ios-auth/cookie", "docs/poc/ios-auth-cookie.md"], { cwd: root })).digest("hex");
const report = {
  ok: false, inputSHA, trackedDiffHash, startedAt: new Date().toISOString(), productionrunnable: false,
  environment: { node: process.version, nodeEnv: process.env.NODE_ENV ?? "<unset>", origin, otherOrigin, scheme: "https", trustedOrigins: [origin], appEnv: "development", tls: "ephemeral self-signed; ignoreHTTPSErrors only in dedicated persistent context and loopback Node request", browserProfile: "private/profile", osTrustChanged: false },
  steps: [], databaseEvidence: [], nodeNegative: [], browserNegative: [], videos: [],
  testInjection: process.env.POC_INJECT_VIDEO_FINALIZE_FAILURE === "1" ? "final-video-path-failure-after-browser-close" : null,
  remaining: ["iOS/WKWebView", "device/app restart", "Cloudflare fixed development host", "production TLS trust", "real provider/cost/release", "real authorized stream"],
};
report.sourceHashes = {};
for (const file of ["poc/ios-auth/cookie/runtime-browser.mjs", "poc/ios-auth/cookie/runtime-fixture.mjs", "poc/ios-auth/cookie/runtime-checks.mjs", "apps/api/dist/index.js", "apps/api/dist/auth.js"]) {
  report.sourceHashes[file] = createHash("sha256").update(await readFile(path.join(root, file))).digest("hex");
}
report.environment.packageVersions = {};
const apiRequire = createRequire(new URL("../../../apps/api/package.json", import.meta.url));
for (const name of ["better-auth", "miniflare"]) {
  let directory = path.dirname(apiRequire.resolve(name));
  while (directory !== path.dirname(directory)) {
    try {
      const manifest = JSON.parse(await readFile(path.join(directory, "package.json"), "utf8"));
      if (manifest.name === name) { report.environment.packageVersions[name] = manifest.version; break; }
    } catch (error) { if (error.code !== "ENOENT") throw error; }
    directory = path.dirname(directory);
  }
  assert.ok(report.environment.packageVersions[name]);
}
const secrets = new Set();
const note = (name, value = {}) => { report.steps.push({ name, at: new Date().toISOString(), ...value }); console.log(name); };
const maskCookies = (cookies) => cookies.map(({ value: _value, ...cookie }) => ({ ...cookie, value: "<masked>" }));
const fingerprint = (value) => createHash("sha256").update(value).digest("hex");
let fixture;
let context;
let page;
const errors = [];
const keyFile = path.join(privateDirectory, "key.pem");
const certFile = path.join(privateDirectory, "cert.pem");
const credential = { email: `cookie-${randomBytes(6).toString("hex")}@example.test`, password: randomBytes(24).toString("base64url") };
secrets.add(credential.password);

function nodeCall(endpoint, { method = "GET", requestOrigin, cookie, body } = {}) {
  const url = new URL(endpoint, origin);
  assert.equal(url.origin, origin);
  return new Promise((resolve, reject) => {
    const req = request(url, { method, rejectUnauthorized: false, headers: {
      ...(requestOrigin === undefined ? {} : { origin: requestOrigin }),
      ...(cookie ? { cookie } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }),
    } }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => resolve({ status: response.statusCode, body: Buffer.concat(chunks).toString(), headers: response.headers }));
    });
    req.on("error", reject);
    req.setTimeout(10_000, () => req.destroy(new Error("loopback timeout")));
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}
async function sessions() {
  const { results } = await fixture.database.prepare("SELECT id,user_id,token,created_at,updated_at,expires_at FROM session ORDER BY id").all();
  for (const row of results) secrets.add(row.token);
  return results;
}
async function captureDatabase(label) {
  const rows = await sessions();
  report.databaseEvidence.push({ label, rows: rows.map((row) => ({ idHash: fingerprint(row.id), userIdHash: fingerprint(row.user_id), createdAt: row.created_at, updatedAt: row.updated_at, expiresAt: row.expires_at, token: "<masked>" })) });
  return rows;
}
async function storageCheck(label) {
  const browserValues = await page.evaluate(async () => {
    const indexed = [];
    for (const info of await indexedDB.databases()) {
      const db = await new Promise((resolve, reject) => { const req = indexedDB.open(info.name); req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
      for (const store of db.objectStoreNames) {
        const rows = await new Promise((resolve, reject) => { const req = db.transaction(store).objectStore(store).getAll(); req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
        indexed.push(JSON.stringify(rows));
      }
      db.close();
    }
    return { cookie: document.cookie, local: Object.values(localStorage), session: Object.values(sessionStorage), indexed };
  });
  const serialized = JSON.stringify(browserValues);
  assert.equal([...secrets].some((secret) => serialized.includes(secret)), false, label);
  assert.equal(browserValues.cookie, "", "HttpOnly Cookieはdocument.cookieに出ない");
  note(label, { documentCookieEmpty: true, localStorageEntries: browserValues.local.length, sessionStorageEntries: browserValues.session.length, indexedDbStoresRead: browserValues.indexed.length, knownSecretFound: false, scope: "dedicated page storage only; not native bridge, disk profile or crash logs" });
}
async function launch() {
  context = await chromium.launchPersistentContext(path.join(privateDirectory, "profile"), {
    headless: true, executablePath, ignoreHTTPSErrors: true, viewport: { width: 1280, height: 800 },
    recordVideo: { dir: path.join(output, "videos"), size: { width: 1280, height: 800 } }, slowMo: 80,
  });
  report.environment.browser = context.browser().version();
  context.on("request", (req) => { if (![origin, otherOrigin].includes(new URL(req.url()).origin)) errors.push("non-loopback page request"); });
  page = context.pages()[0];
  page.on("pageerror", () => errors.push("pageerror"));
  page.setDefaultTimeout(15_000);
  context.setDefaultNavigationTimeout(15_000);
  await page.goto(origin);
}
async function closeBrowser(label) {
  const pages = context.pages();
  const recordings = pages.map((item) => item.video());
  await context.close();
  context = undefined;
  if (label === "after-browser-restart" && report.testInjection) throw new Error("injected local recording finalization failure");
  for (const video of recordings) {
    if (video) report.videos.push({ label, path: await video.path(), continuousWithinBrowserLifetime: true });
  }
}
async function click(operation, expectedStatus) {
  const response = page.waitForResponse((res) => new URL(res.url()).pathname === `/api/auth/${{ register: "sign-up/email", login: "sign-in/email", session: "get-session", logout: "sign-out" }[operation]}`);
  await page.locator(`#${operation}`).click();
  const result = await response;
  assert.equal(result.status(), expectedStatus, operation);
  await page.waitForFunction((id) => document.querySelector("#status").textContent.includes(`"operation": "${id}"`), operation);
  await page.waitForTimeout(400);
  const body = await result.json();
  assert.equal(Object.hasOwn(body, "token") || Object.hasOwn(body, "session"), false, "public auth response does not disclose session token");
  return result;
}
async function login() {
  await page.locator("#email").fill(credential.email);
  await page.locator("#password").fill(credential.password);
  return click("login", 200);
}

try {
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1", "-keyout", keyFile, "-out", certFile], { stdio: "ignore" });
  await chmod(keyFile, 0o600);
  fixture = await startFixture({ key: await readFile(keyFile), cert: await readFile(certFile) });
  await launch();
  await click("session", 401);
  await page.locator("#email").fill(credential.email);
  await page.locator("#password").fill(credential.password);
  await click("register", 202);
  assert.equal(fixture.deliveries.length, 1);
  const token = new URL(fixture.deliveries[0].verificationUrl).searchParams.get("token");
  secrets.add(token);
  const verified = await nodeCall("/api/auth/verify-email", { method: "POST", requestOrigin: origin, body: { token, returnTo: "/login" } });
  assert.equal(verified.status, 200);
  await page.locator("#stage").evaluate((element) => { element.textContent = "確認メールはlocal memoryで捕捉。実確認APIへ送信済み。外部メール送信なし。"; });
  note("registration-local-capture-verification", { register: 202, deliveries: 1, verify: verified.status, verificationTransport: "Node HTTPS; token not sent to page JavaScript", externalEmail: false });
  const signedIn = await login();
  const setCookies = (await signedIn.headersArray()).filter((header) => header.name.toLowerCase() === "set-cookie").map((header) => header.value);
  report.setCookies = setCookies.map((cookie) => cookie.replace(/^([^=]+)=([^;]*)/u, "$1=<masked>"));
  const jar = await context.cookies(origin);
  jar.forEach((cookie) => secrets.add(cookie.value));
  assert.ok(jar.length > 0);
  report.cookieJar = maskCookies(jar);
  assert.ok(jar.every((cookie) => cookie.httpOnly));
  report.cookieSecurity = { allHttpOnly: jar.every((cookie) => cookie.httpOnly), allSecure: jar.every((cookie) => cookie.secure), scope: "observed development defaults; absence of Secure is not production acceptance" };
  const rows = await captureDatabase("after-login");
  assert.equal(rows.length, 1);
  assert.ok(jar.some((cookie) => decodeURIComponent(cookie.value).startsWith(rows[0].token + ".")), "実jarの署名CookieとD1 tokenが対応する");
  const oldCookie = jar.map((cookie) => `${cookie.name}=${cookie.value}`).join("; ");
  const rowId = rows[0].id;
  await click("session", 200);
  note("browser-cookie-d1-correspondence", { sessionRows: rows.length, sessionIdHash: fingerprint(rowId), tokenMatchesSignedCookie: true, userRows: (await fixture.database.prepare("SELECT count(*) AS n FROM user WHERE email_verified=1").first()).n });
  await storageCheck("storage-after-login");
  await page.reload();
  await click("session", 200);
  note("reload-restores-session");
  const previousPage = page;
  page = await context.newPage();
  await page.goto(origin);
  await click("session", 200);
  assert.equal((await sessions())[0].id, rowId);
  note("new-page-restores-session", { sameD1Session: true, noCookieInjection: true });
  const newPageVideo = page.video();
  await page.close();
  report.videos.push({ label: "new-page-same-profile", path: await newPageVideo.path(), continuousWithinBrowserLifetime: true });
  page = previousPage;
  await closeBrowser("before-browser-restart");
  await launch();
  await click("session", 200);
  assert.equal((await captureDatabase("after-browser-restart"))[0].id, rowId);
  note("same-profile-browser-restart-restores-session", { sameD1Session: true, noCookieInjection: true });
  await storageCheck("storage-after-browser-restart");

  for (const endpoint of ["session/activity", "sign-in/email", "sign-out"]) {
    for (const entry of [{ name: "untrusted", value: otherOrigin }, { name: "missing", value: undefined }, { name: "null", value: "null" }]) {
      const before = await sessions();
      const response = await nodeCall(`/api/auth/${endpoint}`, { method: "POST", requestOrigin: entry.value, cookie: oldCookie, body: endpoint === "sign-in/email" ? credential : {} });
      const after = await sessions();
      report.nodeNegative.push({ endpoint, case: entry.name, cookiePresent: true, transport: "Node HTTPS with explicit Cookie, not browser jar", status: response.status, databaseUnchanged: JSON.stringify(before) === JSON.stringify(after) });
      assert.equal(response.status, 403);
      assert.deepEqual(after, before);
    }
  }
  const beforeAllowed = await sessions();
  const allowed = await nodeCall("/api/auth/session/activity", { method: "POST", requestOrigin: origin, cookie: oldCookie, body: {} });
  assert.equal(allowed.status, 200);
  const afterAllowed = await sessions();
  assert.equal(afterAllowed.length, beforeAllowed.length);
  assert.equal(afterAllowed[0].id, beforeAllowed[0].id);
  assert.ok(afterAllowed[0].updated_at > beforeAllowed[0].updated_at);
  const missingCredentials = await nodeCall("/api/auth/session/activity", { method: "POST", requestOrigin: origin, body: {} });
  assert.equal(missingCredentials.status, 401);
  assert.deepEqual(await sessions(), afterAllowed);
  const getCrossOrigin = await nodeCall("/api/auth/get-session", { requestOrigin: otherOrigin, cookie: oldCookie });
  assert.deepEqual(await sessions(), afterAllowed);
  report.nodeNegative.push({ case: "allowed-origin", cookiePresent: true, status: allowed.status, sameSession: true, updatedAtAdvanced: true }, { case: "allowed-origin-no-cookie", cookiePresent: false, status: missingCredentials.status, databaseUnchanged: true }, { case: "cross-origin-get", cookiePresent: true, status: getCrossOrigin.status, databaseUnchanged: true, corsAllowOrigin: getCrossOrigin.headers["access-control-allow-origin"] ?? null, note: "GET accepts valid credentials; no CORS read permission" });
  assert.equal(getCrossOrigin.status, 200);
  assert.equal(getCrossOrigin.headers["access-control-allow-origin"], undefined);

  await page.goto(otherOrigin);
  const beforeBrowser = await sessions();
  const startIndex = fixture.requests.length;
  const outcomes = await page.evaluate(async (target) => {
    const simple = await fetch(target + "/api/auth/session/activity", { method: "POST", credentials: "include", mode: "no-cors", headers: { "content-type": "text/plain" }, body: "{}", signal: AbortSignal.timeout(10_000) });
    let preflight;
    try { await fetch(target + "/api/auth/session/activity", { method: "POST", credentials: "include", headers: { "content-type": "application/json" }, body: "{}", signal: AbortSignal.timeout(10_000) }); preflight = "resolved"; } catch (error) { preflight = error.name === "TimeoutError" ? "timeout" : "fetch-rejected"; }
    let get;
    try { await fetch(target + "/api/auth/get-session", { credentials: "include", signal: AbortSignal.timeout(10_000) }); get = "resolved"; } catch (error) { get = error.name === "TimeoutError" ? "timeout" : "fetch-rejected"; }
    return { simple: { type: simple.type, status: simple.status }, preflight, get };
  }, origin);
  const crossRequests = fixture.requests.slice(startIndex);
  report.browserNegative.push({ source: otherOrigin, siteRelation: "same-site cross-origin, not third-party WKWebView", outcomes, requests: crossRequests, databaseUnchanged: JSON.stringify(beforeBrowser) === JSON.stringify(await sessions()) });
  assert.deepEqual(await sessions(), beforeBrowser);
  assertBrowserCrossOrigin({ requests: crossRequests, outcomes }, otherOrigin);
  note("browser-cross-origin-negative", { simpleRequestCookieSent: true, postRejected: 403, preflightBlockedPost: true, getReadBlocked: true, databaseUnchanged: true });
  await page.goto(origin);
  await click("logout", 200);
  await click("session", 401);
  assert.equal((await captureDatabase("after-logout")).length, 0);
  assert.equal((await nodeCall("/api/auth/get-session", { cookie: oldCookie })).status, 401);
  note("logout-rejects-old-session", { browser: 401, replayOldCookie: 401, sessionRows: 0 });
  await login();
  const expiryRows = await captureDatabase("before-expiry-injection");
  assert.equal(expiryRows.length, 1);
  const expiryJar = await context.cookies(origin);
  expiryJar.forEach((cookie) => secrets.add(cookie.value));
  const expiryCookie = expiryJar.map((cookie) => `${cookie.name}=${cookie.value}`).join("; ");
  await fixture.database.prepare("UPDATE session SET expires_at=? WHERE id=?").bind(Date.now() - 1_000, expiryRows[0].id).run();
  const injectedRows = await captureDatabase("after-expiry-injection");
  assert.ok(injectedRows[0].expires_at < Date.now());
  note("expiry-injected-in-local-d1", { trialInjection: true, field: "expires_at", naturalThirtyDayWait: false });
  await click("session", 401);
  assert.equal((await nodeCall("/api/auth/get-session", { cookie: expiryCookie })).status, 401);
  await storageCheck("storage-after-expiry");
  note("expired-cookie-rejected", { browser: 401, replayOldCookie: 401, sessionRows: (await captureDatabase("after-expired-session-rejected")).length });
  assert.deepEqual(errors, []);
  report.ok = true;
} catch (error) {
  report.failure = { name: error.name, frames: String(error.stack).split("\n").filter((line) => /^\s+at /u.test(line)).slice(0, 4) };
  console.error(JSON.stringify(report.failure));
  process.exitCode = 1;
} finally {
  report.requests = fixture?.requests ?? [];
  const cleanup = await stopRuntime(
    async () => { if (context) await closeBrowser("after-browser-restart"); },
    async () => { if (fixture) await fixture.stop(); },
  );
  report.cleanup = { ...cleanup, browserClosed: !context, fixtureStarted: Boolean(fixture), serversClosed: fixture ? cleanup.fixtureDisposed : null, miniflareDisposed: fixture ? cleanup.fixtureDisposed : null, privateProfileRetainedLocally: true };
  if (cleanup.errors.length) {
    report.ok = false;
    process.exitCode = 1;
  }
  for (const video of report.videos) {
    const bytes = await readFile(video.path);
    video.sha256 = fingerprint(bytes);
    video.bytes = (await stat(video.path)).size;
  }
  report.finishedAt = new Date().toISOString();
  const serialized = JSON.stringify(report, null, 2);
  assert.equal([...secrets].some((secret) => serialized.includes(secret)), false, "保存reportに既知の秘密値なし");
  await writeFile(path.join(output, "report.json"), serialized + "\n", { mode: 0o600 });
  console.log(JSON.stringify({ ok: report.ok, report: path.join(output, "report.json"), videos: report.videos.length }));
}
