import assert from "node:assert/strict";
import test from "node:test";

import { SUPPORT_GRANT_LIST_MAX_ITEMS } from "@minori/contracts";

import { DAY_MS, iso } from "./helpers/conversation-bodies.mjs";
import { readFileAuthorizedElsewhere } from "../dist/domain/files/index.js";
import { beforeBatch, changeAfterFirstBatch } from "./helpers/failing-bindings.mjs";
import { sha256Hex } from "../../../scripts/sha256.mjs";
import { codeOf, createSupportAccessFixture, GARDEN, NOW, RUN_INPUT, runOf, TARGETS } from "./helpers/support-access-fixture.mjs";

const NOT_FOUND = "404 NOT_FOUND";

test("運営は、許可された対象の中身だけを開け、開くたびに本文なしの監査が残る", async (t) => {
  const fixture = await createSupportAccessFixture(t);
  await fixture.database.batch([
    fixture.database.prepare("INSERT INTO organization_retention_policies (organization_id, conversation_days, pending_days, pending_effective_at, pending_requested_at, pending_requested_by_user_id, version, updated_at) VALUES (?1, 365, 90, ?2, ?3, 'owner-a', 1, ?3)").bind(GARDEN, iso(NOW + 7 * DAY_MS), iso(NOW)),
    fixture.database.prepare("INSERT INTO organization_cost_lines (organization_id, warning_jpy, stop_jpy, version, updated_at_ms) VALUES (?, 1000, 2000, 1, ?)").bind(GARDEN, NOW),
  ]);
  const run = await fixture.grant("member-a");
  const share = await fixture.grant("admin-a", TARGETS.shared_artifact);
  const settings = await fixture.grant("owner-a", TARGETS.organization_settings);
  const opened = async (grant, resourceId) => {
    const response = await fixture.open(grant.grant_id, resourceId);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    return response.json();
  };
  assert.deepEqual(await opened(run, runOf("member-a")), {
    grant_id: run.grant_id, resource_id: runOf("member-a"), resource_type: "ai_run", feature_id: "mail", created_at: iso(NOW - DAY_MS),
    input: RUN_INPUT, result: { kind: "text", content: "結果の本文-run-member-a" },
  });
  assert.deepEqual(await opened(share, "share-a"), {
    grant_id: share.grant_id, resource_id: "share-a", resource_type: "shared_artifact", feature_id: "mail", created_at: iso(NOW - DAY_MS),
    content: "共有の本文-share-a",
  });
  assert.deepEqual(await opened(settings, GARDEN), {
    grant_id: settings.grant_id, resource_id: GARDEN, resource_type: "organization_settings", organization_name: "園-garden-a",
    retention_days: 365, pending_retention: { days: 90, effective_at: iso(NOW + 7 * DAY_MS) }, warning_jpy: 1000, stop_jpy: 2000,
    ai_keys: { anthropic: "unregistered", google: "unregistered" }, active_members: { owner: 1, admin: 1, member: 2 },
  });
  const audits = await fixture.rows("SELECT operator_user_id, action, target_type, target_id, support_grant_id, reason FROM operator_audit_logs ORDER BY rowid");
  assert.deepEqual(audits, [
    [run, "ai_run", runOf("member-a")], [share, "shared_artifact", "share-a"], [settings, "organization_settings", GARDEN],
  ].map(([grant, targetType, targetId]) => ({
    operator_user_id: "operator-a", action: "ops.support_access_grant.view", target_type: targetType, target_id: targetId,
    support_grant_id: grant.grant_id, reason: null,
  })));
  assert.doesNotMatch(JSON.stringify(await fixture.rows("SELECT * FROM operator_audit_logs, audit_logs")), /の本文-|相談の内容/u);
});

test("保存期間が過ぎた入力は、結果だけを見せる", async (t) => {
  const fixture = await createSupportAccessFixture(t);
  await fixture.database.prepare("UPDATE ai_run_inputs SET retention_expires_at = ? WHERE run_id = ?").bind(iso(NOW), runOf("member-a")).run();
  const run = await fixture.grant("member-a");
  const body = await (await fixture.open(run.grant_id, runOf("member-a"))).json();
  assert.equal(body.input, null);
  assert.equal(body.result.content, "結果の本文-run-member-a");
});

test("検索する機能の結果は、下書きだけを見せ、検索結果の一覧や壊れた中身は見せない", async (t) => {
  const fixture = await createSupportAccessFixture(t);
  const run = await fixture.grant("member-a");
  const contentOf = async (content) => {
    await fixture.database.batch([
      fixture.database.prepare("UPDATE ai_runs SET feature_id = 'ehon' WHERE id = ?").bind(runOf("member-a")),
      fixture.database.prepare("UPDATE ai_run_results SET content = ? WHERE run_id = ?").bind(content, runOf("member-a")),
    ]);
    return (await (await fixture.open(run.grant_id, runOf("member-a"))).json()).result?.content;
  };
  assert.equal(await contentOf(JSON.stringify({ output: "下書き", sources: [] })), "下書き");
  assert.equal(await contentOf('{"output":"下書き","sources":[{"url":"https://list.example/"}]}'), "");
});

test("範囲外の ID、ほかの担当者あての許可、運営者でない人には何も見せず、監査も残さない", async (t) => {
  const fixture = await createSupportAccessFixture(t);
  const run = await fixture.grant("member-a");
  const share = await fixture.grant("owner-a", TARGETS.shared_artifact);
  const attempts = [
    [run, runOf("member-a2"), "operator-a"],
    [run, runOf("owner-b"), "operator-a"],
    [run, "share-a", "operator-a"],
    [share, "share-a2", "operator-a"],
    [share, "share-b", "operator-a"],
    [share, runOf("member-a"), "operator-a"],
    [{ grant_id: "unknown" }, runOf("member-a"), "operator-a"],
    [run, runOf("member-a"), "operator-b"],
    [run, runOf("member-a"), "owner-a"],
    [run, runOf("member-a"), "member-a"],
    [run, runOf("member-a"), null],
  ];
  for (const [grant, resourceId, viewer] of attempts) {
    assert.equal(await codeOf(await fixture.open(grant.grant_id, resourceId, viewer)), NOT_FOUND, `${resourceId} ${viewer}`);
    assert.equal(await codeOf(await fixture.call(viewer, "GET", `/ops/support-access-grants/${grant.grant_id}/resources/${resourceId}/image`)), NOT_FOUND);
  }
  assert.deepEqual(await fixture.rows("SELECT id FROM operator_audit_logs"), []);
  assert.deepEqual(await fixture.operatorGrants("operator-b"), []);
  assert.equal(await codeOf(await fixture.call("owner-a", "GET", "/ops/support-access-grants")), NOT_FOUND);
});

const LOSSES = {
  開始の前: { types: ["ai_run", "shared_artifact", "organization_settings"], apply: (fixture) => { fixture.state.now = NOW - 1; }, undo: (fixture) => { fixture.state.now = NOW; } },
  期限切れ: { types: ["ai_run", "shared_artifact", "organization_settings"], apply: (fixture) => { fixture.state.now = NOW + DAY_MS; }, undo: (fixture) => { fixture.state.now = NOW; } },
  許可の取消: { types: ["ai_run", "shared_artifact", "organization_settings"], apply: (fixture, grant, grantor) => fixture.revoke(grantor, grant.grant_id) },
  同意の撤回: { types: ["ai_run", "shared_artifact", "organization_settings"], apply: (fixture, grant, grantor) => fixture.call(grantor, "POST", `/consents/${grant.consent_id}/withdraw`) },
  退園: {
    types: ["ai_run", "shared_artifact", "organization_settings"],
    sql: ["DELETE FROM member WHERE user_id = ?1"],
    undoSql: [
      "INSERT INTO member (id, organization_id, user_id, role, created_at) SELECT 'garden-a-' || ?1, 'garden-a', ?1, CASE ?1 WHEN 'owner-a' THEN 'owner' ELSE 'member' END, 1",
      "INSERT OR IGNORE INTO membership_states (member_id, organization_id, user_id, status, version, created_at_ms, updated_at_ms) VALUES ('garden-a-' || ?1, 'garden-a', ?1, 'active', 1, 1, 1)",
    ],
  },
  在籍の停止: {
    types: ["ai_run", "shared_artifact", "organization_settings"],
    sql: ["UPDATE membership_states SET status = 'suspended' WHERE user_id = ?1"], undoSql: ["UPDATE membership_states SET status = 'active' WHERE user_id = ?1"],
  },
  管理者からの降格: {
    types: ["shared_artifact", "organization_settings"],
    sql: ["UPDATE member SET role = 'member' WHERE user_id = ?1"], undoSql: ["UPDATE member SET role = 'owner' WHERE user_id = ?1"],
  },
  アカウントの削除依頼: {
    types: ["ai_run", "shared_artifact", "organization_settings"],
    sql: ["UPDATE user_account_states SET status = 'deleted' WHERE user_id = ?1"], undoSql: ["UPDATE user_account_states SET status = 'active' WHERE user_id = ?1"],
  },
  園の停止: {
    types: ["ai_run", "shared_artifact", "organization_settings"],
    sql: ["UPDATE organization_states SET status = 'suspended' WHERE organization_id = 'garden-a' AND ?1 IS NOT NULL"],
    undoSql: ["UPDATE organization_states SET status = 'active' WHERE organization_id = 'garden-a' AND ?1 IS NOT NULL"],
  },
  運営者の解除: {
    types: ["ai_run", "shared_artifact", "organization_settings"],
    sql: ["DELETE FROM platform_operators WHERE user_id = 'operator-a' AND ?1 IS NOT NULL"],
    undoSql: ["INSERT INTO platform_operators (user_id, created_at_ms) SELECT 'operator-a', 1 WHERE ?1 IS NOT NULL"],
    listed: false,
  },
  運営者のログアウト: {
    types: ["ai_run"],
    sql: ["DELETE FROM session WHERE user_id = 'operator-a' AND ?1 IS NOT NULL"],
    undoSql: ["INSERT INTO session (id,expires_at,token,created_at,updated_at,user_id) SELECT 'session-operator-a', 9999999999999, 'token-operator-a', 1798686000000, 1798686000000, 'operator-a' WHERE ?1 IS NOT NULL"],
    listed: false,
  },
  AI結果の行の削除: {
    types: ["ai_run"], listed: true,
    sql: ["CREATE TABLE kept_results AS SELECT * FROM ai_run_results WHERE user_id = ?1", "DELETE FROM ai_run_results WHERE user_id = ?1"],
    undoSql: ["INSERT INTO ai_run_results SELECT * FROM kept_results WHERE user_id = ?1"],
  },
  AI結果の保存期間切れ: {
    types: ["ai_run"], listed: true,
    sql: ["UPDATE ai_run_results SET retention_expires_at = '2026-12-31T03:00:00.000Z' WHERE user_id = ?1"],
    undoSql: ["UPDATE ai_run_results SET retention_expires_at = '2027-01-30T03:00:00.000Z' WHERE user_id = ?1"],
  },
  共有の解除: {
    types: ["shared_artifact"], listed: true,
    sql: ["UPDATE shared_artifacts SET status = 'revoked', revoked_at = '2026-12-31T03:00:00.000Z', delete_after = '2027-01-30T03:00:00.000Z' WHERE id = 'share-a' AND ?1 IS NOT NULL"],
    undoSql: ["UPDATE shared_artifacts SET status = 'active', revoked_at = NULL, delete_after = NULL WHERE id = 'share-a' AND ?1 IS NOT NULL"],
  },
  共有の保存期間切れ: {
    types: ["shared_artifact"], listed: true,
    sql: ["UPDATE shared_artifacts SET retention_expires_at = '2026-12-31T03:00:00.000Z' WHERE id = 'share-a' AND ?1 IS NOT NULL"],
    undoSql: ["UPDATE shared_artifacts SET retention_expires_at = '2027-01-30T03:00:00.000Z' WHERE id = 'share-a' AND ?1 IS NOT NULL"],
  },
  共有した人のアカウントの削除依頼: {
    types: ["shared_artifact"], listed: true,
    sql: ["UPDATE user_account_states SET status = 'deleted' WHERE user_id = 'member-a' AND ?1 IS NOT NULL"],
    undoSql: ["UPDATE user_account_states SET status = 'active' WHERE user_id = 'member-a' AND ?1 IS NOT NULL"],
  },
};

function lossActions({ apply, undo, sql: queries, undoSql }) {
  const run = (statements) => (fixture, _grant, grantor) =>
    fixture.database.batch(statements.map((query) => fixture.database.prepare(query).bind(grantor)));
  return { apply: apply ?? run(queries), undo: undo ?? (undoSql === undefined ? () => {} : run(undoSql)) };
}

test("許可が効かなくなった直後の閲覧は、どの理由でも断る", async (t) => {
  const fixture = await createSupportAccessFixture(t);
  for (const [name, loss] of Object.entries(LOSSES)) {
    const { apply, undo } = lossActions(loss);
    for (const type of loss.types) {
      await t.test(`${name}: ${type}`, async () => {
        const grantor = type === "ai_run" ? "member-a" : "owner-a";
        const [resourceId] = TARGETS[type].resource_ids;
        const grant = await fixture.grant(grantor, TARGETS[type]);
        assert.equal((await fixture.open(grant.grant_id, resourceId)).status, 200);
        const [before] = await fixture.rows("SELECT COUNT(*) AS count FROM operator_audit_logs");
        await apply(fixture, grant, grantor);
        const refused = await codeOf(await fixture.open(grant.grant_id, resourceId));
        const [after] = await fixture.rows("SELECT COUNT(*) AS count FROM operator_audit_logs");
        const listed = loss.listed === false ? [] : await fixture.operatorGrants();
        await undo(fixture, grant, grantor);
        assert.equal(refused, NOT_FOUND);
        assert.deepEqual(after, before, "断った閲覧は監査に「見た」と残さない");
        assert.equal(listed.some((entry) => entry.id === grant.grant_id), loss.listed === true, "対象だけが消えたときは、許可は一覧に残る");
        await fixture.revoke(grantor, grant.grant_id);
      });
    }
  }
});

test("照合と閲覧の間に許可が失われても、本文を返さない", async (t) => {
  const fixture = await createSupportAccessFixture(t);
  const session = (expiresAt) => fixture.database.prepare("UPDATE session SET expires_at = ? WHERE user_id = 'operator-a'").bind(expiresAt).run();
  const kept = async () => {};
  const interruptions = {
    取消: [(grant) => fixture.revoke("member-a", grant.grant_id), kept],
    運営者のログアウト: [() => session(1), () => session(NOW + DAY_MS * 60)],
    運営者のアカウントの停止: [() => fixture.setAccountStatus("operator-a", "suspended"), () => fixture.setAccountStatus("operator-a", "active")],
    担当者の付け替え: [
      (grant) => fixture.database.prepare("UPDATE support_access_grants SET operator_user_id = 'operator-b' WHERE id = ?").bind(grant.grant_id).run(), kept,
    ],
    運営者の解除: [() => fixture.database.prepare("DELETE FROM platform_operators WHERE user_id = 'operator-a'").run(), kept],
  };
  for (const [name, [interrupt, undo]] of Object.entries(interruptions)) {
    const grant = await fixture.grant("member-a");
    const { database, seen } = beforeBatch(fixture.database, 1, async () => {
      fixture.state.database = fixture.database;
      await interrupt(grant);
    });
    fixture.state.database = database;
    assert.equal(await codeOf(await fixture.open(grant.grant_id, runOf("member-a"))), NOT_FOUND, name);
    assert.equal(seen.batches, 1, name);
    await undo();
  }
});

test("照合と一覧の間に運営者でなくなるかログアウトすると、許可の一覧も返さず、監査も残さない", async (t) => {
  const fixture = await createSupportAccessFixture(t);
  await fixture.grant("member-a");
  for (const loss of ["DELETE FROM session WHERE user_id = 'operator-a'", "DELETE FROM platform_operators WHERE user_id = 'operator-a'"]) {
    fixture.state.database = beforeBatch(fixture.database, 1, () => fixture.database.prepare(loss).run()).database;
    assert.equal(await codeOf(await fixture.call("operator-a", "GET", "/ops/support-access-grants")), NOT_FOUND, loss);
    await fixture.database.prepare("INSERT OR IGNORE INTO session (id,expires_at,token,created_at,updated_at,user_id) VALUES ('session-operator-a', 9999999999999, 'token-operator-a', 1798686000000, 1798686000000, 'operator-a')").run();
  }
  assert.deepEqual(await fixture.rows("SELECT id FROM operator_audit_logs"), []);
});

test("退園した人が同じ園に入り直しても、前の許可は戻らない", async (t) => {
  const fixture = await createSupportAccessFixture(t);
  const grant = await fixture.grant("member-a");
  await fixture.database.batch([
    fixture.database.prepare("DELETE FROM member WHERE user_id = 'member-a'"),
    fixture.database.prepare("INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES ('member-a-again', 'garden-a', 'member-a', 'member', 1)"),
    fixture.database.prepare("INSERT OR IGNORE INTO membership_states (member_id, organization_id, user_id, status, version, created_at_ms, updated_at_ms) VALUES ('member-a-again', 'garden-a', 'member-a', 'active', 1, 1, 1)"),
  ]);
  assert.equal(await codeOf(await fixture.open(grant.grant_id, runOf("member-a"))), NOT_FOUND);
  const [listed] = await fixture.memberGrants("member-a");
  assert.deepEqual([listed.id, listed.in_effect], [grant.grant_id, false]);
  const renewed = await fixture.grant("member-a");
  assert.equal((await fixture.open(renewed.grant_id, runOf("member-a"))).status, 200);
});

const moveRun = (runId, change) => [
  `UPDATE ai_runs SET ${change} WHERE id = '${runId}'`,
  `UPDATE ai_run_results SET ${change} WHERE run_id = '${runId}'`,
];

test("対象の持ち主や園が変わると、許可が残っていても開けない", async (t) => {
  const fixture = await createSupportAccessFixture(t);
  const moves = [
    ["member-a", runOf("member-a"), TARGETS.ai_run, moveRun("run-member-a", "user_id = 'member-a2'")],
    ["member-a2", runOf("member-a2"), { resource_ids: [runOf("member-a2")] }, moveRun("run-member-a2", "organization_id = 'garden-b'")],
    ["owner-a", "share-a", TARGETS.shared_artifact, ["UPDATE shared_artifacts SET organization_id = 'garden-b' WHERE id = 'share-a'"]],
    ["owner-a", GARDEN, TARGETS.organization_settings, ["UPDATE support_access_grant_resources SET resource_id = 'garden-b' WHERE resource_id = 'garden-a'"]],
  ];
  for (const [grantor, resourceId, target, statements] of moves) {
    const grant = await fixture.grant(grantor, target);
    await fixture.database.batch(statements.map((statement) => fixture.database.prepare(statement)));
    for (const id of [resourceId, "garden-b"]) assert.equal(await codeOf(await fixture.open(grant.grant_id, id)), NOT_FOUND, `${resourceId} ${id}`);
  }
});

test("運営の一覧は、読めない1件を外して件数を伝え、上限を超えたら続きがあると伝える", async (t) => {
  const fixture = await createSupportAccessFixture(t);
  await fixture.grant("member-a");
  const list = async () => {
    const { grants, ...rest } = await (await fixture.call("operator-a", "GET", "/ops/support-access-grants")).json();
    return { count: grants.length, ...rest };
  };
  assert.deepEqual(await list(), { count: 1, operator_id: "operator-a", truncated: false, skipped_rows: 0 });
  const other = await fixture.grant("owner-b", { organization_id: "garden-b", resource_type: "shared_artifact", resource_ids: ["share-b"] });
  await fixture.database.prepare("UPDATE organization SET name = ? WHERE id = 'garden-b'").bind("長".repeat(300)).run();
  assert.deepEqual(await list(), { count: 1, operator_id: "operator-a", truncated: false, skipped_rows: 1 });

  await fixture.database.batch(Array.from({ length: SUPPORT_GRANT_LIST_MAX_ITEMS }, (_, index) => [
    fixture.database.prepare(`INSERT INTO consent_records (id, user_id, purpose, resource_scope, consent_version, recorded_at_ms)
      VALUES ('many-consent-' || ?1, 'member-a2', 'support_view', 'many-' || ?1, 'v1', ?2)`).bind(index, NOW),
    fixture.database.prepare(`INSERT INTO support_access_grants SELECT 'many-' || ?1, 'garden-a', 'member-a2', 'garden-a-member-a2', operator_user_id, 'many-consent-' || ?1,
      'ai_run', reason, 'many-support-key-' || ?1, granted_at_ms, expires_at_ms + 1 FROM support_access_grants WHERE id = ?2`).bind(index, other.grant_id),
    fixture.database.prepare("INSERT INTO support_access_grant_resources (grant_id, resource_id) VALUES ('many-' || ?1, 'run-member-a2')").bind(index),
  ]).flat());
  assert.deepEqual(await list(), { count: SUPPORT_GRANT_LIST_MAX_ITEMS - 1, operator_id: "operator-a", truncated: true, skipped_rows: 1 });
});

async function giveImage(fixture, userId) {
  const bytes = Buffer.from("合成の画像の中身");
  const objectKey = `private/${GARDEN}/${userId}/file-image.png`;
  const stored = await fixture.bucket.put(objectKey, bytes, { httpMetadata: { contentType: "image/png" } });
  const runId = runOf(userId);
  await fixture.database.batch([
    fixture.database.prepare("DELETE FROM ai_run_results WHERE run_id = ?").bind(runId),
    fixture.database.prepare(`INSERT INTO private_files (id,object_key,organization_id,owner_user_id,status,extension,content_type,max_bytes,upload_expires_at_ms,retention_expires_at_ms,object_version,object_etag,size_bytes,sha256,revision,created_at_ms,updated_at_ms)
      VALUES ('file-image',?,?,?,'ready','png','image/png',1024,?,?,?,?,?,?,1,?,?)`)
      .bind(objectKey, GARDEN, userId, NOW, NOW + DAY_MS * 2, stored.version, stored.etag, bytes.byteLength, sha256Hex(bytes), NOW, NOW),
    fixture.database.prepare(`INSERT INTO artifacts (id,run_id,organization_id,user_id,kind,file_id,content_type,width,height,byte_length,retention_expires_at,created_at)
      VALUES (?,?,?,?,'image','file-image','image/png',1024,1024,?,?,?)`).bind(`result-${runId}`, runId, GARDEN, userId, bytes.byteLength, iso(NOW + DAY_MS * 2), iso(NOW)),
  ]);
  return { bytes, objectKey };
}

test("画像のAI結果も、許可がある間だけ画像を開ける", async (t) => {
  const fixture = await createSupportAccessFixture(t);
  const image = await giveImage(fixture, "member-a");
  const grant = await fixture.grant("member-a");
  const path = `/ops/support-access-grants/${grant.grant_id}/resources/${runOf("member-a")}/image`;
  assert.deepEqual((await (await fixture.open(grant.grant_id, runOf("member-a"))).json()).result, { kind: "image" });
  const response = await fixture.call("operator-a", "GET", path);
  assert.equal(response.status, 200);
  assert.deepEqual([response.headers.get("content-type"), response.headers.get("cache-control"), response.headers.get("x-content-type-options")], ["image/png", "no-store", "nosniff"]);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), image.bytes);
  assert.equal((await fixture.rows("SELECT id FROM operator_audit_logs")).length, 2);

  await fixture.database.prepare("UPDATE membership_states SET status = 'suspended' WHERE user_id = 'member-a'").run();
  assert.equal(await codeOf(await fixture.call("operator-a", "GET", path)), NOT_FOUND);
  await fixture.database.prepare("UPDATE membership_states SET status = 'active' WHERE user_id = 'member-a'").run();
  assert.equal((await fixture.call("operator-a", "GET", path)).status, 200);

  await fixture.bucket.put(image.objectKey, "すり替えた中身", { httpMetadata: { contentType: "image/png" } });
  assert.equal(await codeOf(await fixture.call("operator-a", "GET", path)), "503 OPS_UNAVAILABLE");
  await fixture.revoke("member-a", grant.grant_id);
  assert.equal(await codeOf(await fixture.call("operator-a", "GET", path)), NOT_FOUND);

  const renewed = await fixture.grant("member-a");
  const renewedPath = path.replace(grant.grant_id, renewed.grant_id);
  assert.equal(await codeOf(await fixture.call("operator-a", "GET", renewedPath)), "503 OPS_UNAVAILABLE");
  await fixture.database.prepare("UPDATE private_files SET status = 'deleted', deleted_at_ms = ?1, updated_at_ms = ?1, revision = revision + 1 WHERE id = 'file-image'").bind(NOW).run();
  assert.equal(await codeOf(await fixture.call("operator-a", "GET", renewedPath)), NOT_FOUND, "消した画像は開けない");

  const text = await fixture.grant("member-a2", { resource_ids: [runOf("member-a2")] });
  assert.equal(await codeOf(await fixture.call("operator-a", "GET", `/ops/support-access-grants/${text.grant_id}/resources/${runOf("member-a2")}/image`)), NOT_FOUND);
  const share = await fixture.grant("owner-a", TARGETS.shared_artifact);
  assert.equal(await codeOf(await fixture.call("operator-a", "GET", `/ops/support-access-grants/${share.grant_id}/resources/share-a/image`)), NOT_FOUND);
});

test("画像を開いた直後に消えたら「ない」と答え、期限の過ぎた画像は読み出さない", async (t) => {
  const fixture = await createSupportAccessFixture(t);
  await giveImage(fixture, "member-a");
  const grant = await fixture.grant("member-a");
  const { database, bucket } = fixture;
  await assert.rejects(readFileAuthorizedElsewhere({ database, bucket }, "file-image", NOW + DAY_MS * 2), { code: "retention_expired" });
  assert.equal((await readFileAuthorizedElsewhere({ database, bucket }, "file-image", NOW + DAY_MS * 2 - 1)).contentType, "image/png");
  fixture.state.database = changeAfterFirstBatch(database, () =>
    database.prepare("UPDATE private_files SET status = 'deleted', deleted_at_ms = ?1, updated_at_ms = ?1, revision = revision + 1 WHERE id = 'file-image'").bind(NOW).run());
  const path = `/ops/support-access-grants/${grant.grant_id}/resources/${runOf("member-a")}/image`;
  assert.equal(await codeOf(await fixture.call("operator-a", "GET", path)), NOT_FOUND);
});

test("開いた内容が決まった形でなければ、崩れたまま返さず 503 にする", async (t) => {
  const fixture = await createSupportAccessFixture(t);
  const grant = await fixture.grant("owner-a", TARGETS.organization_settings);
  t.mock.method(console, "error", () => {});
  await fixture.database.prepare("UPDATE organization SET name = ? WHERE id = ?").bind("長".repeat(300), GARDEN).run();
  assert.equal(await codeOf(await fixture.open(grant.grant_id, GARDEN)), "503 OPS_UNAVAILABLE");
});
