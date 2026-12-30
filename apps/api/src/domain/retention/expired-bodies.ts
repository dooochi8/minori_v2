import { changedRows } from "./sql.js";
import { awaitingRetentionExtension } from "./visibility.js";

export const EXPIRED_BODY_PURGE_LIMIT = 200;
export const EXPIRED_BODY_PURGE_ROUNDS = 3;

type BodyTable = "ai_run_inputs" | "ai_run_results" | "drafts";

function gardensOf(table: BodyTable): string {
  return `WITH RECURSIVE garden(id) AS (
      SELECT MIN(organization_id) FROM ${table}
      UNION ALL
      SELECT (SELECT MIN(organization_id) FROM ${table} WHERE organization_id > garden.id) FROM garden WHERE garden.id IS NOT NULL)`;
}

function expiredRowids(table: BodyTable, row: string, extraCondition = ""): string {
  return `${gardensOf(table)}
    SELECT ${row}.rowid FROM garden CROSS JOIN ${table} AS ${row}
      ON ${row}.organization_id = garden.id AND ${row}.retention_expires_at <= ?1
    WHERE NOT ${awaitingRetentionExtension(row)}${extraCondition} LIMIT ?2`;
}

const EXPIRED_INPUTS = expiredRowids("ai_run_inputs", "input", ` AND NOT EXISTS (SELECT 1 FROM ai_dispatch_outbox AS dispatch
      WHERE dispatch.run_id = input.run_id AND dispatch.status = 'leased' AND dispatch.lease_expires_at > ?1)`);

const RECORD_INPUT_TOMBSTONES = `INSERT INTO deletion_tombstones
    (id, organization_id, user_id, resource_type, resource_id, cause, requested_at, cancellation_deadline, purge_due_at, d1_completed_at, backup_expires_at)
  SELECT 'ai-run-input:' || expired.run_id || ':retention_expired', expired.organization_id, expired.user_id, 'ai_run_input', expired.run_id,
    'retention_expired', ?1, NULL, expired.retention_expires_at, ?1, NULL
  FROM ai_run_inputs AS expired WHERE expired.rowid IN (${EXPIRED_INPUTS})
  ON CONFLICT DO NOTHING`;

const DELETE_EXPIRED_INPUTS = `DELETE FROM ai_run_inputs WHERE rowid IN (${EXPIRED_INPUTS})
  AND EXISTS (SELECT 1 FROM deletion_tombstones AS tombstone WHERE tombstone.resource_type = 'ai_run_input'
    AND tombstone.resource_id = ai_run_inputs.run_id AND tombstone.cause = 'retention_expired')`;

const BLANK_EXPIRED_RESULTS = `UPDATE ai_run_results SET content = ''
  WHERE rowid IN (${expiredRowids("ai_run_results", "result", " AND result.content <> ''")})`;

const EXPIRED_DRAFTS = expiredRowids("drafts", "draft");

const DELETE_EXPIRED_DRAFT_VERSIONS = `DELETE FROM artifact_versions
  WHERE draft_id IN (SELECT id FROM drafts WHERE rowid IN (${EXPIRED_DRAFTS}))`;

const DELETE_EXPIRED_DRAFTS = `DELETE FROM drafts WHERE rowid IN (${EXPIRED_DRAFTS})`;

const DELETE_EXPIRED_SHARES = `DELETE FROM shared_artifacts WHERE rowid IN (
  SELECT rowid FROM shared_artifacts AS share
    WHERE (share.retention_expires_at <= ?1 AND NOT (share.status = 'active' AND ${awaitingRetentionExtension("share")}))
      OR share.delete_after <= ?1
    LIMIT ?2)`;

export interface ExpiredBodyPurgeReport {
  readonly inputs: number;
  readonly results: number;
  readonly versions: number;
  readonly drafts: number;
  readonly shares: number;
  readonly rounds: number;
}

export async function purgeExpiredBodies(
  database: D1Database,
  nowEpochMs: number,
  limits: { readonly rows: number; readonly rounds: number } = { rows: EXPIRED_BODY_PURGE_LIMIT, rounds: EXPIRED_BODY_PURGE_ROUNDS },
): Promise<ExpiredBodyPurgeReport> {
  if (!Number.isSafeInteger(limits.rows) || limits.rows < 1 || !Number.isSafeInteger(limits.rounds) || limits.rounds < 1) {
    throw new RangeError("expired body purge limits must be positive integers");
  }
  const now = new Date(nowEpochMs).toISOString();
  let inputs = 0;
  let results = 0;
  let versions = 0;
  let drafts = 0;
  let shares = 0;
  let rounds = 0;
  while (rounds < limits.rounds) {
    rounds += 1;
    const [, inputResult, resultResult, versionResult, draftResult, shareResult] = await database.batch(
      [RECORD_INPUT_TOMBSTONES, DELETE_EXPIRED_INPUTS, BLANK_EXPIRED_RESULTS, DELETE_EXPIRED_DRAFT_VERSIONS, DELETE_EXPIRED_DRAFTS, DELETE_EXPIRED_SHARES]
        .map((statement) => database.prepare(statement).bind(now, limits.rows)),
    );
    const deletedInputs = changedRows(inputResult, "expired body purge");
    const blankedResults = changedRows(resultResult, "expired body purge");
    const deletedDrafts = changedRows(draftResult, "expired body purge");
    const deletedShares = changedRows(shareResult, "expired body purge");
    inputs += deletedInputs;
    results += blankedResults;
    versions += changedRows(versionResult, "expired body purge");
    drafts += deletedDrafts;
    shares += deletedShares;
    if ([deletedInputs, blankedResults, deletedDrafts, deletedShares].every((rows) => rows < limits.rows)) break;
  }
  return { inputs, results, versions, drafts, shares, rounds };
}
