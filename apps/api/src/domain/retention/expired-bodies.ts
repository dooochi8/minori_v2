import { IDLE_RUN_INPUT } from "../ai/input-retention.js";
import { changedRows } from "./sql.js";

export const EXPIRED_BODY_PURGE_LIMIT = 200;
export const EXPIRED_BODY_PURGE_ROUNDS = 3;

type BodyTable = "ai_run_inputs" | "ai_run_results" | "drafts";

function notAwaitingExtension(row: string): string {
  return `NOT EXISTS (SELECT 1 FROM organization_retention_policies AS policy
    WHERE policy.organization_id = ${row}.organization_id AND policy.pending_days > policy.conversation_days
      AND ${row}.retention_expires_at > policy.pending_effective_at)`;
}

function expiredRowids(table: BodyTable, row: string, removable: string): string {
  return `WITH RECURSIVE garden(id) AS (
      SELECT MIN(organization_id) FROM ${table}
      UNION ALL
      SELECT (SELECT MIN(organization_id) FROM ${table} WHERE organization_id > garden.id) FROM garden WHERE garden.id IS NOT NULL)
    SELECT ${row}.rowid FROM garden CROSS JOIN ${table} AS ${row}
      ON ${row}.organization_id = garden.id AND ${row}.retention_expires_at <= ?1
    WHERE ${removable} AND ${notAwaitingExtension(row)} LIMIT ?2`;
}

const EXPIRED_INPUTS = expiredRowids("ai_run_inputs", "input", IDLE_RUN_INPUT);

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
  WHERE rowid IN (${expiredRowids("ai_run_results", "result", "result.content <> ''")})`;

const EXPIRED_DRAFTS = expiredRowids("drafts", "draft", "TRUE");

const DELETE_EXPIRED_DRAFT_VERSIONS = `DELETE FROM artifact_versions
  WHERE draft_id IN (SELECT id FROM drafts WHERE rowid IN (${EXPIRED_DRAFTS}))`;

const DELETE_EXPIRED_DRAFTS = `DELETE FROM drafts WHERE rowid IN (${EXPIRED_DRAFTS})`;

export interface ExpiredBodyPurgeReport {
  readonly inputs: number;
  readonly results: number;
  readonly versions: number;
  readonly drafts: number;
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
  let rounds = 0;
  while (rounds < limits.rounds) {
    rounds += 1;
    const [, inputResult, resultResult, versionResult, draftResult] = await database.batch(
      [RECORD_INPUT_TOMBSTONES, DELETE_EXPIRED_INPUTS, BLANK_EXPIRED_RESULTS, DELETE_EXPIRED_DRAFT_VERSIONS, DELETE_EXPIRED_DRAFTS]
        .map((statement) => database.prepare(statement).bind(now, limits.rows)),
    );
    const deletedInputs = changedRows(inputResult, "expired body purge");
    const blankedResults = changedRows(resultResult, "expired body purge");
    const deletedDrafts = changedRows(draftResult, "expired body purge");
    inputs += deletedInputs;
    results += blankedResults;
    versions += changedRows(versionResult, "expired body purge");
    drafts += deletedDrafts;
    if (deletedInputs < limits.rows && blankedResults < limits.rows && deletedDrafts < limits.rows) break;
  }
  return { inputs, results, versions, drafts, rounds };
}
