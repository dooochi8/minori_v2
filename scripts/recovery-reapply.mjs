#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

export const RESTORED_AS_IS = "restored-as-is";

export const TABLE_RECOVERY_POLICY = Object.freeze({
  account: RESTORED_AS_IS,
  ai_attempts: RESTORED_AS_IS,
  ai_dispatch_outbox: RESTORED_AS_IS,
  ai_dispatch_transaction_guards: RESTORED_AS_IS,
  ai_generated_image_staging: RESTORED_AS_IS,
  ai_idempotency_records: RESTORED_AS_IS,
  ai_run_events: RESTORED_AS_IS,
  ai_run_history_preferences: RESTORED_AS_IS,
  ai_run_inputs: RESTORED_AS_IS,
  ai_run_results: RESTORED_AS_IS,
  ai_runs: RESTORED_AS_IS,
  artifact_versions: RESTORED_AS_IS,
  artifacts: RESTORED_AS_IS,
  audit_logs: "member-left",
  auth_rate_limit_counters: RESTORED_AS_IS,
  consent_records: "consent-withdrawn",
  content_idempotency_records: RESTORED_AS_IS,
  content_transaction_guards: RESTORED_AS_IS,
  drafts: RESTORED_AS_IS,
  email_verification_challenges: RESTORED_AS_IS,
  export_jobs: RESTORED_AS_IS,
  file_initialize_idempotency_records: RESTORED_AS_IS,
  invitation: RESTORED_AS_IS,
  member: "member-left",
  membership_events: "member-left",
  membership_states: "membership-suspended",
  operator_audit_logs: RESTORED_AS_IS,
  organization: RESTORED_AS_IS,
  organization_applications: RESTORED_AS_IS,
  organization_feature_suspensions: RESTORED_AS_IS,
  organization_retention_policies: "retention-policy",
  organization_states: RESTORED_AS_IS,
  platform_operators: RESTORED_AS_IS,
  private_file_deletion_receipts: "file-deleted",
  private_file_lifecycle_guards: RESTORED_AS_IS,
  private_files: "file-deleted",
  quota_balances: RESTORED_AS_IS,
  quota_reservations: RESTORED_AS_IS,
  session: "sessions",
  shared_artifacts: "share-revoked",
  tenant_invitation_deliveries: RESTORED_AS_IS,
  tenant_invitations: "invitation-revoked",
  tenant_transaction_guards: RESTORED_AS_IS,
  two_factor: RESTORED_AS_IS,
  two_factor_used_codes: RESTORED_AS_IS,
  usage_event_receipts: RESTORED_AS_IS,
  usage_ledger: RESTORED_AS_IS,
  usage_ledger_quantities: RESTORED_AS_IS,
  usage_transaction_guards: RESTORED_AS_IS,
  user: RESTORED_AS_IS,
  user_account_states: RESTORED_AS_IS,
  user_preferences: RESTORED_AS_IS,
  verification: RESTORED_AS_IS,
});

const IDENTIFIER = /^[a-z_][a-z0-9_]*$/u;

function identifier(name) {
  if (!IDENTIFIER.test(name)) throw new TypeError(`invalid SQL identifier: ${name}`);
  return `"${name}"`;
}

function statement(sql, params = []) {
  return Object.freeze({ sql, params: Object.freeze([...params]) });
}

function insertRow(table, row) {
  const columns = Object.keys(row);
  return statement(
    `INSERT INTO ${identifier(table)} (${columns.map(identifier).join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
    columns.map((column) => row[column]),
  );
}

function exists(database, sql, params) {
  return database.prepare(sql).get(...params) !== undefined;
}

function isoOf(epochMs) {
  return new Date(epochMs).toISOString();
}

function validateWindow(window) {
  const { restorePointMs, incidentMs } = window;
  if (!Number.isSafeInteger(restorePointMs) || !Number.isSafeInteger(incidentMs) || restorePointMs < 0) {
    throw new RangeError("restore point and incident time must be epoch milliseconds");
  }
  if (restorePointMs >= incidentMs) throw new RangeError("restore point must be before the incident time");
  return Object.freeze({ restorePointMs, incidentMs, restorePoint: isoOf(restorePointMs), incident: isoOf(incidentMs) });
}

function copyMissingAuditLogs(before, restored, action, targetId, window) {
  return before
    .prepare("SELECT * FROM audit_logs WHERE action = ? AND target_id = ? AND created_at_ms > ? AND created_at_ms <= ? ORDER BY created_at_ms, id")
    .all(action, targetId, window.restorePointMs, window.incidentMs)
    .filter((row) => !exists(restored, "SELECT 1 FROM audit_logs WHERE id = ?", [row.id]))
    .map((row) => insertRow("audit_logs", { ...row }));
}

const RULES = Object.freeze([
  {
    name: "sessions",
    collect(_before, restored) {
      const count = restored.prepare("SELECT COUNT(*) AS count FROM session").get().count;
      return count === 0 ? [] : [{ subject: `${count} sessions`, statements: [statement("DELETE FROM session")] }];
    },
  },
  {
    name: "member-left",
    collect(before, restored, window) {
      return before
        .prepare("SELECT * FROM membership_events WHERE event_type = 'left' AND occurred_at_ms > ? AND occurred_at_ms <= ? ORDER BY occurred_at_ms, id")
        .all(window.restorePointMs, window.incidentMs)
        .filter((event) => !exists(restored, "SELECT 1 FROM membership_events WHERE id = ?", [event.id])
          || exists(restored, "SELECT 1 FROM member WHERE id = ?", [event.member_id_snapshot]))
        .map((event) => ({
          subject: event.member_id_snapshot,
          statements: [
            statement("DELETE FROM member WHERE id = ? AND organization_id = ? AND user_id = ?", [event.member_id_snapshot, event.organization_id, event.subject_user_id]),
            ...(exists(restored, "SELECT 1 FROM membership_events WHERE id = ?", [event.id]) ? [] : [insertRow("membership_events", { ...event })]),
            ...copyMissingAuditLogs(before, restored, "membership.left", event.member_id_snapshot, window),
          ],
        }));
    },
  },
  {
    name: "membership-suspended",
    collect(before, restored, window) {
      return before
        .prepare("SELECT member_id, updated_at_ms FROM membership_states WHERE status = 'suspended' AND updated_at_ms > ? AND updated_at_ms <= ? ORDER BY member_id")
        .all(window.restorePointMs, window.incidentMs)
        .filter((row) => exists(restored, "SELECT 1 FROM membership_states WHERE member_id = ? AND status = 'active'", [row.member_id]))
        .map((row) => ({
          subject: row.member_id,
          statements: [statement(
            "UPDATE membership_states SET status = 'suspended', version = version + 1, updated_at_ms = MAX(updated_at_ms, ?) WHERE member_id = ? AND status = 'active'",
            [row.updated_at_ms, row.member_id],
          )],
        }));
    },
  },
  {
    name: "share-revoked",
    collect(before, restored, window) {
      return before
        .prepare("SELECT id, status, revoked_at, delete_after FROM shared_artifacts WHERE status IN ('revoked', 'deleted') AND revoked_at > ? AND revoked_at <= ? ORDER BY revoked_at, id")
        .all(window.restorePoint, window.incident)
        .filter((row) => exists(restored, "SELECT 1 FROM shared_artifacts WHERE id = ? AND status = 'active'", [row.id]))
        .map((row) => ({
          subject: row.id,
          statements: [
            statement(
              "UPDATE shared_artifacts SET status = ?, revoked_at = ?, delete_after = ? WHERE id = ? AND status = 'active'",
              [row.status, row.revoked_at, row.delete_after, row.id],
            ),
            ...copyMissingAuditLogs(before, restored, "shared_artifact.revoked", row.id, window),
          ],
        }));
    },
  },
  {
    name: "retention-policy",
    collect(before, restored, window) {
      return before
        .prepare("SELECT * FROM organization_retention_policies WHERE updated_at > ? AND updated_at <= ? ORDER BY organization_id")
        .all(window.restorePoint, window.incident)
        .flatMap((row) => {
          if (!exists(restored, "SELECT 1 FROM organization WHERE id = ?", [row.organization_id])) return [];
          const current = restored.prepare("SELECT version FROM organization_retention_policies WHERE organization_id = ?").get(row.organization_id);
          if (current === undefined) return [{ subject: row.organization_id, statements: [insertRow("organization_retention_policies", { ...row })] }];
          if (current.version >= row.version) return [];
          return [{
            subject: row.organization_id,
            statements: [statement(
              "UPDATE organization_retention_policies SET conversation_days = ?, pending_days = ?, pending_effective_at = ?, pending_requested_at = ?, pending_requested_by_user_id = ?, version = ?, updated_at = ? WHERE organization_id = ? AND version = ?",
              [row.conversation_days, row.pending_days, row.pending_effective_at, row.pending_requested_at, row.pending_requested_by_user_id, row.version, row.updated_at, row.organization_id, current.version],
            )],
          }];
        });
    },
  },
  {
    name: "consent-withdrawn",
    collect(before, restored, window) {
      return before
        .prepare("SELECT id, withdrawn_at_ms FROM consent_records WHERE withdrawn_at_ms > ? AND withdrawn_at_ms <= ? ORDER BY withdrawn_at_ms, id")
        .all(window.restorePointMs, window.incidentMs)
        .filter((row) => exists(restored, "SELECT 1 FROM consent_records WHERE id = ? AND withdrawn_at_ms IS NULL", [row.id]))
        .map((row) => ({
          subject: row.id,
          statements: [statement("UPDATE consent_records SET withdrawn_at_ms = ? WHERE id = ? AND withdrawn_at_ms IS NULL", [row.withdrawn_at_ms, row.id])],
        }));
    },
  },
  {
    name: "invitation-revoked",
    collect(before, restored, window) {
      return before
        .prepare("SELECT id, revoked_at_ms FROM tenant_invitations WHERE status = 'revoked' AND revoked_at_ms > ? AND revoked_at_ms <= ? ORDER BY revoked_at_ms, id")
        .all(window.restorePointMs, window.incidentMs)
        .filter((row) => exists(restored, "SELECT 1 FROM tenant_invitations WHERE id = ? AND status IN ('pending', 'expired')", [row.id]))
        .map((row) => ({
          subject: row.id,
          statements: [statement(
            "UPDATE tenant_invitations SET status = 'revoked', revoked_at_ms = MAX(created_at_ms, ?), updated_at_ms = MAX(updated_at_ms, ?) WHERE id = ? AND status IN ('pending', 'expired')",
            [row.revoked_at_ms, row.revoked_at_ms, row.id],
          )],
        }));
    },
  },
  {
    name: "file-deleted",
    collect(before, restored, window) {
      return before
        .prepare("SELECT * FROM private_file_deletion_receipts WHERE status <> 'cancelled' AND requested_at_ms > ? AND requested_at_ms <= ? ORDER BY requested_at_ms, id")
        .all(window.restorePointMs, window.incidentMs)
        .filter((receipt) => exists(restored, "SELECT 1 FROM private_files WHERE id = ? AND status = 'ready'", [receipt.file_id]))
        .map((receipt) => ({
          subject: receipt.file_id,
          statements: [
            statement(
              "UPDATE private_files SET status = 'deleted', deleted_at_ms = MAX(created_at_ms, ?), revision = revision + 1, updated_at_ms = MAX(updated_at_ms, ?) WHERE id = ? AND status = 'ready'",
              [receipt.requested_at_ms, receipt.requested_at_ms, receipt.file_id],
            ),
            ...(exists(restored, "SELECT 1 FROM private_file_deletion_receipts WHERE file_id = ?", [receipt.file_id])
              ? []
              : [insertRow("private_file_deletion_receipts", { ...receipt })]),
          ],
        }));
    },
  },
]);

export const REAPPLY_RULES = Object.freeze(RULES.map((rule) => rule.name));

function objectKeys(database) {
  return new Set([
    ...database.prepare("SELECT object_key FROM private_files").all().map((row) => row.object_key),
    ...database.prepare("SELECT object_key FROM ai_generated_image_staging").all().map((row) => row.object_key),
  ]);
}

export function planReapply(before, restored, window) {
  const checked = validateWindow(window);
  const actions = RULES.flatMap((rule) => rule.collect(before, restored, checked).map((action) => Object.freeze({ rule: rule.name, ...action })));
  const restoredKeys = objectKeys(restored);
  const r2Orphans = [...objectKeys(before)].filter((key) => !restoredKeys.has(key)).sort();
  const redeleted = new Set(actions.filter((action) => action.rule === "file-deleted").map((action) => action.subject));
  const liveObjectKeys = restored.prepare("SELECT id, object_key FROM private_files WHERE status = 'ready' ORDER BY object_key").all()
    .filter((row) => !redeleted.has(row.id))
    .map((row) => row.object_key);
  return Object.freeze({
    window: checked,
    actions: Object.freeze(actions),
    r2Orphans: Object.freeze(r2Orphans),
    liveObjectKeys: Object.freeze(liveObjectKeys),
  });
}

export function summarize(plan) {
  const counts = Object.fromEntries(REAPPLY_RULES.map((name) => [name, 0]));
  for (const action of plan.actions) counts[action.rule] += 1;
  return {
    restorePoint: plan.window.restorePoint,
    incident: plan.window.incident,
    actions: counts,
    statements: plan.actions.reduce((total, action) => total + action.statements.length, 0),
    r2Orphans: plan.r2Orphans.length,
    liveObjectKeys: plan.liveObjectKeys.length,
  };
}

export function applyPlan(database, plan) {
  database.exec("BEGIN");
  try {
    for (const action of plan.actions) {
      for (const { sql, params } of action.statements) database.prepare(sql).run(...params);
    }
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}

function literal(value) {
  if (value === null) return "NULL";
  if (typeof value === "number" && Number.isSafeInteger(value)) return String(value);
  if (typeof value === "string") return `'${value.replaceAll("'", "''")}'`;
  throw new TypeError(`unsupported SQL value: ${typeof value}`);
}

export function renderSql(plan) {
  const lines = [`-- recovery reapply: restore point ${plan.window.restorePoint}, incident ${plan.window.incident}`];
  for (const action of plan.actions) {
    lines.push(`-- ${action.rule}: ${action.subject}`);
    for (const { sql, params } of action.statements) {
      let index = 0;
      lines.push(`${sql.replaceAll("?", () => literal(params[index++]))};`);
      if (index !== params.length) throw new Error("SQL placeholders and parameters do not match");
    }
  }
  return `${lines.join("\n")}\n`;
}

export function openSnapshot(path) {
  if (path.endsWith(".sql")) {
    const database = new DatabaseSync(":memory:", { enableForeignKeyConstraints: false });
    database.exec(readFileSync(path, "utf8"));
    return database;
  }
  return new DatabaseSync(path, { readOnly: true });
}

function epochOf(name, value) {
  const epochMs = Date.parse(value ?? "");
  if (!Number.isSafeInteger(epochMs)) throw new RangeError(`--${name} must be an ISO 8601 time with a time zone`);
  return epochMs;
}

function main() {
  const { values } = parseArgs({
    options: {
      before: { type: "string" },
      restored: { type: "string" },
      "restore-point": { type: "string" },
      incident: { type: "string" },
      out: { type: "string" },
      "r2-orphans": { type: "string" },
      "live-keys": { type: "string" },
    },
    strict: true,
  });
  for (const name of ["before", "restored", "restore-point", "incident", "out"]) {
    if (values[name] === undefined) throw new Error(`--${name} is required`);
  }
  const plan = planReapply(openSnapshot(values.before), openSnapshot(values.restored), {
    restorePointMs: epochOf("restore-point", values["restore-point"]),
    incidentMs: epochOf("incident", values.incident),
  });
  writeFileSync(values.out, renderSql(plan));
  const lines = (keys) => keys.map((key) => `${key}\n`).join("");
  if (values["r2-orphans"] !== undefined) writeFileSync(values["r2-orphans"], lines(plan.r2Orphans));
  if (values["live-keys"] !== undefined) writeFileSync(values["live-keys"], lines(plan.liveObjectKeys));
  console.log(JSON.stringify(summarize(plan), null, 2));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
