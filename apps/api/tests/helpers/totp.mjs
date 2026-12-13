import assert from "node:assert/strict";
import { createHmac } from "node:crypto";

export const TOTP_PERIOD_MS = 30_000;
const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function base32Decode(value) {
  let bits = 0;
  let buffer = 0;
  const bytes = [];
  for (const character of value.replace(/=+$/u, "")) {
    const index = BASE32.indexOf(character);
    assert.notEqual(index, -1, "TOTP の秘密は base32");
    buffer = (buffer << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }
  return Buffer.from(bytes);
}

export function base32SecretFrom(totpUri) {
  const secret = new URL(totpUri).searchParams.get("secret");
  assert.ok(secret);
  return secret;
}

export function secretFrom(totpUri) {
  return base32Decode(base32SecretFrom(totpUri));
}

export function totpAt(secret, timeMs) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(timeMs / TOTP_PERIOD_MS)));
  const digest = createHmac("sha1", secret).update(counter).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary = ((digest[offset] & 0x7f) << 24) | (digest[offset + 1] << 16) | (digest[offset + 2] << 8) | digest[offset + 3];
  return String(binary % 1_000_000).padStart(6, "0");
}

export function wrongCode(secret, timeMs) {
  const valid = new Set([-1, 0, 1].map((step) => totpAt(secret, timeMs + step * TOTP_PERIOD_MS)));
  for (let candidate = 0; ; candidate += 1) {
    const code = String(candidate).padStart(6, "0");
    if (!valid.has(code)) return code;
  }
}
