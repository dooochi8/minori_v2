import assert from "node:assert/strict";
import test from "node:test";

import {
  AI_KEY_MAX_LENGTH,
  decodeAiKeyDeletion,
  decodeAiKeyRecheck,
  decodeAiKeyRegistration,
  decodeAiKeySettings,
  decodeManagedAiKey,
} from "../packages/contracts/dist/index.js";

const request = (overrides = {}) => ({ password: "synthetic-password", api_key: "synthetic-key", expected_credential_id: null, ...overrides });
const googleRequest = (overrides = {}) => request({ paid_key_confirmed: true, ...overrides });
const registered = (overrides = {}) => ({
  provider: "anthropic", status: "usable", credential_id: "credential-1", registered_at: "2026-12-28T00:00:00.000Z", registered_by_name: "園長",
  confirmed_at: "2026-12-28T00:00:00.000Z", paid_key_confirmed_at: null, last_failure: null, ...overrides,
});
const registeredGoogle = (overrides = {}) => registered({ provider: "google", paid_key_confirmed_at: "2026-12-28T00:00:00.000Z", ...overrides });
const managed = (overrides = {}) => ({
  organization_id: "garden-1", view: "manager", can_change: true, registration_open: true,
  providers: [registered(), { provider: "google", status: "unregistered" }], ...overrides,
});
const member = (overrides = {}) => ({
  organization_id: "garden-1", view: "member", providers: [{ provider: "anthropic", usable: true }, { provider: "google", usable: false }], ...overrides,
});

test("登録の要求は、前後の空白を除いたキーを受け取り、接頭辞では断らない", () => {
  for (const apiKey of ["sk-synthetic", "AQ.synthetic", "x", "k".repeat(AI_KEY_MAX_LENGTH)]) {
    assert.deepEqual(decodeAiKeyRegistration("google", googleRequest({ api_key: ` ${apiKey}\n` })), { ok: true, request: googleRequest({ api_key: apiKey }) });
    assert.deepEqual(decodeAiKeyRegistration("anthropic", request({ api_key: ` ${apiKey}\n` })), { ok: true, request: request({ api_key: apiKey }) });
  }
});

test("登録の要求は、キーの形・有料の確認・要求の形の誤りを別々の符号で断る", () => {
  for (const apiKey of ["", "  ", "two words", "tab\tinside", "全角のキー", "nul\u0000", "k".repeat(AI_KEY_MAX_LENGTH + 1)]) {
    assert.deepEqual(decodeAiKeyRegistration("anthropic", request({ api_key: apiKey })), { ok: false, code: "AI_KEY_FORMAT_INVALID" }, JSON.stringify(apiKey));
  }
  for (const unconfirmed of [request(), googleRequest({ paid_key_confirmed: false })]) {
    assert.deepEqual(decodeAiKeyRegistration("google", unconfirmed), { ok: false, code: "AI_KEY_PAID_CONFIRMATION_REQUIRED" });
  }
  for (const value of [
    null, [], {}, request({ extra: 1 }), request({ password: "" }), request({ password: "p".repeat(129) }), request({ api_key: 1 }),
    request({ expected_credential_id: "" }), request({ expected_credential_id: undefined }), request({ paid_key_confirmed: true }), request({ paid_key_confirmed: false }),
  ]) {
    assert.deepEqual(decodeAiKeyRegistration("anthropic", value), { ok: false, code: "INVALID_REQUEST" }, JSON.stringify(value));
  }
  assert.deepEqual(decodeAiKeyRegistration("google", googleRequest({ paid_key_confirmed: "true" })), { ok: false, code: "INVALID_REQUEST" });
});

test("確かめ直しと削除の要求は、見ている登録の ID を必ず求める", () => {
  assert.deepEqual(decodeAiKeyRecheck({ expected_credential_id: "credential-1" }), { expected_credential_id: "credential-1" });
  assert.deepEqual(decodeAiKeyDeletion({ password: "p", expected_credential_id: "credential-1" }), { password: "p", expected_credential_id: "credential-1" });
  for (const value of [null, {}, { expected_credential_id: null }, { expected_credential_id: "" }, { expected_credential_id: "credential-1", extra: 1 }]) {
    assert.equal(decodeAiKeyRecheck(value), null, JSON.stringify(value));
    assert.equal(decodeAiKeyDeletion({ password: "p", ...value }), null, JSON.stringify(value));
  }
  assert.equal(decodeAiKeyDeletion({ password: "", expected_credential_id: "credential-1" }), null);
});

test("状態の応答は、役割ごとの形と事業者の順をそのまま読む", () => {
  for (const settings of [
    managed(), managed({ can_change: false, registration_open: false }), member(),
    managed({ providers: [registered({ status: "needs_check", registered_by_name: null, last_failure: { kind: "key_rejected", at: "2026-12-28T00:00:00.000Z" } }), registeredGoogle()] }),
  ]) {
    assert.deepEqual(decodeAiKeySettings(settings), settings);
  }
});

test("状態の応答は、キーの値らしい余分な項目・足りない事業者・矛盾した値を受け取らない", () => {
  for (const entry of [
    registered({ api_key: "synthetic-key" }), registered({ status: "unknown" }), registered({ credential_id: "" }), registered({ registered_at: "yesterday" }),
    registered({ paid_key_confirmed_at: "2026-12-28T00:00:00.000Z" }), registeredGoogle({ paid_key_confirmed_at: null }),
    registered({ last_failure: { kind: "other", at: "2026-12-28T00:00:00.000Z" } }), registered({ last_failure: { kind: "key_rejected" } }),
    { provider: "anthropic", status: "unregistered", credential_id: "credential-1" }, { provider: "openai", status: "unregistered" }, null,
  ]) {
    assert.equal(decodeManagedAiKey(entry), null, JSON.stringify(entry));
    assert.equal(decodeAiKeySettings(managed({ providers: [entry, { provider: "google", status: "unregistered" }] })), null, JSON.stringify(entry));
  }
  const [anthropic, google] = managed().providers;
  for (const settings of [
    null, managed({ organization_id: "" }), managed({ view: "owner" }), managed({ can_change: 1 }), managed({ registration_open: undefined }), managed({ extra: 1 }),
    managed({ providers: [anthropic] }), managed({ providers: [google, anthropic] }), managed({ providers: [anthropic, google, google] }), managed({ providers: null }),
    member({ providers: managed().providers }), member({ can_change: false }), member({ providers: [{ provider: "anthropic", usable: "yes" }, { provider: "google", usable: false }] }),
  ]) {
    assert.equal(decodeAiKeySettings(settings), null, JSON.stringify(settings));
  }
});

const FROM_A_NEWER_RELEASE = "value-from-a-newer-release";
const UNKNOWN_PROVIDER_ENTRIES = [
  { provider: FROM_A_NEWER_RELEASE, status: "unregistered" },
  { provider: FROM_A_NEWER_RELEASE, usable: true },
  { provider: FROM_A_NEWER_RELEASE, status: "paused", addedLater: { nested: true } },
];

test("状態の応答のどこに知らない事業者が増えても、知っている事業者の状態をそのまま残す", () => {
  for (const settings of [managed(), managed({ providers: [registered({ status: "needs_check" }), registeredGoogle()] }), member()]) {
    for (const entry of UNKNOWN_PROVIDER_ENTRIES) {
      for (const position of [0, 1, 2]) {
        const grown = { ...settings, providers: settings.providers.toSpliced(position, 0, entry) };
        assert.deepEqual(decodeAiKeySettings(grown), settings, `${position} ${JSON.stringify(entry)}`);
      }
    }
  }
});

test("知らない事業者が増えていても、欠け・型の違い・重複・順の入れ替わりは読めなかったことにする", () => {
  const [unknown] = UNKNOWN_PROVIDER_ENTRIES;
  for (const [settings, wrongType] of [[managed(), { status: 1 }], [member(), { usable: 1 }]]) {
    const [anthropic, google] = settings.providers;
    for (const providers of [
      [unknown], [anthropic, unknown], [unknown, google], [google, unknown, anthropic], [anthropic, google, google, unknown], [anthropic, google, unknown, unknown],
      [{ ...anthropic, ...wrongType }, google, unknown], [{ ...anthropic, addedLater: 1 }, google, unknown],
      [anthropic, google, FROM_A_NEWER_RELEASE], [anthropic, google, null], [anthropic, google, {}],
      ...[1, null, "", " openai", ["openai"]].map((provider) => [anthropic, google, { ...unknown, provider }]),
    ]) {
      assert.equal(decodeAiKeySettings({ ...settings, providers }), null, JSON.stringify(providers));
    }
  }
});
