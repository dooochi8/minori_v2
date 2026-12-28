import fc from "fast-check";

import { valueShape } from "./fuzz-core.mjs";

const BODY_KEYS = [
  "email", "password", "name", "token", "returnTo", "consents", "role", "code", "recoveryCode", "trustDevice",
  "title", "body", "content", "featureId", "feature", "input", "message", "organizationId", "fileId", "sha256",
  "size", "byteSize", "mimeType", "contentType", "fileName", "version", "status", "reason", "retentionDays",
  "apps", "order", "items", "kind", "type", "expiresAt", "applicantName", "gardenName",
  "api_key", "expected_credential_id", "paid_key_confirmed",
];

export const OVERSIZED_JSON_BYTES = 160 * 1024;

export const fuzzText = fc.oneof(
  { weight: 4, arbitrary: fc.string({ maxLength: 24 }) },
  { weight: 2, arbitrary: fc.string({ unit: "binary", maxLength: 80 }) },
  { weight: 1, arbitrary: fc.integer({ min: 65, max: 5_000 }).map((length) => "あ".repeat(length)) },
  { weight: 1, arbitrary: fc.constantFrom("", " ", "\u0000", "../../etc/passwd", "' OR 1=1 --", "%00", "null", "__proto__", "constructor") },
);

const fuzzValue = fc.letrec((tie) => ({
  value: fc.oneof(
    { depthSize: "small", withCrossShrink: true },
    fuzzText,
    fc.oneof(fc.integer(), fc.double({ noNaN: true, noDefaultInfinity: true }), fc.constantFrom(0, -1, 2 ** 53, Number.MAX_VALUE)),
    fc.boolean(),
    fc.constant(null),
    fc.array(tie("value"), { maxLength: 4 }),
    fc.dictionary(fc.constantFrom(...BODY_KEYS), tie("value"), { maxKeys: 4 }),
  ),
})).value;

export const nestedJson = (depth) => "[".repeat(depth) + "]".repeat(depth);

export const jsonBody = fc.oneof(
  { weight: 4, arbitrary: fc.dictionary(fc.constantFrom(...BODY_KEYS), fuzzValue, { maxKeys: 6 }) },
  { weight: 1, arbitrary: fuzzValue },
  { weight: 1, arbitrary: fc.integer({ min: 1, max: 900 }).map((depth) => JSON.parse(nestedJson(depth))) },
).map((value) => ({ kind: "json", value }));

export const invalidJsonText = fc.string({ minLength: 1, maxLength: 40 }).filter((text) => decodeJson(new TextEncoder().encode(text)) === null);

export const invalidUtf8 = fc.uint8Array({ minLength: 0, maxLength: 16 }).map((bytes) => ({ kind: "bytes", bytes: [0xff, 0xc3, ...bytes] }));

export function bodyBytes(body) {
  if (body.kind === "none") return null;
  if (body.kind === "empty") return new Uint8Array();
  if (body.kind === "bytes") return new Uint8Array(body.bytes);
  return new TextEncoder().encode(body.kind === "json" ? JSON.stringify(body.value) : body.text);
}

export function decodeJson(bytes) {
  try {
    return { value: JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) };
  } catch {
    return null;
  }
}

function isUtf8(bytes) {
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

export function bodyShape(bytes) {
  if (bytes === null) return "body(missing)";
  if (bytes.byteLength === 0) return "body(string(empty))";
  if (!isUtf8(bytes)) return "body(invalid-utf8)";
  const decoded = decodeJson(bytes);
  if (decoded === null) return "body(invalid-json)";
  const shape = valueShape(decoded.value);
  return shape.startsWith("{") ? `body${shape}` : `body(${shape})`;
}
