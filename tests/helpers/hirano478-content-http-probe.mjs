import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { execFileSync } from "node:child_process";

const repository = new URL("../../", import.meta.url);
const executionCheckout = {
  head: execFileSync("git", ["rev-parse", "HEAD"], { cwd: repository, encoding: "utf8" }).trim(),
  dirty: execFileSync("git", ["status", "--porcelain"], { cwd: repository, encoding: "utf8" }).trim().length > 0,
};

const origin = "http://127.0.0.1:5478";
const timeoutMs = 15_000;
const fields = ["draft", "cautions", "revision_candidates"];
const password = "local-only-preview-password";
const input = {
  grade: "年長",
  episode: "積み木で長い道を作り、隣の友達に通してよいと声をかけた。",
  prior_record: "去年は積み木を一人で積んで崩していた。",
};
const expectedOriginal = {
  draft: "年長。積み木で長い道を作り、隣の友達に通してよいと声をかけた。去年は積み木を一人で積んで崩していた。",
  cautions: "入力にある積み木と声かけ以外の姿は書いていない。診断名は入れない。",
  revision_candidates: "道を作った日と、声をかけた相手の呼び名を保育者が事実として追記できる。",
};
const report = {
  probe: "HIRANO-478 指導要録 content HTTP",
  outcome: "running",
  startedAt: new Date().toISOString(),
  source: {
    readOnlyRepository: "/Users/norihitohirano/.codex/worktrees/hirano-478-youroku-flow/minori_v2",
    authorInputSha: "ae2be01aaf9bdf6fc018a410b97032a656bd58f9",
    authorContractSha: "2ee17759bfd3067d7985f94784edc38deedd91b1",
    executionCheckout,
    serverShaObservedByHttp: null,
  },
  authorRuntime: {
    requestedModel: "gpt-6.1-sol",
    requestedReasoningEffort: "xhigh",
    actualModel: "gpt-6.1-sol",
    actualReasoningEffort: "xhigh",
    turnContextCheck: "主担当が制作担当session 01a14976-56cd-7f10-96b9-7ad9b08d8dcdのsource親IDとturn_contextの要求設定を照合。内部推論深度の観測ではない。",
  },
  transport: { origin, timeoutMs, redirects: "error", mutationKeys: "random UUID; duplicate Run acceptance intentionally reuses one key" },
  observationBoundary: {
    surface: "HTTPのみ",
    databaseDirectComparison: false,
    providerCallCount: null,
    providerCost: null,
    serverProviderImplementationIndependentlyObserved: false,
    uiObserved: false,
    iosObserved: false,
    note: "既存の使い捨て合成fixture専用。実Provider・本番・実費・外部送信の検証結果ではない。",
  },
  measurements: {},
  httpExchanges: [],
};
let owner;
let member;

function decode(text) {
  assert.equal(typeof text, "string");
  const value = JSON.parse(text);
  assert.ok(value !== null && typeof value === "object" && !Array.isArray(value));
  assert.deepEqual(Object.keys(value).sort(), [...fields].sort());
  for (const field of fields) {
    assert.equal(typeof value[field], "string");
    assert.ok([...value[field]].length <= 4096);
  }
  return value;
}

function rawMeasurement(text) {
  return { text, fields: decode(text), utf8Bytes: Buffer.byteLength(text), sha256: createHash("sha256").update(text).digest("hex") };
}

async function http(label, pathname, { method = "GET", actor = owner, organizationId = "empty-garden", body, key = method === "GET" ? undefined : randomUUID(), authentication = false } = {}) {
  assert.ok(pathname.startsWith("/") && !pathname.startsWith("//") && !pathname.includes("\\"));
  const url = new URL(pathname, origin);
  assert.equal(url.origin, origin);
  assert.ok(url.pathname.startsWith("/api/") || url.pathname === "/_preview");
  if (method !== "GET") assert.match(key, /^[\x21-\x7e]{16,128}$/u);
  const headers = { origin, "X-Minori-Organization-Id": organizationId };
  if (actor?.cookie) headers.cookie = actor.cookie;
  if (key) headers["Idempotency-Key"] = key;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const exchange = {
    id: report.httpExchanges.length + 1, label, method, pathname,
    actor: actor?.label ?? "no-session", selectedOrganizationId: organizationId,
    idempotencyKey: key ?? null,
    requestBodyPresent: body !== undefined,
    requestBody: authentication ? { email: body.email, password: "[synthetic fixture password omitted]" } : body ?? null,
  };
  report.httpExchanges.push(exchange);
  try {
    const response = await fetch(url, {
      method, headers, redirect: "error", signal: AbortSignal.timeout(timeoutMs),
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const responseText = await response.text();
    let parsed = null;
    try { parsed = JSON.parse(responseText); } catch { /* fixture identification is HTML */ }
    exchange.status = response.status;
    exchange.responseBodyDrained = true;
    exchange.responseContentType = response.headers.get("content-type");
    exchange.responseBody = authentication ? { redacted: true, userId: parsed?.user?.id ?? null } : parsed;
    exchange.responseText = authentication ? "[authentication response omitted]" : responseText;
    return { status: response.status, body: parsed, text: responseText, headers: response.headers, exchangeId: exchange.id };
  } catch (error) {
    exchange.transportError = { name: error.name, message: error.message };
    throw error;
  }
}

function expect(response, status) {
  assert.equal(response.status, status, `exchange ${response.exchangeId}: expected ${status}; received ${response.status}; body=${response.text}`);
  assert.ok(response.body !== null && typeof response.body === "object", `exchange ${response.exchangeId}: JSON body required`);
  return response.body;
}

async function login(label, email) {
  const response = await http(`sign-in-${label}`, "/api/auth/sign-in/email", {
    method: "POST", actor: { label }, authentication: true, body: { email, password },
  });
  const body = expect(response, 200);
  assert.equal(body.user?.email, email);
  assert.equal(typeof body.user?.id, "string");
  const cookie = response.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
  assert.ok(cookie.length > 0, "fixture sign-in must issue a session cookie");
  return { label, id: body.user.id, cookie };
}

async function readOrganizations(actor) {
  const response = await http(`organizations-${actor.label}`, "/api/v1/organizations", { actor });
  const body = expect(response, 200);
  assert.equal(body.userId, actor.id);
  assert.ok(Array.isArray(body.organizations));
  return body;
}

async function readRun(runId, organizationId, label) {
  const response = await http(label, `/api/v1/ai-runs/${runId}`, { organizationId });
  const run = expect(response, 200);
  assert.equal(run.run_id, runId);
  assert.equal(run.organization_id, organizationId);
  assert.equal(run.feature_id, "youroku");
  return run;
}

async function generate(organizationId, label) {
  const pathname = `/api/v1/organizations/${organizationId}/ai-runs`;
  const body = { feature_id: "youroku", input, file_ids: [] };
  const key = randomUUID();
  const first = await http(`${label}-accept`, pathname, { method: "POST", organizationId, body, key });
  const receipt = expect(first, 202);
  assert.equal(typeof receipt.run_id, "string");
  assert.match(receipt.run_id, /^[0-9a-f-]{36}$/u);
  const replay = expect(await http(`${label}-accept-replay`, pathname, { method: "POST", organizationId, body, key }), 202);
  assert.equal(replay.run_id, receipt.run_id);
  const deadline = Date.now() + timeoutMs;
  let run;
  do {
    run = await readRun(receipt.run_id, organizationId, `${label}-observe`);
    if (["succeeded", "failed", "cancelled"].includes(run.status) || run.settlement_status === "reconciliation_pending") break;
    await delay(100);
  } while (Date.now() < deadline);
  assert.equal(run.status, "succeeded", JSON.stringify(run));
  assert.equal(run.outcome?.kind, "completed");
  assert.equal(run.settlement_status, "settled");
  assert.equal(typeof run.result?.reference, "string");
  assert.deepEqual(decode(run.result.content), expectedOriginal);
  return { organizationId, runId: run.run_id, artifactId: run.result.reference, receipt, replay, run, original: rawMeasurement(run.result.content) };
}

function document(value, scope, revision, text) {
  assert.equal(typeof value.id, "string");
  assert.equal(value.artifact_id, scope.artifactId);
  assert.equal(value.organization_id, scope.organizationId);
  assert.equal(value.user_id, owner.id);
  assert.equal(value.feature_id, "youroku");
  assert.equal(value.revision, revision);
  assert.equal(value.text, text);
  decode(value.text);
  return value;
}

async function createDraft(scope, label) {
  const response = await http(label, `/api/v1/artifacts/${scope.artifactId}/drafts`, { method: "POST", organizationId: scope.organizationId });
  return document(expect(response, 201), scope, 1, scope.original.text);
}

async function readDraft(scope, draft, label) {
  const response = await http(label, `/api/v1/drafts/${draft.id}`, { organizationId: scope.organizationId });
  const value = document(expect(response, 200), scope, draft.revision, draft.text);
  assert.deepEqual(value, draft);
  return value;
}

async function save(scope, draft, text, createVersion, label) {
  const response = await http(label, `/api/v1/drafts/${draft.id}`, {
    method: "PUT", organizationId: scope.organizationId,
    body: { expected_revision: draft.revision, text, create_version: createVersion },
  });
  const value = document(expect(response, 200), scope, draft.revision + 1, text);
  assert.equal(value.id, draft.id);
  return readDraft(scope, value, `${label}-reread`);
}

async function versions(scope, draft, label, expected) {
  const response = await http(label, `/api/v1/drafts/${draft.id}/versions`, { organizationId: scope.organizationId });
  const value = expect(response, 200);
  assert.ok(Array.isArray(value.items));
  assert.ok(value.items.length <= 20);
  for (const item of value.items) {
    assert.ok(Number.isSafeInteger(item.version) && item.version >= 1);
    assert.equal(typeof item.saved_at, "string");
    assert.ok(Number.isFinite(Date.parse(item.saved_at)));
    decode(item.text);
  }
  if (expected !== undefined) assert.deepEqual(value.items, expected);
  return value.items;
}

async function restore(scope, draft, version, text, label) {
  const response = await http(label, `/api/v1/drafts/${draft.id}/versions/${version}/restore`, {
    method: "POST", organizationId: scope.organizationId, body: { expected_revision: draft.revision },
  });
  const value = document(expect(response, 200), scope, draft.revision + 1, text);
  assert.equal(value.id, draft.id);
  return readDraft(scope, value, `${label}-reread`);
}

function snapshot(value, scope, text, visibility = "organization", status = "active") {
  assert.equal(typeof value.id, "string");
  assert.equal(value.organization_id, scope.organizationId);
  assert.equal(value.visibility, visibility);
  assert.equal(value.status, status);
  assert.equal(value.content, status === "active" ? text : null);
  assert.deepEqual(value.file_ids, []);
  assert.equal(value.author_display?.kind, "active");
  assert.equal(typeof value.author_display?.name, "string");
  assert.ok(Number.isFinite(Date.parse(value.created_at)));
  assert.ok(Number.isFinite(Date.parse(value.retention_expires_at)));
  if (status === "active") decode(value.content);
  return value;
}

async function share(scope, draft, label, visibility = "organization") {
  const response = await http(label, `/api/v1/artifacts/${scope.artifactId}/shares`, {
    method: "POST", organizationId: scope.organizationId,
    body: { draft_id: draft.id, draft_revision: draft.revision, visibility },
  });
  return snapshot(expect(response, 201), scope, draft.text, visibility);
}

async function unchangedSnapshot(scope, original, label) {
  const response = await http(label, `/api/v1/shared-artifacts/${original.id}`, { organizationId: scope.organizationId });
  const current = snapshot(expect(response, 200), scope, original.content, original.visibility);
  assert.deepEqual(current, original);
  return current;
}

async function reject(label, pathname, options, status, code) {
  const response = await http(label, pathname, options);
  const body = expect(response, status);
  assert.equal(body.code, code);
  assert.ok(!JSON.stringify(body).includes(expectedOriginal.draft), "rejection must not expose synthetic original text");
  return { exchangeId: response.exchangeId, status, body };
}

async function accessMatrix(scope, draft, shared, actor, selectedOrganizationId, expectedStatus, label, restoreVersion = 2) {
  const base = `/api/v1/drafts/${draft.id}`;
  const definitions = [
    ["create-draft", "POST", `/api/v1/artifacts/${scope.artifactId}/drafts`, undefined],
    ["read-draft", "GET", base, undefined],
    ["save", "PUT", base, { expected_revision: draft.revision, text: draft.text, create_version: false }],
    ["versions", "GET", `${base}/versions`, undefined],
    ["restore", "POST", `${base}/versions/${restoreVersion}/restore`, { expected_revision: draft.revision }],
    ["share", "POST", `/api/v1/artifacts/${scope.artifactId}/shares`, { draft_id: draft.id, draft_revision: draft.revision, visibility: "organization" }],
    ["read-snapshot", "GET", `/api/v1/shared-artifacts/${shared.id}`, undefined],
    ["revoke", "DELETE", `/api/v1/shared-artifacts/${shared.id}`, {}],
  ];
  const results = [];
  for (const [operation, method, pathname, body] of definitions) {
    const result = await reject(`${label}-${operation}`, pathname, { method, actor, organizationId: selectedOrganizationId, body }, expectedStatus, expectedStatus === 401 ? "VERIFIED_SESSION_REQUIRED" : "CONTENT_NOT_FOUND");
    results.push({ operation, ...result });
  }
  return results;
}

async function revoke(scope, shared, label) {
  const path = `/api/v1/shared-artifacts/${shared.id}`;
  const response = await http(label, path, { method: "DELETE", organizationId: scope.organizationId, body: {} });
  const revoked = snapshot(expect(response, 200), scope, shared.content, shared.visibility, "revoked");
  assert.equal(revoked.id, shared.id);
  const denied = await reject(`${label}-reread`, path, { organizationId: scope.organizationId }, 404, "CONTENT_NOT_FOUND");
  return { revoked, denied };
}

async function main() {
  assert.equal(Number(process.versions.node.split(".")[0]), 24, "Node 24 is required");
  assert.equal(process.argv.length, 2, "arguments are not accepted; this probe is fixed to 127.0.0.1:5478");
  report.node = process.version;
  const preflight = await http("synthetic-fixture-identification", "/_preview", { actor: null });
  assert.equal(preflight.status, 200);
  for (const marker of ["使い捨てテキストローカル検証", "owner@example.test", "member@example.test", password]) assert.ok(preflight.text.includes(marker), `synthetic fixture marker missing: ${marker}`);
  report.measurements.fixtureIdentification = { exchangeId: preflight.exchangeId, markerMatched: true, serverSha: "HTTPから未取得" };
  owner = await login("owner", "owner@example.test");
  member = await login("member", "member@example.test");
  assert.notEqual(owner.id, member.id);
  const ownerOrganizations = await readOrganizations(owner);
  const memberOrganizations = await readOrganizations(member);
  const selectedIndex = ownerOrganizations.organizations.findIndex((item) => item.id === "empty-garden");
  assert.ok(selectedIndex > 0, "empty-garden must be a non-first owner garden in the observed API order");
  assert.ok(ownerOrganizations.organizations.some((item) => item.id === "preview-garden"));
  assert.ok(memberOrganizations.organizations.some((item) => item.id === "preview-garden"));
  assert.ok(!memberOrganizations.organizations.some((item) => item.id === "empty-garden"));
  report.measurements.scope = { ownerId: owner.id, memberId: member.id, ownerOrganizations, memberOrganizations, selectedOrganizationId: "empty-garden", selectedIndex };

  const scope = await generate("empty-garden", "non-first-garden");
  report.measurements.primaryRun = scope;
  let draft = await createDraft(scope, "primary-create-draft");
  report.measurements.initialDraft = draft;
  await readDraft(scope, draft, "primary-create-draft-reread");
  await versions(scope, draft, "initial-versions", []);
  const autosavedText = JSON.stringify({ draft: "", cautions: "  合成注意\n2行目  ", revision_candidates: "\n 修正候補🌱 \n" });
  draft = await save(scope, draft, autosavedText, false, "three-field-autosave");
  const autosaveVersions = await versions(scope, draft, "versions-after-autosave", []);
  report.measurements.autosave = { draft, exactText: rawMeasurement(autosavedText), versions: autosaveVersions };

  const savedTexts = new Map();
  report.measurements.explicitSaves = [];
  for (let version = 1; version <= 21; version += 1) {
    const text = JSON.stringify({
      draft: version === 2 ? "" : `  合成文案 ${version}\n第2行  `,
      cautions: `  合成注意 ${version}\n  `,
      revision_candidates: `\n 修正候補 ${version} 🌱 \n`,
    });
    savedTexts.set(version, text);
    draft = await save(scope, draft, text, true, `explicit-save-${version}`);
    report.measurements.explicitSaves.push({ version, draftId: draft.id, revision: draft.revision, text });
  }
  const retained = await versions(scope, draft, "retained-latest-20");
  assert.deepEqual(retained.map((item) => item.version), Array.from({ length: 20 }, (_, index) => 21 - index));
  for (const item of retained) assert.equal(item.text, savedTexts.get(item.version));
  report.measurements.retainedVersions = retained;
  draft = await restore(scope, draft, 2, savedTexts.get(2), "restore-oldest-retained");
  report.measurements.restoration = { version: 2, draft, versions: await versions(scope, draft, "versions-after-restore", retained) };

  const shared = await share(scope, draft, "snapshot-current-autosaved-draft");
  await readDraft(scope, draft, "draft-after-share");
  report.measurements.snapshot = { value: shared, exactContent: rawMeasurement(shared.content), versionsAfterShare: await versions(scope, draft, "versions-after-share", retained) };
  await unchangedSnapshot(scope, shared, "snapshot-initial-reread");
  const postShareText = JSON.stringify({ draft: "  共有後の合成編集\n  ", cautions: "", revision_candidates: "\n 共有時とは別の修正候補🌱  " });
  draft = await save(scope, draft, postShareText, false, "post-share-autosave");
  report.measurements.postShareAutosave = { draft, versions: await versions(scope, draft, "versions-after-post-share-autosave", retained), unchangedSnapshot: await unchangedSnapshot(scope, shared, "snapshot-after-edit") };
  draft = await restore(scope, draft, 21, savedTexts.get(21), "post-share-restore");
  report.measurements.postShareRestore = { version: 21, draft, versions: await versions(scope, draft, "versions-after-post-share-restore", retained), unchangedSnapshot: await unchangedSnapshot(scope, shared, "snapshot-after-restore") };

  const base = `/api/v1/drafts/${draft.id}`;
  const staleRevision = draft.revision - 1;
  report.measurements.revisionConflicts = [];
  for (const [operation, pathname, method, body] of [
    ["save", base, "PUT", { expected_revision: staleRevision, text: autosavedText, create_version: true }],
    ["restore", `${base}/versions/2/restore`, "POST", { expected_revision: staleRevision }],
    ["share", `/api/v1/artifacts/${scope.artifactId}/shares`, "POST", { draft_id: draft.id, draft_revision: staleRevision, visibility: "organization" }],
  ]) {
    const result = await reject(`stale-revision-${operation}`, pathname, { method, body }, 409, "REVISION_CONFLICT");
    report.measurements.revisionConflicts.push({ operation, expectedRevision: staleRevision, currentRevision: draft.revision, ...result });
  }
  report.measurements.afterConflicts = { draft: await readDraft(scope, draft, "draft-after-conflicts"), versions: await versions(scope, draft, "versions-after-conflicts", retained), unchangedSnapshot: await unchangedSnapshot(scope, shared, "snapshot-after-conflicts") };

  report.measurements.access = {};
  report.measurements.access.wrongSelectedGarden = await accessMatrix(scope, draft, shared, owner, "preview-garden", 404, "wrong-selected-garden");
  report.measurements.access.nonMember = await accessMatrix(scope, draft, shared, member, "empty-garden", 404, "not-member-of-selected-garden");
  report.measurements.access.noSession = await accessMatrix(scope, draft, shared, null, "empty-garden", 401, "session-absent");
  const nonMemberRun = await http("nonmember-run-acceptance", "/api/v1/organizations/empty-garden/ai-runs", { method: "POST", actor: member, body: { feature_id: "youroku", input, file_ids: [] } });
  expect(nonMemberRun, 403);
  report.measurements.access.nonMemberRunAcceptance = { exchangeId: nonMemberRun.exchangeId, status: nonMemberRun.status, body: nonMemberRun.body };

  const identityScope = await generate("preview-garden", "same-garden-identity-fixture");
  let identityDraft = await createDraft(identityScope, "same-garden-identity-draft");
  identityDraft = await save(identityScope, identityDraft, identityDraft.text, true, "same-garden-identity-version");
  const identityVersions = await versions(identityScope, identityDraft, "same-garden-identity-versions");
  assert.deepEqual(identityVersions.map((item) => item.version), [1]);
  const identitySnapshot = await share(identityScope, identityDraft, "same-garden-administrators-snapshot", "administrators");
  report.measurements.identityFixture = { scope: identityScope, draft: identityDraft, versions: identityVersions, snapshot: identitySnapshot };
  const otherRun = await http("same-garden-other-identity-run", `/api/v1/ai-runs/${identityScope.runId}`, { actor: member, organizationId: "preview-garden" });
  expect(otherRun, 403);
  report.measurements.access.otherIdentityRun = { exchangeId: otherRun.exchangeId, status: otherRun.status, body: otherRun.body };
  report.measurements.access.otherIdentitySameGarden = await accessMatrix(identityScope, identityDraft, identitySnapshot, member, "preview-garden", 404, "same-garden-other-identity", 1);
  report.measurements.identityFixture.afterRejections = { draft: await readDraft(identityScope, identityDraft, "identity-draft-after-rejections"), versions: await versions(identityScope, identityDraft, "identity-versions-after-rejections", identityVersions), snapshot: await unchangedSnapshot(identityScope, identitySnapshot, "identity-snapshot-after-rejections") };

  report.measurements.afterAccessRejections = { draft: await readDraft(scope, draft, "draft-after-access-rejections"), versions: await versions(scope, draft, "versions-after-access-rejections", retained), snapshot: await unchangedSnapshot(scope, shared, "snapshot-after-access-rejections") };
  report.measurements.originalBeforeRevoke = await readRun(scope.runId, scope.organizationId, "primary-original-after-all-edits");
  assert.equal(report.measurements.originalBeforeRevoke.result.reference, scope.artifactId);
  assert.equal(report.measurements.originalBeforeRevoke.result.content, scope.original.text);
  report.measurements.revoke = await revoke(scope, shared, "primary-revoke");
  report.measurements.identityFixture.revoke = await revoke(identityScope, identitySnapshot, "identity-fixture-revoke");
  report.measurements.finalDraft = await readDraft(scope, draft, "final-draft");
  report.measurements.finalVersions = await versions(scope, draft, "final-versions", retained);
  report.measurements.finalRun = await readRun(scope.runId, scope.organizationId, "final-original");
  assert.equal(report.measurements.finalRun.status, "succeeded");
  assert.equal(report.measurements.finalRun.settlement_status, "settled");
  assert.equal(report.measurements.finalRun.result.reference, scope.artifactId);
  assert.equal(report.measurements.finalRun.result.content, scope.original.text);
  const identityFinalRun = await readRun(identityScope.runId, identityScope.organizationId, "identity-final-original");
  assert.equal(identityFinalRun.result.reference, identityScope.artifactId);
  assert.equal(identityFinalRun.result.content, identityScope.original.text);
  report.measurements.identityFixture.finalRun = identityFinalRun;
  report.measurements.originalImmutability = {
    comparisonSurface: "認可されたRun GETのresult.content文字列とresult.reference。DB直接照合なし。",
    before: scope.original,
    after: rawMeasurement(report.measurements.finalRun.result.content),
    exactStringEqual: report.measurements.finalRun.result.content === scope.original.text,
  };
  report.outcome = "passed";
}

try {
  await main();
} catch (error) {
  report.outcome = "failed";
  report.error = { name: error.name, message: error.message, stack: error.stack };
  process.exitCode = 1;
} finally {
  report.finishedAt = new Date().toISOString();
  console.log(JSON.stringify(report));
}
