import { hmacSha256Hex } from "../../platform/hmac.js";
import { changedRows, prepareSql, sql } from "../retention/sql.js";

export const AI_KEY_ATTEMPT_LIMITS = {
  password: { limit: 5, windowMs: 15 * 60 * 1000 },
  confirmation: { limit: 10, windowMs: 60 * 60 * 1000 },
} as const;

export type AiKeyAttemptScope = keyof typeof AI_KEY_ATTEMPT_LIMITS;

export const AI_KEY_ATTEMPT_PURGE_LIMIT = 5000;

const MIN_SECRET_LENGTH = 32;
const LONGEST_WINDOW_MS = Math.max(...Object.values(AI_KEY_ATTEMPT_LIMITS).map(({ windowMs }) => windowMs));

export interface AiKeyAttemptInput {
  readonly scope: AiKeyAttemptScope;
  readonly subjectId: string;
  readonly secret: string;
  readonly nowEpochMs: number;
}

export interface AiKeyAttemptSlot {
  readonly scope: AiKeyAttemptScope;
  readonly subjectHash: string;
  readonly windowStartMs: number;
}

export type AiKeyAttemptReservation =
  | Readonly<{ allowed: true; slot: AiKeyAttemptSlot }>
  | Readonly<{ allowed: false; retryAfterSeconds: number }>;

function subjectHash({ scope, subjectId, secret }: AiKeyAttemptInput): Promise<string> {
  if (secret.length < MIN_SECRET_LENGTH || subjectId.length === 0) throw new Error("AI_KEY_ATTEMPT_SUBJECT_UNAVAILABLE");
  return hmacSha256Hex(secret, `minori-v2/ai-key-attempt/${scope}\u0000${subjectId}`);
}

function retryAfterSeconds(storedWindowStartMs: number, windowMs: number, nowEpochMs: number): number {
  const untilWindowEndMs = Math.min(storedWindowStartMs + windowMs - nowEpochMs, windowMs);
  return Math.max(1, Math.ceil(untilWindowEndMs / 1000));
}

export async function reserveAiKeyAttempt(database: D1Database, input: AiKeyAttemptInput): Promise<AiKeyAttemptReservation> {
  const { limit, windowMs } = AI_KEY_ATTEMPT_LIMITS[input.scope];
  const windowStartMs = Math.floor(input.nowEpochMs / windowMs) * windowMs;
  const hash = await subjectHash(input);
  const reserved = await prepareSql(database, sql`INSERT INTO ai_key_attempt_limits (scope, subject_hash, window_start_ms, attempt_count)
    VALUES (${input.scope}, ${hash}, ${windowStartMs}, 1)
    ON CONFLICT (scope, subject_hash) DO UPDATE SET
      attempt_count = CASE WHEN ai_key_attempt_limits.window_start_ms < excluded.window_start_ms THEN 1 ELSE ai_key_attempt_limits.attempt_count + 1 END,
      window_start_ms = MAX(ai_key_attempt_limits.window_start_ms, excluded.window_start_ms)
      WHERE ai_key_attempt_limits.window_start_ms < excluded.window_start_ms OR ai_key_attempt_limits.attempt_count < ${limit}
    RETURNING window_start_ms`).first<{ window_start_ms: number }>();
  if (reserved !== null) {
    return { allowed: true, slot: { scope: input.scope, subjectHash: hash, windowStartMs: reserved.window_start_ms } };
  }
  const stored = await prepareSql(database, sql`SELECT window_start_ms FROM ai_key_attempt_limits
    WHERE scope = ${input.scope} AND subject_hash = ${hash}`).first<{ window_start_ms: number }>();
  return { allowed: false, retryAfterSeconds: retryAfterSeconds(stored?.window_start_ms ?? windowStartMs, windowMs, input.nowEpochMs) };
}

export async function returnAiKeyAttempt(database: D1Database, slot: AiKeyAttemptSlot): Promise<void> {
  await prepareSql(database, sql`UPDATE ai_key_attempt_limits SET attempt_count = attempt_count - 1
    WHERE scope = ${slot.scope} AND subject_hash = ${slot.subjectHash} AND window_start_ms = ${slot.windowStartMs} AND attempt_count > 0`).run();
}

export async function purgeExpiredAiKeyAttempts(
  database: D1Database,
  nowEpochMs: number,
  limit: number = AI_KEY_ATTEMPT_PURGE_LIMIT,
): Promise<{ readonly aiKeyAttempts: number }> {
  const result = await prepareSql(database, sql`DELETE FROM ai_key_attempt_limits WHERE rowid IN (
    SELECT rowid FROM ai_key_attempt_limits INDEXED BY ai_key_attempt_limits_window_start_idx
      WHERE window_start_ms <= ${nowEpochMs - LONGEST_WINDOW_MS} LIMIT ${limit})`).run();
  return { aiKeyAttempts: changedRows(result, "AI key attempt purge") };
}
