import assert from "node:assert/strict";
import test from "node:test";

import { localDevVars } from "../scripts/verify-app-d1.mjs";
import { LOCAL_AI_KEYS, createLocalAiKeyServices } from "../scripts/verify-app-ai-keys.mjs";
import { createProviderKeyConfirmation } from "../apps/api/dist/domain/ai-keys/provider-confirmation.js";

const revealed = (value) => ({ revealForProviderRequest: () => value });

test("検証用の応答は、キーごとに決めた確かめの結果を本物の判定で返す", async (t) => {
  t.mock.method(console, "warn", () => {});
  for (const provider of ["anthropic", "google"]) {
    const { aiKeys } = createLocalAiKeyServices();
    const confirm = createProviderKeyConfirmation(aiKeys.fetchProvider);
    const outcomes = [];
    for (const key of [LOCAL_AI_KEYS.confirmed, LOCAL_AI_KEYS.replacement, LOCAL_AI_KEYS.rejected, LOCAL_AI_KEYS.unreachable, LOCAL_AI_KEYS.revokedAfterFirstUse, LOCAL_AI_KEYS.revokedAfterFirstUse, "sk-unknown"]) {
      outcomes.push(await confirm(provider, revealed(key)));
    }
    assert.deepEqual(outcomes, ["confirmed", "confirmed", "rejected", "unconfirmed", "confirmed", "rejected", "rejected"], provider);
  }
});

test("検証用の応答は、知らない宛先へ何も返さない", async () => {
  const { aiKeys } = createLocalAiKeyServices();
  await assert.rejects(aiKeys.fetchProvider("https://example.test/v1/models", { headers: {} }), /検証用の応答を持たない宛先/u);
});

test("暗号化の鍵は、渡したときだけローカルの Secret に足す", () => {
  assert.doesNotMatch(localDevVars({ authSecret: "a", d1Token: "b" }), /AI_KEY_ENCRYPTION_KEY/u);
  assert.equal(localDevVars({ authSecret: "a", d1Token: "b", aiKeyEncryptionKey: "c" }), "AUTH_SECRET=a\nVERIFY_APP_D1_TOKEN=b\nAI_KEY_ENCRYPTION_KEY_V1=c\n");
});
