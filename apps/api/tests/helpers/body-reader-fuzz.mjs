import fc from "fast-check";

import { readBoundedBody, readBoundedJson } from "../../dist/transport/request-body.js";
import { OVERSIZED_JSON_BYTES, bodyBytes, bodyShape, decodeJson, invalidJsonText, invalidUtf8, jsonBody, nestedJson } from "./api-fuzz-bodies.mjs";
import { checkProperty, fingerprint, redact } from "./fuzz-core.mjs";

const BODY_ERRORS = new Set(["AUTH_BODY_TOO_LARGE", "AUTH_BODY_INVALID", "AUTH_BODY_EMPTY"]);

export const productionReaders = { readBoundedBody, readBoundedJson };

const declaredLength = fc.oneof(
  fc.constant(null),
  fc.constant("actual"),
  fc.constantFrom("0", "-1", "abc", "", "99999999", "1e3", " 12 "),
  fc.integer({ min: 0, max: 512 }).map(String),
);

const readerCase = fc.record({
  reader: fc.constantFrom("readBoundedBody", "readBoundedJson"),
  payload: fc.oneof(
    fc.constant({ kind: "none" }),
    fc.constant({ kind: "empty" }),
    jsonBody,
    fc.constantFrom("{", "[1,]", "\"unterminated", "{\"a\":1}}").map((text) => ({ kind: "text", text })),
    invalidJsonText.map((text) => ({ kind: "text", text })),
    fc.uint8Array({ minLength: 1, maxLength: 64 }).map((bytes) => ({ kind: "bytes", bytes: [...bytes] })),
    invalidUtf8,
    fc.integer({ min: 1_000, max: 5_000 }).map((depth) => ({ kind: "text", text: nestedJson(depth) })),
  ),
  declared: declaredLength,
  maxBytes: fc.oneof(fc.integer({ min: 0, max: 256 }), fc.constant(OVERSIZED_JSON_BYTES)),
});

function headerValue(declared, bytes) {
  if (declared === "actual") return bytes === null ? null : String(bytes.byteLength);
  return declared;
}

function readerRequest(bytes, header) {
  const headers = new Headers();
  if (header !== null) headers.set("content-length", header);
  return new Request("http://minori.test/fuzz", { method: "POST", headers, ...(bytes === null ? {} : { body: bytes }) });
}

function sameJson(left, right) {
  const pending = [[left, right]];
  while (pending.length > 0) {
    const [a, b] = pending.pop();
    if (a === b) continue;
    if (typeof a !== "object" || typeof b !== "object" || a === null || b === null || Array.isArray(a) !== Array.isArray(b)) return false;
    const keys = Object.keys(a);
    if (keys.length !== Object.keys(b).length) return false;
    for (const key of keys) {
      if (!Object.hasOwn(b, key)) return false;
      pending.push([a[key], b[key]]);
    }
  }
  return true;
}

function violatedRule({ reader, maxBytes }, bytes, header, outcome) {
  const wellFormedHeader = header === null || /^\d+$/u.test(header);
  const declaredTooLarge = header !== null && wellFormedHeader && Number(header) > maxBytes;
  const actualTooLarge = bytes !== null && bytes.byteLength > maxBytes;
  const mustReject = declaredTooLarge || actualTooLarge;
  const decoded = bytes === null ? null : decodeJson(bytes);
  if ("error" in outcome) {
    const message = outcome.error;
    if (message === "AUTH_BODY_TOO_LARGE") return mustReject || !wellFormedHeader ? null : "上限以内の本文を AUTH_BODY_TOO_LARGE で断った";
    if (mustReject) return `上限を超えた本文に ${message} を返した`;
    if (reader === "readBoundedBody" && (bytes === null || bytes.byteLength === 0)) return `本文なしに ${message} を返した`;
    if (bytes === null) return message === "AUTH_BODY_INVALID" ? null : `本文なしに ${message} を返した`;
    if (bytes.byteLength === 0) return message === "AUTH_BODY_EMPTY" ? null : `空の本文に ${message} を返した`;
    if (message === "AUTH_BODY_EMPTY") return "空でない本文を AUTH_BODY_EMPTY で断った";
    return decoded === null ? null : "読める JSON を AUTH_BODY_INVALID で断った";
  }
  if (mustReject) return "上限を超えた本文を受け付けた";
  const empty = bytes === null || bytes.byteLength === 0;
  if (reader === "readBoundedJson") {
    if (empty) return "本文なしで値を返した";
    return decoded !== null && sameJson(outcome.value, decoded.value) ? null : "本文と違う値を返した";
  }
  if (empty) return sameJson(outcome.value, { kind: "absent" }) ? null : "本文なしで absent 以外を返した";
  return decoded !== null && sameJson(outcome.value, { kind: "json", value: decoded.value }) ? null : "本文と違う値を返した";
}

async function examineReader(readers, testCase) {
  const bytes = bodyBytes(testCase.payload);
  const header = headerValue(testCase.declared, bytes);
  let outcome;
  try {
    outcome = { value: await readers[testCase.reader](readerRequest(bytes, header), testCase.maxBytes) };
  } catch (error) {
    if (!(error instanceof Error) || !BODY_ERRORS.has(error.message)) {
      return { token: "uncaught", detail: `決めたエラー以外を投げた: ${error instanceof Error ? error.name : typeof error}` };
    }
    outcome = { error: error.message };
  }
  const violation = violatedRule(testCase, bytes, header, outcome);
  return violation === null ? null : { token: "invariant", detail: violation };
}

export async function runBodyReaderFuzz({ runs, seed, path, readers = productionReaders, known = new Map() }) {
  return checkProperty({
    arbitrary: readerCase,
    runs, seed, path, known,
    examine: async (testCase) => {
      const failure = await examineReader(readers, testCase);
      const observation = `${testCase.reader} ${failure?.token ?? "ok"}`;
      if (failure === null) return { failure, observation };
      const input = bodyShape(bodyBytes(testCase.payload));
      return { observation, failure: { ...failure, fingerprint: fingerprint({ prefix: "api", target: testCase.reader, token: failure.token, input }) } };
    },
    describe: (testCase) => redact(testCase, {}),
  });
}
