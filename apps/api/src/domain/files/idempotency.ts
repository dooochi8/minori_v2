import type {
  FileInitializeIdempotencyClaim,
  FileInitializeIdempotencyInput,
  FileInitializeIdempotencyPort,
  FileInitializeIdempotencyReplay,
  FileInitializeIdempotencyResult,
  FileInitializeResponse,
} from "../../transport/files/router.js";

// Keep the durable claim lease shorter than the 15-minute upload window. A
// worker that dies after creating pending metadata can then be taken over
// while the reserved upload is still reusable; later expiry remains closed on
// the same file ID instead of creating a new receipt.
const CLAIM_LEASE_MS = 5 * 60 * 1_000;
const MAX_ID_LENGTH = 128;
const MAX_TOKEN_LENGTH = 512;
const MAX_URL_LENGTH = 4_096;

export interface FileInitializeIdempotencyReconcileInput
  extends FileInitializeIdempotencyInput {}

export type FileInitializeIdempotencyReconciliation =
  | { readonly kind: "missing" }
  | {
      readonly kind: "claimed";
      readonly fileId: string;
      readonly claimExpiresAtMs: number;
    }
  | { readonly kind: "committed"; readonly response: FileInitializeResponse };

export interface D1FileInitializeIdempotencyPort
  extends FileInitializeIdempotencyPort {
  reconcile(
    input: FileInitializeIdempotencyReconcileInput,
  ): Promise<FileInitializeIdempotencyReconciliation>;
}

export interface D1FileInitializeIdempotencyOptions {
  /** Test-only clock seam; production defaults to Date.now. */
  readonly now?: () => number;
}

export class FileInitializeIdempotencyError extends Error {
  constructor(message = "file initialize idempotency unavailable") {
    super(message);
    this.name = "FileInitializeIdempotencyError";
  }
}

interface StoredIdempotencyRow {
  readonly organization_id: string;
  readonly user_id: string;
  readonly operation: string;
  readonly idempotency_key: string;
  readonly payload_fingerprint: string;
  readonly file_id: string;
  readonly status: string;
  readonly claim_token: string | null;
  readonly claim_expires_at_ms: number | null;
  readonly response_upload_url: string | null;
  readonly response_expires_at: string | null;
  readonly revision: number;
  readonly created_at_ms: number;
  readonly updated_at_ms: number;
}

function isIdentifier(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= MAX_ID_LENGTH &&
    value.trim() === value &&
    /^[A-Za-z0-9][A-Za-z0-9._:-]*$/u.test(value)
  );
}

function isToken(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= MAX_TOKEN_LENGTH &&
    value.trim() === value
  );
}

function isSafeEpoch(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function isFingerprint(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{64}$/u.test(value);
}

function isCanonicalIso(value: unknown): value is string {
  if (typeof value !== "string" || value.length !== 24) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString() === value;
}

function isStoredResponse(value: {
  readonly file_id: unknown;
  readonly response_upload_url: unknown;
  readonly response_expires_at: unknown;
}, fileId: string): value is {
  readonly file_id: string;
  readonly response_upload_url: string;
  readonly response_expires_at: string;
} {
  if (
    value.file_id !== fileId ||
    !isIdentifier(value.file_id) ||
    typeof value.response_upload_url !== "string" ||
    value.response_upload_url.length === 0 ||
    value.response_upload_url.length > MAX_URL_LENGTH ||
    !isCanonicalIso(value.response_expires_at)
  ) {
    return false;
  }
  try {
    const url = new URL(value.response_upload_url);
    return (
      url.protocol === "https:" &&
      url.username === "" &&
      url.password === "" &&
      url.hash === ""
    );
  } catch {
    return false;
  }
}

function assertInput(input: FileInitializeIdempotencyInput): void {
  if (
    input.operation !== "initialize" ||
    !isIdentifier(input.organizationId) ||
    !isIdentifier(input.userId) ||
    !isToken(input.key) ||
    input.key.length > 128 ||
    !isFingerprint(input.payloadFingerprint) ||
    !isSafeEpoch(input.nowEpochMs)
  ) {
    throw new FileInitializeIdempotencyError("invalid idempotency input");
  }
}

function assertRow(row: StoredIdempotencyRow): void {
  if (
    !isIdentifier(row.organization_id) ||
    !isIdentifier(row.user_id) ||
    row.operation !== "initialize" ||
    !isToken(row.idempotency_key) ||
    !isFingerprint(row.payload_fingerprint) ||
    !isIdentifier(row.file_id) ||
    (row.status !== "claimed" && row.status !== "committed") ||
    !Number.isSafeInteger(row.revision) ||
    row.revision < 1 ||
    !isSafeEpoch(row.created_at_ms) ||
    !isSafeEpoch(row.updated_at_ms) ||
    row.updated_at_ms < row.created_at_ms
  ) {
    throw new FileInitializeIdempotencyError("invalid idempotency row");
  }
  if (row.status === "claimed") {
    if (
      !isToken(row.claim_token) ||
      !isSafeEpoch(row.claim_expires_at_ms) ||
      row.response_upload_url !== null ||
      row.response_expires_at !== null
    ) {
      throw new FileInitializeIdempotencyError("invalid active idempotency row");
    }
    return;
  }
  if (
    row.claim_token !== null ||
    row.claim_expires_at_ms !== null ||
    !isStoredResponse(row, row.file_id)
  ) {
    throw new FileInitializeIdempotencyError("invalid committed idempotency row");
  }
}

function responseFromRow(row: StoredIdempotencyRow): FileInitializeResponse {
  assertRow(row);
  if (
    row.status !== "committed" ||
    !isStoredResponse(row, row.file_id)
  ) {
    throw new FileInitializeIdempotencyError("response is not committed");
  }
  return Object.freeze({
    file_id: row.file_id,
    upload_url: row.response_upload_url,
    expires_at: row.response_expires_at,
  });
}

function responseFromInput(response: FileInitializeResponse, fileId: string): void {
  if (
    !isStoredResponse(
      {
        file_id: response.file_id,
        response_upload_url: response.upload_url,
        response_expires_at: response.expires_at,
      },
      fileId,
    )
  ) {
    throw new FileInitializeIdempotencyError("invalid commit response");
  }
}

function changes(result: D1Result<unknown>): number {
  const value = result.meta?.changes;
  return typeof value === "number" ? value : 0;
}

export function createD1FileInitializeIdempotency(
  database: D1Database,
  options: D1FileInitializeIdempotencyOptions = {},
): D1FileInitializeIdempotencyPort {
  const now = options.now ?? (() => Date.now());

  function readNow(): number {
    let value: number;
    try {
      value = now();
    } catch {
      throw new FileInitializeIdempotencyError("clock unavailable");
    }
    if (!isSafeEpoch(value)) {
      throw new FileInitializeIdempotencyError("clock unavailable");
    }
    return value;
  }

  async function find(
    input: FileInitializeIdempotencyInput,
  ): Promise<StoredIdempotencyRow | null> {
    try {
      const row = await database
        .prepare(
          `SELECT organization_id, user_id, operation, idempotency_key,
                  payload_fingerprint, file_id, status, claim_token,
                  claim_expires_at_ms, response_upload_url, response_expires_at,
                  revision, created_at_ms, updated_at_ms
           FROM file_initialize_idempotency_records
           WHERE organization_id = ?1 AND user_id = ?2 AND operation = ?3
             AND idempotency_key = ?4`,
        )
        .bind(
          input.organizationId,
          input.userId,
          input.operation,
          input.key,
        )
        .first<StoredIdempotencyRow>();
      if (row === null || row === undefined) return null;
      assertRow(row);
      return row;
    } catch (error) {
      if (error instanceof FileInitializeIdempotencyError) throw error;
      throw new FileInitializeIdempotencyError("read failed");
    }
  }

  async function insertClaim(
    input: FileInitializeIdempotencyInput,
    fileId: string,
    claimToken: string,
    claimExpiresAtMs: number,
  ): Promise<void> {
    try {
      await database
        .prepare(
          `INSERT INTO file_initialize_idempotency_records
             (organization_id, user_id, operation, idempotency_key,
              payload_fingerprint, file_id, status, claim_token,
              claim_expires_at_ms, response_upload_url, response_expires_at,
              revision, created_at_ms, updated_at_ms)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'claimed', ?7, ?8, NULL, NULL, 1, ?9, ?9)`,
        )
        .bind(
          input.organizationId,
          input.userId,
          input.operation,
          input.key,
          input.payloadFingerprint,
          fileId,
          claimToken,
          claimExpiresAtMs,
          input.nowEpochMs,
        )
        .run();
    } catch {
      throw new FileInitializeIdempotencyError("claim insert failed");
    }
  }

  function makeClaim(
    input: FileInitializeIdempotencyInput,
    fileId: string,
    claimToken: string,
    revision: number,
  ): FileInitializeIdempotencyClaim {
    return Object.freeze({
      kind: "new" as const,
      fileId,
      claimToken,
      async commit(response: FileInitializeResponse): Promise<void> {
        responseFromInput(response, fileId);
        const commitNow = readNow();
        let result: D1Result<unknown>;
        try {
          result = await database
            .prepare(
              `UPDATE file_initialize_idempotency_records
               SET status = 'committed', claim_token = NULL,
                   claim_expires_at_ms = NULL, response_upload_url = ?1,
                   response_expires_at = ?2, revision = revision + 1,
                   updated_at_ms = ?3
               WHERE organization_id = ?4 AND user_id = ?5 AND operation = ?6
                 AND idempotency_key = ?7 AND file_id = ?8
                 AND status = 'claimed' AND claim_token = ?9
                 AND revision = ?10 AND claim_expires_at_ms > ?11`,
            )
            .bind(
              response.upload_url,
              response.expires_at,
              commitNow,
              input.organizationId,
              input.userId,
              input.operation,
              input.key,
              fileId,
              claimToken,
              revision,
              commitNow,
            )
            .run();
        } catch {
          throw new FileInitializeIdempotencyError("claim commit uncertain");
        }
        if (changes(result) !== 1) {
          throw new FileInitializeIdempotencyError("claim is no longer active");
        }
      },
      async rollbackAndRemovePending(): Promise<void> {
        const cleanupNow = readNow();
        let results: D1Result<unknown>[];
        try {
          // D1 batches run on one SQLite connection. The second DELETE uses
          // changes() so a zero-row pending DELETE cannot release the claim.
          results = await database.batch([
            database
              .prepare(
                `DELETE FROM private_files
                 WHERE id = ?1 AND organization_id = ?2
                   AND owner_user_id = ?3 AND status = 'pending'
                   AND EXISTS (
                     SELECT 1
                     FROM file_initialize_idempotency_records
                     WHERE organization_id = ?2 AND user_id = ?3
                       AND operation = ?4 AND idempotency_key = ?5
                       AND file_id = ?1 AND status = 'claimed'
                       AND claim_token = ?6 AND revision = ?7
                       AND claim_expires_at_ms > ?8
                   )`,
              )
              .bind(
                fileId,
                input.organizationId,
                input.userId,
                input.operation,
                input.key,
                claimToken,
                revision,
                cleanupNow,
              ),
            database
              .prepare(
                `DELETE FROM file_initialize_idempotency_records
                 WHERE organization_id = ?1 AND user_id = ?2
                   AND operation = ?3 AND idempotency_key = ?4
                   AND file_id = ?5 AND status = 'claimed'
                   AND claim_token = ?6 AND revision = ?7
                   AND claim_expires_at_ms > ?8
                   AND changes() = 1
                   AND NOT EXISTS (
                     SELECT 1
                     FROM private_files
                     WHERE id = ?5
                   )`,
              )
              .bind(
                input.organizationId,
                input.userId,
                input.operation,
                input.key,
                fileId,
                claimToken,
                revision,
                cleanupNow,
              ),
          ]);
        } catch {
          // The batch may have committed before the worker observed the
          // exception. Do not issue a second unscoped cleanup operation.
          throw new FileInitializeIdempotencyError("claim cleanup uncertain");
        }
        const [pendingResult, claimResult] = Array.isArray(results) && results.length === 2 ? results : [];
        if (pendingResult === undefined || claimResult === undefined) {
          throw new FileInitializeIdempotencyError("claim cleanup uncertain");
        }
        const pendingDeleted = changes(pendingResult);
        const claimDeleted = changes(claimResult);
        if (claimDeleted === 0 && pendingDeleted !== 0) {
          throw new FileInitializeIdempotencyError("claim cleanup uncertain");
        }
      },
      async rollback(): Promise<void> {
        const rollbackNow = readNow();
        try {
          await database
            .prepare(
              `DELETE FROM file_initialize_idempotency_records
                 WHERE organization_id = ?1 AND user_id = ?2 AND operation = ?3
                   AND idempotency_key = ?4 AND file_id = ?5
                   AND status = 'claimed' AND claim_token = ?6 AND revision = ?7
                   AND claim_expires_at_ms > ?8
                   AND NOT EXISTS (
                     SELECT 1
                     FROM private_files
                     WHERE id = ?5
                   )`,
            )
            .bind(
              input.organizationId,
              input.userId,
              input.operation,
              input.key,
              fileId,
              claimToken,
              revision,
              rollbackNow,
            )
            .run();
        } catch {
          throw new FileInitializeIdempotencyError("claim rollback uncertain");
        }
      },
    });
  }

  async function takeOver(
    input: FileInitializeIdempotencyInput,
    row: StoredIdempotencyRow,
  ): Promise<FileInitializeIdempotencyClaim | null> {
    if (row.status !== "claimed" || row.claim_token === null) return null;
    const claimExpiresAtMs = readNow() + CLAIM_LEASE_MS;
    if (!Number.isSafeInteger(claimExpiresAtMs)) {
      throw new FileInitializeIdempotencyError("claim lease overflow");
    }
    const claimToken = crypto.randomUUID();
    let result: D1Result<unknown>;
    try {
      result = await database
        .prepare(
          `UPDATE file_initialize_idempotency_records
           SET claim_token = ?1, claim_expires_at_ms = ?2,
               revision = revision + 1, updated_at_ms = ?3
           WHERE organization_id = ?4 AND user_id = ?5 AND operation = ?6
             AND idempotency_key = ?7 AND file_id = ?8
             AND status = 'claimed' AND claim_token = ?9 AND revision = ?10
             AND claim_expires_at_ms IS NOT NULL AND claim_expires_at_ms <= ?11`,
        )
        .bind(
          claimToken,
          claimExpiresAtMs,
          input.nowEpochMs,
          input.organizationId,
          input.userId,
          input.operation,
          input.key,
          row.file_id,
          row.claim_token,
          row.revision,
          input.nowEpochMs,
        )
        .run();
    } catch {
      throw new FileInitializeIdempotencyError("claim takeover failed");
    }
    return changes(result) === 1
      ? makeClaim(
          input,
          row.file_id,
          claimToken,
          row.revision + 1,
        )
      : null;
  }

  async function resolve(
    input: FileInitializeIdempotencyInput,
    row: StoredIdempotencyRow,
  ): Promise<FileInitializeIdempotencyResult | null> {
    if (row.payload_fingerprint !== input.payloadFingerprint) {
      return { kind: "conflict" };
    }
    if (row.status === "committed") {
      return { kind: "replay", response: responseFromRow(row) } satisfies FileInitializeIdempotencyReplay;
    }
    if (row.claim_expires_at_ms === null || row.claim_expires_at_ms > input.nowEpochMs) {
      return { kind: "conflict" };
    }
    return takeOver(input, row);
  }

  async function begin(
    input: FileInitializeIdempotencyInput,
  ): Promise<FileInitializeIdempotencyResult> {
    assertInput(input);
    const claimExpiresAtMs = input.nowEpochMs + CLAIM_LEASE_MS;
    if (!Number.isSafeInteger(claimExpiresAtMs)) {
      throw new FileInitializeIdempotencyError("claim lease overflow");
    }
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const existing = await find(input);
      if (existing !== null) {
        const resolved = await resolve(input, existing);
        if (resolved !== null) return resolved;
        continue;
      }
      const fileId = crypto.randomUUID();
      const claimToken = crypto.randomUUID();
      try {
        await insertClaim(input, fileId, claimToken, claimExpiresAtMs);
        return makeClaim(input, fileId, claimToken, 1);
      } catch (error) {
        if (!(error instanceof FileInitializeIdempotencyError)) throw error;
        // A unique-key race is resolved by the next read. Other D1 errors
        // also remain fail-closed after the bounded retry loop.
      }
    }
    throw new FileInitializeIdempotencyError("claim race did not settle");
  }

  async function reconcile(
    input: FileInitializeIdempotencyReconcileInput,
  ): Promise<FileInitializeIdempotencyReconciliation> {
    assertInput(input);
    const row = await find(input);
    if (row === null) return { kind: "missing" };
    if (row.payload_fingerprint !== input.payloadFingerprint) {
      throw new FileInitializeIdempotencyError("reconciliation payload conflict");
    }
    if (row.status === "committed") {
      return { kind: "committed", response: responseFromRow(row) };
    }
    if (row.claim_expires_at_ms === null) {
      throw new FileInitializeIdempotencyError("invalid claim lease");
    }
    return {
      kind: "claimed",
      fileId: row.file_id,
      claimExpiresAtMs: row.claim_expires_at_ms,
    };
  }

  return Object.freeze({ begin, reconcile });
}
