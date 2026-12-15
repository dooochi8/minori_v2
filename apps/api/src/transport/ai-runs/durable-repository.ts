import { isAiRunHistoryTitle, parseRunInputRecord, runInputSummary } from "@minori/contracts";

import type { RunEvent } from "../../domain/ai/events.js";
import { parseStoredRunOutcome } from "../../domain/ai/outcome.js";
import type { AiRun } from "../../domain/ai/run.js";
import { storedFeatureInput } from "../../domain/ai/stored-input.js";
import type {
  AiRunDetail,
  AiRunHistoryItem,
  AiRunHistoryListInput,
  AiRunHistoryPage,
  AiRunHistoryRepository,
  AiRunReadOptions,
  AiRunRepository,
  StoredAiRun,
} from "./router.js";
import {
  decodeAiRunHistoryCursor,
  encodeAiRunHistoryCursor,
} from "./history-cursor.js";
import { isCanonicalUtc } from "./canonical-utc.js";
import { liveConversationRow, liveRunResult } from "../../domain/retention/visibility.js";
import { systemClock } from "../../platform/clock.js";

const MAX_EVENT_LIMIT = 1_001;
const MAX_HISTORY_LIMIT = 20;
const MAX_RESULT_CONTENT_BYTES = 256 * 1024;
const MAX_RESULT_CONTENT_CODE_UNITS = 256 * 1024;
const MAX_RESULT_REFERENCE_LENGTH = 256;

export interface DurableAiRunReadRepositoryOptions {
  readonly database: D1Database;
  /** Server clock used for result retention; it must return canonical UTC. */
  readonly now?: () => string;
}

interface StoredRunRow {
  readonly id: string;
  readonly organization_id: string;
  readonly user_id: string;
  readonly feature_id: string;
  readonly parent_run_id: string | null;
  readonly status: string;
  readonly settlement_status: string;
  readonly result_reference: string | null;
  readonly outcome_kind: string | null;
  readonly outcome_code: string | null;
  readonly updated_at: string;
}

interface StoredEventRow {
  readonly sequence: number;
  readonly type: string;
  readonly status: string;
}

interface StoredResultMetadataRow {
  readonly result_reference: string;
  readonly retention_expires_at: string;
  readonly retention_live: number;
}

interface StoredResultContentRow {
  readonly result_reference: string;
  readonly content: string;
}

export interface StoredHistoryRunRow {
  readonly id: string;
  readonly organization_id: string;
  readonly user_id: string;
  readonly feature_id: string;
  readonly status: string;
  readonly settlement_status: string;
  readonly result_reference: string | null;
  readonly updated_at: string;
  readonly input_json: string | null;
  readonly title: string | null;
  readonly result_available: number;
  readonly pinned: number;
  readonly archived: number;
}

export function historyItemFrom(nowParameter: string): string {
  return `SELECT run.id, run.organization_id, run.user_id, run.feature_id, run.status, run.settlement_status, run.result_reference, run.updated_at, preference.title, (${ownLiveInputJson(nowParameter)}) AS input_json, ${liveRunResult("run", nowParameter)} AS result_available, (preference.pinned_at IS NOT NULL) AS pinned, (preference.archived_at IS NOT NULL) AS archived FROM ai_runs AS run LEFT JOIN ai_run_history_preferences AS preference ON preference.run_id = run.id AND preference.organization_id = run.organization_id AND preference.user_id = run.user_id`;
}

function isStoredFlag(value: unknown): value is 0 | 1 {
  return value === 0 || value === 1;
}

function firstBatchRow<T>(
  result: D1Result<unknown> | undefined,
  label: string,
): T | null {
  if (result === undefined || result.success !== true || !Array.isArray(result.results)) {
    throw new Error(`stored AI Run ${label} query result is invalid`);
  }
  return (result.results as T[])[0] ?? null;
}

function batchRows<T>(result: D1Result<unknown> | undefined, label: string): T[] {
  if (result === undefined || result.success !== true || !Array.isArray(result.results)) {
    throw new Error(`stored AI Run ${label} query result is invalid`);
  }
  return result.results as T[];
}

const RUN_EVENT_TYPES = new Set<RunEvent["type"]>([
  "accepted",
  "status",
  "delta",
  "artifact",
  "completed",
  "failed",
  "cancelled",
]);
const RUN_STATUSES = new Set<AiRun["status"]>([
  "queued",
  "running",
  "streaming",
  "succeeded",
  "failed",
  "cancelled",
]);

function assertReadOptions(options: AiRunReadOptions): void {
  if (
    !Number.isSafeInteger(options.afterSequence) ||
    options.afterSequence < 0 ||
    !Number.isSafeInteger(options.eventLimit) ||
    options.eventLimit < 0 ||
    options.eventLimit > MAX_EVENT_LIMIT
  ) {
    throw new Error("AI Run read options are invalid");
  }
}

function assertCanonicalUtc(value: string): void {
  if (!isCanonicalUtc(value)) throw new Error("AI Run read clock is invalid");
}

function decodeRun(row: StoredRunRow): AiRun {
  if (
    typeof row.id !== "string" ||
    typeof row.organization_id !== "string" ||
    typeof row.user_id !== "string" ||
    typeof row.feature_id !== "string" ||
    row.id.length === 0 ||
    row.organization_id.length === 0 ||
    row.user_id.length === 0 ||
    row.feature_id.length === 0 ||
    !RUN_STATUSES.has(row.status as AiRun["status"]) ||
    !["not_started", "settled", "reconciliation_pending"].includes(row.settlement_status)
  ) {
    throw new Error("stored AI Run state is invalid");
  }
  if (row.parent_run_id !== null && row.parent_run_id.length === 0) {
    throw new Error("stored AI Run parent is invalid");
  }
  if (row.result_reference !== null && row.result_reference.length === 0) {
    throw new Error("stored AI Run result reference is invalid");
  }
  return {
    id: row.id,
    parentRunId: row.parent_run_id,
    organizationId: row.organization_id,
    userId: row.user_id,
    featureId: row.feature_id,
    status: row.status as AiRun["status"],
    settlementStatus: row.settlement_status as AiRun["settlementStatus"],
    resultReference: row.result_reference,
    outcome: parseStoredRunOutcome(row.outcome_kind, row.outcome_code),
  };
}

function decodeEvent(row: StoredEventRow, runId: string): RunEvent {
  if (
    !Number.isSafeInteger(row.sequence) ||
    row.sequence < 1 ||
    !RUN_EVENT_TYPES.has(row.type as RunEvent["type"]) ||
    !RUN_STATUSES.has(row.status as AiRun["status"])
  ) {
    throw new Error("stored AI Run event is invalid");
  }
  return {
    runId,
    sequence: row.sequence,
    type: row.type as RunEvent["type"],
    status: row.status as AiRun["status"],
  };
}

function ownLiveInputJson(nowParameter: string): string {
  return `SELECT input.input_json FROM ai_run_inputs AS input WHERE input.run_id = run.id AND input.organization_id = run.organization_id AND input.user_id = run.user_id AND ${liveConversationRow("input", nowParameter)}`;
}

function decodeStoredInput(inputJson: string | null): AiRunDetail["input"] {
  return inputJson === null ? null : parseRunInputRecord(storedFeatureInput(inputJson));
}

function decodeDetail(row: StoredRunRow, inputResult: D1Result<unknown> | undefined): AiRunDetail {
  assertCanonicalUtc(row.updated_at);
  const inputRow = firstBatchRow<{ input_json: string | null }>(inputResult, "input");
  return { updatedAt: row.updated_at, input: decodeStoredInput(inputRow?.input_json ?? null) };
}

export function decodeHistoryItem(row: StoredHistoryRunRow): AiRunHistoryItem {
  if (
    typeof row.id !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9._:-]*$/u.test(row.id) ||
    row.id.length > 128 ||
    typeof row.organization_id !== "string" ||
    row.organization_id.length === 0 ||
    row.organization_id.length > 128 ||
    typeof row.user_id !== "string" ||
    row.user_id.length === 0 ||
    row.user_id.length > 128 ||
    typeof row.feature_id !== "string" ||
    row.feature_id.length === 0 ||
    row.feature_id.length > 128 ||
    !RUN_STATUSES.has(row.status as AiRun["status"]) ||
    !["not_started", "settled", "reconciliation_pending"].includes(row.settlement_status) ||
    (row.result_reference !== null &&
      (row.result_reference.length === 0 || row.result_reference.length > MAX_RESULT_REFERENCE_LENGTH)) ||
    (row.title !== null && (typeof row.title !== "string" || !isAiRunHistoryTitle(row.title))) ||
    !isStoredFlag(row.result_available) ||
    !isStoredFlag(row.pinned) ||
    !isStoredFlag(row.archived)
  ) {
    throw new Error("stored AI Run history row is invalid");
  }
  assertCanonicalUtc(row.updated_at);
  const fields = {
    runId: row.id,
    organizationId: row.organization_id,
    userId: row.user_id,
    featureId: row.feature_id,
    status: row.status as AiRun["status"],
    settlementStatus: row.settlement_status as AiRun["settlementStatus"],
    resultReference: row.result_reference,
    summary: runInputSummary(row.feature_id, decodeStoredInput(row.input_json)),
    updatedAt: row.updated_at,
    pinned: row.pinned === 1,
    archived: row.archived === 1,
  };
  return row.result_available === 1
    ? { ...fields, resultAvailable: true, title: row.title }
    : { ...fields, resultAvailable: false, title: null };
}

export function createDurableAiRunReadRepository(
  options: DurableAiRunReadRepositoryOptions,
): AiRunRepository {
  const now = options.now ?? systemClock.isoString;
  return {
    async getRun(runId, readOptions): Promise<StoredAiRun | null> {
      if (typeof runId !== "string" || runId.length === 0 || runId.length > 128) {
        throw new Error("runId is invalid");
      }
      assertReadOptions(readOptions);
      const retentionNow = now();
      const statements: D1PreparedStatement[] = [
        options.database
          .prepare(
            "SELECT id, organization_id, user_id, feature_id, parent_run_id, status, settlement_status, result_reference, outcome_kind, outcome_code, updated_at FROM ai_runs WHERE id = ?1",
          )
          .bind(runId),
        options.database
          .prepare("SELECT COALESCE(MAX(sequence), 0) AS latest_sequence FROM ai_run_events WHERE run_id = ?1")
          .bind(runId),
      ];
      if (readOptions.eventLimit > 0) {
        statements.push(
          options.database
            .prepare(
              "SELECT sequence, type, status FROM ai_run_events WHERE run_id = ?1 AND sequence > ?2 ORDER BY sequence LIMIT ?3",
            )
            .bind(runId, readOptions.afterSequence, readOptions.eventLimit),
        );
      }
      const resultMetadataStatementIndex = statements.length;
      statements.push(
        options.database
          .prepare(
            `SELECT result.result_reference, result.retention_expires_at, ${liveConversationRow("result", "?2")} AS retention_live FROM ai_run_results AS result INNER JOIN ai_runs AS run ON run.id = result.run_id WHERE run.id = ?1 AND run.status = 'succeeded' AND run.settlement_status IN ('settled', 'reconciliation_pending') AND run.result_reference = result.result_reference AND result.organization_id = run.organization_id AND result.user_id = run.user_id LIMIT 1`,
          )
          .bind(runId, retentionNow),
      );
      const resultContentStatementIndex = statements.length;
      statements.push(
        options.database
          .prepare(
            `SELECT result.result_reference, result.content FROM ai_run_results AS result INNER JOIN ai_runs AS run ON run.id = result.run_id WHERE run.id = ?1 AND run.status = 'succeeded' AND run.settlement_status IN ('settled', 'reconciliation_pending') AND run.result_reference = result.result_reference AND result.organization_id = run.organization_id AND result.user_id = run.user_id AND ${liveConversationRow("result", "?2")} AND length(result.content) <= ?3 LIMIT 1`,
          )
          .bind(runId, retentionNow, MAX_RESULT_CONTENT_BYTES),
      );

      const imageStatementIndex = statements.length;
      statements.push(options.database.prepare("SELECT ar.id, ar.file_id, ar.width, ar.height, ar.byte_length, ar.retention_expires_at, pf.status AS file_status, pf.retention_expires_at_ms FROM artifacts ar JOIN ai_runs r ON r.id = ar.run_id LEFT JOIN private_files pf ON pf.id = ar.file_id WHERE r.id = ?1 AND r.status = 'succeeded' AND r.settlement_status IN ('settled', 'reconciliation_pending') AND r.result_reference = ar.id AND ar.organization_id = r.organization_id AND ar.user_id = r.user_id AND (pf.id IS NULL OR (pf.organization_id = r.organization_id AND pf.owner_user_id = r.user_id)) AND ar.kind = 'image' AND ar.content_type = 'image/png' LIMIT 1").bind(runId));
      const inputStatementIndex = statements.length;
      if (readOptions.detail === true) {
        assertCanonicalUtc(retentionNow);
        statements.push(
          options.database
            .prepare(`SELECT (${ownLiveInputJson("?2")}) AS input_json FROM ai_runs AS run WHERE run.id = ?1`)
            .bind(runId, retentionNow),
        );
      }
      const results = await options.database.batch(statements);
      const row = firstBatchRow<StoredRunRow>(results[0], "Run");
      if (row === null) return null;
      const run = decodeRun(row);
      const latestRow = firstBatchRow<{ latest_sequence: number }>(
        results[1],
        "event cursor",
      );
      if (latestRow === null || !Number.isSafeInteger(latestRow.latest_sequence)) {
        throw new Error("stored AI Run event cursor is invalid");
      }

      const eventRows =
        readOptions.eventLimit === 0
          ? []
          : batchRows<StoredEventRow>(results[2], "event");
      const events = eventRows.map((event) => decodeEvent(event, run.id));

      let result: StoredAiRun["result"] = null;
      let resultExpired = false;
      if (
        run.status === "succeeded" &&
        (run.settlementStatus === "settled" ||
          run.settlementStatus === "reconciliation_pending") &&
        run.resultReference !== null
      ) {
        if (run.resultReference.length > MAX_RESULT_REFERENCE_LENGTH) {
          throw new Error("stored AI Run result reference is too large");
        }
        assertCanonicalUtc(retentionNow);
        const resultMetadataRow = firstBatchRow<StoredResultMetadataRow>(
          results[resultMetadataStatementIndex],
          "result metadata",
        );
        const resultContentRow = firstBatchRow<StoredResultContentRow>(
          results[resultContentStatementIndex],
          "result",
        );
        if (
          resultMetadataRow !== null &&
          resultMetadataRow.result_reference === run.resultReference
        ) {
          assertCanonicalUtc(resultMetadataRow.retention_expires_at);
          if (resultMetadataRow.retention_live !== 1) {
            resultExpired = true;
          } else if (
            resultContentRow !== null &&
            resultContentRow.result_reference === run.resultReference &&
            resultContentRow.content.length <= MAX_RESULT_CONTENT_CODE_UNITS &&
            new TextEncoder().encode(resultContentRow.content).byteLength <=
              MAX_RESULT_CONTENT_BYTES
          ) {
            result = {
              reference: resultContentRow.result_reference,
              content: resultContentRow.content,
            };
          }
        }
      }
      const image = firstBatchRow<{ id: string; file_id: string; width: number; height: number; byte_length: number; retention_expires_at: string; file_status: string; retention_expires_at_ms: number }>(results[imageStatementIndex], "image");
      if (image !== null) {
        assertCanonicalUtc(image.retention_expires_at);
        if (image.retention_expires_at <= retentionNow || image.retention_expires_at_ms <= Date.parse(retentionNow) || image.file_status !== "ready") { resultExpired = true; result = null; }
        else result = { reference: image.id, kind: "image", file_id: image.file_id, content_type: "image/png", width: image.width, height: image.height, byte_length: image.byte_length };
      }
      const stored: StoredAiRun = {
        run,
        events,
        latestSequence: latestRow.latest_sequence,
        result,
        ...(readOptions.detail === true ? { detail: decodeDetail(row, results[inputStatementIndex]) } : {}),
      };
      if (resultExpired) {
        return Object.assign(stored, { resultExpired: true });
      }
      return stored;
    },
  };
}

export interface DurableAiRunHistoryRepositoryOptions {
  readonly database: D1Database;
  readonly now?: () => string;
}

export function createDurableAiRunHistoryRepository(
  options: DurableAiRunHistoryRepositoryOptions,
): AiRunHistoryRepository {
  const now = options.now ?? systemClock.isoString;
  return {
    async listRuns(input: AiRunHistoryListInput): Promise<AiRunHistoryPage> {
      if (
        typeof input.organizationId !== "string" ||
        input.organizationId.length === 0 ||
        input.organizationId.length > 128 ||
        typeof input.userId !== "string" ||
        input.userId.length === 0 ||
        input.userId.length > 128 ||
        !Number.isSafeInteger(input.limit) ||
        input.limit < 1 ||
        input.limit > MAX_HISTORY_LIMIT
      ) {
        throw new Error("AI Run history input is invalid");
      }
      const cursor = input.cursor === null ? null : decodeAiRunHistoryCursor(input.cursor, input.filter);
      if (input.cursor !== null && cursor === null) {
        throw new Error("AI Run history cursor is invalid");
      }
      const limit = input.limit + 1;
      const historyNow = now();
      assertCanonicalUtc(historyNow);
      const query = options.database
        .prepare(
          `${historyItemFrom("?11")} WHERE run.organization_id = ?1 AND run.user_id = ?2 AND (?3 IS NULL OR run.feature_id = ?3) AND (?4 IS NULL OR run.updated_at >= ?4) AND (?5 IS NULL OR run.updated_at < ?5) AND (preference.archived_at IS NOT NULL) = ?9 AND (?6 IS NULL OR (preference.pinned_at IS NOT NULL) < ?10 OR ((preference.pinned_at IS NOT NULL) = ?10 AND (run.updated_at < ?6 OR (run.updated_at = ?6 AND run.id < ?7)))) ORDER BY (preference.pinned_at IS NOT NULL) DESC, run.updated_at DESC, run.id DESC LIMIT ?8`,
        )
        .bind(
          input.organizationId,
          input.userId,
          input.filter.feature,
          input.filter.from,
          input.filter.to,
          cursor?.updatedAt ?? null,
          cursor?.runId ?? null,
          limit,
          input.filter.archived ? 1 : 0,
          cursor?.pinned === true ? 1 : 0,
          historyNow,
        );
      const result = await query.all<StoredHistoryRunRow>();
      if (result.success !== true || !Array.isArray(result.results)) {
        throw new Error("AI Run history query result is invalid");
      }
      const rows = result.results.map((row) => decodeHistoryItem(row));
      const pageRows = rows.slice(0, input.limit);
      const last = pageRows.at(-1);
      return {
        items: pageRows,
        nextCursor: rows.length > input.limit && last !== undefined
          ? encodeAiRunHistoryCursor({
            pinned: last.pinned,
            updatedAt: last.updatedAt,
            runId: last.runId,
            filter: input.filter,
          })
          : null,
      };
    },
  };
}
