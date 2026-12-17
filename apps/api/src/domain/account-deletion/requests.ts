import {
  ACCOUNT_DELETION_GRACE_DAYS,
  ACCOUNT_DELETION_REAUTHENTICATION_MINUTES,
  type DeletionJob,
  type DeletionRequest,
} from "@minori/contracts";

const DAY_MS = 86_400_000;
const REAUTHENTICATION_WINDOW_MS = ACCOUNT_DELETION_REAUTHENTICATION_MINUTES * 60_000;

interface RequestRow {
  readonly id: string;
  readonly status: "pending" | "cancelled" | "purged";
  readonly requested_at_ms: number;
  readonly purge_at_ms: number;
}

export type AccountDeletionOutcome =
  | Readonly<{ kind: "accepted" | "replayed"; job: DeletionJob }>
  | Readonly<{ kind: "reauthentication_required" | "last_owner" | "already_requested" | "account_unavailable" }>;

export type AccountDeletionCancelOutcome =
  | Readonly<{ kind: "cancelled"; job: DeletionJob }>
  | Readonly<{ kind: "not_found" | "expired" }>;

export interface AccountDeletionRequestInput {
  readonly userId: string;
  readonly sessionId: string;
  readonly sessionCreatedAtMs: number;
  readonly idempotencyKey: string;
  readonly nowEpochMs: number;
}

const ACTIVE_ACCOUNT = "EXISTS (SELECT 1 FROM user_account_states WHERE user_id = ?1 AND status = 'active')";

export const LAST_OWNER_OF_ANY_ORGANIZATION = `EXISTS (SELECT 1 FROM member AS own
    WHERE own.user_id = ?1 AND own.role = 'owner'
      AND NOT EXISTS (SELECT 1 FROM member AS other
        JOIN membership_states AS other_state ON other_state.member_id = other.id AND other_state.status = 'active'
        JOIN user_account_states AS other_account ON other_account.user_id = other.user_id AND other_account.status = 'active'
        WHERE other.organization_id = own.organization_id AND other.role = 'owner' AND other.user_id <> own.user_id))`;

function iso(epochMs: number): string {
  return new Date(epochMs).toISOString();
}

function cancelledJob(id: string): DeletionJob {
  return { id, status: "cancelled", expires_at: null };
}

function jobOf(row: RequestRow): DeletionJob | null {
  if (row.status === "pending") return { id: row.id, status: "pending", expires_at: iso(row.purge_at_ms) };
  if (row.status === "cancelled") return cancelledJob(row.id);
  return null;
}

async function readByKey(database: D1Database, userId: string, idempotencyKey: string): Promise<RequestRow | null> {
  return database
    .prepare("SELECT id, status, requested_at_ms, purge_at_ms FROM deletion_jobs WHERE user_id = ? AND idempotency_key = ?")
    .bind(userId, idempotencyKey)
    .first<RequestRow>();
}

function sessionIsFresh(input: AccountDeletionRequestInput): boolean {
  return input.sessionCreatedAtMs <= input.nowEpochMs && input.nowEpochMs - input.sessionCreatedAtMs <= REAUTHENTICATION_WINDOW_MS;
}

async function replayOrClassify(
  database: D1Database,
  input: AccountDeletionRequestInput,
): Promise<AccountDeletionOutcome | null> {
  const replay = await readByKey(database, input.userId, input.idempotencyKey);
  if (replay !== null) {
    const job = jobOf(replay);
    return job === null ? { kind: "account_unavailable" } : { kind: "replayed", job };
  }
  const state = await database
    .prepare(`SELECT ${ACTIVE_ACCOUNT} AS active,
        EXISTS (SELECT 1 FROM deletion_jobs WHERE user_id = ?1 AND status = 'pending') AS pending,
        ${LAST_OWNER_OF_ANY_ORGANIZATION} AS last_owner`)
    .bind(input.userId)
    .first<{ active: number; pending: number; last_owner: number }>();
  if (state === null) throw new Error("ACCOUNT_DELETION_STATE_UNAVAILABLE");
  if (state.pending === 1) return { kind: "already_requested" };
  if (state.active !== 1) return { kind: "account_unavailable" };
  if (!sessionIsFresh(input)) return { kind: "reauthentication_required" };
  if (state.last_owner === 1) return { kind: "last_owner" };
  return null;
}

function acceptStatements(database: D1Database, input: AccountDeletionRequestInput, id: string, purgeAtMs: number): D1PreparedStatement[] {
  const accepted = "EXISTS (SELECT 1 FROM deletion_jobs WHERE id = ?2 AND user_id = ?1 AND status = 'pending')";
  return [
    database
      .prepare(`INSERT INTO deletion_jobs (id, scope, user_id, idempotency_key, status, requested_at_ms, purge_at_ms)
        SELECT ?2, 'account', ?1, ?3, 'pending', ?4, ?5
        WHERE ${ACTIVE_ACCOUNT} AND NOT ${LAST_OWNER_OF_ANY_ORGANIZATION}
          AND EXISTS (SELECT 1 FROM session WHERE id = ?6 AND user_id = ?1 AND created_at >= ?7)`)
      .bind(input.userId, id, input.idempotencyKey, input.nowEpochMs, purgeAtMs, input.sessionId, input.nowEpochMs - REAUTHENTICATION_WINDOW_MS),
    database
      .prepare(`UPDATE user_account_states SET status = 'deleted', version = version + 1, updated_at_ms = max(updated_at_ms, ?3)
        WHERE user_id = ?1 AND status = 'active' AND ${accepted}`)
      .bind(input.userId, id, input.nowEpochMs),
    database.prepare(`DELETE FROM session WHERE user_id = ?1 AND ${accepted}`).bind(input.userId, id),
  ];
}

export async function requestAccountDeletion(
  database: D1Database,
  input: AccountDeletionRequestInput,
): Promise<AccountDeletionOutcome> {
  const settled = await replayOrClassify(database, input);
  if (settled !== null) return settled;

  const id = crypto.randomUUID();
  const purgeAtMs = input.nowEpochMs + ACCOUNT_DELETION_GRACE_DAYS * DAY_MS;
  let inserted: boolean;
  try {
    const [insert] = await database.batch(acceptStatements(database, input, id, purgeAtMs));
    inserted = insert?.meta.changes === 1;
  } catch (error) {
    const raced = await replayOrClassify(database, input);
    if (raced !== null) return raced;
    throw error;
  }
  if (inserted) return { kind: "accepted", job: { id, status: "pending", expires_at: iso(purgeAtMs) } };
  return (await replayOrClassify(database, input)) ?? { kind: "account_unavailable" };
}

export async function listPendingAccountDeletions(
  database: D1Database,
  userId: string,
  nowEpochMs: number,
): Promise<readonly DeletionRequest[]> {
  const rows = await database
    .prepare(`SELECT id, status, requested_at_ms, purge_at_ms FROM deletion_jobs
      WHERE user_id = ? AND status = 'pending' AND purge_at_ms > ? ORDER BY requested_at_ms DESC, id DESC`)
    .bind(userId, nowEpochMs)
    .all<RequestRow>();
  return rows.results.map((row) => ({
    id: row.id,
    scope: "account",
    status: "pending",
    requested_at: iso(row.requested_at_ms),
    cancel_deadline: iso(row.purge_at_ms),
  }));
}

export async function cancelAccountDeletion(
  database: D1Database,
  input: { readonly userId: string; readonly requestId: string; readonly nowEpochMs: number },
): Promise<AccountDeletionCancelOutcome> {
  const read = () => database
    .prepare("SELECT id, status, requested_at_ms, purge_at_ms FROM deletion_jobs WHERE id = ? AND user_id = ?")
    .bind(input.requestId, input.userId)
    .first<RequestRow>();
  const row = await read();
  if (row === null) return { kind: "not_found" };
  if (row.status === "cancelled") return { kind: "cancelled", job: cancelledJob(row.id) };
  if (row.status === "purged" || row.purge_at_ms <= input.nowEpochMs) return { kind: "expired" };

  const cancelled = "EXISTS (SELECT 1 FROM deletion_jobs WHERE id = ?1 AND user_id = ?2 AND status = 'cancelled' AND cancelled_at_ms = ?3)";
  const [updated] = await database.batch([
    database
      .prepare(`UPDATE deletion_jobs SET status = 'cancelled', cancelled_at_ms = ?3
        WHERE id = ?1 AND user_id = ?2 AND status = 'pending' AND purge_at_ms > ?3`)
      .bind(input.requestId, input.userId, input.nowEpochMs),
    database
      .prepare(`UPDATE user_account_states SET status = 'active', version = version + 1, updated_at_ms = max(updated_at_ms, ?3)
        WHERE user_id = ?2 AND status = 'deleted' AND ${cancelled}`)
      .bind(input.requestId, input.userId, input.nowEpochMs),
  ]);
  if (updated?.meta.changes === 1) return { kind: "cancelled", job: cancelledJob(row.id) };
  const latest = await read();
  if (latest?.status === "cancelled") return { kind: "cancelled", job: cancelledJob(latest.id) };
  return { kind: "expired" };
}
