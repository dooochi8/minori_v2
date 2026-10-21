import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { execFileSync } from "node:child_process";

assert.ok(process.env.HIRANO473_BROWSER_RESULT, "Pass the result from the same fixed browser run");
const browser = JSON.parse(await fs.readFile(process.env.HIRANO473_BROWSER_RESULT, "utf8"));
const origin = browser.origin;
assert.equal(new URL(origin).hostname, "127.0.0.1");
assert.equal(new URL(origin).protocol, "http:");
const sourceVersion = { head: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(), dirty: execFileSync("git", ["status", "--porcelain"], { encoding: "utf8" }).trim() !== "", node: process.version };
assert.equal(sourceVersion.head, browser.sourceVersion.head); assert.equal(sourceVersion.dirty, false);
assert.equal(browser.ok, true);
const result = { sourceVersion, notice: "同一固定版・実HTTP・使い捨てlocal D1・合成入力・実Provider未使用", browserResult: process.env.HIRANO473_BROWSER_RESULT, cases: [], http: [] };
const output = path.join(browser.output, "http-supplement.json");
const note = (name, values = {}) => { result.cases.push({ name, at: new Date().toISOString(), ...values }); console.log(name); };
const signIn = async (email) => {
  const response = await fetch(`${origin}/api/auth/sign-in/email`, { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify({ email, password: "local-only-preview-password" }) });
  assert.equal(response.status, 200); return response.headers.get("set-cookie").split(";")[0];
};
try {
  const owner = await signIn("owner@example.test"); const member = await signIn("member@example.test");
  const api = async (pathname, { method = "GET", body, cookie = owner, garden = browser.gardenId, key, status = 200 } = {}) => {
    const response = await fetch(origin + pathname, { method, headers: { origin, ...(cookie ? { cookie } : {}), "x-minori-organization-id": garden, ...(body === undefined ? {} : { "content-type": "application/json" }), ...(key ? { "idempotency-key": key } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const value = await response.json(); result.http.push({ pathname, method, status: response.status, garden, actor: cookie === owner ? "owner" : cookie === member ? "member" : "anonymous", ...(body === undefined ? {} : { request: body }), body: value });
    assert.equal(response.status, status, `${method} ${pathname}: ${JSON.stringify(value)}`); return value;
  };
  const mutate = (pathname, method, body, options = {}) => api(pathname, { method, ...(body === undefined ? {} : { body }), key: crypto.randomUUID(), ...options });
  const draftPath = `/api/v1/drafts/${browser.draftId}`;
  const versionPath = `${draftPath}/versions`;
  let draft = await api(draftPath); const originalRun = await api(`/api/v1/ai-runs/${browser.runId}`);
  const beforeVersions = (await api(versionPath)).items;
  const blankText = JSON.stringify({ subject: "", body: "\n 空白と改行を保持🌱 \n" });
  draft = await mutate(draftPath, "PUT", { expected_revision: draft.revision, text: blankText, create_version: false });
  assert.equal(draft.text, blankText); assert.equal((await api(versionPath)).items.length, beforeVersions.length);
  if (browser.snapshotId) assert.deepEqual(JSON.parse((await api(`/api/v1/shared-artifacts/${browser.snapshotId}`)).content), browser.edited);
  note("autosave-preserves-blank-whitespace-and-newlines-without-version-and-snapshot-change");
  for (let version = beforeVersions.length + 1; version <= 21; version++) {
    const text = JSON.stringify({ subject: `保存版 ${version}`, body: `明示保存 ${version}\n` });
    draft = await mutate(draftPath, "PUT", { expected_revision: draft.revision, text, create_version: true });
  }
  const versions = (await api(versionPath)).items;
  assert.equal(versions.length, 20); assert.equal(versions[0].version, 21); assert.equal(versions.at(-1).version, 2);
  const selected = versions.at(-1);
  draft = await mutate(`${versionPath}/${selected.version}/restore`, "POST", { expected_revision: draft.revision });
  assert.equal(draft.text, selected.text); assert.equal((await api(versionPath)).items.length, 20);
  await mutate(draftPath, "PUT", { expected_revision: 1, text: blankText, create_version: true }, { status: 409 });
  assert.equal((await api(draftPath)).revision, draft.revision);
  assert.equal((await api(`/api/v1/ai-runs/${browser.runId}`)).result.content, originalRun.result.content);
  note("latest-20-explicit-versions-restore-without-version-stale-409-original-unchanged", { versions: versions.map((version) => version.version), draftRevision: draft.revision });
  const otherGarden = browser.gardens.find((garden) => garden.id !== browser.gardenId).id;
  for (const garden of [otherGarden, "not-a-member-garden"]) {
    await api(draftPath, { garden, status: 404 }); await api(versionPath, { garden, status: 404 });
    await mutate(draftPath, "PUT", { expected_revision: draft.revision, text: blankText }, { garden, status: 404 });
    await mutate(`/api/v1/artifacts/${browser.artifactId}/shares`, "POST", { draft_id: draft.id, draft_revision: draft.revision, visibility: "organization" }, { garden, status: 404 });
  }
  await api(`/api/v1/ai-runs/${browser.runId}`, { cookie: member, status: 403 });
  await api(draftPath, { cookie: member, status: 404 }); await api(draftPath, { cookie: "", status: 401 });
  assert.equal((await api(draftPath)).revision, draft.revision);
  note("wrong-person-wrong-selected-garden-nonmember-and-401-denied-without-mutation");
  const memberGardens = (await api("/api/v1/organizations", { cookie: member })).organizations;
  const roleGarden = memberGardens.find((garden) => browser.gardens.some((ownerGarden) => ownerGarden.id === garden.id)).id;
  const input = { original_email: "園庭開放は中止です。振替日は未定です。", reply_points: "了解した。振替日が決まってから案内する。", tone: "ビジネス（敬語）", language: "日本語" };
  const accept = async (replyPoints, key) => {
    const body = { feature_id: "mail", input: { ...input, reply_points: replyPoints }, file_ids: [] };
    const accepted = await api(`/api/v1/organizations/${roleGarden}/ai-runs`, { method: "POST", body, key, garden: roleGarden, status: 202 });
    return accepted;
  };
  const loadRun = async (runId, predicate) => {
    for (let attempt = 0; attempt < 120; attempt++) {
      const run = await api(`/api/v1/ai-runs/${runId}`, { garden: roleGarden });
      if (predicate(run)) return run;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Error(`Run did not settle: ${runId}`);
  };
  const runKey = crypto.randomUUID(); const accepted = await accept(input.reply_points, runKey);
  assert.equal((await accept(input.reply_points, runKey)).run_id, accepted.run_id);
  const run = await loadRun(accepted.run_id, (run) => run.status === "succeeded");
  const createKey = crypto.randomUUID();
  const roleDraft = await api(`/api/v1/artifacts/${run.result.reference}/drafts`, { method: "POST", key: createKey, garden: roleGarden, status: 201 });
  assert.equal((await api(`/api/v1/artifacts/${run.result.reference}/drafts`, { method: "POST", key: createKey, garden: roleGarden, status: 201 })).id, roleDraft.id);
  const share = async (visibility) => mutate(`/api/v1/artifacts/${run.result.reference}/shares`, "POST", { draft_id: roleDraft.id, draft_revision: roleDraft.revision, visibility }, { garden: roleGarden, status: 201 });
  const organizationShare = await share("organization"); const restrictedShare = await share("administrators");
  assert.equal((await api(`/api/v1/shared-artifacts/${organizationShare.id}`, { cookie: member, garden: roleGarden })).content, roleDraft.text);
  await api(`/api/v1/shared-artifacts/${restrictedShare.id}`, { cookie: member, garden: roleGarden, status: 404 });
  await api(`/api/v1/drafts/${roleDraft.id}`, { cookie: member, garden: roleGarden, status: 404 });
  await mutate(`/api/v1/shared-artifacts/${organizationShare.id}`, "DELETE", {}, { cookie: member, garden: roleGarden, status: 404 });
  await mutate(`/api/v1/shared-artifacts/${organizationShare.id}`, "DELETE", {}, { garden: roleGarden });
  await api(`/api/v1/shared-artifacts/${organizationShare.id}`, { cookie: member, garden: roleGarden, status: 404 });
  assert.equal((await api(`/api/v1/drafts/${roleDraft.id}/versions`, { garden: roleGarden })).items.length, 0);
  note("role-visibility-snapshot-revoke-idempotent-run-and-draft-without-version", { runId: run.run_id, draftId: roleDraft.id, organizationSnapshotId: organizationShare.id, administratorsSnapshotId: restrictedShare.id });
  for (const kind of ["empty", "refused", "failed", "unknown"]) {
    const accepted = await accept(`fixture-${kind}`, crypto.randomUUID());
    const run = await loadRun(accepted.run_id, (run) => ["succeeded", "failed", "cancelled"].includes(run.status) || run.settlement_status === "reconciliation_pending");
    assert.equal(run.result, null);
    if (kind === "unknown") { assert.equal(run.outcome, null); assert.equal(run.settlement_status, "reconciliation_pending"); }
    else { assert.equal(run.status, "failed"); assert.equal(run.outcome.kind, kind); }
    note(`non-completed-${kind}`, { runId: run.run_id, status: run.status, outcome: run.outcome, settlement: run.settlement_status });
  }
  result.ok = true;
} catch (error) { result.ok = false; result.error = error.stack; process.exitCode = 1; }
finally { await fs.writeFile(output, `${JSON.stringify(result, null, 2)}\n`); console.log(JSON.stringify({ ok: result.ok, output, error: result.error })); }
