import assert from "node:assert/strict";
import test from "node:test";

import { readBoundedBody, readBoundedJson } from "../dist/transport/request-body.js";

function invalidUtf8Request() {
  return new Request("http://minori.test/body", {
    method: "POST",
    headers: { "content-length": "0" },
    body: new Uint8Array([0x80]),
  });
}

test("readBoundedBody は不正な UTF-8 の本文を AUTH_BODY_INVALID で断る", async () => {
  await assert.rejects(readBoundedBody(invalidUtf8Request(), 1), { name: "Error", message: "AUTH_BODY_INVALID" });
});

test("readBoundedJson は不正な UTF-8 の本文を AUTH_BODY_INVALID で断る", async () => {
  await assert.rejects(readBoundedJson(invalidUtf8Request(), 1), { name: "Error", message: "AUTH_BODY_INVALID" });
});
