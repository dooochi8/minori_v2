import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));

const contracts = await import("../packages/contracts/dist/index.js");
const { createApiFetch, NativeBridgeError } = await import("../apps/client/dist/types/app/platform/api-fetch.js");
const { createApp } = await import("../apps/api/dist/index.js");

const { NATIVE_BRIDGE_OPERATIONS, matchNativeBridgeOperation } = contracts;
const NATIVE_ORIGIN = "capacitor://localhost";
const TOKEN = "native-secret-token.c2lnbmF0dXJl";

function match(method, input) {
  const url = new URL(input, NATIVE_ORIGIN);
  return matchNativeBridgeOperation(method, url.pathname, url.searchParams);
}

function fakePlugin(reply = { status: 200, body: "{\"status\":\"signed_out\"}" }) {
  const calls = { request: [], cancel: [], loads: 0 };
  const plugin = {
    request: async (options) => {
      calls.request.push(options);
      return typeof reply === "function" ? reply(options) : reply;
    },
    cancel: async (options) => { calls.cancel.push(options); },
  };
  return { calls, plugin };
}

function nativeFetch(plugin, calls, overrides = {}) {
  const webCalls = [];
  const apiFetch = createApiFetch({
    location: { protocol: "capacitor:", host: "localhost" },
    webFetch: async (...args) => { webCalls.push(args); return new Response("web"); },
    loadNativeHttp: async () => { calls.loads += 1; return plugin; },
    createRequestId: () => "request-1",
    ...overrides,
  });
  return { apiFetch, webCalls };
}

async function rejectsWith(promise, failure) {
  await assert.rejects(promise, (error) => error instanceof NativeBridgeError && error instanceof TypeError && error.failure === failure);
}

test("every bridge operation is a real API route with the same method", async () => {
  const routes = new Set(createApp().routes.filter(({ method }) => method !== "ALL").map(({ method, path }) => `${method} ${path.replace(/:[A-Za-z0-9_]+/gu, ":")}`));
  const ids = new Set();
  for (const operation of NATIVE_BRIDGE_OPERATIONS) {
    assert.equal(ids.has(operation.id), false, `${operation.id} が重複`);
    ids.add(operation.id);
    const path = `/${operation.path.map((part) => (typeof part === "string" ? part : ":")).join("/")}`;
    assert.ok(routes.has(`${operation.method} ${path}`), `${operation.id}: ${operation.method} ${path} が API に無い`);
    assert.equal(operation.body !== "none", operation.method !== "GET", operation.id);
    assert.ok(operation.maxResponseBytes > 0 && (operation.body === "none" ? operation.maxRequestBytes === 0 : operation.maxRequestBytes > 0), operation.id);
    for (const header of operation.headers) assert.match(header, /^(idempotency-key|x-minori-organization-id)$/u, operation.id);
    if (operation.path[1] === "auth") assert.deepEqual(operation.headers, [], `${operation.id} は認証の操作なので追加ヘッダーを通さない`);
  }
  assert.deepEqual(
    NATIVE_BRIDGE_OPERATIONS.filter((operation) => operation.response !== "json").map(({ id, response }) => `${id}:${response}`),
    ["auth.signIn:session-issue", "auth.getSession:session-read", "auth.signOut:session-end"],
  );
});

test("the matcher accepts only canonical paths, identifiers and listed query values", () => {
  assert.equal(match("GET", "/api/auth/get-session")?.operation.id, "auth.getSession");
  assert.deepEqual(match("POST", "/api/v1/artifacts/local-result%3Aa%3Ab/drafts")?.params, { artifactId: "local-result:a:b" });
  assert.deepEqual(match("GET", "/api/v1/ai-runs/run-1?include=detail")?.query, { include: "detail" });
  for (const [method, input] of [
    ["GET", "/api/v1/ai-runs/run-1?include=all"],
    ["GET", "/api/v1/ai-runs/run-1?include=detail&include=detail"],
    ["GET", "/api/v1/ai-runs/run-1?debug=1"],
    ["GET", "/api/v1/ai-runs/..%2F..%2Fauth"],
    ["GET", "/api/v1/ai-runs/%2e%2e"],
    ["GET", "/api/v1/ai-runs/run%2D1"],
    ["GET", "/api/v1/ai-runs/%E3%81%82"],
    ["GET", "/api/v1/ai-runs/"],
    ["GET", "/api/v1/ai-runs/run-1/events"],
    ["POST", "/api/v1/artifacts/local-result:a:b/drafts"],
    ["DELETE", "/api/v1/organizations"],
    ["GET", "/api/v1/organizations/"],
    ["POST", "/api/auth/sign-up/email"],
    ["POST", "/api/auth/revoke-all"],
    ["GET", "/api/v1/files/f-1/content"],
    ["get", "/api/auth/get-session"],
  ]) {
    assert.equal(match(method, input), null, `${method} ${input} は通さない`);
  }
});

test("the web build keeps calling fetch with the same arguments", async () => {
  for (const location of [undefined, { protocol: "https:", host: "minori.example" }, { protocol: "http:", host: "localhost:5173" }]) {
    const seen = [];
    const response = new Response("web");
    const apiFetch = createApiFetch({
      location,
      webFetch: async (...args) => { seen.push(args); return response; },
      loadNativeHttp: async () => assert.fail("Web では plugin を読まない"),
      createRequestId: () => assert.fail("Web では要求 ID を作らない"),
    });
    const init = { method: "POST", headers: { cookie: "kept" }, body: "{}" };
    assert.equal(await apiFetch("/api/unknown", init), response);
    assert.deepEqual(seen, [["/api/unknown", init]]);
    assert.equal(seen[0][1], init);
  }
});

test("the iOS page sends listed operations to the plugin and rebuilds only status and JSON body", async () => {
  const { calls, plugin } = fakePlugin(() => ({ status: 202, body: "{\"run_id\":\"r\"}", headers: { [contracts.NATIVE_SESSION_TOKEN_HEADER]: TOKEN }, token: TOKEN }));
  const { apiFetch, webCalls } = nativeFetch(plugin, calls);
  const response = await apiFetch("/api/v1/organizations/org-1/ai-runs", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", "Idempotency-Key": "key-1", "X-Minori-Organization-Id": "org-1", Accept: "application/json" },
    body: "{\"feature_id\":\"mail\"}",
  });
  assert.equal(webCalls.length, 0);
  assert.deepEqual(calls.request, [{
    requestId: "request-1",
    operation: "aiRuns.create",
    params: { organizationId: "org-1" },
    query: {},
    headers: { "idempotency-key": "key-1", "x-minori-organization-id": "org-1" },
    body: "{\"feature_id\":\"mail\"}",
  }]);
  assert.equal(response.status, 202);
  assert.deepEqual([...response.headers.keys()], ["content-type"]);
  assert.equal(response.headers.get(contracts.NATIVE_SESSION_TOKEN_HEADER), null);
  const text = await response.text();
  assert.equal(text, "{\"run_id\":\"r\"}");
  assert.equal(text.includes(TOKEN), false);
});

test("an optional JSON body may be left out, but a required one may not", async () => {
  const optional = fakePlugin({ status: 201, body: "{}" });
  const response = await nativeFetch(optional.plugin, optional.calls).apiFetch("/api/v1/artifacts/a-1/drafts", { method: "POST", headers: { "X-Minori-Organization-Id": "org-1", "Idempotency-Key": "k" } });
  assert.equal(response.status, 201);
  assert.equal(Object.hasOwn(optional.calls.request[0], "body"), false);
  const required = fakePlugin();
  await rejectsWith(nativeFetch(required.plugin, required.calls).apiFetch("/api/v1/consents", { method: "POST" }), "body_not_allowed");
});

test("the iOS page fails closed before reaching native code", async () => {
  const cases = [
    [["/api/v1/files/f-1/content"], "operation_not_allowed"],
    [["https://evil.example/api/auth/get-session"], "operation_not_allowed"],
    [["//evil.example/api/auth/get-session"], "operation_not_allowed"],
    [["/api/auth/get-session#x"], "operation_not_allowed"],
    [[new Request("capacitor://localhost/api/auth/get-session")], "unsupported_input"],
    [["/api/auth/get-session", { headers: { Authorization: `Bearer ${TOKEN}` } }], "header_not_allowed"],
    [["/api/auth/get-session", { headers: { Cookie: "a=b" } }], "header_not_allowed"],
    [["/api/auth/get-session", { headers: { "X-Minori-Client": "ios-native-bridge" } }], "header_not_allowed"],
    [["/api/auth/sign-in/email", { method: "POST", headers: { "X-Minori-Organization-Id": "org-1" }, body: "{}" }], "header_not_allowed"],
    [["/api/auth/sign-in/email", { method: "POST", headers: { "Content-Type": "text/plain" }, body: "{}" }], "header_not_allowed"],
    [["/api/auth/get-session", { headers: { "Content-Type": "application/json" } }], "header_not_allowed"],
    [["/api/auth/get-session", { body: "{}" }], "body_not_allowed"],
    [["/api/auth/sign-in/email", { method: "POST", body: new Uint8Array([123, 125]) }], "body_not_allowed"],
    [["/api/auth/sign-in/email", { method: "POST" }], "body_not_allowed"],
  ];
  for (const [args, failure] of cases) {
    const { calls, plugin } = fakePlugin();
    const { apiFetch } = nativeFetch(plugin, calls);
    await rejectsWith(apiFetch(...args), failure);
    assert.equal(calls.loads, 0, `${String(args[0])} は plugin を読まない`);
    assert.equal(calls.request.length, 0);
  }
});

test("native failures and malformed replies surface as fixed bridge errors without the native message", async () => {
  const rejected = fakePlugin(() => { throw new Error(`leak ${TOKEN}`); });
  await assert.rejects(nativeFetch(rejected.plugin, rejected.calls).apiFetch("/api/auth/get-session"), (error) => {
    assert.ok(error instanceof NativeBridgeError);
    assert.equal(error.failure, "native_rejected");
    assert.equal(String(error.message).includes(TOKEN), false);
    return true;
  });
  for (const reply of [{ status: 0, body: "{}" }, { status: 200.5, body: "{}" }, { status: 200, body: { token: TOKEN } }, null]) {
    const malformed = fakePlugin(reply);
    await rejectsWith(nativeFetch(malformed.plugin, malformed.calls).apiFetch("/api/auth/get-session"), "response_invalid");
  }
  const missing = fakePlugin();
  await rejectsWith(nativeFetch(missing.plugin, missing.calls, { loadNativeHttp: async () => { throw new Error("no plugin"); } }).apiFetch("/api/auth/get-session"), "plugin_unavailable");
});

test("abort stops the call before native code and cancels an in-flight native request", async () => {
  const before = fakePlugin();
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(nativeFetch(before.plugin, before.calls).apiFetch("/api/auth/get-session", { signal: controller.signal }), { name: "AbortError" });
  assert.equal(before.calls.request.length, 0);

  let release;
  const pending = fakePlugin(() => new Promise((resolve) => { release = resolve; }));
  const inFlight = new AbortController();
  const request = nativeFetch(pending.plugin, pending.calls).apiFetch("/api/auth/get-session", { signal: inFlight.signal });
  await new Promise((resolve) => setImmediate(resolve));
  inFlight.abort();
  await assert.rejects(request, (error) => error instanceof DOMException && error.name === "AbortError");
  assert.deepEqual(pending.calls.cancel, [{ requestId: "request-1" }]);
  release({ status: 200, body: "{}" });
});

test("the iOS app wires the generated table, the plugin and the API origin setting", async () => {
  const { readFile } = await import("node:fs/promises");
  const { renderSwift, generatedSwiftPath } = await import("../scripts/native-bridge-swift.mjs");
  const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
  assert.equal(await readFile(generatedSwiftPath, "utf8"), renderSwift(contracts), "node scripts/native-bridge-swift.mjs で作り直す");

  const plugin = await read("apps/ios/native-bridge/Sources/MinoriNativeBridgePlugin/MinoriNativeHttpPlugin.swift");
  const methods = [...plugin.matchAll(/CAPPluginMethod\(name: "([^"]+)"/gu)].map((found) => found[1]);
  assert.deepEqual(methods, ["request", "cancel"], "JS へ出す method は request と cancel だけ（Keychain の get を出さない）");
  assert.doesNotMatch(plugin, /\.load\(\)|kSec|resolve\(\[[^\]]*token/iu);
  assert.match(plugin, /#if DEBUG\s+let allowLoopbackHTTP = true\s+#else\s+let allowLoopbackHTTP = false/u);

  assert.match(await read("apps/ios/ios/App/Podfile"), /pod 'MinoriNativeBridge', :path => '\.\.\/\.\.\/native-bridge'/u);
  assert.match(await read("apps/ios/ios/App/App/SceneDelegate.swift"), /rootViewController = MinoriBridgeViewController\(\)/u);
  assert.match(await read("apps/ios/ios/App/App/Info.plist"), /<key>MinoriApiOrigin<\/key>\s*<string>\$\(MINORI_API_ORIGIN\)<\/string>/u);
  const podspec = await read("apps/ios/native-bridge/MinoriNativeBridge.podspec");
  assert.match(podspec, /s\.ios\.deployment_target = '15\.0'/u);
});

test("the iOS page refuses URLs with credentials, replies with a bad status, and aborts during plugin loading", async () => {
  const { calls, plugin } = fakePlugin();
  const { apiFetch } = nativeFetch(plugin, calls);
  await rejectsWith(apiFetch("capacitor://user@localhost/api/auth/get-session"), "operation_not_allowed");
  await rejectsWith(apiFetch("capacitor://:secret@localhost/api/auth/get-session"), "operation_not_allowed");
  for (const reply of [{ status: "200", body: "{}" }, { status: 199, body: "{}" }]) {
    const replying = fakePlugin(reply);
    await rejectsWith(nativeFetch(replying.plugin, replying.calls).apiFetch("/api/auth/get-session"), "response_invalid");
  }
  const controller = new AbortController();
  const loading = nativeFetch(plugin, calls, { loadNativeHttp: async () => { controller.abort(); return plugin; } });
  await assert.rejects(loading.apiFetch("/api/auth/get-session", { signal: controller.signal }), (error) => error instanceof DOMException && error.name === "AbortError");
  assert.equal(calls.request.length, 0);
  assert.equal(matchNativeBridgeOperation("GET", "api/auth/get-session", new URLSearchParams()), null);
  assert.equal(match("GET", "/api/v1/ai-runs/%E0%A4%A"), null);
});

test("an abort still settles when the native cancel fails", async () => {
  let release;
  const pending = fakePlugin(() => new Promise((resolve) => { release = resolve; }));
  pending.plugin.cancel = async () => { throw new Error("cancel failed"); };
  const controller = new AbortController();
  const request = nativeFetch(pending.plugin, pending.calls).apiFetch("/api/auth/get-session", { signal: controller.signal });
  await new Promise((resolve) => queueMicrotask(resolve));
  controller.abort();
  await assert.rejects(request, (error) => error instanceof DOMException && error.name === "AbortError");
  release({ status: 200, body: "{}" });
});

test("the plugin loader registers once, refuses a missing plugin, and retries after a failure", async () => {
  const { createNativeHttpLoader } = await import("../apps/client/dist/types/app/platform/api-fetch.js");
  const forwarded = [];
  let available = false;
  let loads = 0;
  const core = {
    Capacitor: { isPluginAvailable: (name) => name === contracts.NATIVE_BRIDGE_PLUGIN && available },
    registerPlugin: (name) => ({
      request: async (options) => { forwarded.push(["request", name, options]); return { status: 200, body: "{}" }; },
      cancel: async (options) => { forwarded.push(["cancel", name, options]); },
    }),
  };
  const load = createNativeHttpLoader(async () => { loads += 1; return core; });
  await rejectsWith(load(), "plugin_unavailable");
  available = true;
  const plugin = await load();
  assert.equal(await load(), plugin);
  assert.equal(loads, 2);
  assert.deepEqual(await plugin.request({ requestId: "r" }), { status: 200, body: "{}" });
  await plugin.cancel({ requestId: "r" });
  assert.deepEqual(forwarded, [["request", "MinoriNativeHttp", { requestId: "r" }], ["cancel", "MinoriNativeHttp", { requestId: "r" }]]);
});

test("the Swift table generator writes, checks, reports a stale or missing file, and refuses unknown kinds", async () => {
  const { mkdtemp, readFile, rm, writeFile } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const path = await import("node:path");
  const { spawnSync } = await import("node:child_process");
  const { main, renderSwift } = await import("../scripts/native-bridge-swift.mjs");
  const directory = await mkdtemp(path.join(tmpdir(), "native-bridge-swift-"));
  try {
    const file = path.join(directory, "BridgeOperations.generated.swift");
    const logs = [];
    const log = (line) => logs.push(line);
    assert.equal(await main(["--check"], { path: file, contracts, log }), 1);
    assert.equal(await main([], { path: file, contracts, log }), 0);
    assert.equal(await readFile(file, "utf8"), renderSwift(contracts));
    assert.equal(await main(["--check"], { path: file, contracts, log }), 0);
    await writeFile(file, "// stale\n");
    assert.equal(await main(["--check"], { path: file, contracts, log }), 1);
    assert.deepEqual(logs, [file, file].map((name) => `${name} が操作表と違う。node scripts/native-bridge-swift.mjs を実行する。`));
  } finally {
    await rm(directory, { recursive: true });
  }
  const [operation] = contracts.NATIVE_BRIDGE_OPERATIONS;
  assert.throws(() => renderSwift({ ...contracts, NATIVE_BRIDGE_OPERATIONS: [{ ...operation, response: "stream" }] }), /未知の .*: stream/u);
  assert.throws(() => renderSwift({ ...contracts, NATIVE_BRIDGE_OPERATIONS: [{ ...operation, method: "DELETE" }] }), /未知の method: DELETE/u);
  assert.throws(() => renderSwift({ ...contracts, NATIVE_BRIDGE_OPERATIONS: [{ ...operation, path: [{ param: "id", value: "uuid" }] }] }), /未知の パスの値の種類: uuid/u);
  const typo = [];
  assert.equal(await main(["--chek"], { contracts, log: (line) => typo.push(line) }), 2);
  assert.deepEqual(typo, ["知らない引数: --chek（使えるのは --check だけ）"]);
  const cli = spawnSync(process.execPath, ["scripts/native-bridge-swift.mjs", "--check"], { cwd: new URL("..", import.meta.url), encoding: "utf8" });
  assert.deepEqual({ status: cli.status, stderr: cli.stderr }, { status: 0, stderr: "" });
});

test("the iOS page reads, edits and restores a draft through the bridge, and refuses other draft methods", async () => {
  const { calls, plugin } = fakePlugin({ status: 200, body: "{\"id\":\"draft-1\"}" });
  const { apiFetch } = nativeFetch(plugin, calls);
  const headers = { "content-type": "application/json", "idempotency-key": "key-1", "x-minori-organization-id": "org-1" };
  await apiFetch("/api/v1/drafts/draft-1", { method: "GET", headers: { "x-minori-organization-id": "org-1" } });
  await apiFetch("/api/v1/drafts/draft-1", { method: "PUT", headers, body: "{\"expected_revision\":1,\"text\":\"件名\"}" });
  await apiFetch("/api/v1/drafts/draft-1/versions/2/restore", { method: "POST", headers, body: "{\"expected_revision\":3}" });
  assert.deepEqual(calls.request.map(({ operation, params, body }) => [operation, params, body]), [
    ["drafts.get", { draftId: "draft-1" }, undefined],
    ["drafts.update", { draftId: "draft-1" }, "{\"expected_revision\":1,\"text\":\"件名\"}"],
    ["drafts.restore", { draftId: "draft-1", version: "2" }, "{\"expected_revision\":3}"],
  ]);
  for (const method of ["POST", "PATCH", "DELETE"]) {
    await rejectsWith(apiFetch("/api/v1/drafts/draft-1", { method, headers, body: "{}" }), "operation_not_allowed");
  }
  await rejectsWith(apiFetch("/api/v1/drafts/draft-1", { method: "PUT", headers }), "body_not_allowed");
  for (const version of ["0", "01", "1.5", "abc", "1234567890", "%31"]) {
    await rejectsWith(apiFetch(`/api/v1/drafts/draft-1/versions/${version}/restore`, { method: "POST", headers, body: "{}" }), "operation_not_allowed");
  }
  assert.deepEqual(match("POST", "/api/v1/drafts/draft-1/versions/123456789/restore")?.params, { draftId: "draft-1", version: "123456789" });
  assert.equal(calls.request.length, 3);
});
