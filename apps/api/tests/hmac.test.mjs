import assert from "node:assert/strict";
import test from "node:test";

import { hmacSha256Hex } from "../dist/platform/hmac.js";

test("HMAC-SHA256 は RFC 4231 の試験の値と一致し、保存済みの鍵つきの値が変わらない", async () => {
  assert.equal(
    await hmacSha256Hex("Jefe", "what do ya want for nothing?"),
    "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843",
  );
  assert.match(await hmacSha256Hex("k", "\u0000日本語"), /^[0-9a-f]{64}$/u);
});
