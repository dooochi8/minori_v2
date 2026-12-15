import { readFile } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";

import { CURRENT_CONSENT_VERSIONS, publishFeatures } from "@minori/contracts";
import fc from "fast-check";

import { createApp } from "../../dist/index.js";
import { readBoundedBody, readBoundedJson } from "../../dist/transport/request-body.js";
import { assertLocalTarget } from "./fuzz-target.mjs";
import { createMigratedLocalStorage } from "./local-d1-r2.mjs";

export { assertLocalTarget };

const FUZZ_ORIGIN = "http://minori.test";
const KNOWN_FAILURES_URL = new URL("../api-fuzz-known.json", import.meta.url);

const AUTH_SECRET = "fuzz-only-auth-secret-at-least-thirty-two-characters";
const FIXTURE_PASSWORD = "fuzz-only-fixture-password";
const FIXTURE_EMAIL = "fuzz-owner@example.test";
const FIXTURE_ORGANIZATION = "garden-fuzz";
const SESSION_COOKIE = "better-auth.session_token";
const SESSION_ENDING_ROUTES = new Set(["POST /api/auth/sign-out", "POST /api/auth/revoke-all"]);
const SYNTHETIC_R2_BINDINGS = {
  FILE_UPLOAD_ACCOUNT_ID: "a".repeat(32),
  FILE_UPLOAD_BUCKET_NAME: "synthetic-local-files",
  FILE_UPLOAD_ACCESS_KEY_ID: "b".repeat(32),
  FILE_UPLOAD_SECRET_ACCESS_KEY: "c".repeat(64),
  FILE_UPLOAD_FEATURES: "unlimited",
};
const SYNTHETIC_MAIL_ACCEPTANCE = {
  providerId: "synthetic-provider", modelId: "synthetic-model", userCreditUnit: "generation_credit",
  reservedUserCredits: 1, reservedProviderCostJpyMicros: 1,
  userCreditLimit: 1, providerCostJpyMicrosLimit: 100,
  validateInput: (input) => Object.keys(input).length === 1 && typeof input.message === "string" && input.message.length > 0,
};
const BODY_KEYS = [
  "email", "password", "name", "token", "returnTo", "consents", "role", "code", "recoveryCode", "trustDevice",
  "title", "body", "content", "featureId", "feature", "input", "message", "organizationId", "fileId", "sha256",
  "size", "byteSize", "mimeType", "contentType", "fileName", "version", "status", "reason", "retentionDays",
  "apps", "order", "items", "kind", "type", "expiresAt", "applicantName", "gardenName",
];
const QUERY_KEYS = ["limit", "cursor", "status", "feature", "from", "to", "before", "after", "organizationId", "userId", "token"];
const BODY_ERRORS = new Set(["AUTH_BODY_TOO_LARGE", "AUTH_BODY_INVALID", "AUTH_BODY_EMPTY"]);
const STACK_PATTERN = /\n\s+at\s|\bat\s+\S+\s+\([^)]*:\d+:\d+\)/u;
const SQL_PATTERN = /\bSQLITE_[A-Z_]+\b|\bD1_[A-Z_]+\b|\b(?:SELECT|INSERT|UPDATE|DELETE)\b[^"]{0,80}\b(?:FROM|INTO|SET|WHERE)\b/u;
const ERROR_CODE_PATTERN = /^[A-Z][A-Z0-9_]*$/u;
const ERROR_KEYS = new Set(["code", "message", "request_id"]);
const OVERSIZED_JSON_BYTES = 160 * 1024;
const REDACTED_INPUT_LIMIT = 2_000;

export function routeCatalog(app = createApp()) {
  const routes = new Map();
  for (const { method, path } of app.routes) {
    if (method === "ALL" || path.includes("*")) continue;
    routes.set(`${method} ${path}`, { method, path });
  }
  return [...routes.values()].sort((left, right) => `${left.path} ${left.method}`.localeCompare(`${right.path} ${right.method}`));
}

function stringShape(value) {
  if (value.length === 0) return "string(empty)";
  if (/\p{Cc}/u.test(value)) return "string(control)";
  return [...value].length <= 64 ? "string(short)" : "string(long)";
}

function numberShape(value) {
  if (!Number.isFinite(value)) return "number(nonfinite)";
  if (!Number.isInteger(value)) return "number(fraction)";
  if (value < 0) return "number(negative)";
  return value === 0 ? "number(zero)" : "number(positive)";
}

export function valueShape(value) {
  if (value === null) return "null";
  if (Array.isArray(value)) return value.length === 0 ? "array(empty)" : "array(n)";
  if (typeof value === "string") return stringShape(value);
  if (typeof value === "number") return numberShape(value);
  if (typeof value === "boolean") return "boolean";
  const entries = Object.keys(value).sort().map((key) => `${key}:${valueShape(value[key])}`);
  return `{${entries.join(",")}}`;
}

function bodyShape(body) {
  if (body.kind === "none") return "(missing)";
  if (body.kind === "empty") return "(string(empty))";
  if (body.kind !== "json") return "(invalid-json)";
  const shape = valueShape(body.value);
  return shape.startsWith("{") ? shape : `(${shape})`;
}

function routeTemplate(path) {
  return path.replace(/:([A-Za-z0-9_]+)/gu, "{$1}");
}

function failureKey(target, token) {
  return `api ${target};${token}`;
}

export function fingerprint(target, token, input) {
  return `${failureKey(target, token)};${input}`;
}

function httpTarget(request) {
  return `${request.route.method} ${routeTemplate(request.route.path)}`;
}

function httpInputShape(request) {
  const params = Object.keys(request.params).sort().map((key) => `${key}:${stringShape(request.params[key])}`);
  const body = `body${bodyShape(request.body)}`;
  return params.length === 0 ? body : `params{${params.join(",")}} ${body}`;
}

export async function loadKnownFailures(url = KNOWN_FAILURES_URL) {
  const entries = JSON.parse(await readFile(url, "utf8"));
  const known = new Map();
  for (const entry of entries) {
    if (typeof entry?.failure !== "string" || !/^api \S.*;[a-z0-9-]+$/u.test(entry.failure)) {
      throw new Error(`api-fuzz-known.json の failure は「api <対象>;<トークン>」にする: ${JSON.stringify(entry)}`);
    }
    if (typeof entry.issue !== "string" || !/^HIRANO-\d+$/u.test(entry.issue)) {
      throw new Error(`api-fuzz-known.json の ${entry.failure} に Linear のイシュー ID がない`);
    }
    if (known.has(entry.failure)) throw new Error(`api-fuzz-known.json に ${entry.failure} が重複している`);
    known.set(entry.failure, entry.issue);
  }
  return known;
}

const fuzzText = fc.oneof(
  { weight: 4, arbitrary: fc.string({ maxLength: 24 }) },
  { weight: 2, arbitrary: fc.string({ unit: "binary", maxLength: 80 }) },
  { weight: 1, arbitrary: fc.integer({ min: 65, max: 5_000 }).map((length) => "あ".repeat(length)) },
  { weight: 1, arbitrary: fc.constantFrom("", " ", "\u0000", "../../etc/passwd", "' OR 1=1 --", "%00", "null", "__proto__", "constructor") },
);

const segmentText = fuzzText.filter((text) => text !== "" && text !== "." && text !== "..");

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

const nestedJson = (depth) => "[".repeat(depth) + "]".repeat(depth);

const jsonBody = fc.oneof(
  { weight: 4, arbitrary: fc.dictionary(fc.constantFrom(...BODY_KEYS), fuzzValue, { maxKeys: 6 }) },
  { weight: 1, arbitrary: fuzzValue },
  { weight: 1, arbitrary: fc.integer({ min: 1, max: 900 }).map((depth) => JSON.parse(nestedJson(depth))) },
).map((value) => ({ kind: "json", value }));

const invalidJsonText = fc.string({ minLength: 1, maxLength: 40 }).filter((text) => {
  try {
    JSON.parse(text);
    return false;
  } catch {
    return true;
  }
});

const malformedBody = fc.oneof(
  fc.constant({ kind: "none" }),
  fc.constant({ kind: "empty" }),
  fc.constantFrom("{", "{\"email\":", "[1,]", "undefined", "NaN", "\"unterminated", "{\"a\":1}}").map((text) => ({ kind: "text", text })),
  invalidJsonText.map((text) => ({ kind: "text", text })),
  fc.uint8Array({ minLength: 0, maxLength: 16 }).map((bytes) => ({ kind: "bytes", bytes: [0xff, 0xc3, ...bytes] })),
  fc.integer({ min: 1_000, max: 100_000 }).map((depth) => ({ kind: "text", text: nestedJson(depth) })),
  fc.constant({ kind: "text", text: JSON.stringify({ message: "x".repeat(OVERSIZED_JSON_BYTES) }) }),
);

const headerChoices = fc.record({
  origin: fc.constantFrom("same", "missing", "foreign", "null"),
  cookie: fc.constantFrom("session", "session", "missing", "garbage"),
  contentType: fc.constantFrom("json", "json", "missing", "text", "multipart", "json-utf16"),
  idempotencyKey: fc.oneof(
    fc.constant(null),
    fc.constant("valid"),
    fc.string({ unit: fc.constantFrom(..."abcXYZ019._:-/ "), maxLength: 140 }),
  ),
  contentLength: fc.constantFrom(null, null, "0", "1", "99999999", "-1", "abc"),
});

function paramValue(name) {
  if (name === "organizationId") return fc.oneof({ weight: 3, arbitrary: fc.constant(FIXTURE_ORGANIZATION) }, { weight: 1, arbitrary: segmentText });
  if (name === "version") return fc.oneof(fc.integer({ min: -2, max: 3 }).map(String), segmentText);
  return segmentText;
}

function requestArbitrary(routes) {
  return fc.constantFrom(...routes).chain((route) => {
    const names = [...route.path.matchAll(/:([A-Za-z0-9_]+)/gu)].map((match) => match[1]);
    return fc.record({
      route: fc.constant(route),
      params: fc.record(Object.fromEntries(names.map((name) => [name, paramValue(name)]))),
      query: fc.option(fc.dictionary(fc.constantFrom(...QUERY_KEYS), fuzzText, { maxKeys: 3 }), { nil: null }),
      headers: headerChoices,
      body: ["GET", "HEAD"].includes(route.method)
        ? fc.constant({ kind: "none" })
        : fc.oneof({ weight: 3, arbitrary: jsonBody }, { weight: 2, arbitrary: malformedBody }),
    });
  });
}

function requestPath(request) {
  let path = request.route.path;
  for (const [name, value] of Object.entries(request.params)) path = path.replace(`:${name}`, encodeURIComponent(value.toWellFormed()));
  if (request.query === null) return path;
  return `${path}?${new URLSearchParams(Object.entries(request.query).map(([key, value]) => [key, value.toWellFormed()]))}`;
}

function bodyPayload(body) {
  if (body.kind === "none") return undefined;
  if (body.kind === "empty") return new Uint8Array();
  if (body.kind === "json") return JSON.stringify(body.value);
  if (body.kind === "bytes") return new Uint8Array(body.bytes);
  return body.text;
}

function requestHeaders(request, fixture) {
  const headers = new Headers();
  const choice = request.headers;
  if (choice.origin === "same") headers.set("origin", fixture.origin);
  if (choice.origin === "foreign") headers.set("origin", "http://foreign.example");
  if (choice.origin === "null") headers.set("origin", "null");
  const endsSession = SESSION_ENDING_ROUTES.has(`${request.route.method} ${request.route.path}`);
  if (choice.cookie === "session" && fixture.cookie !== null && !endsSession) headers.set("cookie", fixture.cookie);
  if (choice.cookie === "garbage") headers.set("cookie", `${SESSION_COOKIE}=not-a-session.signature`);
  if (request.body.kind !== "none") {
    if (choice.contentType === "json") headers.set("content-type", "application/json");
    if (choice.contentType === "text") headers.set("content-type", "text/plain");
    if (choice.contentType === "multipart") headers.set("content-type", "multipart/form-data; boundary=fuzz");
    if (choice.contentType === "json-utf16") headers.set("content-type", "application/json; charset=utf-16");
  }
  if (choice.idempotencyKey === "valid") headers.set("idempotency-key", `fuzz-${crypto.randomUUID()}`);
  else if (choice.idempotencyKey !== null) headers.set("idempotency-key", choice.idempotencyKey);
  if (choice.contentLength !== null) headers.set("content-length", choice.contentLength);
  return headers;
}

function isContractError(value) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  if (Object.keys(value).some((key) => !ERROR_KEYS.has(key))) return false;
  return typeof value.code === "string" && ERROR_CODE_PATTERN.test(value.code) && typeof value.message === "string" &&
    (value.request_id === undefined || typeof value.request_id === "string");
}

function classifyResponse({ method, status, headers, bodyText, secrets }) {
  if (status >= 500) return { token: "5xx", detail: `status ${status}` };
  const visible = `${headers}\n${bodyText}`;
  const leaked = Object.entries(secrets).find(([, value]) => visible.includes(value));
  if (leaked !== undefined) return { token: "secret-leak", detail: `応答に ${leaked[0]} が含まれる` };
  if (status < 400) return null;
  if (STACK_PATTERN.test(bodyText)) return { token: "secret-leak", detail: "エラー応答にスタックトレースが含まれる" };
  if (SQL_PATTERN.test(bodyText)) return { token: "secret-leak", detail: "エラー応答に SQL が含まれる" };
  if (method === "HEAD") return null;
  let parsed;
  try {
    parsed = JSON.parse(bodyText);
  } catch {
    return { token: "error-shape", detail: `status ${status} の本文が JSON でない` };
  }
  return isContractError(parsed) ? null : { token: "error-shape", detail: `status ${status} の本文が Error の契約と違う` };
}

function settleWaitUntil() {
  const pending = [];
  return {
    executionContext: { waitUntil: (promise) => pending.push(promise), passThroughOnException: () => undefined, props: {} },
    async drain() {
      const rejected = (await Promise.allSettled(pending.splice(0))).find((result) => result.status === "rejected");
      return rejected === undefined ? null : rejected.reason;
    },
  };
}

async function signInFixtureOwner(send, deliveries, database) {
  const post = (path, body) => send(new Request(`${FUZZ_ORIGIN}${path}`, {
    method: "POST",
    headers: { origin: FUZZ_ORIGIN, "content-type": "application/json" },
    body: JSON.stringify(body),
  }));
  const registered = await post("/api/auth/sign-up/email", { name: "ファザー", email: FIXTURE_EMAIL, password: FIXTURE_PASSWORD, consents: CURRENT_CONSENT_VERSIONS });
  if (registered.response.status !== 202) throw new Error(`fixture の登録に失敗した: ${registered.response.status}`);
  const token = new URL(deliveries.at(-1).verificationUrl).searchParams.get("token");
  const verified = await post("/api/auth/verify-email", { token, returnTo: "/login" });
  if (verified.response.status !== 200) throw new Error(`fixture のメール確認に失敗した: ${verified.response.status}`);
  const signedIn = await post("/api/auth/sign-in/email", { email: FIXTURE_EMAIL, password: FIXTURE_PASSWORD });
  const cookie = signedIn.response.headers.get("set-cookie")?.split(";")[0];
  if (signedIn.response.status !== 200 || cookie === undefined) throw new Error(`fixture のログインに失敗した: ${signedIn.response.status}`);
  const user = await database.prepare("SELECT id FROM user WHERE email = ?").bind(FIXTURE_EMAIL).first();
  const now = Date.now();
  const memberId = `member-${user.id}`;
  await database.batch([
    database.prepare("INSERT INTO organization (id, name, slug, created_at) VALUES (?, ?, ?, ?)").bind(FIXTURE_ORGANIZATION, "ファザー園", FIXTURE_ORGANIZATION, now),
    database.prepare("INSERT INTO organization_states (organization_id, status, version, created_at_ms, updated_at_ms) VALUES (?, 'active', 1, ?, ?)").bind(FIXTURE_ORGANIZATION, now, now),
    database.prepare("INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES (?, ?, ?, 'owner', ?)").bind(memberId, FIXTURE_ORGANIZATION, user.id, now),
    database.prepare("INSERT INTO membership_states (member_id, organization_id, user_id, status, version, created_at_ms, updated_at_ms) VALUES (?, ?, ?, 'active', 1, ?, ?)").bind(memberId, FIXTURE_ORGANIZATION, user.id, now, now),
  ]);
  return { cookie, sessionToken: decodeURIComponent(cookie.slice(cookie.indexOf("=") + 1)).split(".")[0] };
}

async function createInProcessFixture(t, wrapApp) {
  const { database, bucket } = await createMigratedLocalStorage(t, "api-fuzz");
  const deliveries = [];
  const app = wrapApp(createApp(
    { sendVerificationEmail: async (delivery) => deliveries.push(delivery) },
    {
      featureManifest: publishFeatures(["mail"]),
      aiAcceptance: { features: { mail: SYNTHETIC_MAIL_ACCEPTANCE } },
      invitations: { deliverInvitation: async () => undefined },
    },
  ));
  const bindings = {
    APP_ENV: "development",
    AUTH_EMAIL_DELIVERY: "unavailable",
    AUTH_SECRET,
    AUTH_TRUSTED_ORIGIN: "http://localhost:5173",
    DB: database,
    FILES: bucket,
    ...SYNTHETIC_R2_BINDINGS,
  };
  const background = settleWaitUntil();
  const send = async (request) => {
    const response = await app.request(request, undefined, bindings, background.executionContext);
    return { response, uncaught: await background.drain() };
  };
  const { cookie, sessionToken } = await signInFixtureOwner(send, deliveries, database);
  return {
    origin: FUZZ_ORIGIN,
    cookie,
    send,
    secrets: { AUTH_SECRET, password: FIXTURE_PASSWORD, sessionToken, FILE_UPLOAD_SECRET_ACCESS_KEY: SYNTHETIC_R2_BINDINGS.FILE_UPLOAD_SECRET_ACCESS_KEY },
  };
}

function createLoopbackFixture(target) {
  const url = assertLocalTarget(target);
  return {
    origin: url.origin,
    cookie: null,
    secrets: {},
    send: async (request) => ({ response: await fetch(request, { redirect: "manual" }), uncaught: null }),
  };
}

function errorName(error) {
  return error instanceof Error ? error.name : typeof error;
}

async function probe(fixture, request) {
  const init = { method: request.route.method, headers: requestHeaders(request, fixture) };
  const payload = bodyPayload(request.body);
  if (payload !== undefined) init.body = payload;
  let outcome;
  try {
    outcome = await fixture.send(new Request(`${fixture.origin}${requestPath(request)}`, init));
  } catch (error) {
    return { status: null, failure: { token: "uncaught", detail: errorName(error) } };
  }
  const bodyText = await outcome.response.text();
  const status = outcome.response.status;
  if (outcome.uncaught !== null) return { status, failure: { token: "uncaught", detail: errorName(outcome.uncaught) } };
  const headers = [...outcome.response.headers].filter(([name]) => name !== "set-cookie").map(([name, value]) => `${name}: ${value}`).join("\n");
  return { status, failure: classifyResponse({ method: request.route.method, status, headers, bodyText, secrets: fixture.secrets }) };
}

function redact(value, secrets) {
  let text = JSON.stringify(value);
  for (const secret of Object.values(secrets)) text = text.replaceAll(secret, "[REDACTED]");
  return text.length > REDACTED_INPUT_LIMIT ? `${text.slice(0, REDACTED_INPUT_LIMIT)}…(${text.length} 文字)` : text;
}

async function checkProperty({ arbitrary, examine, runs, seed, path, known, describe }) {
  const observed = [];
  const knownHits = new Map();
  let lastFailure = null;
  const property = fc.asyncProperty(arbitrary, async (input) => {
    const result = await examine(input);
    observed.push(result.observation);
    if (result.failure === null) return true;
    const key = failureKey(result.target, result.failure.token);
    if (known.has(key)) {
      knownHits.set(key, known.get(key));
      return true;
    }
    lastFailure = { input, ...result };
    return false;
  });
  const details = await fc.check(property, { numRuns: runs, seed, ...(path === undefined ? {} : { path }) });
  const summary = { seed: details.seed, runs, observed, known: [...knownHits].map(([failure, issue]) => ({ failure, issue })) };
  if (!details.failed) return { ok: true, ...summary };
  if (lastFailure === null) throw details.errorInstance;
  return {
    ok: false,
    ...summary,
    path: details.counterexamplePath,
    token: lastFailure.failure.token,
    detail: lastFailure.failure.detail,
    fingerprint: fingerprint(lastFailure.target, lastFailure.failure.token, lastFailure.inputShape),
    input: describe(lastFailure.input),
  };
}

export async function createFuzzFixture({ t, target = null, wrapApp = (app) => app }) {
  return target === null ? createInProcessFixture(t, wrapApp) : createLoopbackFixture(target);
}

export async function runApiFuzz({ fixture, runs, seed, path, routes = routeCatalog(), known = new Map() }) {
  return checkProperty({
    arbitrary: requestArbitrary(routes),
    runs, seed, path, known,
    examine: async (request) => {
      const result = await probe(fixture, request);
      return { ...result, target: httpTarget(request), inputShape: httpInputShape(request), observation: `${httpTarget(request)} ${result.status}` };
    },
    describe: (request) => redact({ method: request.route.method, path: requestPath(request), headers: request.headers, body: request.body }, fixture.secrets),
  });
}

const declaredLength = fc.oneof(
  fc.constant({ kind: "none" }),
  fc.constant({ kind: "actual" }),
  fc.constantFrom("0", "-1", "abc", "", "99999999", "1e3", " 12 ").map((value) => ({ kind: "fixed", value })),
  fc.integer({ min: 0, max: 512 }).map((value) => ({ kind: "fixed", value: String(value) })),
);

const readerPayload = fc.oneof(
  fc.constant({ kind: "none" }),
  fc.constant({ kind: "empty" }),
  jsonBody,
  fc.constantFrom("{", "[1,]", "\"unterminated", "{\"a\":1}}").map((text) => ({ kind: "text", text })),
  invalidJsonText.map((text) => ({ kind: "text", text })),
  fc.uint8Array({ minLength: 1, maxLength: 64 }).map((bytes) => ({ kind: "bytes", bytes: [...bytes] })),
  fc.uint8Array({ minLength: 0, maxLength: 16 }).map((bytes) => ({ kind: "bytes", bytes: [0xff, 0xc3, ...bytes] })),
  fc.integer({ min: 1_000, max: 5_000 }).map((depth) => ({ kind: "text", text: nestedJson(depth) })),
);

const readerCase = fc.record({
  reader: fc.constantFrom("readBoundedBody", "readBoundedJson"),
  payload: readerPayload,
  declared: declaredLength,
  maxBytes: fc.oneof(fc.integer({ min: 0, max: 256 }), fc.constant(OVERSIZED_JSON_BYTES)),
});

function payloadBytes(payload) {
  const value = bodyPayload(payload);
  if (value === undefined) return null;
  return typeof value === "string" ? new TextEncoder().encode(value) : value;
}

function decodeJson(bytes) {
  let text;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return { ok: false };
  }
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false };
  }
}

function expectedReaderOutcome({ reader, payload, declared, maxBytes }) {
  const bytes = payloadBytes(payload);
  const header = declared.kind === "fixed" ? declared.value : declared.kind === "actual" && bytes !== null ? String(bytes.byteLength) : null;
  const length = Number(header);
  if (Number.isFinite(length) && length > maxBytes) return { error: "AUTH_BODY_TOO_LARGE" };
  if (bytes === null) return reader === "readBoundedJson" ? { error: "AUTH_BODY_INVALID" } : { kind: "absent" };
  if (bytes.byteLength > maxBytes) return { error: "AUTH_BODY_TOO_LARGE" };
  if (bytes.byteLength === 0) return reader === "readBoundedJson" ? { error: "AUTH_BODY_EMPTY" } : { kind: "absent" };
  const decoded = decodeJson(bytes);
  if (!decoded.ok) return { error: "AUTH_BODY_INVALID" };
  return reader === "readBoundedJson" ? { value: decoded.value } : { kind: "json", value: decoded.value };
}

function readerRequest({ payload, declared }) {
  const bytes = payloadBytes(payload);
  const headers = new Headers();
  if (declared.kind === "fixed") headers.set("content-length", declared.value);
  if (declared.kind === "actual" && bytes !== null) headers.set("content-length", String(bytes.byteLength));
  return new Request(`${FUZZ_ORIGIN}/fuzz`, { method: "POST", headers, ...(bytes === null ? {} : { body: bytes }) });
}

function sameOutcome(actual, expected) {
  if ("error" in expected) return false;
  return isDeepStrictEqual(actual, "kind" in expected ? expected : expected.value);
}

export const productionReaders = { readBoundedBody, readBoundedJson };

export async function runBodyReaderFuzz({ runs, seed, path, readers = productionReaders, known = new Map() }) {
  return checkProperty({
    arbitrary: readerCase,
    runs, seed, path, known,
    examine: async (testCase) => {
      const expected = expectedReaderOutcome(testCase);
      const target = testCase.reader;
      const inputShape = `body${bodyShape(testCase.payload)}`;
      let failure = null;
      try {
        const actual = await readers[testCase.reader](readerRequest(testCase), testCase.maxBytes);
        if (!sameOutcome(actual, expected)) failure = { token: "invariant", detail: `${"error" in expected ? expected.error : "値"} を期待したが値を返した` };
      } catch (error) {
        if (!(error instanceof Error) || !BODY_ERRORS.has(error.message)) failure = { token: "uncaught", detail: `決めたエラー以外を投げた: ${errorName(error)}` };
        else if (error.message !== expected.error) failure = { token: "invariant", detail: `${expected.error ?? "値"} を期待したが ${error.message} を投げた` };
      }
      return { failure, target, inputShape, observation: `${target} ${failure?.token ?? "ok"}` };
    },
    describe: (testCase) => redact({ reader: testCase.reader, declared: testCase.declared, maxBytes: testCase.maxBytes, payload: testCase.payload }, {}),
  });
}
