const encoder = new TextEncoder();

export const USED_TOTP_CODE_RETENTION_MS = 120_000;

function toHex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function usedCodeDigest(secret: string, userId: string, code: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(`minori-v2/two-factor-used-code\u0000${userId}\u0000${code}`));
  return toHex(signature);
}

export async function claimTotpCode(
  database: D1Database,
  input: { readonly secret: string; readonly userId: string; readonly code: string; readonly nowMs: number },
): Promise<boolean> {
  const digest = await usedCodeDigest(input.secret, input.userId, input.code);
  const [, inserted] = await database.batch([
    database.prepare("DELETE FROM two_factor_used_codes WHERE user_id = ? AND expires_at_ms <= ?").bind(input.userId, input.nowMs),
    database
      .prepare("INSERT OR IGNORE INTO two_factor_used_codes (user_id, code_digest, expires_at_ms) VALUES (?, ?, ?)")
      .bind(input.userId, digest, input.nowMs + USED_TOTP_CODE_RETENTION_MS),
  ]);
  return inserted?.meta.changes === 1;
}

export async function readTwoFactorEnabled(database: D1Database, userId: string): Promise<boolean> {
  const row = await database
    .prepare("SELECT two_factor_enabled FROM user WHERE id = ?")
    .bind(userId)
    .first<{ two_factor_enabled: number | null }>();
  return row?.two_factor_enabled === 1;
}

const SESSION_COOKIE_SUFFIX = "better-auth.session_token";

function setCookies(headers: Headers): string[] {
  const withList = headers as Headers & { getSetCookie?: () => string[] };
  return withList.getSetCookie?.() ?? [];
}

export function issuedSessionToken(headers: Headers): string | null {
  for (const header of setCookies(headers)) {
    const pair = header.split(";", 1)[0] ?? "";
    const separator = pair.indexOf("=");
    if (separator < 0 || !pair.slice(0, separator).trim().endsWith(SESSION_COOKIE_SUFFIX)) continue;
    let value: string;
    try {
      value = decodeURIComponent(pair.slice(separator + 1));
    } catch {
      return null;
    }
    const token = value.split(".", 1)[0] ?? "";
    return token.length > 0 ? token : null;
  }
  return null;
}

export function expiredCookies(headers: Headers): Headers {
  const expired = new Headers();
  for (const header of setCookies(headers)) {
    const [pair = "", ...attributes] = header.split(";");
    const name = pair.split("=", 1)[0]?.trim() ?? "";
    if (name.length === 0) continue;
    const kept = attributes
      .map((attribute) => attribute.trim())
      .filter((attribute) => /^(path|domain|secure|httponly|samesite)\b/iu.test(attribute));
    expired.append("set-cookie", [`${name}=`, "Max-Age=0", ...kept].join("; "));
  }
  return expired;
}

export async function deleteSessionByToken(database: D1Database, userId: string, token: string): Promise<void> {
  await database.prepare("DELETE FROM session WHERE token = ? AND user_id = ?").bind(token, userId).run();
}

export async function keepSessionDeadline(
  database: D1Database,
  input: { readonly userId: string; readonly token: string; readonly createdAtMs: number },
): Promise<boolean> {
  const updated = await database
    .prepare("UPDATE session SET created_at = ? WHERE token = ? AND user_id = ?")
    .bind(input.createdAtMs, input.token, input.userId)
    .run();
  return updated.meta.changes === 1;
}

export async function deleteOtherSessions(database: D1Database, userId: string, keptToken: string): Promise<void> {
  await database.prepare("DELETE FROM session WHERE user_id = ? AND token <> ?").bind(userId, keptToken).run();
}
