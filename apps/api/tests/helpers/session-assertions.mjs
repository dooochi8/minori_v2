import assert from "node:assert/strict";

export async function assertSignedOut(response) {
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: "signed_out" });
}

export async function assertAuthenticated(response, message) {
  assert.equal(response.status, 200, message);
  assert.equal((await response.json()).status, "authenticated", message);
}

export async function assertSessionRejected(response, code) {
  assert.equal(response.status, 401);
  assert.equal((await response.json()).code, code);
  assert.match(response.headers.get("set-cookie") ?? "", /Max-Age=0/iu);
}
