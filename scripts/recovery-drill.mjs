#!/usr/bin/env node
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { openSnapshot, parseZonedTime } from "./recovery-reapply.mjs";
import { insertSql, sql } from "./sql-literal.mjs";

const DAY_MS = 86_400_000;
const SHA = "a".repeat(64);
const PREFIX = "recovery-drill";

export const DRILL_IDS = Object.freeze({
  organization: `${PREFIX}-garden`,
  owner: `${PREFIX}-owner`,
  leaver: `${PREFIX}-leaver`,
  admin: `${PREFIX}-admin`,
  consenter: `${PREFIX}-consenter`,
  ownerMember: `${PREFIX}-member-owner`,
  leaverMember: `${PREFIX}-member-leaver`,
  adminMember: `${PREFIX}-member-admin`,
  session: `${PREFIX}-session`,
  revokedShare: `${PREFIX}-share-revoked`,
  incidentShare: `${PREFIX}-share-incident`,
  oldShare: `${PREFIX}-share-old`,
  consent: `${PREFIX}-consent`,
  invitation: `${PREFIX}-invitation`,
  photo: `${PREFIX}-photo`,
  upload: `${PREFIX}-upload`,
  leftEvent: `${PREFIX}-event-left`,
  roleEvent: `${PREFIX}-event-role`,
  leftAudit: `${PREFIX}-audit-left`,
  shareAudit: `${PREFIX}-audit-share`,
  receipt: `${PREFIX}-receipt`,
  twoFactor: `${PREFIX}-two-factor`,
  quotaGrant: `${PREFIX}-quota-grant`,
  deletedAiKey: `${PREFIX}-ai-key-deleted`,
  stoppedAiKey: `${PREFIX}-ai-key-stopped`,
  costLinesAudit: `${PREFIX}-audit-cost-lines`,
});

export function drillObjectKey(fileId) {
  return `private/${encodeURIComponent(DRILL_IDS.organization)}/${encodeURIComponent(DRILL_IDS.owner)}/${fileId}.png`;
}

const isoDays = (atMs, days) => new Date(atMs + days * DAY_MS).toISOString();

function file(id, status, atMs) {
  const verified = status === "ready" ? { object_version: "drill", object_etag: "drill", size_bytes: 68, sha256: SHA } : {};
  return insertSql("private_files", {
    id, object_key: drillObjectKey(id), organization_id: DRILL_IDS.organization, owner_user_id: DRILL_IDS.owner, status,
    extension: "png", content_type: "image/png", max_bytes: 5_242_880, upload_expires_at_ms: atMs + 600_000,
    retention_expires_at_ms: atMs + 90 * DAY_MS, ...verified, revision: 1, created_at_ms: atMs, updated_at_ms: atMs,
  });
}

function share(id, createdAtMs) {
  return insertSql("shared_artifacts", {
    id, organization_id: DRILL_IDS.organization, author_user_id: DRILL_IDS.leaver, author_member_id: DRILL_IDS.leaverMember, feature_id: "mail",
    visibility: "organization", status: "active", text: "復旧演習の共有", created_at: isoDays(createdAtMs, 0), retention_expires_at: isoDays(createdAtMs, 90),
  });
}

function aiKey(id, provider, atMs) {
  return insertSql("organization_ai_credentials", {
    id, organization_id: DRILL_IDS.organization, provider, ciphertext: "recoverydrillciphertext0", iv: "recoverydrilliv0", key_version: 1,
    status: "usable", state_version: 1, registered_by_user_id: DRILL_IDS.owner, registered_at_ms: atMs, confirmed_at_ms: atMs,
    paid_key_confirmed_at_ms: provider === "google" ? atMs : null,
  });
}

function seed(atMs) {
  const members = [[DRILL_IDS.ownerMember, DRILL_IDS.owner, "owner"], [DRILL_IDS.leaverMember, DRILL_IDS.leaver, "member"], [DRILL_IDS.adminMember, DRILL_IDS.admin, "admin"]];
  return [
    ...[DRILL_IDS.owner, DRILL_IDS.leaver, DRILL_IDS.admin, DRILL_IDS.consenter].map((id) => insertSql("user", {
      id, name: id, email: `${id}@recovery-drill.invalid`, email_verified: 1, created_at: atMs, updated_at: atMs,
    })),
    insertSql("organization", { id: DRILL_IDS.organization, name: "復旧演習園", slug: DRILL_IDS.organization, created_at: atMs }),
    ...members.flatMap(([memberId, userId, role]) => [
      insertSql("member", { id: memberId, organization_id: DRILL_IDS.organization, user_id: userId, role, created_at: atMs }),
      insertSql("membership_states", { member_id: memberId, organization_id: DRILL_IDS.organization, user_id: userId, status: "active", version: 1, created_at_ms: atMs, updated_at_ms: atMs }),
    ]),
    insertSql("session", { id: DRILL_IDS.session, expires_at: atMs + 30 * DAY_MS, token: `${DRILL_IDS.session}-token`, created_at: atMs, updated_at: atMs, user_id: DRILL_IDS.leaver }),
    share(DRILL_IDS.revokedShare, atMs),
    share(DRILL_IDS.incidentShare, atMs),
    share(DRILL_IDS.oldShare, atMs - 60 * DAY_MS),
    insertSql("organization_retention_policies", { organization_id: DRILL_IDS.organization, conversation_days: 90, version: 1, updated_at: isoDays(atMs, 0) }),
    insertSql("consent_records", { id: DRILL_IDS.consent, user_id: DRILL_IDS.consenter, purpose: "child_photo", resource_scope: DRILL_IDS.organization, consent_version: "drill", recorded_at_ms: atMs }),
    insertSql("tenant_invitations", {
      id: DRILL_IDS.invitation, organization_id: DRILL_IDS.organization, recipient_email: "invitee@recovery-drill.invalid", role: "member", status: "pending",
      token_hash: SHA, token_version: 1, expires_at_ms: atMs + 7 * DAY_MS, created_at_ms: atMs, updated_at_ms: atMs, inviter_id: DRILL_IDS.owner,
    }),
    file(DRILL_IDS.photo, "ready", atMs),
    insertSql("organization_quota_grants", {
      id: DRILL_IDS.quotaGrant, organization_id: DRILL_IDS.organization, feature_id: "mail", user_credits: 10, reason: "復旧演習",
      granted_by_user_id: DRILL_IDS.owner, granted_at_ms: atMs, expires_at_ms: atMs + 30 * DAY_MS,
    }),
    aiKey(DRILL_IDS.deletedAiKey, "anthropic", atMs),
    aiKey(DRILL_IDS.stoppedAiKey, "google", atMs),
  ];
}

function membershipEvent(id, userId, memberId, eventType, roles, atMs) {
  return insertSql("membership_events", {
    id, operation_id: id, payload_hash: "drill", organization_id: DRILL_IDS.organization, subject_user_id: userId, actor_user_id: DRILL_IDS.owner,
    member_id_snapshot: memberId, event_type: eventType, previous_status: "active", next_status: eventType === "left" ? "left" : "active",
    previous_role: roles[0], next_role: roles[1], occurred_at_ms: atMs, recorded_at_ms: atMs,
  });
}

function revokeShare(id, atMs) {
  return sql`UPDATE shared_artifacts SET status = 'revoked', revoked_at = ${isoDays(atMs, 0)}, delete_after = ${isoDays(atMs, 30)} WHERE id = ${id} AND status = 'active'`;
}

function revoke(atMs) {
  return [
    sql`DELETE FROM member WHERE id = ${DRILL_IDS.leaverMember}`,
    membershipEvent(DRILL_IDS.leftEvent, DRILL_IDS.leaver, DRILL_IDS.leaverMember, "left", ["member", "member"], atMs),
    insertSql("audit_logs", { id: DRILL_IDS.leftAudit, organization_id: DRILL_IDS.organization, actor_user_id: DRILL_IDS.leaver, action: "membership.left", target_type: "membership", target_id: DRILL_IDS.leaverMember, result: "success", created_at_ms: atMs }),
    sql`UPDATE member SET role = 'member' WHERE id = ${DRILL_IDS.adminMember}`,
    membershipEvent(DRILL_IDS.roleEvent, DRILL_IDS.admin, DRILL_IDS.adminMember, "role_changed", ["admin", "member"], atMs),
    revokeShare(DRILL_IDS.revokedShare, atMs),
    insertSql("audit_logs", { id: DRILL_IDS.shareAudit, organization_id: DRILL_IDS.organization, actor_user_id: DRILL_IDS.owner, action: "shared_artifact.revoked", target_type: "shared_artifact", target_id: DRILL_IDS.revokedShare, result: "{}", created_at_ms: atMs }),
    sql`UPDATE shared_artifacts SET retention_expires_at = strftime('%Y-%m-%dT%H:%M:%fZ', created_at, '+30 days') WHERE organization_id = ${DRILL_IDS.organization}`,
    sql`UPDATE organization_retention_policies SET conversation_days = 30, pending_days = NULL, pending_effective_at = NULL, pending_requested_at = NULL, pending_requested_by_user_id = NULL, version = version + 1, updated_at = ${isoDays(atMs, 0)} WHERE organization_id = ${DRILL_IDS.organization}`,
    sql`UPDATE consent_records SET withdrawn_at_ms = ${atMs} WHERE id = ${DRILL_IDS.consent}`,
    sql`UPDATE tenant_invitations SET status = 'revoked', revoked_at_ms = ${atMs}, updated_at_ms = ${atMs} WHERE id = ${DRILL_IDS.invitation}`,
    insertSql("private_file_deletion_receipts", {
      id: DRILL_IDS.receipt, file_id: DRILL_IDS.photo, organization_id: DRILL_IDS.organization, owner_user_id: DRILL_IDS.owner, object_key: drillObjectKey(DRILL_IDS.photo),
      retention_expires_at_ms: atMs + 89 * DAY_MS, file_revision: 2, status: "requested", requested_at_ms: atMs, purge_at_ms: atMs + DAY_MS, updated_at_ms: atMs,
    }),
    sql`UPDATE private_files SET status = 'deleted', deleted_at_ms = ${atMs}, revision = 2, updated_at_ms = ${atMs} WHERE id = ${DRILL_IDS.photo}`,
    file(DRILL_IDS.upload, "pending", atMs),
    insertSql("organization_feature_suspensions", { organization_id: DRILL_IDS.organization, feature_id: "mail", reason: "復旧演習", suspended_by_user_id: DRILL_IDS.owner, suspended_at_ms: atMs }),
    insertSql("organization_cost_lines", { organization_id: DRILL_IDS.organization, warning_jpy: 500, stop_jpy: 500, version: 1, updated_at_ms: atMs }),
    insertSql("audit_logs", { id: DRILL_IDS.costLinesAudit, organization_id: DRILL_IDS.organization, actor_user_id: DRILL_IDS.owner, action: "cost_lines.changed", target_type: "organization", target_id: DRILL_IDS.organization, result: "{}", created_at_ms: atMs }),
    insertSql("two_factor", { id: DRILL_IDS.twoFactor, secret: "drill-secret", backup_codes: "drill-codes", user_id: DRILL_IDS.consenter, verified: 1, failed_verification_count: 0 }),
    sql`UPDATE user SET two_factor_enabled = 1, updated_at = ${atMs} WHERE id = ${DRILL_IDS.consenter}`,
    sql`UPDATE organization_quota_grants SET revoked_by_user_id = ${DRILL_IDS.owner}, revoked_at_ms = ${atMs}, revocation_reason = '復旧演習' WHERE id = ${DRILL_IDS.quotaGrant}`,
    sql`DELETE FROM organization_ai_credentials WHERE id = ${DRILL_IDS.deletedAiKey}`,
    sql`UPDATE organization_ai_credentials SET status = 'needs_check', state_version = state_version + 1, last_failure_kind = 'key_rejected', last_failure_at_ms = ${atMs} WHERE id = ${DRILL_IDS.stoppedAiKey}`,
  ];
}

function incident(atMs) {
  return [revokeShare(DRILL_IDS.incidentShare, atMs)];
}

function cleanup() {
  return [
    ...["private_file_deletion_receipts", "private_files", "tenant_invitations", "shared_artifacts", "membership_events", "audit_logs", "member"]
      .map((table) => `DELETE FROM "${table}" WHERE organization_id = ${sql`${DRILL_IDS.organization}`}`),
    sql`DELETE FROM organization WHERE id = ${DRILL_IDS.organization}`,
    `DELETE FROM user WHERE id IN (${[DRILL_IDS.owner, DRILL_IDS.leaver, DRILL_IDS.admin, DRILL_IDS.consenter].map((id) => sql`${id}`).join(", ")})`,
  ];
}

const PHASES = Object.freeze({ seed, revoke, incident });

export function drillSql(phase, atMs) {
  const build = phase === "cleanup" ? cleanup : PHASES[phase];
  if (build === undefined) throw new RangeError(`unknown drill phase: ${phase}`);
  if (!Number.isSafeInteger(atMs) || atMs < 0) throw new RangeError("drill time must be epoch milliseconds");
  return build(atMs).map((statement) => `${statement};\n`).join("");
}

const DRILL_CHECKS = Object.freeze([
  { label: "退園した利用者の所属が戻らない", sql: "SELECT COUNT(*) AS value FROM member WHERE id = ?", params: [DRILL_IDS.leaverMember], expected: 0 },
  { label: "退園の記録が残る", sql: "SELECT COUNT(*) AS value FROM membership_events WHERE id = ?", params: [DRILL_IDS.leftEvent], expected: 1 },
  { label: "下げた役割が戻らない", sql: "SELECT role AS value FROM member WHERE id = ?", params: [DRILL_IDS.adminMember], expected: "member" },
  { label: "事故より前のセッションが残らない", sql: "SELECT COUNT(*) AS value FROM session WHERE id = ?", params: [DRILL_IDS.session], expected: 0 },
  { label: "解除した共有が戻らない", sql: "SELECT status AS value FROM shared_artifacts WHERE id = ?", params: [DRILL_IDS.revokedShare], expected: "revoked" },
  { label: "事故の後の変更は確認なしに再適用しない", sql: "SELECT status AS value FROM shared_artifacts WHERE id = ?", params: [DRILL_IDS.incidentShare], expected: "active" },
  {
    label: "短くした保持期間がいま効いている",
    sql: `SELECT CASE WHEN pending_days IS NOT NULL AND pending_effective_at <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN MIN(pending_days, conversation_days) ELSE conversation_days END AS value
      FROM organization_retention_policies WHERE organization_id = ?`,
    params: [DRILL_IDS.organization],
    expected: 30,
  },
  { label: "撤回した同意が戻らない", sql: "SELECT COUNT(*) AS value FROM consent_records WHERE id = ? AND withdrawn_at_ms IS NOT NULL", params: [DRILL_IDS.consent], expected: 1 },
  { label: "取り消した招待が戻らない", sql: "SELECT status AS value FROM tenant_invitations WHERE id = ?", params: [DRILL_IDS.invitation], expected: "revoked" },
  { label: "削除したファイルが戻らない", sql: "SELECT status AS value FROM private_files WHERE id = ?", params: [DRILL_IDS.photo], expected: "deleted" },
  { label: "止めた機能が止まったまま", sql: "SELECT COUNT(*) AS value FROM organization_feature_suspensions WHERE organization_id = ? AND feature_id = 'mail'", params: [DRILL_IDS.organization], expected: 1 },
  { label: "下げた止める額が元の高い額に戻らない", sql: "SELECT stop_jpy AS value FROM organization_cost_lines WHERE organization_id = ?", params: [DRILL_IDS.organization], expected: 500 },
  { label: "取り消した一時追加枠が戻らない", sql: "SELECT COUNT(*) AS value FROM organization_quota_grants WHERE id = ? AND revoked_at_ms IS NOT NULL", params: [DRILL_IDS.quotaGrant], expected: 1 },
  { label: "消した・止まったAPIキーが使える状態に戻らない", sql: "SELECT COUNT(*) AS value FROM organization_ai_credentials WHERE organization_id = ?", params: [DRILL_IDS.organization], expected: 0 },
  { label: "有効にした2段階認証が外れない", sql: "SELECT two_factor_enabled AS value FROM user WHERE id = ?", params: [DRILL_IDS.consenter], expected: 1 },
]);

export function checkDrill(database) {
  return DRILL_CHECKS.map((check) => {
    const actual = database.prepare(check.sql).get(...check.params)?.value ?? null;
    return Object.freeze({ label: check.label, expected: check.expected, actual, ok: actual === check.expected });
  });
}

const COMMANDS = Object.freeze({
  check(values) {
    if (values.snapshot === undefined) throw new Error("--snapshot is required");
    const results = checkDrill(openSnapshot(values.snapshot, "--snapshot"));
    for (const result of results) console.log(`${result.ok ? "ok" : "NG"}\t${result.label}\t期待 ${result.expected}\t実際 ${result.actual}`);
    if (results.some((result) => !result.ok)) process.exitCode = 1;
  },
  keys() {
    console.log([drillObjectKey(DRILL_IDS.photo), drillObjectKey(DRILL_IDS.upload)].join("\n"));
  },
  cleanup() {
    process.stdout.write(drillSql("cleanup", 0));
  },
  ...Object.fromEntries(Object.keys(PHASES).map((phase) => [phase, (values) => process.stdout.write(drillSql(phase, parseZonedTime("at", values.at)))])),
});

function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { at: { type: "string" }, snapshot: { type: "string" } },
    strict: true,
  });
  const command = COMMANDS[positionals[0] ?? ""];
  if (command === undefined) throw new Error(`usage: recovery-drill.mjs ${Object.keys(COMMANDS).join("|")} [--at <ISO>] [--snapshot <file>]`);
  command(values);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
