import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { DEFAULT_MAX_BYTES } from "../scripts/cli-input.mjs";
import { REVOKED_SHARE_GRACE_DAYS as APP_REVOKED_SHARE_GRACE_DAYS } from "../apps/api/dist/domain/content/text-documents.js";
import { liveConversationRow } from "../apps/api/dist/domain/retention/visibility.js";
import { DEFAULT_COST_LINES } from "../packages/contracts/dist/index.js";
import { DRILL_IDS, checkDrill, drillObjectKey, drillSql } from "../scripts/recovery-drill.mjs";
import { DEFAULT_STOP_JPY, REAPPLY_RULES, RESTORED_AS_IS, REVOKED_SHARE_GRACE_DAYS, openSnapshot, planReapply, renderReview, renderSql, retainedObjectKeys, summarize } from "../scripts/recovery-reapply.mjs";
import { insertSql, sql, sqlValue } from "../scripts/sql-literal.mjs";
import { migratedDatabase } from "./helpers/migrated-database.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const REAPPLY = path.join(ROOT, "scripts/recovery-reapply.mjs");
const DRILL = path.join(ROOT, "scripts/recovery-drill.mjs");
const run = promisify(execFile);

const SEEDED = Date.parse("2026-12-10T00:00:00.000Z");
const RESTORE_POINT = Date.parse("2026-12-11T00:00:00.000Z");
const IN_WINDOW = Date.parse("2026-12-11T06:00:00.000Z");
const INCIDENT = Date.parse("2026-12-11T12:00:00.000Z");
const AFTER_INCIDENT = Date.parse("2026-12-11T13:00:00.000Z");
const WINDOW = Object.freeze({ restorePointMs: RESTORE_POINT, incidentMs: INCIDENT });
const iso = (epochMs) => new Date(epochMs).toISOString();

async function scratch(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "recovery-reapply-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

async function drill(t, { beforeRestorePoint = [], inWindow = [] } = {}) {
  const directory = await scratch(t);
  const live = await migratedDatabase();
  live.exec(drillSql("seed", SEEDED));
  for (const statement of beforeRestorePoint) live.exec(statement);
  const restoredPath = path.join(directory, "restored.sqlite");
  live.exec(`VACUUM INTO '${restoredPath}'`);
  live.exec(drillSql("revoke", IN_WINDOW));
  for (const statement of inWindow) live.exec(statement);
  live.exec(drillSql("incident", AFTER_INCIDENT));
  const beforePath = path.join(directory, "before.sqlite");
  live.exec(`VACUUM INTO '${beforePath}'`);
  return { directory, beforePath, restoredPath, before: new DatabaseSync(beforePath, { readOnly: true }), restored: new DatabaseSync(restoredPath) };
}

const apply = (database, items) => database.exec(`BEGIN;\n${renderSql(items)}COMMIT;`);
const value = (database, text, ...params) => database.prepare(text).get(...params);
const rowsOf = (database, text, ...params) => database.prepare(text).all(...params).map((entry) => ({ ...entry }));
const failedChecks = (database) => checkDrill(database).filter((result) => !result.ok).map((result) => result.label);
const visibleShares = (database, now) => database.prepare(`SELECT id FROM shared_artifacts AS s WHERE s.organization_id = ? AND s.status = 'active' AND ${liveConversationRow("s", "?")} ORDER BY id`)
  .all(DRILL_IDS.organization, iso(now)).map((entry) => entry.id);

function dumpSql(source) {
  const database = new DatabaseSync(source, { readOnly: true });
  const objects = database.prepare("SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
  const lines = ["PRAGMA defer_foreign_keys=TRUE;"];
  for (const object of objects.filter((entry) => entry.type === "table")) {
    lines.push(`${object.sql};`);
    for (const entry of database.prepare(`SELECT * FROM "${object.name}"`).all()) lines.push(`${insertSql(object.name, entry)};`);
  }
  for (const object of objects.filter((entry) => entry.type !== "table")) lines.push(`${object.sql};`);
  return `${lines.join("\n")}\n`;
}

test("every table is either reapplied by a rule or restored as is, so a new table must be classified", async () => {
  const database = await migratedDatabase();
  const tables = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((entry) => entry.name);
  const reapplied = new Set(Object.values(REAPPLY_RULES).flat());
  const restoredAsIs = Object.keys(RESTORED_AS_IS);
  assert.deepEqual(restoredAsIs.filter((table) => reapplied.has(table)), []);
  assert.deepEqual([...reapplied, ...restoredAsIs].sort(), tables);
});

test("the drill check fails on a bare restore, so it can tell a missing reapply", async (t) => {
  const { restored } = await drill(t);
  assert.deepEqual(checkDrill(restored).filter((result) => result.ok).map((result) => result.label), ["事故の後の変更は確認なしに再適用しない"]);
});

test("reapplying after a restore keeps the revocations made between the restore point and the incident", async (t) => {
  const { before, restored } = await drill(t);
  const plan = planReapply(before, restored, WINDOW);
  assert.deepEqual(summarize(plan).actions, {
    sessions: 1,
    "member-left": 1,
    "role-downgraded": 1,
    "share-revoked": 1,
    "retention-shortened": 1,
    "retention-shortening-cancelled": 0,
    "consent-withdrawn": 1,
    "account-deletion-cancelled": 0,
    "account-deletion-requested": 0,
    "ai-key-changed": 2,
    "operator-removed": 0,
    "invitation-revoked": 1,
    "file-deleted": 1,
    "feature-suspended": 1,
    "cost-stop-lowered": 1,
    "quota-grant-revoked": 1,
    "two-factor-enabled": 1,
  });
  apply(restored, plan.actions);

  assert.deepEqual(failedChecks(restored), []);
  assert.equal(value(restored, "SELECT COUNT(*) AS count FROM membership_states WHERE member_id = ?", DRILL_IDS.leaverMember).count, 0);
  assert.equal(value(restored, "SELECT COUNT(*) AS count FROM audit_logs WHERE id IN (?, ?)", DRILL_IDS.leftAudit, DRILL_IDS.shareAudit).count, 2);
  assert.equal(value(restored, "SELECT COUNT(*) AS count FROM two_factor WHERE id = ?", DRILL_IDS.twoFactor).count, 1);
  assert.deepEqual(plan.r2Orphans, [drillObjectKey(DRILL_IDS.upload)]);
});

test("a retention shortening applied in the window hides expired conversations again after reapply", async (t) => {
  const { before, restored } = await drill(t);
  const now = IN_WINDOW + 3_600_000;
  assert.deepEqual(visibleShares(before, now), []);
  assert.ok(visibleShares(restored, now).includes(DRILL_IDS.oldShare));
  apply(restored, planReapply(before, restored, WINDOW).actions);
  assert.ok(!visibleShares(restored, now).includes(DRILL_IDS.oldShare));
  assert.deepEqual({ ...value(restored, "SELECT conversation_days, pending_days FROM organization_retention_policies WHERE organization_id = ?", DRILL_IDS.organization) }, { conversation_days: 90, pending_days: 30 });
});

test("a shortening already pending at the restore point is left to the app instead of being rewritten", async (t) => {
  const pending = sql`UPDATE organization_retention_policies SET pending_days = 30, pending_effective_at = ${iso(RESTORE_POINT - 60_000)}, pending_requested_at = ${iso(SEEDED + 1)}, pending_requested_by_user_id = ${DRILL_IDS.owner}, version = 2 WHERE organization_id = ${DRILL_IDS.organization}`;
  const { before, restored } = await drill(t, { beforeRestorePoint: [pending] });
  const plan = planReapply(before, restored, WINDOW);
  assert.equal(summarize(plan).actions["retention-shortened"], 0);
  assert.ok(!visibleShares(restored, IN_WINDOW).includes(DRILL_IDS.oldShare));
});

const SHORTENING_EFFECTIVE_AT = iso(RESTORE_POINT + 60_000);
const updatePolicy = (days, pendingDays, effectiveAt, requestedAtMs) => sql`UPDATE organization_retention_policies SET conversation_days = ${days}, pending_days = ${pendingDays}, pending_effective_at = ${effectiveAt}, pending_requested_at = ${pendingDays === null ? null : iso(requestedAtMs)}, pending_requested_by_user_id = ${pendingDays === null ? null : DRILL_IDS.owner}, version = version + 1, updated_at = ${iso(requestedAtMs)} WHERE organization_id = ${DRILL_IDS.organization}`;
const scheduledShortening = updatePolicy(365, 30, SHORTENING_EFFECTIVE_AT, SEEDED + 1);
const cancelShortening = (atMs) => [
  insertSql("audit_logs", { id: "audit-retention-cancelled", organization_id: DRILL_IDS.organization, actor_user_id: DRILL_IDS.owner, action: "retention.change_cancelled", target_type: "organization_retention_policy", target_id: DRILL_IDS.organization, result: JSON.stringify({ from_days: 365, to_days: 30, effective_at: SHORTENING_EFFECTIVE_AT }), created_at_ms: atMs }),
  updatePolicy(365, null, null, atMs),
];
const policyOf = (database) => ({ ...value(database, "SELECT conversation_days, pending_days, pending_requested_at FROM organization_retention_policies WHERE organization_id = ?", DRILL_IDS.organization) });
const retentionRules = (items) => ["retention-shortening-cancelled", "retention-shortened"].map((rule) => items.filter((item) => item.rule === rule).length);

test("a revoked share whose row was already purged stays hidden after a restore, even when a pending extension would reopen it", async (t) => {
  const shareExpiresAt = IN_WINDOW + 3_600_000;
  const extendRetention = sql`UPDATE shared_artifacts SET retention_expires_at = strftime('%Y-%m-%dT%H:%M:%fZ', created_at, '+90 days') WHERE id = ${DRILL_IDS.revokedShare} AND status = 'active'`;
  const { before, restored } = await drill(t, {
    beforeRestorePoint: [
      sql`UPDATE shared_artifacts SET created_at = ${iso(shareExpiresAt - 30 * 86_400_000)}, retention_expires_at = ${iso(shareExpiresAt)} WHERE id = ${DRILL_IDS.revokedShare}`,
      updatePolicy(30, 90, iso(RESTORE_POINT - 60_000), SEEDED + 1),
    ],
    inWindow: [sql`DELETE FROM shared_artifacts WHERE id = ${DRILL_IDS.revokedShare}`, updatePolicy(90, null, null, IN_WINDOW)],
  });
  assert.ok(visibleShares(restored, IN_WINDOW).includes(DRILL_IDS.revokedShare) && shareExpiresAt < INCIDENT, "解除したときは公開中で、期限は事故より前");
  const reopened = () => {
    restored.exec(`SAVEPOINT extension; ${extendRetention}`);
    const visible = visibleShares(restored, AFTER_INCIDENT).includes(DRILL_IDS.revokedShare);
    restored.exec("ROLLBACK TO extension; RELEASE extension");
    return visible;
  };
  assert.equal(reopened(), true, "当て直さなければ、延長の適用で公開中に戻る");

  const plan = planReapply(before, restored, WINDOW);
  assert.equal(summarize(plan).actions["share-revoked"], 1);
  apply(restored, plan.actions);
  assert.equal(reopened(), false);
  assert.deepEqual({ ...value(restored, "SELECT status, revoked_at, delete_after FROM shared_artifacts WHERE id = ?", DRILL_IDS.revokedShare) },
    { status: "revoked", revoked_at: iso(IN_WINDOW), delete_after: iso(IN_WINDOW + 30 * 86_400_000) });
  assert.equal(value(restored, "SELECT COUNT(*) AS count FROM audit_logs WHERE id = ?", DRILL_IDS.shareAudit).count, 1);
  assert.equal(summarize(planReapply(before, restored, WINDOW)).actions["share-revoked"], 0);
});

test("a shortening cancelled in the window stays cancelled, so the hourly purge does not delete what the garden kept", async (t) => {
  const { before, restored } = await drill(t, { beforeRestorePoint: [scheduledShortening], inWindow: cancelShortening(IN_WINDOW) });
  assert.equal(policyOf(restored).pending_days, 30);
  const plan = planReapply(before, restored, WINDOW);
  assert.deepEqual(retentionRules(plan.actions), [1, 0]);
  apply(restored, plan.actions);
  assert.deepEqual(policyOf(restored), { conversation_days: 365, pending_days: null, pending_requested_at: null });
  assert.equal(value(restored, "SELECT COUNT(*) AS count FROM audit_logs WHERE id = 'audit-retention-cancelled'").count, 1);
  assert.deepEqual(retentionRules(planReapply(before, restored, WINDOW).actions), [0, 0]);
});

test("a cancelled shortening is cancelled again even when another one was requested later, inside or after the window", async (t) => {
  for (const { days, requestedAt, late } of [{ days: 90, requestedAt: IN_WINDOW + 1, late: false }, { days: 30, requestedAt: AFTER_INCIDENT, late: true }, { days: 730, requestedAt: AFTER_INCIDENT, late: true }]) {
    const { before, restored } = await drill(t, {
      beforeRestorePoint: [scheduledShortening],
      inWindow: [...cancelShortening(IN_WINDOW), updatePolicy(365, days, iso(INCIDENT + 7 * 86_400_000), requestedAt)],
    });
    const plan = planReapply(before, restored, WINDOW);
    assert.deepEqual([retentionRules(plan.actions), retentionRules(plan.afterIncident)], late ? [[1, 0], [0, days < 365 ? 1 : 0]] : [[1, 1], [0, 0]]);
    apply(restored, plan.actions);
    assert.equal(policyOf(restored).pending_days, late ? null : days);
    apply(restored, plan.afterIncident);
    assert.equal(policyOf(restored).pending_days, days < 365 ? days : null);
  }
});

test("a shortening cancelled after the incident goes to review, and one that is still scheduled is left alone", async (t) => {
  const late = await drill(t, { beforeRestorePoint: [scheduledShortening], inWindow: cancelShortening(AFTER_INCIDENT) });
  const reviewed = planReapply(late.before, late.restored, WINDOW);
  assert.deepEqual([retentionRules(reviewed.actions), retentionRules(reviewed.afterIncident)], [[0, 0], [1, 0]]);

  const unchanged = await drill(t, { beforeRestorePoint: [scheduledShortening], inWindow: [updatePolicy(365, 30, SHORTENING_EFFECTIVE_AT, SEEDED + 1)] });
  const untouched = planReapply(unchanged.before, unchanged.restored, WINDOW);
  assert.deepEqual([untouched.actions, untouched.afterIncident, untouched.manual].map(retentionRules), [[0, 0], [0, 0], [0, 0]]);
});

test("a due shortening in the restored D1 is never overwritten by a later one; the later one goes to review", async (t) => {
  const duePending = sql`UPDATE organization_retention_policies SET pending_days = 90, pending_effective_at = ${iso(RESTORE_POINT - 60_000)}, pending_requested_at = ${iso(SEEDED + 1)}, pending_requested_by_user_id = ${DRILL_IDS.owner}, conversation_days = 365, version = 2 WHERE organization_id = ${DRILL_IDS.organization}`;
  const laterShortening = sql`UPDATE organization_retention_policies SET conversation_days = 90, pending_days = 30, pending_effective_at = ${iso(INCIDENT + 7 * 86_400_000)}, pending_requested_at = ${iso(IN_WINDOW + 1)}, pending_requested_by_user_id = ${DRILL_IDS.owner}, version = version + 1, updated_at = ${iso(IN_WINDOW + 1)} WHERE organization_id = ${DRILL_IDS.organization}`;
  const { before, restored } = await drill(t, { beforeRestorePoint: [duePending], inWindow: [laterShortening] });
  const plan = planReapply(before, restored, WINDOW);
  assert.equal(summarize(plan).actions["retention-shortened"], 0);
  assert.equal(summarize(plan).manual["retention-shortened"], 1);
  apply(restored, plan.actions);
  assert.deepEqual({ ...value(restored, "SELECT conversation_days, pending_days FROM organization_retention_policies WHERE organization_id = ?", DRILL_IDS.organization) }, { conversation_days: 365, pending_days: 90 });
});

test("an account deletion requested in the window stays requested and signed out after reapply", async (t) => {
  const job = { id: "recovery-test-deletion-job", scope: "account", user_id: DRILL_IDS.consenter, idempotency_key: "recovery-test-key-0001", status: "pending", requested_at_ms: IN_WINDOW, purge_at_ms: IN_WINDOW + 30 * 86_400_000 };
  const requested = [
    insertSql("deletion_jobs", job),
    sql`UPDATE user_account_states SET status = 'deleted', version = version + 1, updated_at_ms = ${IN_WINDOW} WHERE user_id = ${DRILL_IDS.consenter}`,
  ];
  const { before, restored } = await drill(t, { inWindow: requested });
  assert.equal(value(restored, "SELECT status FROM user_account_states WHERE user_id = ?", DRILL_IDS.consenter).status, "active");
  const plan = planReapply(before, restored, WINDOW);
  assert.equal(summarize(plan).actions["account-deletion-requested"], 1);
  apply(restored, plan.actions);
  assert.equal(value(restored, "SELECT status FROM user_account_states WHERE user_id = ?", DRILL_IDS.consenter).status, "deleted");
  assert.deepEqual({ ...value(restored, "SELECT status, purge_at_ms FROM deletion_jobs WHERE id = ?", job.id) }, { status: "pending", purge_at_ms: job.purge_at_ms });
  assert.equal(summarize(planReapply(before, restored, WINDOW)).actions["account-deletion-requested"], 0);
});

const deletionJob = (id, userId, requestedAt) => ({ id, scope: "account", user_id: userId, idempotency_key: `${id}-key-000000`, status: "pending", requested_at_ms: requestedAt, purge_at_ms: requestedAt + 30 * 86_400_000 });
const markDeleted = (userId, at) => sql`UPDATE user_account_states SET status = 'deleted', version = version + 1, updated_at_ms = ${at} WHERE user_id = ${userId}`;

test("an account deletion cancelled in the window is cancelled again, so the hourly purge cannot erase the account", async (t) => {
  const job = deletionJob("recovery-test-cancelled-job", DRILL_IDS.consenter, SEEDED);
  const cancelled = [
    sql`UPDATE deletion_jobs SET status = 'cancelled', cancelled_at_ms = ${IN_WINDOW} WHERE id = ${job.id}`,
    sql`UPDATE user_account_states SET status = 'active', version = version + 1, updated_at_ms = ${IN_WINDOW} WHERE user_id = ${DRILL_IDS.consenter}`,
  ];
  const { before, restored } = await drill(t, { beforeRestorePoint: [insertSql("deletion_jobs", job), markDeleted(DRILL_IDS.consenter, SEEDED)], inWindow: cancelled });
  const plan = planReapply(before, restored, WINDOW);
  assert.equal(summarize(plan).actions["account-deletion-cancelled"], 1);
  apply(restored, plan.actions);
  assert.equal(value(restored, "SELECT status FROM deletion_jobs WHERE id = ?", job.id).status, "cancelled");
  assert.equal(value(restored, "SELECT status FROM user_account_states WHERE user_id = ?", DRILL_IDS.consenter).status, "active");
});

test("a deletion cancelled and requested again in the window replaces the older, earlier purge", async (t) => {
  const older = deletionJob("recovery-test-older-job", DRILL_IDS.consenter, SEEDED);
  const newer = deletionJob("recovery-test-newer-job", DRILL_IDS.consenter, IN_WINDOW + 1);
  const again = [
    sql`UPDATE deletion_jobs SET status = 'cancelled', cancelled_at_ms = ${IN_WINDOW} WHERE id = ${older.id}`,
    insertSql("deletion_jobs", newer),
  ];
  const { before, restored } = await drill(t, { beforeRestorePoint: [insertSql("deletion_jobs", older), markDeleted(DRILL_IDS.consenter, SEEDED)], inWindow: again });
  const plan = planReapply(before, restored, WINDOW);
  assert.deepEqual(plan.manual, []);
  apply(restored, plan.actions);
  assert.deepEqual(rowsOf(restored, "SELECT id, status FROM deletion_jobs WHERE user_id = ? ORDER BY id", DRILL_IDS.consenter), [{ id: newer.id, status: "pending" }, { id: older.id, status: "cancelled" }]);
  assert.equal(value(restored, "SELECT status FROM user_account_states WHERE user_id = ?", DRILL_IDS.consenter).status, "deleted");
});

test("a deletion request that would leave a garden without an active owner in the restored D1 goes to review", async (t) => {
  const job = deletionJob("recovery-test-owner-job", DRILL_IDS.owner, IN_WINDOW + 1);
  const promoted = [sql`UPDATE member SET role = 'owner' WHERE id = ${DRILL_IDS.adminMember}`, insertSql("deletion_jobs", job), markDeleted(DRILL_IDS.owner, IN_WINDOW + 1)];
  const { before, restored } = await drill(t, { inWindow: promoted });
  const plan = planReapply(before, restored, WINDOW);
  assert.deepEqual(plan.manual.filter((item) => item.rule === "account-deletion-requested").map((item) => item.subject), [DRILL_IDS.owner]);
  apply(restored, plan.actions);
  assert.equal(value(restored, "SELECT status FROM user_account_states WHERE user_id = ?", DRILL_IDS.owner).status, "active");
});

test("a quality-improvement consent withdrawn in the window also drops the provided copy again", async (t) => {
  const consentId = "recovery-test-quality-consent";
  const provided = [
    insertSql("consent_records", { id: consentId, user_id: DRILL_IDS.consenter, purpose: "quality_improvement", resource_scope: "recovery-test-run", consent_version: "drill", recorded_at_ms: SEEDED }),
    insertSql("feedback_submissions", { id: "recovery-test-feedback", user_id: DRILL_IDS.consenter, organization_id: DRILL_IDS.organization, run_id: "recovery-test-run", rating: -1, consent_id: consentId, snapshot_content: "provided text", snapshot_expires_at_ms: SEEDED + 90 * 86_400_000, created_at_ms: SEEDED, updated_at_ms: SEEDED }),
  ];
  const withdrawn = [
    sql`UPDATE consent_records SET withdrawn_at_ms = ${IN_WINDOW} WHERE id = ${consentId}`,
    sql`UPDATE feedback_submissions SET snapshot_content = NULL, snapshot_expires_at_ms = NULL, updated_at_ms = ${IN_WINDOW} WHERE consent_id = ${consentId}`,
  ];
  const { before, restored } = await drill(t, { beforeRestorePoint: provided, inWindow: withdrawn });
  apply(restored, planReapply(before, restored, WINDOW).actions);
  assert.deepEqual({ ...value(restored, "SELECT snapshot_content, snapshot_expires_at_ms FROM feedback_submissions WHERE consent_id = ?", consentId) }, { snapshot_content: null, snapshot_expires_at_ms: null });
  assert.equal(value(restored, "SELECT withdrawn_at_ms FROM consent_records WHERE id = ?", consentId).withdrawn_at_ms, IN_WINDOW);
});

test("a support grant revoked in the window stays revoked after a restore", async (t) => {
  const grant = (id) => [
    `INSERT INTO consent_records (id, user_id, purpose, resource_scope, consent_version, recorded_at_ms) VALUES ('consent-${id}', '${DRILL_IDS.owner}', 'support_view', '${id}', 'v1', ${SEEDED});`,
    `INSERT INTO support_access_grants (id, organization_id, grantor_user_id, grantor_member_id, operator_user_id, consent_id, resource_type, reason, idempotency_key, granted_at_ms, expires_at_ms)
      VALUES ('${id}', '${DRILL_IDS.organization}', '${DRILL_IDS.owner}', 'member', '${DRILL_IDS.owner}', 'consent-${id}', 'organization_settings', '相談', 'support-key-${id}', ${SEEDED}, ${INCIDENT + 86_400_000});`,
  ];
  const { before, restored } = await drill(t, {
    beforeRestorePoint: [...grant("revoked"), ...grant("kept")],
    inWindow: [
      `UPDATE consent_records SET withdrawn_at_ms = ${IN_WINDOW} WHERE id = 'consent-revoked';`,
      insertSql("audit_logs", {
        id: "support-revoked-audit", organization_id: DRILL_IDS.organization, actor_user_id: DRILL_IDS.owner, action: "support_access_grant.revoked",
        target_type: "support_access_grant", target_id: "revoked", result: "{}", created_at_ms: IN_WINDOW,
      }),
    ],
  });
  const open = () => rowsOf(restored, "SELECT support_grant.id FROM support_access_grants AS support_grant JOIN consent_records AS consent ON consent.id = support_grant.consent_id WHERE consent.withdrawn_at_ms IS NULL ORDER BY support_grant.id");
  assert.deepEqual(open(), [{ id: "kept" }, { id: "revoked" }]);
  apply(restored, planReapply(before, restored, WINDOW).actions);
  assert.deepEqual(open(), [{ id: "kept" }]);
  assert.deepEqual(rowsOf(restored, "SELECT target_id FROM audit_logs WHERE action = 'support_access_grant.revoked'"), [{ target_id: "revoked" }]);
});

test("an operator removed after the restore point does not come back, and the others stay", async (t) => {
  const operator = (userId) => insertSql("platform_operators", { user_id: userId, created_at_ms: SEEDED });
  const { before, restored } = await drill(t, {
    beforeRestorePoint: [operator(DRILL_IDS.owner), operator(DRILL_IDS.leaver)],
    inWindow: [sql`DELETE FROM platform_operators WHERE user_id = ${DRILL_IDS.leaver}`],
  });
  const operators = () => rowsOf(restored, "SELECT user_id FROM platform_operators").map((row) => row.user_id).sort();
  assert.deepEqual(operators(), [DRILL_IDS.owner, DRILL_IDS.leaver].sort());
  apply(restored, planReapply(before, restored, WINDOW).actions);
  assert.deepEqual(operators(), [DRILL_IDS.owner]);
});

test("when the copy before the incident has no operators, removing everyone waits for a person", async (t) => {
  const { before, restored } = await drill(t, {
    beforeRestorePoint: [insertSql("platform_operators", { user_id: DRILL_IDS.owner, created_at_ms: SEEDED })],
    inWindow: ["DELETE FROM platform_operators;"],
  });
  const plan = planReapply(before, restored, WINDOW);
  const removed = (items) => items.filter((item) => item.rule === "operator-removed").map((item) => item.subject);
  assert.deepEqual(removed(plan.actions), []);
  assert.deepEqual(removed(plan.manual), [DRILL_IDS.owner]);
});

test("only AI keys whose row and status match the copy before the incident survive a restore, whenever they changed", async (t) => {
  const garden = (id) => insertSql("organization", { id, name: id, slug: id, created_at: SEEDED });
  const key = (id, organizationId, overrides = {}) => insertSql("organization_ai_credentials", {
    id, organization_id: organizationId, provider: "anthropic", ciphertext: "recoverytestciphertext00", iv: "recoverytestiv00", key_version: 1,
    status: "usable", state_version: 1, registered_at_ms: SEEDED, confirmed_at_ms: SEEDED, ...overrides,
  });
  const gardens = ["kept", "reencrypted", "replaced", "recovered", "late"].map((name) => `recovery-test-${name}`);
  const [kept, reencrypted, replaced, recovered, late] = gardens;
  const stopped = { status: "needs_check", last_failure_kind: "key_rejected", last_failure_at_ms: SEEDED };
  const beforeRestorePoint = [
    ...gardens.map(garden),
    key("key-kept", kept), key("key-reencrypted", reencrypted), key("key-old", replaced), key("key-recovered", recovered, stopped), key("key-late", late),
  ];
  const inWindow = [
    sql`UPDATE organization_ai_credentials SET key_version = 2, ciphertext = 'recoverytestciphertext02' WHERE id = 'key-reencrypted'`,
    sql`DELETE FROM organization_ai_credentials WHERE id = 'key-old'`,
    key("key-new", replaced),
    sql`UPDATE organization_ai_credentials SET status = 'usable', state_version = 2 WHERE id = 'key-recovered'`,
    sql`DELETE FROM organization_ai_credentials WHERE id = 'key-late'`,
  ];
  const audit = (id, organizationId, provider = "anthropic") => insertSql("audit_logs", {
    id, organization_id: organizationId, action: "ai_key.deleted", target_type: "organization_ai_credential", target_id: "key", result: JSON.stringify({ provider }), created_at_ms: IN_WINDOW,
  });
  inWindow.push(audit("audit-replaced", replaced), audit("audit-late", late), audit("audit-kept", kept), audit("audit-other-provider", late, "google"));
  const { before, restored } = await drill(t, { beforeRestorePoint, inWindow });
  const plan = planReapply(before, restored, WINDOW);
  assert.ok(plan.actions.filter((item) => item.rule === "ai-key-changed").every((item) => !item.statements.join().includes("ciphertext")));
  apply(restored, plan.actions);
  assert.deepEqual(rowsOf(restored, "SELECT id FROM organization_ai_credentials ORDER BY id").map((entry) => entry.id), ["key-kept", "key-reencrypted"]);
  assert.deepEqual(rowsOf(restored, "SELECT id FROM audit_logs WHERE action = 'ai_key.deleted' ORDER BY id").map((entry) => entry.id), ["audit-late", "audit-replaced"]);
});

test("only a lowered stop line is reapplied, with a version newer than the restored one", async (t) => {
  const garden = (id) => insertSql("organization", { id, name: id, slug: id, created_at: SEEDED });
  const lines = (id, stopJpy, version, atMs) => insertSql("organization_cost_lines", { organization_id: id, warning_jpy: 1, stop_jpy: stopJpy, version, updated_at_ms: atMs });
  const change = (id, stopJpy) => sql`UPDATE organization_cost_lines SET stop_jpy = ${stopJpy}, version = 2, updated_at_ms = ${IN_WINDOW} WHERE organization_id = ${id}`;
  const beforeRestorePoint = [...["lowered", "lowered-behind", "raised", "lowered-from-default", "raised-from-default"].map(garden), lines("lowered", 5_000, 1, SEEDED), lines("lowered-behind", 5_000, 7, SEEDED), lines("raised", 5_000, 1, SEEDED)];
  const inWindow = [change("lowered", 4_000), change("lowered-behind", 4_500), change("raised", 6_000), lines("lowered-from-default", 2_999, 1, IN_WINDOW), lines("raised-from-default", 3_001, 1, IN_WINDOW)];
  const { before, restored } = await drill(t, { beforeRestorePoint, inWindow });
  apply(restored, planReapply(before, restored, WINDOW).actions);
  assert.deepEqual(rowsOf(restored, `SELECT organization_id, stop_jpy, version FROM organization_cost_lines WHERE organization_id <> '${DRILL_IDS.organization}' ORDER BY organization_id`).map((entry) => ({ ...entry })), [
    { organization_id: "lowered", stop_jpy: 4_000, version: 2 },
    { organization_id: "lowered-behind", stop_jpy: 4_500, version: 8 },
    { organization_id: "lowered-from-default", stop_jpy: 2_999, version: 1 },
    { organization_id: "raised", stop_jpy: 5_000, version: 1 },
  ]);
  assert.equal(value(restored, "SELECT COUNT(*) AS count FROM audit_logs WHERE id = ?", DRILL_IDS.costLinesAudit).count, 1);
});

test("the default stop line used for the reapply is the one the app uses", () => {
  assert.equal(DEFAULT_STOP_JPY, DEFAULT_COST_LINES.stop_jpy);
});

test("a purged share gets back the same deletion date the app writes when it is revoked", () => {
  assert.equal(REVOKED_SHARE_GRACE_DAYS, APP_REVOKED_SHARE_GRACE_DAYS);
});

test("a restore to before a migration names the missing table instead of planning without it", async (t) => {
  const { before, restored } = await drill(t);
  restored.exec("DROP TABLE organization_ai_credentials");
  assert.throws(() => planReapply(before, restored, WINDOW), /戻した D1 に無い表がある: organization_ai_credentials。戻した D1 に未適用の migration を当ててから/u);
});

test("two-factor rows left half-enabled in the restored D1 are replaced by the confirmed ones", async (t) => {
  const started = insertSql("two_factor", { id: DRILL_IDS.twoFactor, secret: "old-secret", backup_codes: "old-codes", user_id: DRILL_IDS.consenter, verified: 0, failed_verification_count: 0 });
  const directory = await scratch(t);
  const live = await migratedDatabase();
  live.exec(drillSql("seed", SEEDED));
  live.exec(started);
  const restoredPath = path.join(directory, "restored.sqlite");
  live.exec(`VACUUM INTO '${restoredPath}'`);
  live.exec(sql`UPDATE two_factor SET secret = 'new-secret', backup_codes = 'new-codes', verified = 1 WHERE id = ${DRILL_IDS.twoFactor}`);
  live.exec(sql`UPDATE user SET two_factor_enabled = 1, updated_at = ${IN_WINDOW} WHERE id = ${DRILL_IDS.consenter}`);
  const restored = new DatabaseSync(restoredPath);
  apply(restored, planReapply(live, restored, WINDOW).actions);
  assert.deepEqual({ ...value(restored, "SELECT secret, verified FROM two_factor WHERE user_id = ?", DRILL_IDS.consenter) }, { secret: "new-secret", verified: 1 });
});

test("a downgrade that was undone before the incident is not reapplied", async (t) => {
  const regranted = [
    sql`UPDATE member SET role = 'admin' WHERE id = ${DRILL_IDS.adminMember}`,
    insertSql("membership_events", {
      id: "regrant", operation_id: "regrant", payload_hash: "drill", organization_id: DRILL_IDS.organization, subject_user_id: DRILL_IDS.admin, actor_user_id: DRILL_IDS.owner,
      member_id_snapshot: DRILL_IDS.adminMember, event_type: "role_changed", previous_status: "active", next_status: "active", previous_role: "member", next_role: "admin",
      occurred_at_ms: IN_WINDOW + 60_000, recorded_at_ms: IN_WINDOW + 60_000,
    }),
  ];
  const { before, restored } = await drill(t, { inWindow: regranted });
  assert.equal(summarize(planReapply(before, restored, WINDOW)).actions["role-downgraded"], 0);
});

test("a second plan after reapplying is empty, so the step can be rerun safely", async (t) => {
  const { before, restored } = await drill(t);
  apply(restored, planReapply(before, restored, WINDOW).actions);
  const again = planReapply(before, restored, WINDOW);
  assert.deepEqual([again.actions.length, again.manual.length], [0, 0]);
});

test("revocations after the incident are listed for review and applied only when asked", async (t) => {
  const { before, restored } = await drill(t);
  const plan = planReapply(before, restored, WINDOW);
  assert.deepEqual(plan.afterIncident.map((item) => [item.rule, item.subject]), [["share-revoked", DRILL_IDS.incidentShare]]);
  apply(restored, [...plan.actions, ...plan.afterIncident]);
  assert.equal(value(restored, "SELECT status FROM shared_artifacts WHERE id = ?", DRILL_IDS.incidentShare).status, "revoked");
});

test("a file deleted again after a cancelled deletion ends with a requested receipt that matches the file revision", async (t) => {
  const directory = await scratch(t);
  const live = await migratedDatabase();
  live.exec(drillSql("seed", SEEDED));
  live.exec(insertSql("private_file_deletion_receipts", {
    id: DRILL_IDS.receipt, file_id: DRILL_IDS.photo, organization_id: DRILL_IDS.organization, owner_user_id: DRILL_IDS.owner, object_key: drillObjectKey(DRILL_IDS.photo),
    retention_expires_at_ms: SEEDED + 80 * 86_400_000, file_revision: 2, status: "requested", requested_at_ms: SEEDED + 1, purge_at_ms: SEEDED + 86_400_000, updated_at_ms: SEEDED + 1,
  }));
  live.exec(sql`UPDATE private_files SET status = 'deleted', deleted_at_ms = ${SEEDED + 1}, revision = 2, updated_at_ms = ${SEEDED + 1} WHERE id = ${DRILL_IDS.photo}`);
  live.exec(insertSql("private_file_lifecycle_guards", { id: "guard", file_id: DRILL_IDS.photo, deletion_receipt_id: DRILL_IDS.receipt, operation: "cancel", assertion: 1 }));
  live.exec(sql`UPDATE private_files SET status = 'ready', deleted_at_ms = NULL, revision = 3, updated_at_ms = ${SEEDED + 2} WHERE id = ${DRILL_IDS.photo}`);
  live.exec("DELETE FROM private_file_lifecycle_guards");
  live.exec(sql`UPDATE private_file_deletion_receipts SET status = 'cancelled', cancelled_at_ms = ${SEEDED + 2}, revision = 2, updated_at_ms = ${SEEDED + 2} WHERE id = ${DRILL_IDS.receipt}`);
  const restoredPath = path.join(directory, "restored.sqlite");
  live.exec(`VACUUM INTO '${restoredPath}'`);
  live.exec(sql`UPDATE private_file_deletion_receipts SET status = 'requested', cancelled_at_ms = NULL, requested_at_ms = ${IN_WINDOW}, purge_at_ms = ${IN_WINDOW + 86_400_000}, file_revision = 4, revision = 3, updated_at_ms = ${IN_WINDOW} WHERE id = ${DRILL_IDS.receipt}`);
  live.exec(sql`UPDATE private_files SET status = 'deleted', deleted_at_ms = ${IN_WINDOW}, revision = 4, updated_at_ms = ${IN_WINDOW} WHERE id = ${DRILL_IDS.photo}`);
  const restored = new DatabaseSync(restoredPath);
  apply(restored, planReapply(live, restored, WINDOW).actions);
  const file = value(restored, "SELECT status, revision FROM private_files WHERE id = ?", DRILL_IDS.photo);
  const receipt = value(restored, "SELECT status, file_revision FROM private_file_deletion_receipts WHERE file_id = ?", DRILL_IDS.photo);
  assert.deepEqual([file.status, file.revision, receipt.status, receipt.file_revision], ["deleted", 4, "requested", 4]);
});

function ownerLeaves(memberId, userId, atMs) {
  return [
    sql`DELETE FROM member WHERE id = ${memberId}`,
    insertSql("membership_events", {
      id: `${memberId}-left`, operation_id: `${memberId}-left`, payload_hash: "drill", organization_id: DRILL_IDS.organization, subject_user_id: userId,
      actor_user_id: userId, member_id_snapshot: memberId, event_type: "left", previous_status: "active", next_status: "left",
      previous_role: "owner", next_role: "owner", occurred_at_ms: atMs, recorded_at_ms: atMs,
    }),
  ];
}

test("removing the last owner is left for a person to decide instead of being written", async (t) => {
  const { before, restored } = await drill(t, { inWindow: ownerLeaves(DRILL_IDS.ownerMember, DRILL_IDS.owner, IN_WINDOW) });
  const plan = planReapply(before, restored, WINDOW);
  assert.deepEqual(plan.manual.map((item) => item.subject), [DRILL_IDS.ownerMember]);
  apply(restored, plan.actions);
  assert.equal(value(restored, "SELECT role FROM member WHERE id = ?", DRILL_IDS.ownerMember).role, "owner");
  assert.match(renderReview(plan), new RegExp(`^-- DELETE FROM member WHERE id = '${DRILL_IDS.ownerMember}'`, "mu"));
  assert.ok(renderReview(plan).split("\n").filter(Boolean).every((line) => line.startsWith("-- ")));
});

test("two owners leaving together keep one of them, so the garden never loses every owner", async (t) => {
  const promoteAdmin = sql`UPDATE member SET role = 'owner' WHERE id = ${DRILL_IDS.adminMember}`;
  const bothLeave = [...ownerLeaves(DRILL_IDS.ownerMember, DRILL_IDS.owner, IN_WINDOW), ...ownerLeaves(DRILL_IDS.adminMember, DRILL_IDS.admin, IN_WINDOW + 1)];
  const { before, restored } = await drill(t, { beforeRestorePoint: [promoteAdmin], inWindow: bothLeave });
  const plan = planReapply(before, restored, WINDOW);
  apply(restored, plan.actions);
  assert.equal(value(restored, "SELECT COUNT(*) AS count FROM member WHERE organization_id = ? AND role = 'owner'", DRILL_IDS.organization).count, 1);
  assert.equal(plan.manual.length, 1);
});

test("an invalid window is rejected before anything is planned", async (t) => {
  const { before, restored } = await drill(t);
  assert.throws(() => planReapply(before, restored, { restorePointMs: INCIDENT, incidentMs: RESTORE_POINT }), /restore point must be before/u);
  assert.throws(() => planReapply(before, restored, { restorePointMs: Number.NaN, incidentMs: INCIDENT }), /epoch milliseconds/u);
});

test("SQL literals quote strings and refuse values that cannot be written safely", () => {
  assert.equal(sql`SELECT ${"it's"}, ${1}, ${null}`, "SELECT 'it''s', 1, NULL");
  assert.throws(() => sqlValue(1.5), /unsupported SQL value/u);
  assert.throws(() => sqlValue("a\u0000b"), /unsupported SQL value/u);
  assert.throws(() => insertSql("bad table", { id: "x" }), /invalid SQL identifier/u);
  assert.equal(renderSql([{ rule: "sessions", subject: "a\nDROP TABLE user", statements: [] }]), "-- sessions: a_DROP_TABLE_user\n");
});

test("the plan CLI reads SQL exports, writes the reapply, review and orphan files, and prints only counts", async (t) => {
  const { directory, beforePath, restoredPath } = await drill(t);
  const file = (name) => path.join(directory, name);
  await writeFile(file("before.sql"), dumpSql(beforePath));
  await writeFile(file("restored.sql"), dumpSql(restoredPath));
  const { stdout } = await run(process.execPath, [
    REAPPLY, "plan", "--before", file("before.sql"), "--restored", file("restored.sql"),
    "--restore-point", "2026-12-11T09:00:00+09:00", "--incident", iso(INCIDENT),
    "--out", file("reapply.sql"), "--review", file("review.sql"), "--r2-orphans", file("orphans.txt"),
  ]);
  const summary = JSON.parse(stdout);
  assert.deepEqual([summary.actions["member-left"], summary.afterIncident["share-revoked"], summary.r2Orphans, summary.includeAfterIncident], [1, 1, 1, false]);
  assert.match(await readFile(file("reapply.sql"), "utf8"), new RegExp(`DELETE FROM member WHERE id = '${DRILL_IDS.leaverMember}'`, "u"));
  assert.match(await readFile(file("review.sql"), "utf8"), new RegExp(DRILL_IDS.incidentShare, "u"));
  assert.equal(await readFile(file("orphans.txt"), "utf8"), `${drillObjectKey(DRILL_IDS.upload)}\n`);
  assert.doesNotMatch(stdout, /@recovery-drill\.invalid/u);
});

test("the plan CLI rejects a missing argument and a time without a zone", async () => {
  await assert.rejects(run(process.execPath, [REAPPLY, "plan", "--before", "x.sql"]), /--restored is required/u);
  await assert.rejects(run(process.execPath, [REAPPLY, "plan", "--before", "x", "--restored", "y", "--restore-point", "2026-12-11T00:00", "--incident", "2026-12-11T01:00Z", "--out", "z"]), /--restore-point must be an ISO 8601 time with Z/u);
  await assert.rejects(run(process.execPath, [REAPPLY, "unknown"]), /usage: recovery-reapply\.mjs plan\|keys/u);
});

test("the keys command lists objects to back up, including files still in the cancellation window", async (t) => {
  const { beforePath, restoredPath } = await drill(t);
  assert.deepEqual(retainedObjectKeys(new DatabaseSync(restoredPath, { readOnly: true })), [drillObjectKey(DRILL_IDS.photo)]);
  const { stdout } = await run(process.execPath, [REAPPLY, "keys", "--snapshot", beforePath]);
  assert.equal(stdout, `${drillObjectKey(DRILL_IDS.photo)}\n`);
});

test("the drill CLI prints phase SQL, rejects unknown phases and exits non-zero when a check is NG", async (t) => {
  const { stdout } = await run(process.execPath, [DRILL, "seed", "--at", iso(SEEDED)]);
  assert.match(stdout, /INSERT INTO "organization"/u);
  assert.throws(() => drillSql("unknown", SEEDED), /unknown drill phase/u);
  const { restoredPath } = await drill(t);
  await assert.rejects(
    run(process.execPath, [DRILL, "check", "--snapshot", restoredPath]),
    (error) => error.code === 1 && /NG\t解除した共有が戻らない/u.test(error.stdout),
  );
});

test("the drill cleanup leaves every table empty", async () => {
  const database = await migratedDatabase();
  database.exec(drillSql("seed", SEEDED));
  database.exec(drillSql("revoke", IN_WINDOW));
  database.exec((await run(process.execPath, [DRILL, "cleanup"])).stdout);
  const tables = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all().map((entry) => entry.name);
  assert.deepEqual(tables.filter((table) => database.prepare(`SELECT COUNT(*) AS count FROM "${table}"`).get().count !== 0), []);
});

test("SQL の写しは読み取りの既定の上限（64 MiB）を超えても読み、壊れた SQL は読めない入力にする", async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "reapply-large-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const large = path.join(directory, "large.sql");
  await writeFile(large, `-- ${"x".repeat(DEFAULT_MAX_BYTES)}\nCREATE TABLE kept (id INTEGER);\n`);
  const database = openSnapshot(large, "--snapshot");
  t.after(() => database.close());
  assert.deepEqual(database.prepare("SELECT name FROM sqlite_schema").all().map(({ name }) => name), ["kept"]);
  const broken = path.join(directory, "broken.sql");
  await writeFile(broken, "CREATE TABL broken;\n");
  assert.throws(() => openSnapshot(broken, "--snapshot"), /^CliInputError: 入力を読めない: .*broken\.sql（--snapshot）: SQL として読めない（SQLite: SQL logic error）$/u);
  await writeFile(broken, "CREATE TABLE a (b TEXT);\nINSERT INTO a VALUES ('途中で切れた本文");
  assert.throws(() => openSnapshot(broken, "--snapshot"), (error) => error.message.endsWith("（--snapshot）: SQL として読めない（SQLite: SQL logic error）"));
});
