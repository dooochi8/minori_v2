import { createHmac } from "node:crypto";

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function totp(setupKey, timeMs = Date.now()) {
  let bits = 0;
  let buffer = 0;
  const bytes = [];
  for (const character of setupKey.replace(/\s/gu, "")) {
    buffer = (buffer << 5) | BASE32.indexOf(character);
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(timeMs / 30_000)));
  const digest = createHmac("sha1", Buffer.from(bytes)).update(counter).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary = ((digest[offset] & 0x7f) << 24) | (digest[offset + 1] << 16) | (digest[offset + 2] << 8) | digest[offset + 3];
  return String(binary % 1_000_000).padStart(6, "0");
}

export function wrongCode(setupKey) {
  const now = Date.now();
  const valid = new Set([-30_000, 0, 30_000].map((offset) => totp(setupKey, now + offset)));
  return ["000000", "111111", "222222", "333333"].find((code) => !valid.has(code));
}
