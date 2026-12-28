import { AI_KEY_PROVIDERS, CURRENT_CONSENT_VERSIONS, publishFeatures } from "@minori/contracts";
import fc from "fast-check";

import { createApp } from "../../dist/index.js";
import { providerReplies, randomEncryptionKey } from "./ai-keys-fixture.mjs";
import { OVERSIZED_JSON_BYTES, bodyBytes, bodyShape, fuzzText, invalidJsonText, invalidUtf8, jsonBody, nestedJson } from "./api-fuzz-bodies.mjs";
import { checkProperty, fingerprint, loadKnownFailures, redact, valueShape } from "./fuzz-core.mjs";
import { TargetUnreachableError, assertLocalTarget } from "./fuzz-target.mjs";
import { createMigratedLocalStorage } from "./local-d1-r2.mjs";
import { nextSourceAddress } from "./source-address.mjs";

const FUZZ_ORIGIN = "http://minori.test";
const KNOWN_FAILURES_URL = new URL("../api-fuzz-known.json", import.meta.url);
const AUTH_SECRET = "fuzz-only-auth-secret-at-least-thirty-two-characters";
const FIXTURE_PASSWORD = "fuzz-only-fixture-password";
const CURRENT_AI_KEY = "fuzz-current-credential";
const PROVIDER_PAID_CONFIRMATION = "fuzz-provider-paid-confirmation";
const FIXTURE_AI_KEY = "fuzz-only-synthetic-provider-key";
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
const QUERY_KEYS = ["limit", "cursor", "status", "feature", "from", "to", "before", "after", "organizationId", "userId", "token"];
const STACK_PATTERN = /\n\s+at\s|\bat\s+\S+\s+\([^)]*:\d+:\d+\)/u;
const SQL_PATTERN = /\bSQLITE_[A-Z_]+\b|\bD1_[A-Z_]+\b|\b(?:SELECT|INSERT|UPDATE|DELETE)\b[^"]{0,80}\b(?:FROM|INTO|SET|WHERE)\b/u;
const ERROR_CODE_PATTERN = /^[A-Z][A-Z0-9_]*$/u;
const ERROR_KEYS = new Set(["code", "message", "request_id"]);
const ORIGIN_HEADERS = { same: (fixture) => fixture.origin, missing: () => null, foreign: () => "http://foreign.example", null: () => "null" };
const CONTENT_TYPES = { json: "application/json", missing: null, text: "text/plain", multipart: "multipart/form-data; boundary=fuzz", "json-utf16": "application/json; charset=utf-16" };

export function loadApiKnownFailures() {
  return loadKnownFailures(KNOWN_FAILURES_URL);
}

export function routeCatalog(app = createApp()) {
  const routes = new Map();
  for (const { method, path } of app.routes) {
    if (method === "ALL" || path.includes("*")) continue;
    routes.set(`${method} ${path}`, { method, path });
  }
  return [...routes.values()].sort((left, right) => `${left.path} ${left.method}`.localeCompare(`${right.path} ${right.method}`));
}

const segmentText = fuzzText.filter((text) => text !== "" && text !== "." && text !== "..");

const malformedBody = fc.oneof(
  fc.constant({ kind: "none" }),
  fc.constant({ kind: "empty" }),
  fc.constantFrom("{", "{\"email\":", "[1,]", "undefined", "NaN", "\"unterminated", "{\"a\":1}}").map((text) => ({ kind: "text", text })),
  invalidJsonText.map((text) => ({ kind: "text", text })),
  invalidUtf8,
  fc.integer({ min: 1_000, max: 100_000 }).map((depth) => ({ kind: "text", text: nestedJson(depth) })),
  fc.constant({ kind: "text", text: JSON.stringify({ message: "x".repeat(OVERSIZED_JSON_BYTES) }) }),
);

const headerChoices = fc.record({
  origin: fc.constantFrom(...Object.keys(ORIGIN_HEADERS)),
  cookie: fc.oneof({ weight: 2, arbitrary: fc.constant("session") }, { weight: 1, arbitrary: fc.constantFrom("missing", "garbage") }),
  contentType: fc.oneof({ weight: 1, arbitrary: fc.constant("json") }, { weight: 1, arbitrary: fc.constantFrom(...Object.keys(CONTENT_TYPES)) }),
  idempotencyKey: fc.oneof(
    fc.constant(null),
    fc.constant("valid"),
    fc.string({ unit: fc.constantFrom(..."abcXYZ019._:-/ "), maxLength: 140 }),
  ),
  contentLength: fc.oneof({ weight: 2, arbitrary: fc.constant(null) }, { weight: 1, arbitrary: fc.constantFrom("0", "1", "99999999", "-1", "abc") }),
});

function paramValue(name) {
  if (name === "organizationId") return fc.oneof({ weight: 8, arbitrary: fc.constant(FIXTURE_ORGANIZATION) }, { weight: 1, arbitrary: segmentText });
  if (name === "provider") return fc.oneof({ weight: 8, arbitrary: fc.constantFrom(...AI_KEY_PROVIDERS) }, { weight: 1, arbitrary: segmentText });
  if (name === "version") return fc.oneof(fc.integer({ min: -2, max: 3 }).map(String), segmentText);
  return segmentText;
}

const fixturePassword = fc.oneof({ weight: 9, arbitrary: fc.constant(FIXTURE_PASSWORD) }, { weight: 1, arbitrary: fuzzText });
const currentAiKey = fc.oneof({ weight: 4, arbitrary: fc.constant(CURRENT_AI_KEY) }, { weight: 1, arbitrary: fc.oneof(fc.constant(null), fuzzText) });
const wellFormedHeaders = fc.constant({ origin: "same", cookie: "session", contentType: "json", idempotencyKey: null, contentLength: null });
const AI_KEY_CLOCK_STEP_MS = 60_000;
const AI_KEY_CLOCK_WINDOW_MS = 3_600_000;
const costLineJpy = fc.oneof({ weight: 6, arbitrary: fc.integer({ min: 1, max: 10_000 }) }, { weight: 1, arbitrary: fc.oneof(fc.integer(), fc.double(), fuzzText, fc.constant(null)) });
const WELL_FORMED_BODIES = new Map([
  ["PUT /api/v1/organizations/:organizationId/cost-lines", fc.record({
    warning_jpy: costLineJpy,
    stop_jpy: costLineJpy,
    expected_version: fc.oneof({ weight: 4, arbitrary: fc.integer({ min: 0, max: 4 }) }, { weight: 1, arbitrary: fc.oneof(fc.integer(), fuzzText) }),
  })],
  ["PUT /api/v1/organizations/:organizationId/ai-keys/:provider", fc.record({
    password: fixturePassword,
    api_key: fc.oneof({ weight: 2, arbitrary: fc.constant(FIXTURE_AI_KEY) }, { weight: 1, arbitrary: fuzzText }),
    expected_credential_id: currentAiKey,
    paid_key_confirmed: fc.oneof({ weight: 6, arbitrary: fc.constant(PROVIDER_PAID_CONFIRMATION) }, { weight: 1, arbitrary: fc.constantFrom(true, false, undefined) }),
  })],
  ["POST /api/v1/organizations/:organizationId/ai-keys/:provider/recheck", fc.record({ expected_credential_id: currentAiKey })],
  ["POST /api/v1/organizations/:organizationId/ai-keys/:provider/deletion", fc.record({ password: fixturePassword, expected_credential_id: currentAiKey })],
]);

const anyQuery = fc.option(fc.dictionary(fc.constantFrom(...QUERY_KEYS), fuzzText, { maxKeys: 3 }), { nil: null });

function routeRequest(route) {
  if (["GET", "HEAD"].includes(route.method)) return { query: anyQuery, headers: headerChoices, body: fc.constant({ kind: "none" }) };
  const bodies = [{ weight: 3, arbitrary: jsonBody }, { weight: 2, arbitrary: malformedBody }];
  const wellFormedBody = WELL_FORMED_BODIES.get(`${route.method} ${route.path}`);
  if (wellFormedBody === undefined) return { query: anyQuery, headers: headerChoices, body: fc.oneof(...bodies) };
  return {
    query: fc.oneof({ weight: 6, arbitrary: fc.constant(null) }, { weight: 1, arbitrary: anyQuery }),
    headers: fc.oneof({ weight: 3, arbitrary: wellFormedHeaders }, { weight: 1, arbitrary: headerChoices }),
    body: fc.oneof({ weight: 10, arbitrary: wellFormedBody.map((value) => ({ kind: "json", value })) }, ...bodies),
  };
}

async function sentBody({ body, params }, fixture) {
  if (body.kind !== "json" || typeof body.value !== "object" || body.value === null || Array.isArray(body.value)) return body;
  const value = { ...body.value };
  if (value.expected_credential_id === CURRENT_AI_KEY) value.expected_credential_id = await fixture.currentAiKeyId(params.provider);
  if (value.paid_key_confirmed === PROVIDER_PAID_CONFIRMATION) {
    if (params.provider === "google") value.paid_key_confirmed = true;
    else delete value.paid_key_confirmed;
  }
  return { ...body, value };
}

function requestArbitrary(routes) {
  return fc.constantFrom(...routes).chain((route) => {
    const names = [...route.path.matchAll(/:([A-Za-z0-9_]+)/gu)].map((match) => match[1]);
    return fc.record({
      route: fc.constant(route),
      params: fc.record(Object.fromEntries(names.map((name) => [name, paramValue(name)]))),
      ...routeRequest(route),
    });
  });
}

function requestPath(request) {
  let path = request.route.path;
  for (const [name, value] of Object.entries(request.params)) path = path.replace(`:${name}`, encodeURIComponent(value.toWellFormed()));
  if (request.query === null) return path;
  return `${path}?${new URLSearchParams(Object.entries(request.query).map(([key, value]) => [key, value.toWellFormed()]))}`;
}

function requestHeaders(request, fixture) {
  const headers = new Headers({ "cf-connecting-ip": nextSourceAddress() });
  const choice = request.headers;
  const origin = ORIGIN_HEADERS[choice.origin](fixture);
  if (origin !== null) headers.set("origin", origin);
  const endsSession = SESSION_ENDING_ROUTES.has(`${request.route.method} ${request.route.path}`);
  if (choice.cookie === "session" && fixture.cookie !== null && !endsSession) headers.set("cookie", fixture.cookie);
  if (choice.cookie === "garbage") headers.set("cookie", `${SESSION_COOKIE}=not-a-session.signature`);
  const contentType = CONTENT_TYPES[choice.contentType];
  if (request.body.kind !== "none" && contentType !== null) headers.set("content-type", contentType);
  if (choice.idempotencyKey === "valid") headers.set("idempotency-key", `fuzz-${crypto.randomUUID()}`);
  else if (choice.idempotencyKey !== null) headers.set("idempotency-key", choice.idempotencyKey);
  if (choice.contentLength !== null && fixture.inProcess) headers.set("content-length", choice.contentLength);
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
  const leaked = Object.entries(secrets).find(([, value]) => `${headers}\n${bodyText}`.includes(value));
  if (leaked !== undefined) return { token: "secret-leak", detail: `応答に ${leaked[0]} が含まれる` };
  if (STACK_PATTERN.test(bodyText)) return { token: "secret-leak", detail: "応答にスタックトレースが含まれる" };
  if (status < 400) return null;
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

function backgroundTasks() {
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
    headers: { origin: FUZZ_ORIGIN, "content-type": "application/json", "cf-connecting-ip": nextSourceAddress() },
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

async function fetchSyntheticProvider(url, init) {
  const headers = new Headers(init.headers);
  const known = (headers.get("x-api-key") ?? headers.get("x-goog-api-key")) === FIXTURE_AI_KEY;
  if (new URL(url).hostname === "api.anthropic.com") return known ? providerReplies.anthropicConfirmed() : providerReplies.anthropicRejected();
  return known ? providerReplies.googleConfirmed() : providerReplies.googleRejected();
}

function steppingClock() {
  let nowEpochMs = Math.ceil(Date.now() / AI_KEY_CLOCK_WINDOW_MS) * AI_KEY_CLOCK_WINDOW_MS;
  return () => (nowEpochMs += AI_KEY_CLOCK_STEP_MS);
}

async function createInProcessFixture(cleanup, wrapApp) {
  const { database, bucket } = await createMigratedLocalStorage({ after: cleanup }, "api-fuzz");
  const deliveries = [];
  const app = wrapApp(createApp(
    { sendVerificationEmail: async (delivery) => deliveries.push(delivery) },
    {
      featureManifest: publishFeatures(["mail"]),
      aiAcceptance: { features: { mail: SYNTHETIC_MAIL_ACCEPTANCE } },
      invitations: { deliverInvitation: async () => undefined },
      aiKeys: { fetchProvider: fetchSyntheticProvider, now: steppingClock() },
    },
  ));
  const encryptionKey = randomEncryptionKey();
  const bindings = {
    APP_ENV: "development",
    AUTH_EMAIL_DELIVERY: "unavailable",
    AUTH_SECRET,
    AUTH_TRUSTED_ORIGIN: "http://localhost:5173",
    DB: database,
    FILES: bucket,
    AI_KEY_ENCRYPTION_KEY_V1: encryptionKey,
    ...SYNTHETIC_R2_BINDINGS,
  };
  const background = backgroundTasks();
  const send = async (request) => {
    const response = await app.request(request, undefined, bindings, background.executionContext);
    return { response, uncaught: await background.drain() };
  };
  const { cookie, sessionToken } = await signInFixtureOwner(send, deliveries, database);
  return {
    inProcess: true,
    origin: FUZZ_ORIGIN,
    cookie,
    send,
    async currentAiKeyId(provider) {
      const row = await database.prepare("SELECT id FROM organization_ai_credentials WHERE organization_id = ? AND provider = ?").bind(FIXTURE_ORGANIZATION, provider).first();
      return row?.id ?? null;
    },
    secrets: { AUTH_SECRET, password: FIXTURE_PASSWORD, sessionToken, apiKey: FIXTURE_AI_KEY, encryptionKey, FILE_UPLOAD_SECRET_ACCESS_KEY: SYNTHETIC_R2_BINDINGS.FILE_UPLOAD_SECRET_ACCESS_KEY },
  };
}

async function createLoopbackFixture(target) {
  const url = assertLocalTarget(target);
  const send = async (request) => {
    try {
      return { response: await fetch(request, { redirect: "manual" }), uncaught: null };
    } catch (error) {
      throw new TargetUnreachableError(url.origin, error);
    }
  };
  await send(new Request(new URL("/api/health", url)));
  return { inProcess: false, origin: url.origin, cookie: null, secrets: {}, send, currentAiKeyId: async () => null };
}

export async function createFuzzFixture({ cleanup, target = null, wrapApp = (app) => app }) {
  return target === null ? createInProcessFixture(cleanup, wrapApp) : createLoopbackFixture(target);
}

function errorName(error) {
  return error instanceof Error ? error.name : typeof error;
}

async function probe(fixture, request) {
  const init = { method: request.route.method, headers: requestHeaders(request, fixture) };
  const payload = bodyBytes(await sentBody(request, fixture));
  if (payload !== null) init.body = payload;
  let outcome;
  try {
    outcome = await fixture.send(new Request(`${fixture.origin}${requestPath(request)}`, init));
  } catch (error) {
    if (!fixture.inProcess) throw error;
    return { status: null, failure: { token: "uncaught", detail: errorName(error) } };
  }
  const status = outcome.response.status;
  const bodyText = await outcome.response.text();
  if (outcome.uncaught !== null) return { status, failure: { token: "uncaught", detail: errorName(outcome.uncaught) } };
  const headers = [...outcome.response.headers].filter(([name]) => name !== "set-cookie").map(([name, value]) => `${name}: ${value}`).join("\n");
  return { status, failure: classifyResponse({ method: request.route.method, status, headers, bodyText, secrets: fixture.secrets }) };
}

function httpTarget(request) {
  return `${request.route.method} ${request.route.path.replace(/:([A-Za-z0-9_]+)/gu, "{$1}")}`;
}

function httpInputShape(request) {
  const body = bodyShape(bodyBytes(request.body));
  const params = Object.keys(request.params).sort().map((key) => `${key}:${valueShape(request.params[key])}`);
  return params.length === 0 ? body : `params{${params.join(",")}} ${body}`;
}

export async function runApiFuzz({ fixture, runs, seed, path, routes = routeCatalog(), known = new Map() }) {
  return checkProperty({
    arbitrary: requestArbitrary(routes),
    runs, seed, path, known,
    examine: async (request) => {
      const { status, failure } = await probe(fixture, request);
      const target = httpTarget(request);
      const observation = `${target} ${status}`;
      if (failure === null) return { failure, observation };
      return { observation, failure: { ...failure, status, fingerprint: fingerprint({ prefix: "api", target, token: failure.token, input: httpInputShape(request) }) } };
    },
    describe: (request) => redact({
      method: request.route.method,
      path: requestPath(request),
      headers: fixture.inProcess ? request.headers : { ...request.headers, contentLength: null },
      body: request.body,
    }, fixture.secrets),
  });
}
