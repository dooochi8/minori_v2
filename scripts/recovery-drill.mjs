#!/usr/bin/env node
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { openSnapshot } from "./recovery-reapply.mjs";

const DAY_MS = 86_400_000;
const SHA = "a".repeat(64);
const PREFIX = "recovery-drill";

export const DRILL_IDS = Object.freeze({
  organization: `${PREFIX}-garden`,
  owner: `${PREFIX}-owner`,
  leaver: `${PREFIX}-leaver`,
  suspended: `${PREFIX}-suspended`,
  consenter: `${PREFIX}-consenter`,
  ownerMember: `${PREFIX}-member-owner`,
  leaverMember: `${PREFIX}-member-leaver`,
  suspendedMember: `${PREFIX}-member-suspended`,
  session: `${PREFIX}-session`,
  revokedShare: `${PREFIX}-share-revoked`,
  incidentShare: `${PREFIX}-share-incident`,
  consent: `${PREFIX}-consent`,
  invitation: `${PREFIX}-invitation`,
  photo: `${PREFIX}-photo`,
  upload: `${PREFIX}-upload`,
  leftEvent: `${PREFIX}-event-left`,
  leftAudit: `${PREFIX}-audit-left`,
  shareAudit: `${PREFIX}-audit-share`,
  receipt: `${PREFIX}-receipt`,
});

const ids = DRILL_IDS;

export function drillObjectKey(fileId) {
  return `private/${encodeURIComponent(ids.organization)}/${encodeURIComponent(ids.owner)}/${fileId}.png`;
}

function literal(value) {
  if (value === null) return "NULL";
  if (typeof value === "number" && Number.isSafeInteger(value)) return String(value);
  if (typeof value === "string") return `'${value.replaceAll("'", "''")}'`;
  throw new TypeError(`unsupported SQL value: ${typeof value}`);
}

function insert(table, row) {
  const columns = Object.keys(row);
  return `INSERT INTO "${table}" (${columns.map((column) => `"${column}"`).join(", ")}) VALUES (${columns.map((column) => literal(row[column])).join(", ")});`;
}

function file(id, status, atMs) {
  const verified = status === "ready"
    ? { object_version: "drill", object_etag: "drill", size_bytes: 68, sha256: SHA }
    : {};
  return insert("private_files", {
    id, object_key: drillObjectKey(id), organization_id: ids.organization, owner_user_id: ids.owner, status,
    extension: "png", content_type: "image/png", max_bytes: 5_242_880, upload_expires_at_ms: atMs + 600_000,
    retention_expires_at_ms: atMs + 90 * DAY_MS, ...verified, revision: 1, created_at_ms: atMs, updated_at_ms: atMs,
  });
}

function seed(atMs) {
  const at = new Date(atMs).toISOString();
  const members = [[ids.ownerMember, ids.owner, "owner"], [ids.leaverMember, ids.leaver, "member"], [ids.suspendedMember, ids.suspended, "member"]];
  return [
    ...[ids.owner, ids.leaver, ids.suspended, ids.consenter].map((id) => insert("user", {
      id, name: id, email: `${id}@recovery-drill.invalid`, email_verified: 1, created_at: atMs, updated_at: atMs,
    })),
    insert("organization", { id: ids.organization, name: "復旧演習園", slug: ids.organization, created_at: atMs }),
    ...members.flatMap(([memberId, userId, role]) => [
      insert("member", { id: memberId, organization_id: ids.organization, user_id: userId, role, created_at: atMs }),
      insert("membership_states", { member_id: memberId, organization_id: ids.organization, user_id: userId, status: "active", version: 1, created_at_ms: atMs, updated_at_ms: atMs }),
    ]),
    insert("session", { id: ids.session, expires_at: atMs + 30 * DAY_MS, token: `${ids.session}-token`, created_at: atMs, updated_at: atMs, user_id: ids.leaver }),
    ...[ids.revokedShare, ids.incidentShare].map((id) => insert("shared_artifacts", {
      id, organization_id: ids.organization, author_user_id: ids.leaver, author_member_id: ids.leaverMember, feature_id: "mail",
      visibility: "organization", status: "active", text: "復旧演習の共有", created_at: at, retention_expires_at: new Date(atMs + 90 * DAY_MS).toISOString(),
    })),
    insert("organization_retention_policies", { organization_id: ids.organization, conversation_days: 90, version: 1, updated_at: at }),
    insert("consent_records", { id: ids.consent, user_id: ids.consenter, purpose: "child_photo", resource_scope: ids.organization, consent_version: "drill", recorded_at_ms: atMs }),
    insert("tenant_invitations", {
      id: ids.invitation, organization_id: ids.organization, recipient_email: "invitee@recovery-drill.invalid", role: "member", status: "pending",
      token_hash: SHA, token_version: 1, expires_at_ms: atMs + 7 * DAY_MS, created_at_ms: atMs, updated_at_ms: atMs, inviter_id: ids.owner,
    }),
    file(ids.photo, "ready", atMs),
  ];
}

function revocations(atMs) {
  const at = new Date(atMs).toISOString();
  return [
    `DELETE FROM member WHERE id = ${literal(ids.leaverMember)};`,
    insert("membership_events", {
      id: ids.leftEvent, operation_id: ids.leftEvent, payload_hash: "drill", organization_id: ids.organization, subject_user_id: ids.leaver,
      actor_user_id: ids.leaver, member_id_snapshot: ids.leaverMember, event_type: "left", previous_status: "active", next_status: "left",
      previous_role: "member", next_role: "member", occurred_at_ms: atMs, recorded_at_ms: atMs,
    }),
    insert("audit_logs", { id: ids.leftAudit, organization_id: ids.organization, actor_user_id: ids.leaver, action: "membership.left", target_type: "membership", target_id: ids.leaverMember, result: "success", created_at_ms: atMs }),
    `UPDATE membership_states SET status = 'suspended', version = version + 1, updated_at_ms = ${atMs} WHERE member_id = ${literal(ids.suspendedMember)};`,
    `UPDATE shared_artifacts SET status = 'revoked', revoked_at = ${literal(at)}, delete_after = ${literal(new Date(atMs + 30 * DAY_MS).toISOString())} WHERE id = ${literal(ids.revokedShare)};`,
    insert("audit_logs", { id: ids.shareAudit, organization_id: ids.organization, actor_user_id: ids.owner, action: "shared_artifact.revoked", target_type: "shared_artifact", target_id: ids.revokedShare, result: "{}", created_at_ms: atMs }),
    `UPDATE organization_retention_policies SET conversation_days = 30, version = 2, updated_at = ${literal(at)} WHERE organization_id = ${literal(ids.organization)};`,
    `UPDATE consent_records SET withdrawn_at_ms = ${atMs} WHERE id = ${literal(ids.consent)};`,
    `UPDATE tenant_invitations SET status = 'revoked', revoked_at_ms = ${atMs}, updated_at_ms = ${atMs} WHERE id = ${literal(ids.invitation)};`,
    insert("private_file_deletion_receipts", {
      id: ids.receipt, file_id: ids.photo, organization_id: ids.organization, owner_user_id: ids.owner, object_key: drillObjectKey(ids.photo),
      retention_expires_at_ms: atMs + 89 * DAY_MS, file_revision: 2, status: "requested", requested_at_ms: atMs, purge_at_ms: atMs + DAY_MS, updated_at_ms: atMs,
    }),
    `UPDATE private_files SET status = 'deleted', deleted_at_ms = ${atMs}, revision = 2, updated_at_ms = ${atMs} WHERE id = ${literal(ids.photo)};`,
    file(ids.upload, "pending", atMs),
  ];
}

function incident(atMs) {
  const at = new Date(atMs).toISOString();
  return [
    `UPDATE shared_artifacts SET status = 'revoked', revoked_at = ${literal(at)}, delete_after = ${literal(new Date(atMs + 30 * DAY_MS).toISOString())} WHERE id = ${literal(ids.incidentShare)} AND status = 'active';`,
  ];
}

function cleanup() {
  const organization = literal(ids.organization);
  const users = [ids.owner, ids.leaver, ids.suspended, ids.consenter].map(literal).join(", ");
  return [
    `DELETE FROM private_file_deletion_receipts WHERE organization_id = ${organization};`,
    `DELETE FROM private_files WHERE organization_id = ${organization};`,
    `DELETE FROM tenant_invitations WHERE organization_id = ${organization};`,
    `DELETE FROM shared_artifacts WHERE organization_id = ${organization};`,
    `DELETE FROM organization_retention_policies WHERE organization_id = ${organization};`,
    `DELETE FROM membership_events WHERE organization_id = ${organization};`,
    `DELETE FROM audit_logs WHERE organization_id = ${organization};`,
    `DELETE FROM member WHERE organization_id = ${organization};`,
    `DELETE FROM organization WHERE id = ${organization};`,
    `DELETE FROM user WHERE id IN (${users});`,
  ];
}

export const DRILL_PHASES = Object.freeze({ seed, window: revocations, incident, cleanup });

export function drillSql(phase, atMs) {
  const build = DRILL_PHASES[phase];
  if (build === undefined) throw new RangeError(`unknown drill phase: ${phase}`);
  if (!Number.isSafeInteger(atMs) || atMs < 0) throw new RangeError("drill time must be epoch milliseconds");
  return `${build(atMs).join("\n")}\n`;
}

const EXPECTED_AFTER_REAPPLY = Object.freeze([
  ["退園した利用者の所属が戻らない", "SELECT COUNT(*) AS value FROM member WHERE id = ?", [ids.leaverMember], 0],
  ["退園の記録が残る", "SELECT COUNT(*) AS value FROM membership_events WHERE id = ?", [ids.leftEvent], 1],
  ["停止した所属が停止のまま", "SELECT status AS value FROM membership_states WHERE member_id = ?", [ids.suspendedMember], "suspended"],
  ["ログイン中のセッションが残らない", "SELECT COUNT(*) AS value FROM session WHERE id = ?", [ids.session], 0],
  ["解除した共有が戻らない", "SELECT status AS value FROM shared_artifacts WHERE id = ?", [ids.revokedShare], "revoked"],
  ["事故の後の変更は再適用しない", "SELECT status AS value FROM shared_artifacts WHERE id = ?", [ids.incidentShare], "active"],
  ["短くした保持期間が戻らない", "SELECT conversation_days AS value FROM organization_retention_policies WHERE organization_id = ?", [ids.organization], 30],
  ["撤回した同意が戻らない", "SELECT COUNT(*) AS value FROM consent_records WHERE id = ? AND withdrawn_at_ms IS NOT NULL", [ids.consent], 1],
  ["取り消した招待が戻らない", "SELECT status AS value FROM tenant_invitations WHERE id = ?", [ids.invitation], "revoked"],
  ["削除したファイルが戻らない", "SELECT status AS value FROM private_files WHERE id = ?", [ids.photo], "deleted"],
]);

export function checkDrill(database) {
  return EXPECTED_AFTER_REAPPLY.map(([label, sql, params, expected]) => {
    const actual = database.prepare(sql).get(...params)?.value ?? null;
    return Object.freeze({ label, expected, actual, ok: actual === expected });
  });
}

function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { at: { type: "string" }, snapshot: { type: "string" } },
    strict: true,
  });
  const [command] = positionals;
  if (command === "check") {
    if (values.snapshot === undefined) throw new Error("--snapshot is required");
    const results = checkDrill(openSnapshot(values.snapshot));
    for (const result of results) console.log(`${result.ok ? "ok" : "NG"}\t${result.label}\t期待 ${result.expected}\t実際 ${result.actual}`);
    if (results.some((result) => !result.ok)) process.exitCode = 1;
    return;
  }
  if (command === "keys") {
    console.log([drillObjectKey(ids.photo), drillObjectKey(ids.upload)].join("\n"));
    return;
  }
  const atMs = command === "cleanup" ? 0 : Date.parse(values.at ?? "");
  process.stdout.write(drillSql(command ?? "", atMs));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
