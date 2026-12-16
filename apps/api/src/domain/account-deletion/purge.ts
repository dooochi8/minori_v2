const PURGE_BATCH = 10;
const R2_DELETE_BATCH = 1_000;

export interface AccountPurgeSummary {
  readonly due: number;
  readonly purged: number;
  readonly failed: number;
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
    statement(`DELETE FROM tenant_invitations WHERE inviter_id = ?1 AND ${owned}`),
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
  const keys = await database.prepare(OBJECT_KEYS).bind(request.user_id).all<{ object_key: string }>();
  const objectKeys = keys.results.map((row) => row.object_key);
  if (objectKeys.length > 0) {
    if (bucket === undefined) throw new Error("ACCOUNT_PURGE_BUCKET_UNAVAILABLE");
    await deleteObjects(bucket, objectKeys);
  }
  await database.batch(purgeStatements(database, request, nowEpochMs));
}

export async function purgeDueAccountDeletions(
  database: D1Database,
  bucket: ObjectDeleter | undefined,
  nowEpochMs: number,
): Promise<AccountPurgeSummary> {
  const due = await database
    .prepare(`SELECT id, user_id FROM deletion_jobs WHERE scope = 'account' AND status = 'pending' AND purge_at_ms <= ?
      ORDER BY purge_at_ms, id LIMIT ${PURGE_BATCH}`)
    .bind(nowEpochMs)
    .all<DueRequest>();
  let purged = 0;
  let failed = 0;
  for (const request of due.results) {
    try {
      await purgeOne(database, bucket, request, nowEpochMs);
      purged += 1;
    } catch {
      failed += 1;
    }
  }
  return { due: due.results.length, purged, failed };
}
