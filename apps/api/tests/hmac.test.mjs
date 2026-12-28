import assert from "node:assert/strict";
import test from "node:test";

import { hmacSha256Hex } from "../dist/platform/hmac.js";

test("HMAC-SHA256 は RFC 4231 の試験の値と一致する", async () => {
  assert.equal(
    await hmacSha256Hex("Jefe", "what do ya want for nothing?"),
    "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843",
  );
});
