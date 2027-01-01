#!/usr/bin/env node
import { writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { requireInput } from "./cli-input.mjs";
import { insertSql, sql } from "./sql-literal.mjs";

export const DEFAULT_STOP_JPY = 3_000;
export const REVOKED_SHARE_GRACE_DAYS = 30;

export const LOWER_BOUND_SLACK_MS = 10 * 60_000;
const DAY_MS = 86_400_000;
const DEFAULT_CONVERSATION_RETENTION_DAYS = 365;
const ROLE_RANK = Object.freeze({ member: 0, admin: 1, owner: 2 });

export const RESTORED_AS_IS = Object.freeze({
  account: "パスワードを変える経路がアプリにない",
  ai_attempts: "T より後の実行は戻さない（RPO の範囲で失う）",
  ai_dispatch_outbox: "T より後の実行は戻さない（RPO の範囲で失う）",
  ai_dispatch_transaction_guards: "一時的な検査用の行",
  ai_generated_image_staging: "T より後の画像は戻さない。R2 は r2-orphans で消す",
  ai_idempotency_records: "T より後の実行は戻さない（RPO の範囲で失う）",
  ai_key_attempt_limits: "回数制限は時間で戻る",
  ai_run_events: "T より後の実行は戻さない（RPO の範囲で失う）",
  ai_run_history_preferences: "期限切れの題名は毎時の定時処理がまた消す。ピン留めは足す向きの操作",
  ai_run_inputs: "期限切れの本文は毎時の定時処理がまた消す",
  ai_run_results: "期限切れの本文は毎時の定時処理がまた消す",
  ai_runs: "T より後の実行は戻さない（RPO の範囲で失う）",
  artifact_usage_events: "利用の記録は足す向き。T より後の分は戻さない（RPO の範囲で失う）",
  artifact_versions: "下書きの版は足す向きの操作。期限切れの本文は毎時の定時処理が下書きと一緒にまた消す",
  artifacts: "保持期限切れは読み取り時に隠れる",
  auth_rate_limit_counters: "回数制限は時間で戻る",
  client_error_counts: "画面のエラーの件数は足す向き。T より後の分は戻さない（RPO の範囲で失う）",
  client_error_report_limits: "送信回数の上限は時間で戻る",
  content_idempotency_records: "冪等キーは期限で消える",
  content_transaction_guards: "一時的な検査用の行",
  deletion_tombstones: "退会と AI の入力の消去は、毎時の定時処理が期限からまた消して作り直す",
  drafts: "期限切れの本文は毎時の定時処理がまた消す",
  email_verification_challenges: "確認リンクは本人のメールにだけ届き、期限で切れる",
  export_jobs: "書き出しは期限で消える",
  file_initialize_idempotency_records: "冪等キーは期限で消える",
  invitation: "Better Auth の招待 API は閉じている",
  operator_audit_logs: "運用者の監査ログは足す向き",
  organization: "園の削除・停止を書く経路がない",
  organization_applications: "園の申請は足す向きの操作",
  organization_states: "園の状態を書き換える経路がない",
  private_file_lifecycle_guards: "一時的な検査用の行",
  quota_balances: "T より後の利用は戻さない（RPO の範囲で失う）",
  quota_reservations: "T より後の利用は戻さない（RPO の範囲で失う）",
  support_access_grant_resources: "閲覧の許可の対象は、許可と一緒に足すだけで書き換えない",
  support_access_grants: "閲覧の許可は足す向き。取消は consent_records の撤回で、consent-withdrawn がまた当てる。消した相談の内容は、毎時の定時処理がまた消す",
  tenant_invitation_deliveries: "送信記録は足す向き",
  tenant_transaction_guards: "一時的な検査用の行",
  two_factor_used_codes: "使用済みコードは数分で期限が切れる",
  usage_event_receipts: "T より後の利用は戻さない（RPO の範囲で失う）",
  usage_ledger: "T より後の利用は戻さない（RPO の範囲で失う）",
  usage_ledger_quantities: "T より後の利用は戻さない（RPO の範囲で失う）",
  usage_transaction_guards: "一時的な検査用の行",
  user_preferences: "ホームの並びは足す向きの操作",
  verification: "2段階認証のサインイン途中の行で、数分で期限が切れる",
});

const rows = (database, text, ...params) => database.prepare(text).all(...params);
const row = (database, text, ...params) => database.prepare(text).get(...params);
const has = (database, text, ...params) => row(database, text, ...params) !== undefined;
const iso = (epochMs) => new Date(epochMs).toISOString();

function missingRows(before, restored, table, keyColumn, sourceSql, ...params) {
  return rows(before, sourceSql, ...params)
    .filter((source) => !has(restored, `SELECT 1 FROM "${table}" WHERE "${keyColumn}" = ?`, source[keyColumn]))
    .map((source) => insertSql(table, source));
}

function copyLedger(before, restored, { eventType, auditAction, memberId, since, until }) {
  return [
    ...missingRows(before, restored, "membership_events", "id",
      "SELECT * FROM membership_events WHERE event_type = ? AND member_id_snapshot = ? AND occurred_at_ms > ? AND occurred_at_ms <= ? ORDER BY occurred_at_ms, id", eventType, memberId, since, until),
    ...missingRows(before, restored, "audit_logs", "id",
      "SELECT * FROM audit_logs WHERE action = ? AND target_id = ? AND created_at_ms > ? AND created_at_ms <= ? ORDER BY created_at_ms, id", auditAction, memberId, since, until),
  ];
}

function revokedShares(before, sinceMs) {
  const kept = rows(before, "SELECT id, status, revoked_at, delete_after FROM shared_artifacts WHERE status IN ('revoked', 'deleted') AND revoked_at > ? ORDER BY revoked_at, id", iso(sinceMs));
  const purged = rows(before, `SELECT target_id AS id, MAX(created_at_ms) AS revoked_at_ms FROM audit_logs AS audit
    WHERE action = 'shared_artifact.revoked' AND created_at_ms > ?
      AND NOT EXISTS (SELECT 1 FROM shared_artifacts AS share WHERE share.id = audit.target_id)
    GROUP BY target_id ORDER BY revoked_at_ms, target_id`, sinceMs)
    .map(({ id, revoked_at_ms: revokedAtMs }) => ({ id, status: "revoked", revoked_at: iso(revokedAtMs), delete_after: iso(revokedAtMs + REVOKED_SHARE_GRACE_DAYS * DAY_MS) }));
  return [...kept, ...purged];
}

function removesLastOwner(restored, plan, organizationId, memberId) {
  const removed = plan.removedOwners.get(organizationId) ?? new Set();
  const remaining = rows(restored, "SELECT id FROM member WHERE organization_id = ? AND role = 'owner'", organizationId)
    .filter((owner) => owner.id !== memberId && !removed.has(owner.id)).length;
  if (remaining === 0) return true;
  plan.removedOwners.set(organizationId, removed.add(memberId));
  return false;
}

function keepsOtherPendingDeletion(before, restored, userId) {
  return rows(restored, "SELECT id FROM deletion_jobs WHERE user_id = ? AND status = 'pending'", userId)
    .some((job) => !has(before, "SELECT 1 FROM deletion_jobs WHERE id = ? AND status = 'cancelled'", job.id));
}

function isLastActiveOwner(restored, userId) {
  return has(restored, `SELECT 1 FROM member AS own
    WHERE own.user_id = ? AND own.role = 'owner'
      AND NOT EXISTS (SELECT 1 FROM member AS other
        JOIN membership_states AS other_state ON other_state.member_id = other.id AND other_state.status = 'active'
        JOIN user_account_states AS other_account ON other_account.user_id = other.user_id AND other_account.status = 'active'
        WHERE other.organization_id = own.organization_id AND other.role = 'owner' AND other.user_id <> own.user_id)`, userId);
}

function shorteningCancelledAt(before, policy) {
  if (policy.pending_days === null || policy.pending_days >= policy.conversation_days) return null;
  return row(before, `SELECT created_at_ms FROM audit_logs WHERE action = 'retention.change_cancelled' AND organization_id = ? AND json_extract(result, '$.effective_at') = ?
    ORDER BY created_at_ms LIMIT 1`, policy.organization_id, policy.pending_effective_at)?.created_at_ms ?? null;
}

const RULES = Object.freeze([
  {
    name: "sessions",
    tables: ["session"],
    collect(_before, restored, window) {
      const { count } = row(restored, "SELECT COUNT(*) AS count FROM session WHERE created_at <= ?", window.incidentMs);
      if (count === 0) return [];
      return [{ subject: `${count} sessions`, at: window.restorePointMs, statements: [sql`DELETE FROM session WHERE created_at <= ${window.incidentMs}`] }];
    },
  },
  {
    name: "member-left",
    tables: ["member", "membership_states", "membership_events", "audit_logs"],
    collect(before, restored, window, plan) {
      return rows(before, "SELECT * FROM membership_events WHERE event_type = 'left' AND occurred_at_ms > ? ORDER BY occurred_at_ms, id", window.sinceMs)
        .flatMap((event) => {
          const member = row(restored, "SELECT role FROM member WHERE id = ? AND organization_id = ? AND user_id = ?", event.member_id_snapshot, event.organization_id, event.subject_user_id);
          if (member === undefined) return [];
          return [{
            subject: event.member_id_snapshot,
            at: event.occurred_at_ms,
            manual: member.role === "owner" && removesLastOwner(restored, plan, event.organization_id, event.member_id_snapshot),
            statements: [
              sql`DELETE FROM member WHERE id = ${event.member_id_snapshot} AND organization_id = ${event.organization_id} AND user_id = ${event.subject_user_id}`,
              ...copyLedger(before, restored, { eventType: "left", auditAction: "membership.left", memberId: event.member_id_snapshot, since: window.sinceMs, until: event.occurred_at_ms }),
            ],
          }];
        });
    },
  },
  {
    name: "role-downgraded",
    tables: ["member", "membership_states", "membership_events", "audit_logs"],
    collect(before, restored, window, plan) {
      return rows(before, `SELECT member.id, member.organization_id, member.role, MAX(event.occurred_at_ms) AS at
          FROM membership_events AS event JOIN member ON member.id = event.member_id_snapshot
          WHERE event.event_type = 'role_changed' AND event.occurred_at_ms > ?
          GROUP BY member.id ORDER BY at, member.id`, window.sinceMs)
        .flatMap((current) => {
          const member = row(restored, "SELECT role FROM member WHERE id = ?", current.id);
          if (member === undefined || ROLE_RANK[member.role] <= ROLE_RANK[current.role]) return [];
          return [{
            subject: current.id,
            at: current.at,
            manual: member.role === "owner" && removesLastOwner(restored, plan, current.organization_id, current.id),
            statements: [
              sql`UPDATE member SET role = ${current.role} WHERE id = ${current.id} AND role = ${member.role}`,
              sql`UPDATE membership_states SET version = version + 1, updated_at_ms = MAX(updated_at_ms, ${current.at}) WHERE member_id = ${current.id}`,
              ...copyLedger(before, restored, { eventType: "role_changed", auditAction: "membership.role_changed", memberId: current.id, since: window.sinceMs, until: current.at }),
            ],
          }];
        });
    },
  },
  {
    name: "share-revoked",
    tables: ["shared_artifacts", "audit_logs"],
    collect(before, restored, window) {
      return revokedShares(before, window.sinceMs)
        .filter((share) => has(restored, "SELECT 1 FROM shared_artifacts WHERE id = ? AND status = 'active'", share.id))
        .map((share) => ({
          subject: share.id,
          at: Date.parse(share.revoked_at),
          statements: [
            sql`UPDATE shared_artifacts SET status = ${share.status}, revoked_at = ${share.revoked_at}, delete_after = ${share.delete_after} WHERE id = ${share.id} AND status = 'active'`,
            ...missingRows(before, restored, "audit_logs", "id",
              "SELECT * FROM audit_logs WHERE action = 'shared_artifact.revoked' AND target_id = ? AND created_at_ms > ? ORDER BY created_at_ms, id", share.id, window.sinceMs),
          ],
        }));
    },
  },
  {
    name: "retention-shortening-cancelled",
    tables: ["organization_retention_policies", "audit_logs"],
    collect(before, restored) {
      return rows(restored, "SELECT * FROM organization_retention_policies ORDER BY organization_id").flatMap((policy) => {
        const cancelledAt = shorteningCancelledAt(before, policy);
        if (cancelledAt === null) return [];
        return [{
          subject: policy.organization_id,
          at: cancelledAt,
          statements: [
            sql`UPDATE organization_retention_policies SET pending_days = NULL, pending_effective_at = NULL, pending_requested_at = NULL, pending_requested_by_user_id = NULL, version = version + 1, updated_at = ${iso(cancelledAt)} WHERE organization_id = ${policy.organization_id} AND version = ${policy.version}`,
            ...missingRows(before, restored, "audit_logs", "id",
              "SELECT * FROM audit_logs WHERE action = 'retention.change_cancelled' AND organization_id = ? AND created_at_ms = ? ORDER BY id", policy.organization_id, cancelledAt),
          ],
        }];
      });
    },
  },
  {
    name: "retention-shortened",
    tables: ["organization_retention_policies"],
    collect(before, restored, window) {
      return rows(before, "SELECT * FROM organization_retention_policies ORDER BY organization_id").flatMap((policy) => {
        if (!has(restored, "SELECT 1 FROM organization WHERE id = ?", policy.organization_id)) return [];
        const stored = row(restored, "SELECT * FROM organization_retention_policies WHERE organization_id = ?", policy.organization_id)
          ?? { conversation_days: DEFAULT_CONVERSATION_RETENTION_DAYS, pending_days: null, version: 0 };
        const current = shorteningCancelledAt(before, stored) === null ? stored : { ...stored, pending_days: null, version: stored.version + 1 };
        const targets = [
          policy.conversation_days < current.conversation_days && Date.parse(policy.updated_at) > window.sinceMs
            ? { days: policy.conversation_days, effectiveAt: policy.updated_at, requestedAt: iso(Date.parse(policy.updated_at) - 1), requestedBy: "recovery-reapply" }
            : null,
          policy.pending_days !== null && policy.pending_days < Math.min(policy.conversation_days, current.conversation_days) && Date.parse(policy.pending_requested_at) > window.sinceMs
            ? { days: policy.pending_days, effectiveAt: policy.pending_effective_at, requestedAt: policy.pending_requested_at, requestedBy: policy.pending_requested_by_user_id }
            : null,
        ].filter((target) => target !== null && target.days < Math.min(current.conversation_days, current.pending_days ?? current.conversation_days));
        return targets.map((target, index) => ({
          subject: policy.organization_id,
          at: Date.parse(target.requestedAt),
          manual: index > 0 || current.pending_days !== null,
          statements: [current.version === 0
            ? insertSql("organization_retention_policies", {
              organization_id: policy.organization_id, conversation_days: DEFAULT_CONVERSATION_RETENTION_DAYS, pending_days: target.days,
              pending_effective_at: target.effectiveAt, pending_requested_at: target.requestedAt, pending_requested_by_user_id: target.requestedBy,
              version: 1, updated_at: policy.updated_at,
            })
            : sql`UPDATE organization_retention_policies SET pending_days = ${target.days}, pending_effective_at = ${target.effectiveAt}, pending_requested_at = ${target.requestedAt}, pending_requested_by_user_id = ${target.requestedBy}, version = version + 1, updated_at = ${policy.updated_at} WHERE organization_id = ${policy.organization_id} AND version = ${current.version}`],
        }));
      });
    },
  },
  {
    name: "consent-withdrawn",
    tables: ["consent_records", "feedback_submissions", "audit_logs"],
    collect(before, restored, window) {
      return rows(before, "SELECT id, withdrawn_at_ms FROM consent_records WHERE withdrawn_at_ms > ? ORDER BY withdrawn_at_ms, id", window.sinceMs)
        .filter((consent) => has(restored, "SELECT 1 FROM consent_records WHERE id = ? AND withdrawn_at_ms IS NULL", consent.id))
        .map((consent) => ({
          subject: consent.id,
          at: consent.withdrawn_at_ms,
          statements: [
            sql`UPDATE consent_records SET withdrawn_at_ms = MAX(recorded_at_ms, ${consent.withdrawn_at_ms}) WHERE id = ${consent.id} AND withdrawn_at_ms IS NULL`,
            sql`UPDATE feedback_submissions SET snapshot_content = NULL, snapshot_expires_at_ms = NULL, updated_at_ms = MAX(updated_at_ms, ${consent.withdrawn_at_ms}) WHERE consent_id = ${consent.id} AND snapshot_content IS NOT NULL`,
            ...missingRows(before, restored, "audit_logs", "id",
              "SELECT * FROM audit_logs WHERE action = 'support_access_grant.revoked' AND target_id IN (SELECT id FROM support_access_grants WHERE consent_id = ?) AND created_at_ms > ? ORDER BY created_at_ms, id", consent.id, window.sinceMs),
          ],
        }));
    },
  },
  {
    name: "account-deletion-cancelled",
    tables: ["deletion_jobs", "user_account_states"],
    collect(before, restored, window) {
      return rows(before, "SELECT id, user_id, cancelled_at_ms FROM deletion_jobs WHERE status = 'cancelled' AND cancelled_at_ms > ? ORDER BY cancelled_at_ms, id", window.sinceMs)
        .filter((job) => has(restored, "SELECT 1 FROM deletion_jobs WHERE id = ? AND status = 'pending'", job.id))
        .map((job) => ({
          subject: job.user_id,
          at: job.cancelled_at_ms,
          statements: [
            sql`UPDATE deletion_jobs SET status = 'cancelled', cancelled_at_ms = ${job.cancelled_at_ms} WHERE id = ${job.id} AND status = 'pending'`,
            sql`UPDATE user_account_states SET status = 'active', version = version + 1, updated_at_ms = MAX(updated_at_ms, ${job.cancelled_at_ms}) WHERE user_id = ${job.user_id} AND status = 'deleted' AND NOT EXISTS (SELECT 1 FROM deletion_jobs WHERE user_id = ${job.user_id} AND status = 'pending' AND id <> ${job.id})`,
          ],
        }));
    },
  },
  {
    name: "account-deletion-requested",
    tables: ["deletion_jobs", "user_account_states"],
    collect(before, restored, window) {
      return rows(before, "SELECT * FROM deletion_jobs WHERE status = 'pending' AND requested_at_ms > ? ORDER BY requested_at_ms, id", window.sinceMs)
        .filter((job) => !has(restored, "SELECT 1 FROM deletion_jobs WHERE id = ?", job.id))
        .filter((job) => has(restored, "SELECT 1 FROM user_account_states WHERE user_id = ?", job.user_id))
        .map((job) => ({
          subject: job.user_id,
          at: job.requested_at_ms,
          manual: keepsOtherPendingDeletion(before, restored, job.user_id) || isLastActiveOwner(restored, job.user_id),
          statements: [
            insertSql("deletion_jobs", job),
            sql`UPDATE user_account_states SET status = 'deleted', version = version + 1, updated_at_ms = MAX(updated_at_ms, ${job.requested_at_ms}) WHERE user_id = ${job.user_id} AND status = 'active'`,
          ],
        }));
    },
  },
  {
    name: "ai-key-changed",
    tables: ["organization_ai_credentials", "audit_logs"],
    collect(before, restored, window) {
      return rows(restored, "SELECT id, organization_id, provider, status FROM organization_ai_credentials ORDER BY id")
        .filter((credential) => !has(before, "SELECT 1 FROM organization_ai_credentials WHERE id = ? AND status = ?", credential.id, credential.status))
        .map((credential) => ({
          subject: credential.id,
          at: window.restorePointMs,
          statements: [
            sql`DELETE FROM organization_ai_credentials WHERE id = ${credential.id}`,
            ...missingRows(before, restored, "audit_logs", "id",
              "SELECT * FROM audit_logs WHERE action GLOB 'ai_key.*' AND organization_id = ? AND json_extract(result, '$.provider') = ? AND created_at_ms > ? ORDER BY created_at_ms, id",
              credential.organization_id, credential.provider, window.sinceMs),
          ],
        }));
    },
  },
  {
    name: "operator-removed",
    tables: ["platform_operators"],
    collect(before, restored, window) {
      const everyoneRemoved = !has(before, "SELECT 1 FROM platform_operators");
      return rows(restored, "SELECT user_id FROM platform_operators ORDER BY user_id")
        .filter((operator) => !has(before, "SELECT 1 FROM platform_operators WHERE user_id = ?", operator.user_id))
        .map((operator) => ({
          subject: operator.user_id,
          at: window.restorePointMs,
          manual: everyoneRemoved,
          statements: [sql`DELETE FROM platform_operators WHERE user_id = ${operator.user_id}`],
        }));
    },
  },
  {
    name: "invitation-revoked",
    tables: ["tenant_invitations"],
    collect(before, restored, window) {
      return rows(before, "SELECT id, revoked_at_ms FROM tenant_invitations WHERE status = 'revoked' AND revoked_at_ms > ? ORDER BY revoked_at_ms, id", window.sinceMs)
        .filter((invitation) => has(restored, "SELECT 1 FROM tenant_invitations WHERE id = ? AND status IN ('pending', 'expired')", invitation.id))
        .map((invitation) => ({
          subject: invitation.id,
          at: invitation.revoked_at_ms,
          statements: [sql`UPDATE tenant_invitations SET status = 'revoked', revoked_at_ms = MAX(created_at_ms, ${invitation.revoked_at_ms}), updated_at_ms = MAX(updated_at_ms, ${invitation.revoked_at_ms}) WHERE id = ${invitation.id} AND status IN ('pending', 'expired')`],
        }));
    },
  },
  {
    name: "file-deleted",
    tables: ["private_files", "private_file_deletion_receipts"],
    collect(before, restored, window) {
      return rows(before, "SELECT * FROM private_file_deletion_receipts WHERE status <> 'cancelled' AND requested_at_ms > ? ORDER BY requested_at_ms, id", window.sinceMs)
        .flatMap((receipt) => {
          const file = row(restored, "SELECT revision FROM private_files WHERE id = ? AND status = 'ready'", receipt.file_id);
          if (file === undefined) return [];
          const revision = Math.max(file.revision + 1, receipt.file_revision);
          const current = row(restored, "SELECT id FROM private_file_deletion_receipts WHERE file_id = ?", receipt.file_id);
          return [{
            subject: receipt.file_id,
            at: receipt.requested_at_ms,
            statements: [
              sql`UPDATE private_files SET status = 'deleted', deleted_at_ms = MAX(created_at_ms, ${receipt.requested_at_ms}), revision = ${revision}, updated_at_ms = MAX(updated_at_ms, ${receipt.requested_at_ms}) WHERE id = ${receipt.file_id} AND status = 'ready'`,
              current === undefined
                ? insertSql("private_file_deletion_receipts", { ...receipt, file_revision: revision })
                : sql`UPDATE private_file_deletion_receipts SET retention_expires_at_ms = ${receipt.retention_expires_at_ms}, file_revision = ${revision}, status = ${receipt.status}, requested_at_ms = ${receipt.requested_at_ms}, purge_at_ms = ${receipt.purge_at_ms}, cancelled_at_ms = ${receipt.cancelled_at_ms}, purged_at_ms = ${receipt.purged_at_ms}, revision = revision + 1, updated_at_ms = MAX(updated_at_ms, ${receipt.updated_at_ms}) WHERE id = ${current.id}`,
            ],
          }];
        });
    },
  },
  {
    name: "feature-suspended",
    tables: ["organization_feature_suspensions"],
    collect(before, restored, window) {
      return rows(before, "SELECT * FROM organization_feature_suspensions WHERE suspended_at_ms > ? ORDER BY suspended_at_ms, organization_id, feature_id", window.sinceMs)
        .filter((suspension) => has(restored, "SELECT 1 FROM organization WHERE id = ?", suspension.organization_id)
          && !has(restored, "SELECT 1 FROM organization_feature_suspensions WHERE organization_id = ? AND feature_id = ?", suspension.organization_id, suspension.feature_id))
        .map((suspension) => ({
          subject: `${suspension.organization_id}/${suspension.feature_id}`,
          at: suspension.suspended_at_ms,
          statements: [insertSql("organization_feature_suspensions", suspension)],
        }));
    },
  },
  {
    name: "cost-stop-lowered",
    tables: ["organization_cost_lines", "audit_logs"],
    collect(before, restored, window) {
      return rows(before, "SELECT * FROM organization_cost_lines WHERE updated_at_ms > ? ORDER BY updated_at_ms, organization_id", window.sinceMs)
        .filter((lines) => has(restored, "SELECT 1 FROM organization WHERE id = ?", lines.organization_id))
        .map((lines) => ({ lines, current: row(restored, "SELECT stop_jpy, version FROM organization_cost_lines WHERE organization_id = ?", lines.organization_id) }))
        .filter(({ lines, current }) => lines.stop_jpy < (current?.stop_jpy ?? DEFAULT_STOP_JPY))
        .map(({ lines, current }) => ({
          subject: lines.organization_id,
          at: lines.updated_at_ms,
          statements: [
            sql`DELETE FROM organization_cost_lines WHERE organization_id = ${lines.organization_id}`,
            insertSql("organization_cost_lines", { ...lines, version: Math.max(lines.version, (current?.version ?? 0) + 1) }),
            ...missingRows(before, restored, "audit_logs", "id",
              "SELECT * FROM audit_logs WHERE action = 'cost_lines.changed' AND organization_id = ? AND created_at_ms > ? AND created_at_ms <= ? ORDER BY created_at_ms, id",
              lines.organization_id, window.sinceMs, lines.updated_at_ms),
          ],
        }));
    },
  },
  {
    name: "quota-grant-revoked",
    tables: ["organization_quota_grants"],
    collect(before, restored, window) {
      return rows(before, "SELECT id, revoked_by_user_id, revoked_at_ms, revocation_reason FROM organization_quota_grants WHERE revoked_at_ms > ? ORDER BY revoked_at_ms, id", window.sinceMs)
        .filter((grant) => has(restored, "SELECT 1 FROM organization_quota_grants WHERE id = ? AND revoked_at_ms IS NULL", grant.id))
        .map((grant) => ({
          subject: grant.id,
          at: grant.revoked_at_ms,
          statements: [
            sql`UPDATE organization_quota_grants SET revoked_by_user_id = ${grant.revoked_by_user_id}, revoked_at_ms = ${grant.revoked_at_ms}, revocation_reason = ${grant.revocation_reason} WHERE id = ${grant.id} AND revoked_at_ms IS NULL AND expires_at_ms > ${grant.revoked_at_ms}`,
          ],
        }));
    },
  },
  {
    name: "two-factor-enabled",
    tables: ["user", "two_factor"],
    collect(before, restored, window) {
      return rows(before, "SELECT id, updated_at FROM user WHERE two_factor_enabled = 1 AND updated_at > ? ORDER BY updated_at, id", window.sinceMs)
        .filter((user) => has(restored, "SELECT 1 FROM user WHERE id = ? AND COALESCE(two_factor_enabled, 0) <> 1", user.id))
        .map((user) => ({
          subject: user.id,
          at: user.updated_at,
          statements: [
            sql`DELETE FROM two_factor WHERE user_id = ${user.id}`,
            ...rows(before, "SELECT * FROM two_factor WHERE user_id = ? ORDER BY id", user.id).map((factor) => insertSql("two_factor", factor)),
            sql`UPDATE user SET two_factor_enabled = 1, updated_at = MAX(updated_at, ${user.updated_at}) WHERE id = ${user.id}`,
          ],
        }));
    },
  },
]);

export const REAPPLY_RULES = Object.freeze(Object.fromEntries(RULES.map((rule) => [rule.name, Object.freeze([...rule.tables])])));

function validateWindow({ restorePointMs, incidentMs }) {
  if (!Number.isSafeInteger(restorePointMs) || !Number.isSafeInteger(incidentMs) || restorePointMs < LOWER_BOUND_SLACK_MS) {
    throw new RangeError("restore point and incident time must be epoch milliseconds");
  }
  if (restorePointMs >= incidentMs) throw new RangeError("restore point must be before the incident time");
  return Object.freeze({ restorePointMs, incidentMs, sinceMs: restorePointMs - LOWER_BOUND_SLACK_MS });
}

function objectKeys(database) {
  return new Set(rows(database, "SELECT object_key FROM private_files UNION SELECT object_key FROM ai_generated_image_staging").map((entry) => entry.object_key));
}

export function retainedObjectKeys(database) {
  return rows(database, `SELECT object_key FROM private_files WHERE status = 'ready'
    UNION SELECT file.object_key FROM private_files AS file
      JOIN private_file_deletion_receipts AS receipt ON receipt.file_id = file.id
      WHERE file.status = 'deleted' AND receipt.status IN ('requested', 'purging', 'purge_failed')
    UNION SELECT object_key FROM ai_generated_image_staging WHERE status IN ('staging', 'published')
    ORDER BY object_key`).map((entry) => entry.object_key);
}

function requireSameTables(before, restored) {
  const tableNames = (database) => rows(database, "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT GLOB 'sqlite_*' ORDER BY name").map((table) => table.name);
  const present = new Set(tableNames(restored));
  const missing = tableNames(before).filter((name) => !present.has(name));
  if (missing.length > 0) throw new Error(`戻した D1 に無い表がある: ${missing.join(", ")}。戻した D1 に未適用の migration を当ててから export し直す`);
}

export function planReapply(before, restored, window) {
  const checked = validateWindow(window);
  requireSameTables(before, restored);
  const context = { removedOwners: new Map() };
  const items = RULES.flatMap((rule) => rule.collect(before, restored, checked, context).map((item) => Object.freeze({ rule: rule.name, manual: false, ...item })));
  const restoredKeys = objectKeys(restored);
  return Object.freeze({
    window: checked,
    actions: Object.freeze(items.filter((item) => !item.manual && item.at <= checked.incidentMs)),
    afterIncident: Object.freeze(items.filter((item) => !item.manual && item.at > checked.incidentMs)),
    manual: Object.freeze(items.filter((item) => item.manual)),
    r2Orphans: Object.freeze([...objectKeys(before)].filter((key) => !restoredKeys.has(key)).sort()),
  });
}

function countByRule(items) {
  const counts = Object.fromEntries(RULES.map((rule) => [rule.name, 0]));
  for (const item of items) counts[item.rule] += 1;
  return counts;
}

export function summarize(plan) {
  return {
    restorePoint: iso(plan.window.restorePointMs),
    incident: iso(plan.window.incidentMs),
    actions: countByRule(plan.actions),
    afterIncident: countByRule(plan.afterIncident),
    manual: countByRule(plan.manual),
    r2Orphans: plan.r2Orphans.length,
  };
}

const commentSafe = (text) => text.replace(/[^\w./:@-]/gu, "_");

export function renderSql(items) {
  return items.flatMap((item) => [`-- ${item.rule}: ${commentSafe(item.subject)}`, ...item.statements.map((statement) => `${statement};`)])
    .map((line) => `${line}\n`)
    .join("");
}

export function renderReview(plan) {
  const section = (title, items) => [`-- ${title}`, ...renderSql(items).split("\n").filter((line) => line !== "").map((line) => (line.startsWith("-- ") ? line : `-- ${line}`))];
  return [
    ...section("after-incident: 事故時刻より後の取り消し。通常の操作と確かめた文だけを別ファイルに写して当てる", plan.afterIncident),
    ...section("manual: そのまま当てると園のオーナーか運営者がいなくなる、保持期間の予約が重なる、または退会の申し込みが重なる（古い申し込みの消去日が早い）。園や本人と相談して決める", plan.manual),
  ].map((line) => `${line}\n`).join("");
}

function checkedDatabase(database, check) {
  try {
    check(database);
    return database;
  } catch (error) {
    database.close();
    throw error;
  }
}

const snapshotFromSql = (source) => checkedDatabase(new DatabaseSync(":memory:", { enableForeignKeyConstraints: false }), (database) => {
  try {
    database.exec(source);
  } catch (error) {
    throw new Error(`SQL として読めない（SQLite: ${error.errstr}）`);
  }
});
const snapshotFromFile = (_stats, file) => checkedDatabase(new DatabaseSync(file, { readOnly: true }), (database) => database.prepare("SELECT count(*) FROM sqlite_schema").get());

export function openSnapshot(file, label) {
  if (file.endsWith(".sql")) return requireInput(label, file, { kind: "text", maxBytes: Number.POSITIVE_INFINITY, parse: snapshotFromSql });
  return requireInput(label, file, { kind: "file-stats", parse: snapshotFromFile });
}

const ZONED_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/u;

export function parseZonedTime(name, value) {
  const epochMs = ZONED_TIME.test(value ?? "") ? Date.parse(value) : Number.NaN;
  if (!Number.isSafeInteger(epochMs)) throw new RangeError(`--${name} must be an ISO 8601 time with Z or an offset such as +09:00`);
  return epochMs;
}

const lines = (keys) => keys.map((key) => `${key}\n`).join("");

function requireOptions(values, names) {
  for (const name of names) {
    if (values[name] === undefined) throw new Error(`--${name} is required`);
  }
}

function runPlan(values) {
  requireOptions(values, ["before", "restored", "restore-point", "incident", "out"]);
  const window = {
    restorePointMs: parseZonedTime("restore-point", values["restore-point"]),
    incidentMs: parseZonedTime("incident", values.incident),
  };
  const plan = planReapply(openSnapshot(values.before, "--before"), openSnapshot(values.restored, "--restored"), window);
  const includeAfterIncident = values["include-after-incident"] === true;
  writeFileSync(values.out, renderSql(includeAfterIncident ? [...plan.actions, ...plan.afterIncident] : plan.actions));
  if (values.review !== undefined) writeFileSync(values.review, renderReview(plan));
  if (values["r2-orphans"] !== undefined) writeFileSync(values["r2-orphans"], lines(plan.r2Orphans));
  console.log(JSON.stringify({ ...summarize(plan), includeAfterIncident }, null, 2));
}

function runKeys(values) {
  requireOptions(values, ["snapshot"]);
  process.stdout.write(lines(retainedObjectKeys(openSnapshot(values.snapshot, "--snapshot"))));
}

const COMMANDS = Object.freeze({ plan: runPlan, keys: runKeys });

function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      before: { type: "string" },
      restored: { type: "string" },
      "restore-point": { type: "string" },
      incident: { type: "string" },
      out: { type: "string" },
      review: { type: "string" },
      "r2-orphans": { type: "string" },
      "include-after-incident": { type: "boolean" },
      snapshot: { type: "string" },
    },
    strict: true,
  });
  const command = COMMANDS[positionals[0] ?? ""];
  if (command === undefined) throw new Error(`usage: recovery-reapply.mjs ${Object.keys(COMMANDS).join("|")} [options]`);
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
