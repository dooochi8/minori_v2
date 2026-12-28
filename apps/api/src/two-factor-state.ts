import { SESSION_ABSOLUTE_SECONDS } from "./auth.js";
import { issuedSessionToken } from "./auth-http.js";
import { hmacSha256Hex } from "./platform/hmac.js";

const CHALLENGE_COOKIE_SUFFIX = "better-auth.two_factor";

export const USED_TOTP_CODE_RETENTION_MS = 120_000;

interface TotpCodeUse {
  readonly secret: string;
  readonly userId: string;
  readonly code: string;
  readonly nowMs: number;
}

async function usedCodeDigest(use: TotpCodeUse): Promise<string> {
  return hmacSha256Hex(use.secret, `minori-v2/two-factor-used-code\u0000${use.userId}\u0000${use.code}`);
}

export async function isTotpCodeUsed(database: D1Database, use: TotpCodeUse): Promise<boolean> {
  const row = await database
    .prepare("SELECT 1 AS used FROM two_factor_used_codes WHERE user_id = ? AND code_digest = ? AND expires_at_ms > ?")
    .bind(use.userId, await usedCodeDigest(use), use.nowMs)
    .first<{ used: number }>();
  return row !== null;
}

export async function claimTotpCode(database: D1Database, use: TotpCodeUse): Promise<boolean> {
  const [, inserted] = await database.batch([
    database.prepare("DELETE FROM two_factor_used_codes WHERE user_id = ? AND expires_at_ms <= ?").bind(use.userId, use.nowMs),
    database
      .prepare("INSERT OR IGNORE INTO two_factor_used_codes (user_id, code_digest, expires_at_ms) VALUES (?, ?, ?)")
      .bind(use.userId, await usedCodeDigest(use), use.nowMs + USED_TOTP_CODE_RETENTION_MS),
  ]);
  return inserted?.meta.changes === 1;
}

export async function challengedUserId(database: D1Database, request: Request): Promise<string | null> {
  for (const pair of (request.headers.get("cookie") ?? "").split(";")) {
    const separator = pair.indexOf("=");
    if (separator < 0 || !pair.slice(0, separator).trim().endsWith(CHALLENGE_COOKIE_SUFFIX)) continue;
    let identifier: string;
    try {
      identifier = decodeURIComponent(pair.slice(separator + 1).trim()).split(".", 1)[0] ?? "";
    } catch {
      return null;
    }
    if (identifier.length === 0) return null;
    const row = await database
      .prepare("SELECT value FROM verification WHERE identifier = ?")
      .bind(identifier)
      .first<{ value: string }>();
    return row?.value ?? null;
  }
  return null;
}

export async function readTwoFactorEnabled(database: D1Database, userId: string): Promise<boolean> {
  const row = await database
    .prepare("SELECT two_factor_enabled FROM user WHERE id = ?")
    .bind(userId)
    .first<{ two_factor_enabled: number | null }>();
  return row?.two_factor_enabled === 1;
}

export async function deleteSessionByToken(database: D1Database, userId: string, token: string): Promise<void> {
  await database.prepare("DELETE FROM session WHERE token = ? AND user_id = ?").bind(token, userId).run();
}

export type RotatedSessionResult = "kept" | "lost";

export async function adoptRotatedSession(
  database: D1Database,
  input: { readonly userId: string; readonly createdAtMs: number; readonly issued: Headers },
): Promise<RotatedSessionResult> {
  const token = issuedSessionToken(input.issued);
  if (token === null) return "lost";
  const [updated] = await database.batch([
    database
      .prepare("UPDATE session SET created_at = ?, expires_at = ? WHERE token = ? AND user_id = ?")
      .bind(input.createdAtMs, input.createdAtMs + SESSION_ABSOLUTE_SECONDS * 1_000, token, input.userId),
    database.prepare("DELETE FROM session WHERE user_id = ? AND token <> ?").bind(input.userId, token),
  ]);
  return updated?.meta.changes === 1 ? "kept" : "lost";
}
