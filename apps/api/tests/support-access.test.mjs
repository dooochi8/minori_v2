import assert from "node:assert/strict";
import test from "node:test";

import { SUPPORT_GRANT_MAX_MS, SUPPORT_GRANTS_ACTIVE_MAX_ITEMS } from "@minori/contracts";

import { DAY_MS, iso } from "./helpers/conversation-bodies.mjs";
import { beforeBatch } from "./helpers/failing-bindings.mjs";
import { codeOf, createSupportAccessFixture, GARDEN, HOUR_MS, NOW, REASON, runOf, TARGETS } from "./helpers/support-access-fixture.mjs";

test("AI結果は本人だけ、共有物と園の設定は園の管理者だけが許可できる", async (t) => {
  const fixture = await createSupportAccessFixture(t);
  const ownRun = (userId) => ({ resource_type: "ai_run", resource_ids: [runOf(userId)] });
  const cases = [
    ["owner-a", ownRun("owner-a"), "201"],
    ["admin-a", ownRun("admin-a"), "201"],
    ["member-a", ownRun("member-a"), "201"],
    ["owner-a", ownRun("member-a"), "404 SUPPORT_RESOURCE_NOT_FOUND"],
    ["admin-a", ownRun("member-a"), "404 SUPPORT_RESOURCE_NOT_FOUND"],
    ["member-a2", ownRun("member-a"), "404 SUPPORT_RESOURCE_NOT_FOUND"],
    ["owner-a", TARGETS.shared_artifact, "201"],
    ["admin-a", TARGETS.shared_artifact, "201"],
    ["member-a", TARGETS.shared_artifact, "403 SUPPORT_GRANT_FORBIDDEN"],
    ["owner-a", TARGETS.organization_settings, "201"],
    ["admin-a", TARGETS.organization_settings, "201"],
    ["member-a", TARGETS.organization_settings, "403 SUPPORT_GRANT_FORBIDDEN"],
    ["owner-b", TARGETS.shared_artifact, "404 ORGANIZATION_NOT_FOUND"],
    ["owner-b", TARGETS.organization_settings, "404 ORGANIZATION_NOT_FOUND"],
    ["owner-b", ownRun("owner-b"), "404 ORGANIZATION_NOT_FOUND"],
    ["operator-a", TARGETS.organization_settings, "404 ORGANIZATION_NOT_FOUND"],
    ["owner-a", { resource_type: "shared_artifact", resource_ids: ["share-a", "share-b"] }, "404 SUPPORT_RESOURCE_NOT_FOUND"],
    ["owner-a", { resource_type: "organization_settings", resource_ids: ["garden-b"] }, "404 SUPPORT_RESOURCE_NOT_FOUND"],
    [null, TARGETS.organization_settings, "401 VERIFIED_SESSION_REQUIRED"],
  ];
  const seen = [];
  for (const [userId, target] of cases) {
    const response = await fixture.request(userId, target);
    seen.push(response.status === 201 ? "201" : await codeOf(response));
  }
  assert.deepEqual(seen, cases.map(([, , expected]) => expected));
  const [stored] = await fixture.rows("SELECT (SELECT COUNT(*) FROM support_access_grants) AS grants, (SELECT COUNT(*) FROM consent_records WHERE purpose = 'support_view') AS consents");
  const accepted = cases.filter(([, , expected]) => expected === "201").length;
  assert.deepEqual(stored, { grants: accepted, consents: accepted });
});

test("許可は、目的・対象・担当者・期間・同意を1組で残し、園の監査に相談の内容を入れない", async (t) => {
  const fixture = await createSupportAccessFixture(t);
  const created = await fixture.grant("owner-a", { resource_type: "shared_artifact", resource_ids: ["share-a2", "share-a"] });
  assert.equal(created.expires_at, iso(NOW + DAY_MS));
  assert.deepEqual(await fixture.rows("SELECT organization_id, grantor_user_id, grantor_member_id, operator_user_id, consent_id, resource_type, reason, granted_at_ms, expires_at_ms FROM support_access_grants"), [{
    organization_id: GARDEN, grantor_user_id: "owner-a", grantor_member_id: "garden-a-owner-a", operator_user_id: "operator-a",
    consent_id: created.consent_id, resource_type: "shared_artifact", reason: REASON, granted_at_ms: NOW, expires_at_ms: NOW + DAY_MS,
  }]);
  assert.deepEqual(await fixture.rows("SELECT id, user_id, resource_scope, withdrawn_at_ms FROM consent_records WHERE purpose = 'support_view'"), [
    { id: created.consent_id, user_id: "owner-a", resource_scope: created.grant_id, withdrawn_at_ms: null },
  ]);
  const audits = await fixture.rows("SELECT organization_id, actor_user_id, action, target_id, result FROM audit_logs");
  assert.deepEqual(audits, [{
    organization_id: GARDEN, actor_user_id: "owner-a", action: "support_access_grant.created", target_id: created.grant_id,
    result: JSON.stringify({ status: "success", resource_type: "shared_artifact", resource_count: 2 }),
  }]);
  assert.deepEqual(await fixture.operatorGrants(), [{
    id: created.grant_id, organization_id: GARDEN, organization_name: "園-garden-a", grantor_email: "owner-a@example.test",
    resource_type: "shared_artifact", resource_ids: ["share-a", "share-a2"], reason: REASON, granted_at: iso(NOW), expires_at: iso(NOW + DAY_MS),
  }]);
});

test("入力の誤りは、どれも許可を残さずに断る", async (t) => {
  const fixture = await createSupportAccessFixture(t);
  const cases = [
    [{ resource_type: "conversation" }, "400 INVALID_REQUEST"],
    [{ resource_ids: [] }, "400 INVALID_REQUEST"],
    [{ resource_ids: [runOf("member-a"), runOf("member-a")] }, "400 INVALID_REQUEST"],
    [{ resource_ids: Array.from({ length: 21 }, (_, index) => `run-${index}`) }, "400 INVALID_REQUEST"],
    [{ note: "余分" }, "400 INVALID_REQUEST"],
    [{ reason: "  " }, "400 INVALID_SUPPORT_GRANT_REASON"],
    [{ reason: "あ".repeat(501) }, "400 INVALID_SUPPORT_GRANT_REASON"],
    [{ expires_at: iso(NOW) }, "400 INVALID_SUPPORT_GRANT_EXPIRY"],
    [{ expires_at: iso(NOW + SUPPORT_GRANT_MAX_MS + 1) }, "400 INVALID_SUPPORT_GRANT_EXPIRY"],
    [{ expires_at: "2027-01-01" }, "400 INVALID_SUPPORT_GRANT_EXPIRY"],
    [{ consent_version: "2020-01-01" }, "409 CONSENT_VERSION_OUTDATED"],
    [{ operator_id: "member-a2" }, "404 SUPPORT_OPERATOR_NOT_FOUND"],
    [{ operator_id: "nobody" }, "404 SUPPORT_OPERATOR_NOT_FOUND"],
    [{ resource_ids: ["run-unknown"] }, "404 SUPPORT_RESOURCE_NOT_FOUND"],
  ];
  const seen = [];
  for (const [overrides] of cases) seen.push(await codeOf(await fixture.request("member-a", overrides)));
  assert.deepEqual(seen, cases.map(([, expected]) => expected));
  assert.equal(await codeOf(await fixture.request("member-a", {}, { headers: { origin: "https://evil.example" } })), "403 UNTRUSTED_ORIGIN");
  assert.equal(await codeOf(await fixture.request("member-a", {}, { headers: { "idempotency-key": "short" } })), "400 INVALID_REQUEST");
  assert.equal(await codeOf(await fixture.call("member-a", "POST", "/support-access-grants?x=1", { body: fixture.requestBody() })), "400 INVALID_REQUEST");
  assert.deepEqual(await fixture.rows("SELECT id FROM support_access_grants"), []);
  assert.equal((await fixture.request("member-a", { expires_at: iso(NOW + SUPPORT_GRANT_MAX_MS), reason: "あ".repeat(500) })).status, 201);
});

test("同じ操作キーの再送は同じ許可を返し、内容が違えば断る", async (t) => {
  const fixture = await createSupportAccessFixture(t);
  const headers = { "idempotency-key": "support-replay-0001" };
  const target = { resource_type: "shared_artifact", resource_ids: ["share-a", "share-a2"] };
  const first = await (await fixture.request("owner-a", target, { headers })).json();
  const replayed = await fixture.request("owner-a", { ...target, resource_ids: ["share-a2", "share-a"] }, { headers });
  assert.equal(replayed.status, 201);
  assert.deepEqual(await replayed.json(), first);
  for (const changed of [
    { resource_ids: ["share-a"] }, { operator_id: "operator-b" }, { reason: "別の相談" }, { expires_at: iso(NOW + HOUR_MS) },
    TARGETS.organization_settings,
  ]) {
    assert.equal(await codeOf(await fixture.request("owner-a", { ...target, ...changed }, { headers })), "409 IDEMPOTENCY_PAYLOAD_CONFLICT");
  }
  assert.equal((await fixture.request("admin-a", target, { headers })).status, 201, "ほかの人の同じキーは別の許可");

  const racing = { "idempotency-key": "support-race-000001" };
  const results = await Promise.all([1, 2, 3].map(async () => (await fixture.request("member-a", {}, { headers: racing })).json()));
  assert.equal(new Set(results.map((result) => result.grant_id)).size, 1);
  assert.equal((await fixture.rows("SELECT id FROM support_access_grants WHERE grantor_user_id = 'member-a'")).length, 1);
});

test("有効な許可は1人20件までで、取り消すか期限が過ぎると空く", async (t) => {
  const fixture = await createSupportAccessFixture(t);
  const grants = [];
  for (let index = 0; index < SUPPORT_GRANTS_ACTIVE_MAX_ITEMS; index += 1) grants.push(await fixture.grant("member-a"));
  assert.equal(await codeOf(await fixture.request("member-a")), "429 SUPPORT_GRANT_LIMIT_REACHED");
  assert.equal((await fixture.request("member-a2", { resource_ids: [runOf("member-a2")] })).status, 201);
  await fixture.revoke("member-a", grants[0].grant_id);
  await fixture.grant("member-a");
  assert.equal(await codeOf(await fixture.request("member-a")), "429 SUPPORT_GRANT_LIMIT_REACHED");
  fixture.state.now = NOW + DAY_MS;
  await fixture.grant("member-a");
});

test("許可を出す直前に権限や担当者を失うと、許可を残さない", async (t) => {
  const fixture = await createSupportAccessFixture(t);
  const cases = {
    "409 AUTHORIZATION_CHANGED": "UPDATE member SET role = 'member' WHERE user_id = 'owner-a'",
    "404 SUPPORT_OPERATOR_NOT_FOUND": "DELETE FROM platform_operators WHERE user_id = 'operator-a'",
    "404 SUPPORT_RESOURCE_NOT_FOUND": "UPDATE shared_artifacts SET retention_expires_at = '2026-12-31T03:00:00.000Z' WHERE id = 'share-a'",
  };
  for (const [expected, query] of Object.entries(cases)) {
    fixture.state.database = beforeBatch(fixture.database, 1, () => fixture.database.prepare(query).run()).database;
    assert.equal(await codeOf(await fixture.request("owner-a", TARGETS.shared_artifact)), expected);
    await fixture.database.prepare("UPDATE member SET role = 'owner' WHERE user_id = 'owner-a'").run();
  }
  assert.deepEqual(await fixture.rows("SELECT id FROM support_access_grants"), []);
  assert.deepEqual(await fixture.rows("SELECT id FROM consent_records WHERE purpose = 'support_view'"), []);
});

test("取消できるのは本人と、共有物・園の設定では園の管理者だけ", async (t) => {
  const fixture = await createSupportAccessFixture(t);
  const outcome = async (userId, grantId) => {
    const response = await fixture.revoke(userId, grantId);
    return response.status === 200 ? (await response.json()).revoked : codeOf(response);
  };
  const missing = "404 SUPPORT_GRANT_NOT_FOUND";
  const run = await fixture.grant("member-a");
  for (const other of ["owner-a", "admin-a", "member-a2", "owner-b", "operator-a"]) assert.equal(await outcome(other, run.grant_id), missing, other);
  assert.deepEqual((await fixture.memberGrants("owner-a")).map((grant) => grant.id), [], "他人のAI結果の許可は管理者にも見せない");
  assert.deepEqual((await fixture.memberGrants("member-a")).map((grant) => [grant.id, grant.granted_by_viewer]), [[run.grant_id, true]]);
  assert.equal(await outcome("member-a", run.grant_id), true);
  assert.equal(await outcome("member-a", run.grant_id), true, "2回目の取消も取り消し済みと答える");

  const share = await fixture.grant("owner-a", TARGETS.shared_artifact);
  for (const other of ["member-a", "owner-b", "operator-a"]) assert.equal(await outcome(other, share.grant_id), missing, other);
  assert.deepEqual((await fixture.memberGrants("admin-a")).map((grant) => [grant.id, grant.granted_by_viewer]), [[share.grant_id, false]]);
  assert.deepEqual(await fixture.memberGrants("member-a"), []);
  assert.equal(await outcome("admin-a", share.grant_id), true);
  assert.deepEqual(await fixture.memberGrants("admin-a"), []);

  const settings = await fixture.grant("admin-a", TARGETS.organization_settings);
  await fixture.database.prepare("UPDATE member SET role = 'member' WHERE user_id = 'admin-a'").run();
  assert.deepEqual((await fixture.memberGrants("owner-a")).map((grant) => grant.id), [settings.grant_id], "出した人が降格しても、残った管理者が取り消せる");
  assert.equal(await outcome("admin-a", settings.grant_id), true, "降格した本人も自分の許可を取り消せる");

  const expired = await fixture.grant("member-a");
  fixture.state.now = NOW + DAY_MS;
  assert.equal(await outcome("member-a", expired.grant_id), false, "期限が過ぎた許可には取り消すものがない");
  assert.equal(await outcome("member-a", "unknown-grant"), missing);
  assert.equal(await outcome(null, run.grant_id), "401 VERIFIED_SESSION_REQUIRED");

  const revoked = await fixture.rows("SELECT actor_user_id, target_id FROM audit_logs WHERE action = 'support_access_grant.revoked' ORDER BY rowid");
  assert.deepEqual(revoked, [
    { actor_user_id: "member-a", target_id: run.grant_id }, { actor_user_id: "admin-a", target_id: share.grant_id },
    { actor_user_id: "admin-a", target_id: settings.grant_id },
  ], "取り消したときだけ1行残る");
});

test("許可の一覧は、園の外の人とログインしていない人には出さない", async (t) => {
  const fixture = await createSupportAccessFixture(t);
  await fixture.grant("owner-a", TARGETS.organization_settings);
  const list = (userId, options) => fixture.call(userId, "GET", `/organizations/${GARDEN}/support-access-grants`, options);
  assert.equal(await codeOf(await list("owner-b")), "404 ORGANIZATION_NOT_FOUND");
  assert.equal(await codeOf(await list(null)), "401 VERIFIED_SESSION_REQUIRED");
  assert.equal(await codeOf(await list("owner-a", { headers: { origin: "https://evil.example" } })), "403 UNTRUSTED_ORIGIN");
  await fixture.database.prepare("DELETE FROM session WHERE user_id = 'owner-a'").run();
  assert.equal(await codeOf(await list("owner-a")), "401 VERIFIED_SESSION_REQUIRED");
});

test("保存先が使えないときは、許可を「なし」と言わず 503 を返す", async (t) => {
  const fixture = await createSupportAccessFixture(t);
  const grant = await fixture.grant("member-a");
  await fixture.database.prepare("ALTER TABLE support_access_grant_resources RENAME TO support_access_grant_resources_away").run();
  t.mock.method(console, "error", () => {});
  assert.equal(await codeOf(await fixture.open(grant.grant_id, runOf("member-a"))), "503 OPS_UNAVAILABLE");
  assert.equal(await codeOf(await fixture.call("operator-a", "GET", "/ops/support-access-grants")), "503 OPS_UNAVAILABLE");
  assert.equal(await codeOf(await fixture.call("member-a", "GET", `/organizations/${GARDEN}/support-access-grants`)), "503 SUPPORT_GRANT_UNAVAILABLE");
  assert.equal(await codeOf(await fixture.request("member-a")), "503 SUPPORT_GRANT_UNAVAILABLE");
});
