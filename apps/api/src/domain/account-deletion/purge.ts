import { LAST_OWNER_OF_ANY_ORGANIZATION } from "./requests.js";

const PURGE_BATCH = 2;

export type AccountPurgeTreatment = "deleted" | "cascade_from_user" | "cleared_from_user" | "cascade_from_parent" | "kept_as_garden_record";

export const ACCOUNT_PURGE_COVERAGE: Readonly<Record<string, AccountPurgeTreatment>> = {
  "account.user_id": "cascade_from_user",
  "ai_generated_image_staging.user_id": "deleted",
  "ai_idempotency_records.user_id": "cascade_from_parent",
  "ai_run_history_preferences.user_id": "cascade_from_parent",
  "ai_run_inputs.user_id": "cascade_from_parent",
  "ai_run_results.user_id": "cascade_from_parent",
  "ai_runs.user_id": "deleted",
  "artifact_versions.saved_by": "cascade_from_parent",
  "artifacts.user_id": "deleted",
  "audit_logs.actor_user_id": "kept_as_garden_record",
  "consent_records.user_id": "cascade_from_user",
  "content_idempotency_records.user_id": "deleted",
  "deletion_jobs.user_id": "kept_as_garden_record",
  "deletion_tombstones.user_id": "kept_as_garden_record",
  "drafts.user_id": "deleted",
  "email_verification_challenges.user_id": "cascade_from_user",
  "export_jobs.user_id": "cascade_from_user",
  "feedback_submissions.user_id": "cascade_from_user",
  "file_initialize_idempotency_records.user_id": "deleted",
  "invitation.inviter_id": "cascade_from_user",
  "member.user_id": "deleted",
  "membership_events.actor_user_id": "kept_as_garden_record",
  "membership_events.subject_user_id": "kept_as_garden_record",
  "membership_states.user_id": "cascade_from_user",
  "operator_audit_logs.operator_user_id": "kept_as_garden_record",
  "organization_ai_credentials.registered_by_user_id": "cleared_from_user",
  "organization_applications.applicant_user_id": "cascade_from_user",
  "organization_applications.decided_by_user_id": "kept_as_garden_record",
  "organization_feature_suspensions.suspended_by_user_id": "kept_as_garden_record",
  "organization_quota_grants.granted_by_user_id": "kept_as_garden_record",
  "organization_quota_grants.revoked_by_user_id": "kept_as_garden_record",
  "organization_retention_policies.pending_requested_by_user_id": "kept_as_garden_record",
  "platform_operators.user_id": "cascade_from_user",
  "private_file_deletion_receipts.owner_user_id": "deleted",
  "private_files.owner_user_id": "deleted",
  "quota_balances.user_id": "kept_as_garden_record",
  "quota_reservations.user_id": "kept_as_garden_record",
  "session.user_id": "cascade_from_user",
  "shared_artifacts.author_user_id": "deleted",
  "support_access_grants.grantor_user_id": "cascade_from_user",
  "support_access_grants.operator_user_id": "cascade_from_user",
  "tenant_invitation_deliveries.actor_user_id": "deleted",
  "tenant_invitations.inviter_id": "deleted",
  "tenant_invitations.recipient_email": "deleted",
  "two_factor.user_id": "cascade_from_user",
  "two_factor_used_codes.user_id": "cascade_from_user",
  "usage_ledger.user_id": "kept_as_garden_record",
  "user_account_states.user_id": "cascade_from_user",
  "user_preferences.user_id": "cascade_from_user",
};
const R2_DELETE_BATCH = 1_000;

export interface AccountPurgeFailure {
  readonly jobId: string;
  readonly error: unknown;
}

export interface AccountPurgeSummary {
  readonly due: number;
  readonly purged: number;
  readonly failures: readonly AccountPurgeFailure[];
}

interface DueRequest {
  readonly id: string;
  readonly user_id: string;
}

type ObjectDeleter = Pick<R2Bucket, "delete">;

const OBJECT_KEYS = `SELECT object_key FROM private_files WHERE owner_user_id = ?1
  UNION SELECT object_key FROM private_file_deletion_receipts WHERE owner_user_id = ?1
  UNION SELECT object_key FROM ai_generated_image_staging WHERE user_id = ?1`;

function isoFromEpochMs(column: string): string {
  return `strftime('%Y-%m-%dT%H:%M:%fZ', ${column} / 1000.0, 'unixepoch')`;
}

function purgeStatements(database: D1Database, request: DueRequest, nowEpochMs: number): D1PreparedStatement[] {
  const owned = "EXISTS (SELECT 1 FROM deletion_jobs WHERE id = ?2 AND user_id = ?1 AND status = 'pending' AND purge_at_ms <= ?3)";
  const statement = (text: string) => database.prepare(text).bind(request.user_id, request.id, nowEpochMs);
  return [
    statement(`DELETE FROM shared_artifacts WHERE author_user_id = ?1 AND ${owned}`),
    statement(`DELETE FROM ai_runs WHERE user_id = ?1 AND ${owned}`),
    statement(`DELETE FROM drafts WHERE user_id = ?1 AND ${owned}`),
    statement(`DELETE FROM artifacts WHERE user_id = ?1 AND ${owned}`),
    statement(`DELETE FROM ai_generated_image_staging WHERE user_id = ?1 AND ${owned}`),
    statement(`DELETE FROM private_file_lifecycle_guards WHERE deletion_receipt_id IN
      (SELECT id FROM private_file_deletion_receipts WHERE owner_user_id = ?1) AND ${owned}`),
    statement(`DELETE FROM private_file_deletion_receipts WHERE owner_user_id = ?1 AND ${owned}`),
    statement(`DELETE FROM private_files WHERE owner_user_id = ?1 AND ${owned}`),
    statement(`DELETE FROM file_initialize_idempotency_records WHERE user_id = ?1 AND ${owned}`),
    statement(`DELETE FROM content_idempotency_records WHERE user_id = ?1 AND ${owned}`),
    statement(`DELETE FROM tenant_invitation_deliveries WHERE (actor_user_id = ?1 OR invitation_id IN
      (SELECT id FROM tenant_invitations WHERE inviter_id = ?1)) AND ${owned}`),
    statement(`DELETE FROM tenant_invitation_deliveries WHERE invitation_id IN
      (SELECT id FROM tenant_invitations WHERE recipient_email = (SELECT email FROM user WHERE id = ?1)) AND ${owned}`),
    statement(`DELETE FROM tenant_invitations WHERE (inviter_id = ?1
      OR recipient_email = (SELECT email FROM user WHERE id = ?1)) AND ${owned}`),
    statement(`DELETE FROM member WHERE user_id = ?1 AND ${owned}`),
    statement(`DELETE FROM user WHERE id = ?1 AND ${owned}`),
    statement(`INSERT INTO deletion_tombstones (id, organization_id, user_id, resource_type, resource_id, cause,
        requested_at, cancellation_deadline, purge_due_at, d1_completed_at, backup_expires_at, job_id)
      SELECT 'account:' || ?1 || ':user_request', NULL, ?1, 'account', ?1, 'user_request',
        ${isoFromEpochMs("job.requested_at_ms")}, ${isoFromEpochMs("job.purge_at_ms")}, ${isoFromEpochMs("job.purge_at_ms")},
        ${isoFromEpochMs("?3")}, NULL, ?2
      FROM deletion_jobs AS job WHERE job.id = ?2 AND ${owned}
      ON CONFLICT DO NOTHING`),
    statement(`UPDATE deletion_jobs SET status = 'purged', purged_at_ms = ?3
      WHERE id = ?2 AND user_id = ?1 AND status = 'pending' AND purge_at_ms <= ?3`),
  ];
}

async function deleteObjects(bucket: ObjectDeleter, keys: readonly string[]): Promise<void> {
  for (let start = 0; start < keys.length; start += R2_DELETE_BATCH) {
    await bucket.delete(keys.slice(start, start + R2_DELETE_BATCH));
  }
}

async function purgeOne(
  database: D1Database,
  bucket: ObjectDeleter | undefined,
  request: DueRequest,
  nowEpochMs: number,
): Promise<void> {
  const ownership = await database.prepare(`SELECT ${LAST_OWNER_OF_ANY_ORGANIZATION} AS last_owner`).bind(request.user_id).first<{ last_owner: number }>();
  if (ownership?.last_owner !== 0) throw new Error("ACCOUNT_PURGE_LAST_OWNER");
  const keys = await database.prepare(OBJECT_KEYS).bind(request.user_id).all<{ object_key: string }>();
  const objectKeys = keys.results.map((row) => row.object_key);
  if (objectKeys.length > 0) {
    if (bucket === undefined) throw new Error("ACCOUNT_PURGE_BUCKET_UNAVAILABLE");
    await deleteObjects(bucket, objectKeys);
  }
  await database.batch(purgeStatements(database, request, nowEpochMs));
}

async function recordFailedAttempt(database: D1Database, request: DueRequest, nowEpochMs: number): Promise<void> {
  await database
    .prepare("UPDATE deletion_jobs SET last_purge_attempt_at_ms = ?3 WHERE id = ?1 AND user_id = ?2 AND status = 'pending'")
    .bind(request.id, request.user_id, nowEpochMs)
    .run();
}

export async function purgeDueAccountDeletions(
  database: D1Database,
  bucket: ObjectDeleter | undefined,
  nowEpochMs: number,
): Promise<AccountPurgeSummary> {
  const due = await database
    .prepare(`SELECT id, user_id FROM deletion_jobs WHERE scope = 'account' AND status = 'pending' AND purge_at_ms <= ?
      ORDER BY COALESCE(last_purge_attempt_at_ms, 0), purge_at_ms, id LIMIT ${PURGE_BATCH}`)
    .bind(nowEpochMs)
    .all<DueRequest>();
  let purged = 0;
  const failures: AccountPurgeFailure[] = [];
  for (const request of due.results) {
    try {
      await purgeOne(database, bucket, request, nowEpochMs);
      purged += 1;
    } catch (error) {
      failures.push({ jobId: request.id, error });
      await recordFailedAttempt(database, request, nowEpochMs);
    }
  }
  return { due: due.results.length, purged, failures };
}
