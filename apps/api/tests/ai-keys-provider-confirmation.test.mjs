import assert from "node:assert/strict";
import test from "node:test";

import { ProviderApiKey } from "../dist/domain/ai-keys/encryption.js";
import { createProviderKeyConfirmation } from "../dist/domain/ai-keys/provider-confirmation.js";
import { providerReplies } from "./helpers/ai-keys-fixture.mjs";

const API_KEY = "test-key-0001";

function googleError(httpStatus, reason, status) {
  return () => Response.json({ error: { code: httpStatus, status, details: [{ reason }] } }, { status: httpStatus });
}

function anthropicError(status, type) {
  return () => Response.json({ type: "error", error: { type, message: "synthetic" } }, { status });
}

const cases = [
  ["anthropic", "モデル一覧が返る", providerReplies.anthropicConfirmed, "confirmed"],
  ["anthropic", "空の一覧", () => Response.json({ data: [] }), "confirmed"],
  ["anthropic", "401 authentication_error", providerReplies.anthropicRejected, "rejected"],
  ["anthropic", "403 permission_error", anthropicError(403, "permission_error"), "rejected"],
  ["anthropic", "401 だが別の種類", anthropicError(401, "other_error"), "unconfirmed"],
  ["anthropic", "400 invalid_request_error", anthropicError(400, "invalid_request_error"), "unconfirmed"],
  ["anthropic", "402 billing_error", anthropicError(402, "billing_error"), "unconfirmed"],
  ["anthropic", "429", anthropicError(429, "rate_limit_error"), "unconfirmed"],
  ["anthropic", "500", providerReplies.outage, "unconfirmed"],
  ["anthropic", "Google の形の応答", providerReplies.googleConfirmed, "unconfirmed"],
  ["anthropic", "401 で本文が JSON でない", () => new Response("<html>", { status: 401 }), "unconfirmed"],
  ["anthropic", "200 で本文が無い", () => new Response(null, { status: 200 }), "unconfirmed"],
  ["anthropic", "大きすぎる応答", () => Response.json({ data: ["x".repeat(300 * 1024)] }), "unconfirmed"],
  ["anthropic", "リダイレクト", () => new Response(JSON.stringify({ data: [] }), { status: 302, headers: { location: "https://elsewhere.example/" } }), "unconfirmed"],
  ["google", "モデル一覧が返る", providerReplies.googleConfirmed, "confirmed"],
  ["google", "400 API_KEY_INVALID", providerReplies.googleRejected, "rejected"],
  ["google", "403 API_KEY_SERVICE_BLOCKED", googleError(403, "API_KEY_SERVICE_BLOCKED"), "rejected"],
  ["google", "401 UNAUTHENTICATED", googleError(401, "ACCESS_TOKEN_TYPE_UNSUPPORTED", "UNAUTHENTICATED"), "rejected"],
  ["google", "403 PERMISSION_DENIED", googleError(403, "CONSUMER_SUSPENDED", "PERMISSION_DENIED"), "rejected"],
  ["google", "400 で理由が別", googleError(400, "FIELD_INVALID", "INVALID_ARGUMENT"), "unconfirmed"],
  ["google", "401 で種類が別", googleError(401, "OTHER", "INTERNAL"), "unconfirmed"],
  ["google", "403 で種類が無い", googleError(403, "SERVICE_DISABLED"), "unconfirmed"],
  ["google", "500 で種類だけ一致", googleError(500, "OTHER", "PERMISSION_DENIED"), "unconfirmed"],
  ["google", "500 で理由だけ一致", googleError(500, "API_KEY_INVALID"), "unconfirmed"],
  ["google", "Anthropic の形の応答", providerReplies.anthropicConfirmed, "unconfirmed"],
];

for (const [provider, label, reply, expected] of cases) {
  test(`事業者の確認：${provider} の ${label} は ${expected}`, async (t) => {
    const logs = [];
    t.mock.method(console, "warn", (line) => logs.push(JSON.parse(line)));
    const confirm = createProviderKeyConfirmation(async () => reply());
    assert.equal(await confirm(provider, new ProviderApiKey(API_KEY)), expected);
    assert.deepEqual(logs, expected === "unconfirmed" ? [{ event: "ai_keys.unconfirmed", provider, status: reply().status }] : []);
  });
}

test("事業者の確認：つながらないときと時間切れは unconfirmed", async (t) => {
  const logs = [];
  t.mock.method(console, "warn", (line) => logs.push(JSON.parse(line)));
  const unreachable = createProviderKeyConfirmation(async () => { throw new TypeError("fetch failed"); });
  assert.equal(await unreachable("anthropic", new ProviderApiKey(API_KEY)), "unconfirmed");
  const hanging = createProviderKeyConfirmation((_url, init) => new Promise((_resolve, reject) => {
    init.signal.addEventListener("abort", () => reject(init.signal.reason), { once: true });
  }), 5);
  assert.equal(await hanging("google", new ProviderApiKey(API_KEY)), "unconfirmed");
  assert.deepEqual(logs, [{ event: "ai_keys.unconfirmed", provider: "anthropic", status: null }, { event: "ai_keys.unconfirmed", provider: "google", status: null }]);
});

test("T-KEY-01 事業者へは決まった宛先に GET で送り、キーはヘッダーだけに入れて転送を追わない", async () => {
  const calls = [];
  const confirm = createProviderKeyConfirmation(async (url, init) => {
    calls.push({ url, ...init });
    return providerReplies.outage();
  });
  await confirm("anthropic", new ProviderApiKey(API_KEY));
  await confirm("google", new ProviderApiKey(API_KEY));
  assert.deepEqual(calls.map(({ signal, ...call }) => ({ ...call, limited: signal instanceof AbortSignal })), [
    {
      url: "https://api.anthropic.com/v1/models?limit=1", method: "GET", redirect: "manual", limited: true,
      headers: { "x-api-key": API_KEY, "anthropic-version": "2026-10-21" },
    },
    {
      url: "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1", method: "GET", redirect: "manual", limited: true,
      headers: { "x-goog-api-key": API_KEY },
    },
  ]);
});
