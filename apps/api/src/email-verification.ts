import { systemClock } from "./platform/clock.js";

export const EMAIL_VERIFICATION_TTL_SECONDS = 60 * 60;

const encoder = new TextEncoder();

async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(token));
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

function createChallengeToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}

export function normalizeReturnTo(value: string | null | undefined): string {
  if (!value) return "/";
  try {
    const base = new URL("https://return.invalid/");
    const candidate = new URL(value, base);
    if (candidate.origin !== base.origin || !value.startsWith("/")) return "/";
    return `${candidate.pathname}${candidate.search}${candidate.hash}`;
  } catch {
    return "/";
  }
}

export interface StagedEmailVerificationChallenge {
  generation: string;
  token: string;
  tokenHash: string;
}

export async function stageEmailVerificationChallenge(
  database: D1Database,
  userId: string,
  email: string,
  nowMs = systemClock.epochMs(),
): Promise<StagedEmailVerificationChallenge> {
  const token = createChallengeToken();
  const tokenHash = await hashToken(token);
  const generation = crypto.randomUUID();
  const expiresAtMs = nowMs + EMAIL_VERIFICATION_TTL_SECONDS * 1_000;
  await database
    .prepare(
      `INSERT INTO email_verification_challenges
        (user_id, email, purpose, pending_generation, pending_token_hash,
         pending_expires_at_ms, pending_created_at_ms)
       VALUES (?, ?, 'registration_email', ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         email = excluded.email,
         purpose = excluded.purpose,
         active_generation = CASE
           WHEN email_verification_challenges.email = excluded.email
             THEN email_verification_challenges.active_generation
           ELSE NULL
         END,
         active_token_hash = CASE
           WHEN email_verification_challenges.email = excluded.email
             THEN email_verification_challenges.active_token_hash
           ELSE NULL
         END,
         active_expires_at_ms = CASE
           WHEN email_verification_challenges.email = excluded.email
             THEN email_verification_challenges.active_expires_at_ms
           ELSE NULL
         END,
         consumed_at_ms = CASE
           WHEN email_verification_challenges.email = excluded.email
             THEN email_verification_challenges.consumed_at_ms
           ELSE NULL
         END,
         consumption_id = CASE
           WHEN email_verification_challenges.email = excluded.email
             THEN email_verification_challenges.consumption_id
           ELSE NULL
         END,
         pending_generation = excluded.pending_generation,
         pending_token_hash = excluded.pending_token_hash,
         pending_expires_at_ms = excluded.pending_expires_at_ms,
         pending_created_at_ms = excluded.pending_created_at_ms`,
    )
    .bind(userId, email, generation, tokenHash, expiresAtMs, nowMs)
    .run();

  return { generation, token, tokenHash };
}

export async function activateEmailVerificationChallenge(
  database: D1Database,
  userId: string,
  email: string,
  challenge: StagedEmailVerificationChallenge,
): Promise<boolean> {
  const result = await database
    .prepare(
      `UPDATE email_verification_challenges
       SET active_generation = pending_generation,
           active_token_hash = pending_token_hash,
           active_expires_at_ms = pending_expires_at_ms,
           consumed_at_ms = NULL,
           consumption_id = NULL,
           pending_generation = NULL,
           pending_token_hash = NULL,
           pending_expires_at_ms = NULL,
           pending_created_at_ms = NULL
       WHERE user_id = ?
         AND email = ?
         AND purpose = 'registration_email'
         AND pending_generation = ?
         AND pending_token_hash = ?
         AND EXISTS (
           SELECT 1
           FROM user
           WHERE user.id = email_verification_challenges.user_id
             AND user.email = email_verification_challenges.email
             AND user.email_verified = 0
         )`,
    )
    .bind(userId, email, challenge.generation, challenge.tokenHash)
    .run();
  return result.meta.changes === 1;
}

export async function discardStagedEmailVerificationChallenge(
  database: D1Database,
  userId: string,
  challenge: StagedEmailVerificationChallenge,
): Promise<void> {
  await database
    .prepare(
      `UPDATE email_verification_challenges
       SET pending_generation = NULL,
           pending_token_hash = NULL,
           pending_expires_at_ms = NULL,
           pending_created_at_ms = NULL
       WHERE user_id = ?
         AND purpose = 'registration_email'
         AND pending_generation = ?
         AND pending_token_hash = ?`,
    )
    .bind(userId, challenge.generation, challenge.tokenHash)
    .run();
}

export type ConsumeVerificationResult =
  | { ok: true }
  | { ok: false; reason: "invalid_or_expired" };

export async function consumeEmailVerificationChallenge(
  database: D1Database,
  token: string,
  nowMs = systemClock.epochMs(),
): Promise<ConsumeVerificationResult> {
  const tokenHash = await hashToken(token);
  const consumptionId = crypto.randomUUID();
  const results = await database.batch<{
    user_id?: string;
    email_verified?: number;
  }>([
    database
      .prepare(
        `UPDATE email_verification_challenges
         SET consumed_at_ms = ?, consumption_id = ?
         WHERE active_token_hash = ?
           AND purpose = 'registration_email'
           AND consumed_at_ms IS NULL
           AND active_expires_at_ms > ?
         RETURNING user_id`,
      )
      .bind(nowMs, consumptionId, tokenHash, nowMs),
    database
      .prepare(
        `SELECT user.email_verified
         FROM user
         JOIN email_verification_challenges AS challenge
           ON challenge.user_id = user.id AND challenge.email = user.email
         WHERE challenge.active_token_hash = ?
           AND challenge.purpose = 'registration_email'
           AND challenge.consumption_id = ?`,
      )
      .bind(tokenHash, consumptionId),
  ]);
  const consumed = results[0];
  const verified = results[1];

  return consumed !== undefined &&
    consumed.meta.changes >= 1 &&
    consumed.results.length === 1 &&
    verified?.results.length === 1 &&
    verified.results[0]?.email_verified === 1
    ? { ok: true }
    : { ok: false, reason: "invalid_or_expired" };
}

export function createBrowserVerificationUrl(
  generatedUrl: string,
  token: string,
): string {
  const generated = new URL(generatedUrl);
  const returnTo = normalizeReturnTo(generated.searchParams.get("callbackURL"));
  const browserUrl = new URL("/verify-email", generated.origin);
  browserUrl.searchParams.set("token", token);
  browserUrl.searchParams.set("returnTo", returnTo);
  return browserUrl.toString();
}
