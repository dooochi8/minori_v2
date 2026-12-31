import { UsageDomainError } from "../usage/index.js";
import { prepareUsageEvent, storedReservationColumns, UsageRepositoryError, type StoredReservationRow } from "../usage/repository.js";
import {
  decodeDispatchCandidateRow,
  DISPATCH_CANDIDATE_COLUMNS,
  DISPATCH_CANDIDATE_TABLES,
  type StoredDispatchCandidateRow,
} from "./dispatch-candidate.js";
import { closePendingDispatchStatements, inputExpiredPredicate } from "./pending-dispatch.js";
import { DurableAiRepositoryError } from "./persistence-private.js";
import { releaseRecordedPredicate, releaseUsageEvent, unchargedUsage } from "./release-usage.js";

export const WAITING_RUN_CLOSE_LIMIT = 10;
export const WAITING_RUN_SCAN_LIMIT = 100;

const reservedBalance = (alias: string, unit: string) => `LEFT JOIN quota_balances AS ${alias}
    ON ${alias}.organization_id = reservation.organization_id AND ${alias}.user_scope_key = reservation.user_scope_key
    AND ${alias}.feature_id = reservation.feature_id AND ${alias}.period_key = reservation.period_key AND ${alias}.unit = ${unit}`;

const EXPIRED_WAITING_RUNS = `SELECT ${DISPATCH_CANDIDATE_COLUMNS}, ${storedReservationColumns("reservation")},
    credit_balance.id AS credit_balance_id, credit_balance.held_amount AS credit_balance_held,
    cost_balance.id AS cost_balance_id, cost_balance.held_amount AS cost_balance_held,
    ${releaseRecordedPredicate("r.id", "a.id")} AS release_recorded
  ${DISPATCH_CANDIDATE_TABLES}
  INNER JOIN quota_reservations AS reservation ON reservation.run_id = r.id
  ${reservedBalance("credit_balance", "reservation.user_credit_unit")}
  ${reservedBalance("cost_balance", "'provider_cost_jpy_micros'")}
  WHERE o.status = 'pending' AND (a.status = 'queued' OR a.run_id <> r.id) AND r.settlement_status = 'not_started' AND ${inputExpiredPredicate("?1")}
  ORDER BY o.updated_at ASC, o.dispatch_key ASC LIMIT ?2`;

type ExpiredWaitingRunRow = StoredDispatchCandidateRow & StoredReservationRow & {
  readonly credit_balance_id: string | null;
  readonly credit_balance_held: number | null;
  readonly cost_balance_id: string | null;
  readonly cost_balance_held: number | null;
  readonly release_recorded: number;
};

export interface UnclosableRun {
  readonly runId: string;
  readonly reason: string;
}

export interface WaitingRunReport {
  readonly closed: number;
  readonly unclosable: readonly UnclosableRun[];
}

export async function closeExpiredWaitingRuns(database: D1Database, nowEpochMs: number): Promise<WaitingRunReport> {
  const now = new Date(nowEpochMs).toISOString();
  const { results: rows } = await database.prepare(EXPIRED_WAITING_RUNS).bind(now, WAITING_RUN_SCAN_LIMIT).all<ExpiredWaitingRunRow>();
  const holds = new BalanceHolds(rows);
  const statements: D1PreparedStatement[] = [];
  const unclosable: UnclosableRun[] = [];
  let closed = 0;
  for (const row of rows) {
    if (closed === WAITING_RUN_CLOSE_LIMIT) break;
    const closing = prepareClosing(database, row, now);
    if ("reason" in closing) {
      unclosable.push({ runId: row.run_id, reason: closing.reason });
    } else if (!holds.release(closing.holdReductions)) {
      unclosable.push({ runId: row.run_id, reason: "QUOTA_BALANCE_SHORT" });
    } else {
      statements.push(...closing.statements);
      closed += 1;
    }
  }
  if (statements.length > 0) await database.batch(statements);
  return { closed, unclosable };
}

function prepareClosing(database: D1Database, row: ExpiredWaitingRunRow, now: string) {
  try {
    const { run, attempt, dispatch } = decodeDispatchCandidateRow(row);
    if (attempt.runId !== run.id) return { reason: "ATTEMPT_RUN_MISMATCH" };
    if (row.release_recorded === 1) return { reason: "ALREADY_RELEASED" };
    const event = releaseUsageEvent(run, attempt, now, null, unchargedUsage(attempt, "provider_not_called"), "failed");
    const prepared = prepareUsageEvent(database, row, event, () =>
      closePendingDispatchStatements(database, { dispatchKey: dispatch.dispatchKey, now, run, attemptId: attempt.id, ending: "input_expired" }),
    );
    return prepared.kind === "prepared" ? prepared : { reason: "ALREADY_RELEASED" };
  } catch (error) {
    if (error instanceof UsageDomainError) return { reason: error.code };
    if (error instanceof DurableAiRepositoryError) return { reason: "CORRUPT_STATE" };
    if (error instanceof UsageRepositoryError && error.code === "CORRUPT_STATE") return { reason: error.code };
    throw error;
  }
}

class BalanceHolds {
  readonly #held = new Map<string, number>();

  constructor(rows: readonly ExpiredWaitingRunRow[]) {
    for (const row of rows) {
      if (row.credit_balance_id !== null && row.credit_balance_held !== null) this.#held.set(row.credit_balance_id, row.credit_balance_held);
      if (row.cost_balance_id !== null && row.cost_balance_held !== null) this.#held.set(row.cost_balance_id, row.cost_balance_held);
    }
  }

  release(reductions: readonly { readonly balanceId: string; readonly amount: number }[]): boolean {
    const remaining = reductions.map(({ balanceId, amount }) => ({ balanceId, held: (this.#held.get(balanceId) ?? -1) - amount }));
    if (remaining.some(({ held }) => held < 0)) return false;
    for (const { balanceId, held } of remaining) this.#held.set(balanceId, held);
    return true;
  }
}
