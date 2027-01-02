import assert from "node:assert/strict";
import { after, mock, test } from "node:test";

import { CORE6_IMAGE_OUTPUT, CORE6_MANIFEST, NURIE_PNG_BASE64_MAX_LENGTH } from "../packages/contracts/dist/index.js";
import { createGeminiImageAdapter, createProviderAdapter } from "../apps/api/dist/domain/ai/provider-adapter.js";
import { ProviderApiKey } from "../apps/api/dist/domain/ai-keys/encryption.js";
import { executeNurie } from "../apps/api/dist/domain/ai/nurie-run.js";
import { executeIllust } from "../apps/api/dist/domain/ai/illust-run.js";
import { geminiImageResponse, syntheticPng } from "./fixtures/gemini-image.mjs";
import { imagePng } from "./helpers/png.mjs";

const network = mock.method(globalThis, "fetch", async () => { throw new Error("real network forbidden"); });
const consoleCalls = [];
for (const method of ["log", "info", "warn", "error", "debug"]) {
  mock.method(console, method, (...args) => { consoleCalls.push(args); });
}
after(() => {
  assert.equal(network.mock.callCount(), 0);
  assert.equal(JSON.stringify(consoleCalls.map((args) => args.map(String))).includes(API_KEY), false);
});
const png = syntheticPng();
const image = { inlineData: { mimeType: "image/png", data: png } };
const request = { runId: "run-synthetic", attemptNumber: 1, input: "合成画像の依頼", maxOutputTokens: 4096 };
const API_KEY = "synthetic-secret";
const options = { apiKey: new ProviderApiKey(API_KEY), modelId: "gemini-3.1-flash-image", timeoutMs: 30000 };
const invalid = { kind: "acceptance_unknown", errorCode: "provider_result_invalid" };
const unknown = { kind: "acceptance_unknown", errorCode: "provider_execution_state_unknown" };
const timeout = { kind: "acceptance_unknown", errorCode: "provider_timeout" };
const empty = { kind: "repairable_failure", reason: "empty_output" };
const refused = { kind: "refused", refusalCode: "provider_refusal" };

function adapter(response, config = {}) {
  const calls = [];
  return {
    calls,
    provider: createGeminiImageAdapter({ ...options, ...config, fetch: async (...args) => {
      calls.push(args);
      return typeof response === "function" ? response(...args) : Response.json(response);
    } }),
  };
}

test("明示注入した通信だけを1回呼び、1KのPNG1枚を既存契約へ変換する", async () => {
  const setup = adapter(geminiImageResponse([{ text: "説明文" }, image]));
  assert.equal(setup.calls.length, 0);
  assert.deepEqual(await setup.provider.execute(request), { kind: "succeeded", output: png, delivery: "complete" });
  assert.equal(setup.calls.length, 1);
  const [url, init] = setup.calls[0];
  assert.equal(url, "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-image:generateContent");
  assert.equal(init.method, "POST");
  assert.equal(init.redirect, "manual");
  assert.equal(init.headers["x-goog-api-key"], API_KEY);
  const body = JSON.parse(init.body);
  assert.deepEqual(body, {
    store: false,
    contents: [{ role: "user", parts: [{ text: request.input }] }],
    generationConfig: { candidateCount: 1, maxOutputTokens: 4096, responseModalities: ["TEXT", "IMAGE"], imageConfig: { aspectRatio: "1:1", imageSize: "1K" } },
  });
  assert.equal(init.body.includes(API_KEY), false);
  assert.equal(url.includes(API_KEY), false);
  assert.equal(init.body.includes(request.runId), false);
  assert.deepEqual([...setup.provider.capabilities], ["image"]);
});

test("既定factoryは未設定のまま、Manifestは両機能とも非公開を保つ", async () => {
  for (const family of ["gemini", "claude"]) {
    assert.equal((await createProviderAdapter(family).execute(request)).kind, "permanent_failure");
  }
  for (const featureId of ["nurie", "illust"]) {
    const manifest = CORE6_MANIFEST.find((entry) => entry.featureId === featureId);
    assert.equal(manifest.runnable, false);
    assert.deepEqual(manifest.providerPolicy, { status: "pending" });
    assert.deepEqual(manifest.imageOutput, CORE6_IMAGE_OUTPUT);
  }
});

test("設定不足、未対応model、URL混入を通信前に拒否する", () => {
  let calls = 0;
  const config = { ...options, fetch: async () => { calls += 1; return Response.json({}); } };
  for (const change of [
    { fetch: undefined },
    { modelId: "" }, { modelId: "gemini-2.5-flash-image" }, { modelId: "../other?key=secret" },
    { timeoutMs: 0 }, { timeoutMs: Infinity }, { timeoutMs: 300001 },
  ]) assert.throws(() => createGeminiImageAdapter({ ...config, ...change }), /^Error: invalid_gemini_image_configuration$/u);
  assert.equal(calls, 0);
});

test("不正入力と出力予算を通信前に拒否し、呼出元の予算を勝手に増やさない", async () => {
  const setup = adapter(geminiImageResponse([image]));
  for (const change of [
    { input: "" }, { input: " " }, { input: "あ".repeat(22000) },
    { maxOutputTokens: 0 }, { maxOutputTokens: NaN }, { maxOutputTokens: 1.5 },
  ]) assert.deepEqual(await setup.provider.execute({ ...request, ...change }), { kind: "permanent_failure", errorCode: "invalid_request", uncharged: "provider_not_called" });
  assert.equal(setup.calls.length, 0);
  await setup.provider.execute({ ...request, maxOutputTokens: 1024 });
  assert.equal(JSON.parse(setup.calls[0][1].body).generationConfig.maxOutputTokens, 1024);
});

test("NurieとIllustの既存実行関数へ同じ画像Adapterを注入できる", async () => {
  const setup = adapter(geminiImageResponse([image]));
  for (const [run, body] of [
    [executeNurie, { theme: "合成の花", target_age: "3〜4歳" }],
    [executeIllust, { content: "合成の木", style: "水彩" }],
  ]) {
    const result = await run({ runId: request.runId, body, provider: setup.provider });
    assert.equal(result.kind, "completed");
    assert.equal(result.image.pngBase64, png);
    assert.equal(result.image.width, 1024);
    assert.equal(result.image.height, 1024);
  }
  for (const [, init] of setup.calls) {
    assert.match(JSON.parse(init.body).contents[0].parts[0].text, /児童本人の顔や姿は再現しません/u);
  }
});

test("正常終了の画像なしだけをemptyへ変換し、thought画像を成果にしない", async () => {
  for (const payload of [
    geminiImageResponse([]), geminiImageResponse([{ text: "画像なし" }]),
    { candidates: [{ finishReason: "NO_IMAGE" }] },
    geminiImageResponse([{ ...image, thought: true }]),
  ]) assert.deepEqual(await adapter(payload).provider.execute(request), empty);
  assert.equal((await adapter(geminiImageResponse([{ ...image, thought: true }, image])).provider.execute(request)).kind, "succeeded");
});

test("Providerの明示拒否を保存し、画像を返さず再試行しない", async () => {
  const payloads = ["SAFETY", "OTHER", "BLOCKLIST", "PROHIBITED_CONTENT", "IMAGE_SAFETY"].map((blockReason) => ({ promptFeedback: { blockReason } }));
  payloads.push(...["SAFETY", "RECITATION", "LANGUAGE", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII", "IMAGE_SAFETY", "IMAGE_PROHIBITED_CONTENT", "IMAGE_RECITATION", "ESCALATION", "PUP_LIMITED_DISABLED"].map((reason) => geminiImageResponse([image], reason)));
  for (const payload of payloads) {
    const setup = adapter(payload);
    assert.deepEqual(await setup.provider.execute(request), refused);
    assert.equal(setup.calls.length, 1);
  }
});

test("不正な応答、複数画像、未完了、非PNG、サイズ違反を成功にしない", async () => {
  for (const payload of [
    null, [], {}, { candidates: [] }, { candidates: [null] },
    { ...geminiImageResponse([image]), error: { message: "synthetic-secret" } },
    { promptFeedback: { blockReason: "FUTURE_REASON" } },
    { candidates: [{ content: { parts: [image] } }] },
    { candidates: [{ finishReason: "STOP" }] }, { candidates: [{ content: { role: "model" }, finishReason: "STOP" }] },
    { candidates: [{ content: { parts: "image" }, finishReason: "STOP" }] },
    { candidates: [geminiImageResponse([image]).candidates[0], geminiImageResponse([image]).candidates[0]] },
    ...["MAX_TOKENS", "OTHER", "IMAGE_OTHER", "CONTINUATION", "FUTURE_REASON"].map((reason) => geminiImageResponse([image], reason)),
    geminiImageResponse([image, image]), geminiImageResponse([image], "NO_IMAGE"),
    geminiImageResponse([{ inlineData: { mimeType: "image/jpeg", data: png } }]),
    geminiImageResponse([{ inlineData: { mimeType: "image/png", data: "" } }]),
    geminiImageResponse([{ inlineData: { mimeType: "image/png", data: "not-a-png" } }]),
    geminiImageResponse([{ inlineData: { mimeType: "image/png", data: imagePng({ width: 1024, height: 1024, compressed: Buffer.from([1, 2, 3]) }) } }]),
    geminiImageResponse([{ inlineData: { mimeType: "image/png", data: syntheticPng(1, 1) } }]),
    geminiImageResponse([{ inlineData: { mimeType: "image/png", data: "A".repeat(NURIE_PNG_BASE64_MAX_LENGTH + 4) } }]),
    geminiImageResponse([{ fileData: { fileUri: "https://example.invalid/image.png" } }]),
    geminiImageResponse([image, { functionCall: { name: "x" } }]), geminiImageResponse([image, { executableCode: { code: "1" } }]),
    geminiImageResponse([image, { text: 1 }]),
    geminiImageResponse([{ ...image, text: "conflicting part" }]),
    geminiImageResponse([{ ...image, fileData: { fileUri: "https://example.invalid/image.png" } }]),
    geminiImageResponse([{ ...image, thought: "false" }]),
    geminiImageResponse([{}]),
  ]) assert.deepEqual(await adapter(payload).provider.execute(request), invalid);
});

test("PNGの非同期検査の例外は不正応答に正規化し、秘密を返さない", async (t) => {
  t.mock.method(globalThis, "DecompressionStream", function () { throw new Error(API_KEY); });
  const result = await adapter({ ...geminiImageResponse([image]), responseId: "request-1" }).provider.execute(request);
  assert.deepEqual(result, { ...invalid, providerRequestId: "request-1" });
  assert.equal(JSON.stringify(result).includes(API_KEY), false);
});

test("PNGの非同期検査中も期限と中断で終了し、遅い検査を成功にしない", async (t) => {
  for (const mode of ["deadline", "abort"]) {
    await t.test(mode, async (t) => {
      if (mode === "deadline") t.mock.timers.enable({ apis: ["setTimeout"] });
      let started;
      let finish;
      const decoding = new Promise((resolve) => { started = resolve; });
      t.mock.method(globalThis, "DecompressionStream", function () {
        const readable = new ReadableStream({ start(controller) { finish = () => controller.close(); } });
        started();
        return { readable, writable: new WritableStream() };
      });
      const setup = adapter({ ...geminiImageResponse([image]), responseId: "request-1" });
      const controller = new AbortController();
      const running = setup.provider.execute(request, controller.signal);
      await decoding;
      if (mode === "deadline") t.mock.timers.tick(options.timeoutMs);
      else controller.abort();
      try {
        assert.deepEqual(await running, { ...(mode === "deadline" ? timeout : unknown), providerRequestId: "request-1" });
        assert.equal(setup.calls[0][1].signal.aborted, true);
      } finally {
        finish();
        await new Promise((resolve) => setImmediate(resolve));
      }
    });
  }
});

test("受領したrequest IDは形式を検査し、並行した別実行へ混ぜない", async () => {
  for (const responseId of ["", "bad\nidentifier", "a".repeat(129), 123, {}]) {
    assert.deepEqual(await adapter({ ...geminiImageResponse([image]), responseId }).provider.execute(request), { kind: "succeeded", output: png, delivery: "complete" });
  }
  assert.deepEqual(
    await adapter({ ...geminiImageResponse([image], "SAFETY"), responseId: "request-refused" }).provider.execute(request),
    { ...refused, providerRequestId: "request-refused" },
  );
  let sequence = 0;
  const setup = adapter(() => Response.json({ ...geminiImageResponse([image]), responseId: `request-${++sequence}` }));
  const results = await Promise.all([setup.provider.execute(request), setup.provider.execute({ ...request, runId: "other-run" })]);
  assert.deepEqual(results.map((result) => result.providerRequestId), ["request-1", "request-2"]);
});

test("HTTP失敗を分類し、5xxや受理不明を既知不受理へ推定しない", async () => {
  for (const [status, expected] of [
    [400, { kind: "permanent_failure", errorCode: "invalid_request", uncharged: "provider_rejected_request" }],
    [402, { kind: "permanent_failure", errorCode: "quota_exhausted", uncharged: "provider_rejected_request", keyFailure: "billing_blocked" }],
    [401, { kind: "permanent_failure", errorCode: "forbidden", uncharged: "provider_rejected_request" }],
    [403, { kind: "permanent_failure", errorCode: "forbidden", uncharged: "provider_rejected_request" }],
    [404, { kind: "permanent_failure", errorCode: "unsupported_model", uncharged: "provider_rejected_request" }],
    [429, { kind: "repairable_failure", reason: "temporary_failure", uncharged: "provider_rejected_request" }],
    [408, timeout], [504, timeout], [500, unknown], [502, unknown], [503, unknown], [302, unknown], [202, unknown],
  ]) {
    const setup = adapter(() => new Response("synthetic-secret and private input", { status }));
    assert.deepEqual(await setup.provider.execute(request), expected);
    assert.equal(setup.calls.length, 1);
  }
});

const googleError = (code, status, details) => () => Response.json({ error: { code, status, message: `${API_KEY} ${request.input}`, ...(details === undefined ? {} : { details }) } }, { status: code });
const reason = (value) => [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason: value }];
const rejected = (errorCode, keyFailure) => ({ kind: "permanent_failure", errorCode, uncharged: "provider_rejected_request", ...(keyFailure === undefined ? {} : { keyFailure }) });

test("断られた理由を決まった項目だけから読み、キー・権限・支払い・モデル・入力の誤りを分ける", async () => {
  for (const [name, response, expected] of [
    ["キー無効の理由コード", googleError(400, "INVALID_ARGUMENT", reason("API_KEY_INVALID")), rejected("forbidden", "key_rejected")],
    ["キーの制限", googleError(403, "PERMISSION_DENIED", reason("API_KEY_SERVICE_BLOCKED")), rejected("forbidden", "key_rejected")],
    ["認証なし", googleError(401, "UNAUTHENTICATED"), rejected("forbidden", "key_rejected")],
    ["権限なし", googleError(403, "PERMISSION_DENIED"), rejected("forbidden", "permission_denied")],
    ["API が無効", googleError(403, "PERMISSION_DENIED", reason("SERVICE_DISABLED")), rejected("forbidden", "permission_denied")],
    ["請求が無効", googleError(403, "PERMISSION_DENIED", reason("BILLING_DISABLED")), rejected("quota_exhausted", "billing_blocked")],
    ["前提の不足", googleError(400, "FAILED_PRECONDITION"), rejected("quota_exhausted", "billing_blocked")],
    ["モデルなし", googleError(404, "NOT_FOUND"), rejected("unsupported_model", "model_unavailable")],
    ["混雑", googleError(429, "RESOURCE_EXHAUSTED"), { kind: "repairable_failure", reason: "temporary_failure", uncharged: "provider_rejected_request" }],
    ["入力の誤り", googleError(400, "INVALID_ARGUMENT", reason("SOMETHING_ELSE")), rejected("invalid_request")],
    ["理由が文字でない", googleError(400, "INVALID_ARGUMENT", [null, "API_KEY_INVALID", { reason: 1 }]), rejected("invalid_request")],
    ["details が配列でない", googleError(400, "INVALID_ARGUMENT", { reason: "API_KEY_INVALID" }), rejected("invalid_request")],
    ["文だけに理由がある", () => Response.json({ error: { message: "API_KEY_INVALID" } }, { status: 400 }), rejected("invalid_request")],
    ["大きすぎる本文", () => new Response(JSON.stringify({ error: { status: "UNAUTHENTICATED", message: "x".repeat(64 * 1024) } }), { status: 401 }), rejected("forbidden")],
    ["途中で切れた本文", () => new Response(new ReadableStream({ start(controller) { controller.error(new Error(API_KEY)); } }), { status: 403 }), rejected("forbidden")],
  ]) {
    const result = await adapter(response).provider.execute(request);
    assert.deepEqual(result, expected, name);
    assert.equal(JSON.stringify(result).includes(API_KEY), false, name);
    assert.equal(JSON.stringify(result).includes(request.input), false, name);
  }
});

test("断られた理由の本文が途中で止まっても、5秒で読むのをやめて番号だけで分ける", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let cancelled = false;
  let reading;
  const started = new Promise((resolve) => { reading = resolve; });
  const stalled = adapter(() => new Response(new ReadableStream({
    pull(controller) { controller.enqueue(new TextEncoder().encode('{"error":{"status":"UNAUTHENTICATED"')); reading(); return new Promise(() => {}); },
    cancel() { cancelled = true; },
  }), { status: 401 }));
  let result;
  void stalled.provider.execute(request).then((value) => { result = value; });
  await started;
  t.mock.timers.tick(4_999);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(result, undefined);
  t.mock.timers.tick(1);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(result, rejected("forbidden"));
  assert.equal(cancelled, true);
});

test("注入した通信は関数として呼び、Adapter自身をthisにしない", async () => {
  const seen = [];
  const provider = createGeminiImageAdapter({ ...options, fetch: function strictFetch() {
    "use strict";
    seen.push(this);
    return Promise.resolve(Response.json(geminiImageResponse([image])));
  } });
  assert.equal((await provider.execute(request)).kind, "succeeded");
  assert.deepEqual(seen, [undefined]);
});

test("壊れたJSON、MIME、UTF-8、本文サイズ超過を検出する", async () => {
  for (const response of [
    new Response("{broken", { headers: { "content-type": "application/json" } }),
    new Response("{}", { headers: { "content-type": "text/html" } }),
    new Response(new Uint8Array([0xff]), { headers: { "content-type": "application/json" } }),
    new Response("{}", { headers: { "content-type": "application/json", "content-length": "8388609" } }),
    new Response(" ".repeat(8 * 1024 * 1024 + 1), { headers: { "content-type": "application/json" } }),
  ]) assert.deepEqual(await adapter(() => response).provider.execute(request), invalid);
});

test("fetchと本文の例外は受理不明を保ち、秘密や入力を返さない", async () => {
  const failures = [
    () => { throw new Error(`${API_KEY} ${request.input}`); },
    () => { throw new DOMException("synthetic-secret", "AbortError"); },
    () => new Response(new ReadableStream({ start(controller) { controller.error(new Error("synthetic-secret")); } }), { headers: { "content-type": "application/json" } }),
  ];
  for (const failure of failures) {
    const setup = adapter(failure);
    const result = await setup.provider.execute(request);
    assert.deepEqual(result, unknown);
    assert.equal(setup.calls.length, 1);
    assert.equal(JSON.stringify(result).includes(API_KEY), false);
    assert.equal(JSON.stringify(result).includes(request.input), false);
  }
});

test("期限はfetchと本文読取の両方を覆い、無応答の注入通信でも終了する", async () => {
  const pending = adapter(() => new Promise(() => {}), { timeoutMs: 10 });
  assert.deepEqual(await pending.provider.execute(request), timeout);
  assert.equal(pending.calls.length, 1);
  assert.equal(pending.calls[0][1].signal.aborted, true);
  let cancelled = false;
  const stream = adapter(() => new Response(new ReadableStream({ cancel() { cancelled = true; } }), { headers: { "content-type": "application/json" } }), { timeoutMs: 10 });
  assert.deepEqual(await stream.provider.execute(request), timeout);
  assert.equal(cancelled, true);
});

test("タイマーが実行される前でも経過時間が期限を超えた結果を成功にしない", async (t) => {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const setup = adapter(() => {
    now = 11;
    return Response.json(geminiImageResponse([image]));
  }, { timeoutMs: 10 });
  assert.deepEqual(await setup.provider.execute(request), timeout);
});

test("中断は期限切れと区別し、送信前中断では通信しない", async () => {
  const before = new AbortController();
  before.abort();
  const setup = adapter(() => new Promise(() => {}));
  assert.deepEqual(await setup.provider.execute(request, before.signal), unknown);
  assert.equal(setup.calls.length, 0);
  const during = new AbortController();
  const running = setup.provider.execute(request, during.signal);
  during.abort();
  assert.deepEqual(await running, unknown);
  assert.equal(setup.calls.length, 1);
  assert.equal(setup.calls[0][1].signal.aborted, true);
});

test("期限後に届く応答を破棄し、同時実行した別Runを中断しない", async () => {
  let finish;
  let cancelled = false;
  const late = adapter(() => new Promise((resolve) => { finish = resolve; }), { timeoutMs: 10 });
  assert.deepEqual(await late.provider.execute(request), timeout);
  finish(new Response(new ReadableStream({ cancel() { cancelled = true; } })));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(cancelled, true);

  const pending = [];
  const setup = adapter(() => new Promise((resolve) => { pending.push(resolve); }));
  const cancelledRun = new AbortController();
  const first = setup.provider.execute(request, cancelledRun.signal);
  const second = setup.provider.execute({ ...request, runId: "run-second" });
  cancelledRun.abort();
  pending[1](Response.json(geminiImageResponse([image])));
  assert.deepEqual(await first, unknown);
  assert.equal((await second).kind, "succeeded");
});
