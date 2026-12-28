import assert from "node:assert/strict";
import test from "node:test";
import { inspect } from "node:util";

import fc from "fast-check";

import {
  AiKeyUndecryptableError, openProviderApiKey, ProviderApiKey, resolveAiKeyring, sealProviderApiKey,
} from "../dist/domain/ai-keys/encryption.js";
import { fuzzOptions } from "../../../tests/helpers/fuzz-runs.mjs";
import { randomEncryptionKey } from "./helpers/ai-keys-fixture.mjs";

const IDENTITY = { credentialId: "credential-1", organizationId: "garden-a", provider: "anthropic" };

async function keyringOf(secrets) {
  const resolution = await resolveAiKeyring(secrets);
  assert.equal(resolution.kind, "ready");
  return resolution.keyring;
}

test("封をしたキーは同じ園・事業者・行・版でだけ開けて、暗号化のたびに別の暗号文になる", async () => {
  const keyring = await keyringOf({ AI_KEY_ENCRYPTION_KEY_V1: randomEncryptionKey() });
  const printable = fc.string({ unit: fc.integer({ min: 0x21, max: 0x7e }).map((code) => String.fromCharCode(code)), minLength: 1, maxLength: 512 });
  await fc.assert(fc.asyncProperty(printable, async (value) => {
    const first = await sealProviderApiKey(keyring, IDENTITY, new ProviderApiKey(value));
    const second = await sealProviderApiKey(keyring, IDENTITY, new ProviderApiKey(value));
    assert.notEqual(first.ciphertext, second.ciphertext);
    assert.notEqual(first.iv, second.iv);
    assert.equal((await openProviderApiKey(keyring, IDENTITY, first)).revealForProviderRequest(), value);
  }), fuzzOptions({ numRuns: 50 }));
});

test("T-KEY-01 暗号文を別の園・事業者・行・版へ写すか、1文字でも変えると復号できない", async () => {
  const keyring = await keyringOf({ AI_KEY_ENCRYPTION_KEY_V1: randomEncryptionKey(), AI_KEY_ENCRYPTION_KEY_V2: randomEncryptionKey() });
  const sealed = await sealProviderApiKey(keyring, IDENTITY, new ProviderApiKey("test-key-0001"));
  assert.equal(sealed.keyVersion, 2);
  const flipped = (text) => `${text[0] === "A" ? "B" : "A"}${text.slice(1)}`;
  const moved = [
    [{ ...IDENTITY, organizationId: "garden-b" }, sealed],
    [{ ...IDENTITY, provider: "google" }, sealed],
    [{ ...IDENTITY, credentialId: "credential-2" }, sealed],
    [IDENTITY, { ...sealed, keyVersion: 1 }],
    [IDENTITY, { ...sealed, keyVersion: 3 }],
    [IDENTITY, { ...sealed, ciphertext: flipped(sealed.ciphertext) }],
    [IDENTITY, { ...sealed, iv: flipped(sealed.iv) }],
    [IDENTITY, { ...sealed, ciphertext: "あ" }],
  ];
  for (const [identity, candidate] of moved) {
    await assert.rejects(openProviderApiKey(keyring, identity, candidate), AiKeyUndecryptableError);
  }
  const otherKeyring = await keyringOf({ AI_KEY_ENCRYPTION_KEY_V2: randomEncryptionKey() });
  await assert.rejects(openProviderApiKey(otherKeyring, IDENTITY, sealed), AiKeyUndecryptableError);
});

test("キーの入れ物は、文字列化・JSON・ログの整形で値を出さない", () => {
  const apiKey = new ProviderApiKey("test-key-visible-marker");
  for (const shown of [String(apiKey), `${apiKey}`, JSON.stringify({ apiKey }), inspect(apiKey, { showHidden: true, depth: 5 }), Object.values(apiKey).join()]) {
    assert.equal(shown.includes("visible-marker"), false, shown);
  }
});

test("暗号化の鍵は、1つも無ければ未設定、形・名前・重複のどれかが違えば全体を使わない", async () => {
  const valid = randomEncryptionKey();
  assert.deepEqual(await resolveAiKeyring({ DB: {}, AUTH_SECRET: "x" }), { kind: "missing" });
  const invalid = [
    { AI_KEY_ENCRYPTION_KEY_V1: "" },
    { AI_KEY_ENCRYPTION_KEY_V1: undefined },
    { AI_KEY_ENCRYPTION_KEY_V1: "not base64" },
    { AI_KEY_ENCRYPTION_KEY_V1: Buffer.alloc(31, 1).toString("base64") },
    { AI_KEY_ENCRYPTION_KEY_V1: Buffer.alloc(33, 1).toString("base64") },
    { AI_KEY_ENCRYPTION_KEY_V1: `${valid}\n` },
    { AI_KEY_ENCRYPTION_KEY: valid },
    { AI_KEY_ENCRYPTION_KEY_V0: valid },
    { AI_KEY_ENCRYPTION_KEY_V01: valid },
    { AI_KEY_ENCRYPTION_KEY_V1: valid, AI_KEY_ENCRYPTION_KEY_V2: "short" },
    { AI_KEY_ENCRYPTION_KEY_V1: valid, AI_KEY_ENCRYPTION_KEY_V2: valid },
  ];
  for (const secrets of invalid) assert.deepEqual(await resolveAiKeyring(secrets), { kind: "invalid" }, Object.keys(secrets).join());
  const keyring = await keyringOf({ AI_KEY_ENCRYPTION_KEY_V2: valid, AI_KEY_ENCRYPTION_KEY_V10: randomEncryptionKey() });
  assert.equal(keyring.writeVersion, 10);
});
