import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { SEISAKU_FIXTURES, SEISAKU_OUTPUT_FIELDS, seisakuInputToWire } from "../../packages/contracts/dist/index.js";

const [url, outputDirectory] = process.argv.slice(2);
const origin = new URL(url).origin;
assert.equal(new URL(url).hostname, "127.0.0.1");
assert.equal(new URL(url).protocol, "http:");
assert.ok(path.isAbsolute(outputDirectory));
await mkdir(outputDirectory, { recursive: true });
const sourceVersion = { head: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(), dirty: execFileSync("git", ["status", "--porcelain"], { encoding: "utf8" }).trim() !== "", node: process.version };
const steps = [];
const note = (name, data = {}) => { const value = { name, at: new Date().toISOString(), ...data }; steps.push(value); console.log(JSON.stringify(value)); };
const report = { ok: false, sourceVersion, origin, scope: "製作専用の実HTTP。D1直接検査とブラウザ録画は別証拠", steps };
let requests = 0;
const garden = "preview-garden";
const key = () => `seisaku-http-${crypto.randomUUID()}`;
async function login(email) {
  const response = await fetch(`${origin}/api/auth/sign-in/email`, { method: "POST", redirect: "error", headers: { origin, "content-type": "application/json" }, body: JSON.stringify({ email, password: "local-only-preview-password" }) });
  assert.equal(response.status, 200);
  return response.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
}
try {
  const owner = await login("owner@example.test");
  const member = await login("member@example.test");
  async function http(pathname, { method = "GET", body, cookie = owner, organizationId = garden, idempotencyKey } = {}) {
    assert.ok(pathname.startsWith("/api/v1/"));
    requests += 1;
    const response = await fetch(origin + pathname, { method, redirect: "error", headers: { origin, ...(cookie ? { cookie } : {}), ...(organizationId === null ? {} : { "x-minori-organization-id": organizationId }), ...(body === undefined ? {} : { "content-type": "application/json" }), ...(method === "GET" ? {} : { "idempotency-key": idempotencyKey ?? key() }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: response.status, body: await response.json() };
  }
  async function success(pathname, options = {}) {
    const response = await http(pathname, options);
    assert.ok([200, 201, 202].includes(response.status), JSON.stringify({ pathname, ...response }));
    return response.body;
  }
  const fixture = SEISAKU_FIXTURES[0];
  const receipt = await success(`/api/v1/organizations/${garden}/ai-runs`, { method: "POST", body: { feature_id: "seisaku", input: seisakuInputToWire(fixture.input), file_ids: [] } });
  let run;
  for (let attempt = 0; attempt < 80; attempt += 1) {
    run = await success(`/api/v1/ai-runs/${receipt.run_id}`);
    if (run.status === "succeeded") break;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  assert.equal(run.status, "succeeded");
  const original = run.result.content;
  assert.deepEqual(JSON.parse(original), fixture.draft);
  const artifact = run.result.reference;
  let draft = await success(`/api/v1/artifacts/${artifact}/drafts`, { method: "POST" });
  const draftPath = `/api/v1/drafts/${draft.id}`;
  const versions = async () => (await success(`${draftPath}/versions`)).items;
  note("authorized-seisaku-draft", { runId: run.run_id, artifactId: artifact, draftId: draft.id, revision: draft.revision });
  const edited = Object.fromEntries(SEISAKU_OUTPUT_FIELDS.map((field, index) => [field, index === 0 ? "" : ` ${field}を手で編集\n\n末尾の空白  `]));
  const editedText = JSON.stringify(edited);
  draft = await success(draftPath, { method: "PUT", body: { expected_revision: draft.revision, text: editedText, create_version: false } });
  assert.deepEqual(JSON.parse(draft.text), edited);
  assert.equal((await versions()).length, 0);
  for (let version = 1; version <= 21; version += 1) {
    const text = JSON.stringify({ ...edited, title: `保存版${version}` });
    draft = await success(draftPath, { method: "PUT", body: { expected_revision: draft.revision, text, create_version: true } });
  }
  const list = await versions();
  assert.deepEqual(list.map((entry) => entry.version), Array.from({ length: 20 }, (_, index) => 21 - index));
  assert.equal(list[0].text, draft.text);
  const beforeRestore = draft.revision;
  draft = await success(`${draftPath}/versions/2/restore`, { method: "POST", body: { expected_revision: draft.revision } });
  assert.equal(JSON.parse(draft.text).title, "保存版2");
  assert.equal(draft.revision, beforeRestore + 1);
  assert.equal((await versions()).length, 20);
  assert.equal((await http(`${draftPath}/versions/1/restore`, { method: "POST", body: { expected_revision: draft.revision } })).status, 404);
  note("twenty-version-bound-and-restore", { versions: list.map((entry) => entry.version), revision: draft.revision, preservedWhitespace: JSON.parse(draft.text).steps === edited.steps });
  const snapshot = await success(`/api/v1/artifacts/${artifact}/shares`, { method: "POST", body: { draft_id: draft.id, draft_revision: draft.revision, visibility: "organization" } });
  const sharePath = `/api/v1/shared-artifacts/${snapshot.id}`;
  assert.equal(snapshot.content, draft.text);
  const snapshotText = snapshot.content;
  assert.equal((await versions()).length, 20);
  assert.equal((await success(sharePath, { cookie: member })).content, snapshotText);
  const beforeMutation = draft;
  draft = await success(draftPath, { method: "PUT", body: { expected_revision: draft.revision, text: editedText, create_version: false } });
  assert.equal((await success(sharePath)).content, snapshotText);
  assert.equal((await versions()).length, 20);
  assert.equal((await http(draftPath, { method: "PUT", body: { expected_revision: beforeMutation.revision, text: original, create_version: true } })).status, 409);
  assert.equal((await http(`/api/v1/artifacts/${artifact}/shares`, { method: "POST", body: { draft_id: draft.id, draft_revision: beforeMutation.revision, visibility: "organization" } })).status, 409);
  assert.equal((await success(draftPath)).text, editedText);
  note("snapshot-fixed-and-conflicts-rejected", { snapshotId: snapshot.id, revision: draft.revision, versionCount: (await versions()).length });
  const checks = [];
  for (const [name, pathname, options, expected] of [
    ["別園", draftPath, { organizationId: "empty-garden" }, 404],
    ["別本人のDraft", draftPath, { cookie: member }, 404],
    ["別本人のRun", `/api/v1/ai-runs/${run.run_id}`, { cookie: member }, 403],
    ["Sessionなし", draftPath, { cookie: "" }, 401],
    ["園headerなし", draftPath, { organizationId: null }, 400],
    ["未所属園の共有", sharePath, { cookie: member, organizationId: "empty-garden" }, 404],
  ]) {
    const response = await http(pathname, options);
    assert.equal(response.status, expected, name);
    assert.equal("text" in response.body || "content" in response.body || "result" in response.body, false, name);
    checks.push({ name, status: response.status });
  }
  const managers = await success(`/api/v1/artifacts/${artifact}/shares`, { method: "POST", body: { draft_id: draft.id, draft_revision: draft.revision, visibility: "administrators" } });
  assert.equal((await http(`/api/v1/shared-artifacts/${managers.id}`, { cookie: member })).status, 404);
  await success(sharePath, { method: "DELETE", body: {} });
  assert.equal((await http(sharePath, { cookie: member })).status, 404);
  assert.equal((await success(`/api/v1/ai-runs/${run.run_id}`)).result.content, original);
  note("authorization-and-original-preservation", { checks, memberAdministratorsSnapshot: 404, revokedSnapshot: 404, originalUnchanged: true });
  report.runId = run.run_id; report.draftId = draft.id; report.snapshotId = snapshot.id; report.revision = draft.revision; report.versionNumbers = list.map((entry) => entry.version); report.requests = requests; report.ok = true;
} catch (error) {
  report.error = error.stack;
  process.exitCode = 1;
  note("failed", { message: error.message });
} finally {
  await writeFile(path.join(outputDirectory, "result.json"), JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify({ ok: report.ok, sourceVersion, requests, error: report.error }));
}
