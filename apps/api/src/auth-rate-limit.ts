import { systemClock } from "./platform/clock.js";

const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1_000;
export const AUTH_RATE_LIMIT_CLEANUP_MAX_ROWS = 128;
const RETAINED_RATE_LIMIT_WINDOWS = 3;

export const AUTH_EMAIL_RATE_LIMIT = {
  limit: 5,
  windowMs: RATE_LIMIT_WINDOW_MS,
} as const;

export const AUTH_SOURCE_RATE_LIMIT = {
  limit: 20,
  windowMs: RATE_LIMIT_WINDOW_MS,
} as const;

const encoder = new TextEncoder();

export type AuthRateLimitDimension = "email" | "source";

export interface AuthRateLimitInput {
  database: D1Database;
  email: string;
  source: string;
  secret: string;
  nowMs?: number;
}

export interface AuthRateLimitResult {
  allowed: boolean;
  emailAllowed: boolean;
  sourceAllowed: boolean;
}

function toHex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

async function hashRateLimitKey(
  secret: string,
  dimension: AuthRateLimitDimension,
  value: string,
): Promise<string> {
  if (secret.length < 32) throw new Error("AUTH_RUNTIME_UNAVAILABLE");
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(`minori-v2/auth-rate-limit/${dimension}\u0000${value}`),
  );
  return toHex(signature);
}

function windowStartMs(nowMs: number, windowMs: number): number {
  if (!Number.isSafeInteger(nowMs) || nowMs < 0) {
    throw new Error("AUTH_RATE_LIMIT_TIME_INVALID");
  }
  return Math.floor(nowMs / windowMs) * windowMs;
}

interface CounterRow {
  windowStartMs: number;
  requestCount: number;
}

function counterFrom(result: D1Result<unknown> | undefined): CounterRow | null {
  if (!result || result.success !== true || !Array.isArray(result.results)) {
    throw new Error("AUTH_RATE_LIMIT_RESULT_INVALID");
  }
  const row = result.results[0] as
    | { window_start_ms?: unknown; request_count?: unknown }
    | undefined;
  if (!row) return null;
  const windowStart = row.window_start_ms;
  const requestCount = row.request_count;
  if (
    typeof windowStart !== "number" ||
    !Number.isSafeInteger(windowStart) ||
    windowStart < 0 ||
    typeof requestCount !== "number" ||
    !Number.isSafeInteger(requestCount) ||
    requestCount <= 0
  ) {
    throw new Error("AUTH_RATE_LIMIT_RESULT_INVALID");
  }
  return {
    windowStartMs: windowStart,
    requestCount,
  };
}

/**
 * Atomically consumes one email and one source quota in the same D1 batch.
 *
 * The table stores only HMACs, not the email address or client address. Once a
 * dimension reaches its limit, its count is held at limit + 1 so every later
 * request in the same window remains rejected without unbounded growth.
 */
export async function consumeAuthEmailRateLimit({
  database,
  email,
  source,
  secret,
  nowMs = systemClock.epochMs(),
}: AuthRateLimitInput): Promise<AuthRateLimitResult> {
  const emailValue = email.trim().toLowerCase();
  const sourceValue = source.trim() || "unknown";
  if (emailValue.length === 0 || sourceValue.length === 0) {
    throw new Error("AUTH_RATE_LIMIT_KEY_INVALID");
  }

  const currentWindowStartMs = windowStartMs(nowMs, RATE_LIMIT_WINDOW_MS);
  const retentionCutoffMs = Math.max(
    0,
    currentWindowStartMs -
      (RETAINED_RATE_LIMIT_WINDOWS - 1) * RATE_LIMIT_WINDOW_MS,
  );
  const [emailHash, sourceHash] = await Promise.all([
    hashRateLimitKey(secret, "email", emailValue),
    hashRateLimitKey(secret, "source", sourceValue),
  ]);

  const sourceUpsert = database.prepare(
    `INSERT INTO auth_rate_limit_counters
       (dimension, key_hash, window_start_ms, request_count)
     VALUES ('source', ?, ?, 1)
     ON CONFLICT(dimension, key_hash) DO UPDATE SET
       window_start_ms = CASE
         WHEN auth_rate_limit_counters.window_start_ms < excluded.window_start_ms
           THEN excluded.window_start_ms
         ELSE auth_rate_limit_counters.window_start_ms
       END,
       request_count = CASE
         WHEN auth_rate_limit_counters.window_start_ms < excluded.window_start_ms
           THEN 1
         WHEN auth_rate_limit_counters.window_start_ms > excluded.window_start_ms
           THEN auth_rate_limit_counters.request_count
         WHEN auth_rate_limit_counters.request_count < ?
           THEN auth_rate_limit_counters.request_count + 1
        ELSE ? + 1
       END`,
  );
  const cleanup = database.prepare(
    `DELETE FROM auth_rate_limit_counters
      WHERE rowid IN (
        SELECT rowid
         FROM auth_rate_limit_counters INDEXED BY auth_rate_limit_counters_window_start_idx
         WHERE window_start_ms < ?
         ORDER BY window_start_ms ASC
         LIMIT ?
      )`,
  );
  const emailUpsert = database.prepare(
    `INSERT INTO auth_rate_limit_counters
       (dimension, key_hash, window_start_ms, request_count)
     SELECT 'email', ?, ?, 1
      WHERE EXISTS (
        SELECT 1
          FROM auth_rate_limit_counters AS source_counter
         WHERE source_counter.dimension = 'source'
           AND source_counter.key_hash = ?
           AND source_counter.window_start_ms = ?
           AND source_counter.request_count <= ?
      )
     ON CONFLICT(dimension, key_hash) DO UPDATE SET
       window_start_ms = CASE
         WHEN auth_rate_limit_counters.window_start_ms < excluded.window_start_ms
           THEN excluded.window_start_ms
         ELSE auth_rate_limit_counters.window_start_ms
       END,
       request_count = CASE
         WHEN auth_rate_limit_counters.window_start_ms < excluded.window_start_ms
           THEN 1
         WHEN auth_rate_limit_counters.window_start_ms > excluded.window_start_ms
           THEN auth_rate_limit_counters.request_count
         WHEN auth_rate_limit_counters.request_count < ?
           THEN auth_rate_limit_counters.request_count + 1
         ELSE ? + 1
       END`,
  );
  const select = database.prepare(
    `SELECT window_start_ms, request_count
       FROM auth_rate_limit_counters
      WHERE dimension = ? AND key_hash = ?`,
  );

  const results = await database.batch([
    cleanup.bind(retentionCutoffMs, AUTH_RATE_LIMIT_CLEANUP_MAX_ROWS),
    sourceUpsert.bind(
      sourceHash,
      currentWindowStartMs,
      AUTH_SOURCE_RATE_LIMIT.limit,
      AUTH_SOURCE_RATE_LIMIT.limit,
    ),
    emailUpsert.bind(
      emailHash,
      currentWindowStartMs,
      sourceHash,
      currentWindowStartMs,
      AUTH_SOURCE_RATE_LIMIT.limit,
      AUTH_EMAIL_RATE_LIMIT.limit,
      AUTH_EMAIL_RATE_LIMIT.limit,
    ),
    select.bind("source", sourceHash),
    select.bind("email", emailHash),
  ]);

  if (results.some((result) => result?.success !== true)) {
    throw new Error("AUTH_RATE_LIMIT_RESULT_INVALID");
  }
  const sourceCounter = counterFrom(results[3]);
  const emailCounter = counterFrom(results[4]);
  const emailAllowed =
    emailCounter !== null &&
    emailCounter.windowStartMs === currentWindowStartMs &&
    emailCounter.requestCount <= AUTH_EMAIL_RATE_LIMIT.limit;
  const sourceAllowed =
    sourceCounter !== null &&
    sourceCounter.windowStartMs === currentWindowStartMs &&
    sourceCounter.requestCount <= AUTH_SOURCE_RATE_LIMIT.limit;
  return {
    allowed: emailAllowed && sourceAllowed,
    emailAllowed,
    sourceAllowed,
  };
}

/**
 * Cloudflare supplies this header at the edge. Forwarded headers are
 * intentionally ignored because they are client-controlled at the app edge.
 */
export function trustedAuthRequestSource(request: Request): string {
  const value = request.headers.get("cf-connecting-ip")?.trim();
  return value && value.length <= 255 ? value : "unknown";
}
