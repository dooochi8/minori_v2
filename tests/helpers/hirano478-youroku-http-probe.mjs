import assert from "node:assert/strict";
import { YOUROKU_FIXTURES, yourokuInputToWire } from "../../packages/contracts/dist/index.js";

const port = Number(process.argv.find((value) => value.startsWith("--port="))?.slice(7) ?? 5478);
assert.ok(Number.isSafeInteger(port) && port >= 1024 && port <= 65535);
const origin = `http://127.0.0.1:${port}`;
const syntheticPassword = "local-only-preview-password";
const responses = [];
async function login(email) {
  const response = await fetch(`${origin}/api/auth/sign-in/email`, {
    method: "POST", signal: AbortSignal.timeout(15000), headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ email, password: syntheticPassword }),
  });
  assert.equal(response.status, 200);
  const cookie = response.headers.getSetCookie()[0]?.split(";")[0];
  assert.ok(cookie);
  await response.json();
  return cookie;
}
async function http(pathname, { cookie, body, key } = {}) {
  return fetch(`${origin}${pathname}`, {
    method: body === undefined ? "GET" : "POST", signal: AbortSignal.timeout(15000),
    headers: { origin, cookie, ...(body === undefined ? {} : { "content-type": "application/json" }), ...(key ? { "idempotency-key": key } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}
const owner = await login("owner@example.test");
const member = await login("member@example.test");
const organizationId = "empty-garden";
const input = yourokuInputToWire(YOUROKU_FIXTURES[0].input);
async function accept(pathname, body, key = crypto.randomUUID()) {
  const send = () => http(pathname, { cookie: owner, body, key });
  const response = await send();
  assert.equal(response.status, 202, await response.clone().text());
  const { run_id: runId } = await response.json();
  const duplicate = await send();
  assert.equal(duplicate.status, 202);
  assert.equal((await duplicate.json()).run_id, runId);
  return runId;
}
async function observe(runId) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const response = await http(`/api/v1/ai-runs/${runId}`, { cookie: owner });
    assert.equal(response.status, 200);
    const run = await response.json();
    assert.equal(run.run_id, runId);
    assert.equal(run.organization_id, organizationId);
    assert.equal(run.feature_id, "youroku");
    if (["succeeded", "failed", "cancelled"].includes(run.status) || run.settlement_status === "reconciliation_pending") return run;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.fail("local synthetic Run did not settle within bounded polling");
}
const runId = await accept(`/api/v1/organizations/${organizationId}/ai-runs`, { feature_id: "youroku", input, file_ids: [] });
const initial = await observe(runId);
assert.equal(initial.status, "succeeded");
assert.equal(initial.outcome.kind, "completed");
assert.deepEqual(JSON.parse(initial.result.content), YOUROKU_FIXTURES[0].draft);
const otherUser = await http(`/api/v1/ai-runs/${runId}`, { cookie: member });
assert.equal(otherUser.status, 403);
await otherUser.text();
const forbidden = await http("/api/v1/organizations/not-a-member/ai-runs", { cookie: owner, body: { feature_id: "youroku", input }, key: crypto.randomUUID() });
assert.equal(forbidden.status, 403);
await forbidden.text();
responses.push({ probe: "non-first-garden", run: initial, otherUserStatus: 403, unjoinedGardenStatus: 403 });
const regeneratedId = await accept(`/api/v1/ai-runs/${runId}/regenerations`, { input_override: input });
assert.notEqual(regeneratedId, runId);
const regenerated = await observe(regeneratedId);
assert.equal(regenerated.status, "succeeded");
assert.deepEqual(JSON.parse(regenerated.result.content), YOUROKU_FIXTURES[0].draft);
responses.push({ probe: "regeneration", run: regenerated });
for (const kind of ["refused", "empty", "failed", "unknown", "max"]) {
  const id = await accept(`/api/v1/organizations/${organizationId}/ai-runs`, { feature_id: "youroku", input: { ...input, episode: `fixture-${kind}` }, file_ids: [] });
  const run = await observe(id);
  if (kind === "unknown") {
    assert.equal(run.outcome, null);
    assert.equal(run.result, null);
    assert.equal(run.settlement_status, "reconciliation_pending");
  } else if (kind === "max") {
    assert.equal(run.status, "succeeded");
    for (const value of Object.values(JSON.parse(run.result.content))) assert.equal(value.length, 4096);
  } else {
    assert.equal(run.status, "failed");
    assert.equal(run.outcome.kind, kind);
    assert.equal(run.result, null);
  }
  responses.push({ probe: kind, run: { ...run, result: run.result === null ? null : { reference: run.result.reference, fieldLengths: Object.fromEntries(Object.entries(JSON.parse(run.result.content)).map(([field, value]) => [field, value.length])) } } });
}
console.log(JSON.stringify({ fixture: "HIRANO-478", origin, organizationId, runCount: responses.length, duplicatePostsReturnSameRun: true, responses }));
