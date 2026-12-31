import assert from "node:assert/strict";
import test from "node:test";

import { SUPPORT_GRANT_MAX_MS, SUPPORT_GRANTS_ACTIVE_MAX_ITEMS } from "@minori/contracts";

import { liveRunResult } from "../dist/domain/retention/visibility.js";
import { gardenMemberStatements } from "./helpers/garden-member.mjs";
import { DAY_MS, iso } from "./helpers/conversation-bodies.mjs";
import { beforeBatch } from "./helpers/failing-bindings.mjs";
import { codeOf, createSupportAccessFixture, GARDEN, HOUR_MS, NOW, ORIGIN, REASON, runOf, TARGETS } from "./helpers/support-access-fixture.mjs";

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
    [{ operator_id: "" }, "400 INVALID_REQUEST"],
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
  assert.equal(await codeOf(await fixture.call("member-a", "POST", "/support-access-grants")), "400 INVALID_REQUEST", "読めない本文");
  assert.equal(await codeOf(await fixture.revoke("member-a", "長".repeat(300))), "404 SUPPORT_GRANT_NOT_FOUND");
  assert.equal(await codeOf(await fixture.call("member-a", "GET", `/organizations/${"長".repeat(300)}/support-access-grants`)), "400 INVALID_REQUEST");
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
  await fixture.database.batch(gardenMemberStatements(fixture.database, {
    organizationId: "garden-b", organizationName: "園-garden-b", userId: "owner-a", role: "owner", now: NOW,
  }));
  assert.equal(await codeOf(await fixture.request("owner-a", { ...target, organization_id: "garden-b" }, { headers })), "409 IDEMPOTENCY_PAYLOAD_CONFLICT", "別の園へは使い回せない");

  const sameInput = { ...target, expires_at: first.expires_at };
  fixture.state.now = NOW - 1;
  assert.equal((await fixture.request("owner-a", sameInput, { headers })).status, 201, "先に始まった要求が後から届いても、取り消されたとは答えない");
  fixture.state.now = NOW;

  await fixture.revoke("owner-a", first.grant_id);
  assert.equal(await codeOf(await fixture.request("owner-a", target, { headers })), "409 SUPPORT_GRANT_ENDED", "取り消した許可の再送を、許可できたと答えない");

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
  await fixture.database.prepare("UPDATE membership_states SET status = 'suspended' WHERE user_id = 'member-a'").run();
  await fixture.database.batch(gardenMemberStatements(fixture.database, { organizationId: "garden-b", organizationName: "園-garden-b", userId: "member-a", role: "owner", now: NOW }));
  await fixture.grant("member-a", { organization_id: "garden-b", resource_type: "shared_artifact", resource_ids: ["share-b"] });
  await fixture.database.prepare("UPDATE membership_states SET status = 'active' WHERE user_id = 'member-a'").run();
  assert.equal(await codeOf(await fixture.request("member-a")), "429 SUPPORT_GRANT_LIMIT_REACHED");
  await fixture.database.prepare("UPDATE support_access_grant_resources SET resource_id = 'run-gone' WHERE resource_id = 'run-member-a'").run();
  for (let index = 0; index < SUPPORT_GRANTS_ACTIVE_MAX_ITEMS - 1; index += 1) await fixture.grant("member-a");
  assert.equal(await codeOf(await fixture.request("member-a")), "429 SUPPORT_GRANT_LIMIT_REACHED", "見せる内容が消えた許可は数えない");
  fixture.state.now = NOW + DAY_MS;
  await fixture.grant("member-a");
});

test("許可の一覧は、いま担当者に見えるかどうかを分けて返し、自分の許可を先に並べる", async (t) => {
  const fixture = await createSupportAccessFixture(t);
  const own = await fixture.grant("admin-a", TARGETS.shared_artifact);
  fixture.state.now = NOW + HOUR_MS;
  const other = await fixture.grant("owner-a", { resource_type: "shared_artifact", resource_ids: ["share-a2"] });
  const listed = async () => (await fixture.memberGrants("admin-a")).map((grant) => [grant.id, grant.in_effect]);
  assert.deepEqual(await listed(), [[own.grant_id, true], [other.grant_id, true]]);
  await fixture.database.prepare("UPDATE shared_artifacts SET status = 'revoked', revoked_at = '2026-12-31T03:00:00.000Z', delete_after = '2027-01-30T03:00:00.000Z' WHERE id = 'share-a'").run();
  assert.deepEqual(await listed(), [[own.grant_id, false], [other.grant_id, true]]);
  await fixture.setAccountStatus("operator-a", "deleted");
  assert.deepEqual(await listed(), [[own.grant_id, false], [other.grant_id, false]]);
  assert.equal(await codeOf(await fixture.request("member-a")), "404 SUPPORT_OPERATOR_NOT_FOUND");
  await fixture.setAccountStatus("operator-a", "active");
  assert.deepEqual(await listed(), [[own.grant_id, false], [other.grant_id, true]]);
  await fixture.database.prepare("DELETE FROM platform_operators WHERE user_id = 'operator-a'").run();
  assert.deepEqual(await listed(), [[own.grant_id, false], [other.grant_id, false]]);
});

test("同意の撤回で終わる許可も、取消と同じ監査を1行だけ残し、規約の同意を撤回すると出した許可がすべて終わる", async (t) => {
  const fixture = await createSupportAccessFixture(t);
  const insertConsent = (id, purpose, scope) => fixture.database.prepare(
    "INSERT INTO consent_records (id, user_id, purpose, resource_scope, consent_version, recorded_at_ms) VALUES (?, 'admin-a', ?, ?, 'v1', ?)",
  ).bind(id, purpose, scope, NOW).run();
  await insertConsent("terms-admin-a", "terms_privacy", "terms");
  await insertConsent("external-admin-a", "external_ai", "all");
  const withdraw = async (userId, consentId) => (await fixture.call(userId, "POST", `/consents/${consentId}/withdraw`)).status;
  const revoked = async () => (await fixture.rows("SELECT target_id FROM audit_logs WHERE action = 'support_access_grant.revoked' ORDER BY rowid")).map((row) => row.target_id);
  const grants = [await fixture.grant("admin-a", TARGETS.shared_artifact), await fixture.grant("admin-a", TARGETS.organization_settings), await fixture.grant("admin-a", { resource_ids: [runOf("admin-a")] })];
  const others = await fixture.grant("owner-a", TARGETS.shared_artifact);

  assert.equal(await withdraw("admin-a", grants[0].consent_id), 200);
  assert.equal(await withdraw("admin-a", grants[0].consent_id), 200);
  assert.deepEqual(await revoked(), [grants[0].grant_id]);
  assert.equal(await withdraw("admin-a", "external-admin-a"), 200);
  assert.equal(await withdraw("owner-a", "terms-admin-a"), 404, "ほかの人の同意は撤回できない");
  assert.equal((await fixture.operatorGrants()).length, 3, "ほかの同意の撤回では終わらない");

  fixture.state.now = NOW + HOUR_MS;
  assert.equal(await withdraw("admin-a", "terms-admin-a"), 200);
  assert.deepEqual((await fixture.operatorGrants()).map((grant) => grant.id), [others.grant_id]);
  assert.deepEqual((await revoked()).sort(), grants.map((grant) => grant.grant_id).sort());

  fixture.state.now = NOW + 2 * HOUR_MS;
  const later = await fixture.grant("admin-a", TARGETS.shared_artifact);
  assert.equal(await withdraw("admin-a", "terms-admin-a"), 200);
  assert.ok((await fixture.operatorGrants()).some((grant) => grant.id === later.grant_id), "前に撤回した規約の撤回をくり返しても、新しい許可は終わらない");
});

test("規約の同意を撤回しても、期限が過ぎていた許可には取消の監査を足さない", async (t) => {
  const fixture = await createSupportAccessFixture(t);
  await fixture.grant("member-a", { expires_at: iso(NOW + HOUR_MS) });
  const open = await fixture.grant("member-a");
  fixture.state.now = NOW + HOUR_MS;
  assert.equal((await fixture.call("member-a", "POST", "/consents/current-terms-member-a/withdraw")).status, 200);
  assert.deepEqual(await fixture.rows("SELECT target_id FROM audit_logs WHERE action = 'support_access_grant.revoked'"), [{ target_id: open.grant_id }]);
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

test("許可を出す直前に規約かプライバシーポリシーの同意を撤回すると、許可を残さない", async (t) => {
  const fixture = await createSupportAccessFixture(t);
  for (const kind of ["terms", "privacy"]) {
    const consentId = `current-${kind}-member-a`;
    const withdrawal = beforeBatch(fixture.database, 1, async () => {
      fixture.state.database = fixture.database;
      assert.equal((await fixture.call("member-a", "POST", `/consents/${consentId}/withdraw`)).status, 200);
    });
    fixture.state.database = withdrawal.database;
    assert.equal(await codeOf(await fixture.request("member-a")), "409 AUTHORIZATION_CHANGED", kind);
    await fixture.database.prepare(`INSERT INTO consent_records (id, user_id, purpose, resource_scope, consent_version, recorded_at_ms)
      SELECT 'again-' || id, user_id, purpose, resource_scope, consent_version, ? FROM consent_records WHERE id = ?`).bind(NOW, consentId).run();
  }
  assert.deepEqual(await fixture.operatorGrants(), []);
  await fixture.grant("member-a");
});

test("取消の直前にログアウトするか退園すると、ほかの管理者の許可を取り消さない", async (t) => {
  const fixture = await createSupportAccessFixture(t);
  const grant = await fixture.grant("owner-a", TARGETS.shared_artifact);
  for (const loss of ["UPDATE membership_states SET status = 'suspended' WHERE user_id = 'admin-a'", "DELETE FROM session WHERE user_id = 'admin-a'"]) {
    fixture.state.database = beforeBatch(fixture.database, 1, () => fixture.database.prepare(loss).run()).database;
    assert.equal(await codeOf(await fixture.revoke("admin-a", grant.grant_id)), "404 SUPPORT_GRANT_NOT_FOUND", loss);
    await fixture.database.prepare("UPDATE membership_states SET status = 'active' WHERE user_id = 'admin-a'").run();
  }
  assert.deepEqual((await fixture.operatorGrants()).map((listed) => listed.id), [grant.grant_id]);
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
  const path = `${ORIGIN}/organizations/${GARDEN}/support-access-grants`;
  assert.equal((await fixture.sendAs("owner-a", new Request(path))).status, 200, "Origin のない読み取りは断らない");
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

test("保存された許可が読めない形なら、一覧から黙って外さず 503 を返す", async (t) => {
  const fixture = await createSupportAccessFixture(t);
  const grant = await fixture.grant("member-a");
  await fixture.database.prepare("UPDATE support_access_grants SET reason = ? WHERE id = ?").bind("相談\tの内容", grant.grant_id).run();
  t.mock.method(console, "error", () => {});
  assert.equal(await codeOf(await fixture.call("member-a", "GET", `/organizations/${GARDEN}/support-access-grants`)), "503 SUPPORT_GRANT_UNAVAILABLE");
});

test("結果の有無の条件は、時計を2回束縛する書き方を受け付けない", () => {
  for (const clock of ["?1", "support_clock.at"]) assert.match(liveRunResult("run", clock), /ai_run_results/u);
  for (const clock of ["?", "?0", "'2026-12-31'", "support_clock.now"]) assert.throws(() => liveRunResult("run", clock), /retention clock/u);
});
