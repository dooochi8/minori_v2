import assert from "node:assert/strict";
import { CURRENT_CONSENT_VERSIONS as consents } from "@minori/contracts";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { Miniflare } from "miniflare";

import worker, { createApp, createResendVerificationEmailSender } from "../dist/index.js";
import {
  RESEND_EMAILS_ENDPOINT,
  VERIFICATION_EMAIL_SUBJECT,
  parseResendConfig,
} from "../dist/resend-email.js";

const origin = "http://minori.test";
const secret = "test-only-auth-secret-with-at-least-32-characters";
const password = "safe-test-password-624";
const apiKey = "re_test_only_key_624";
const from = "minori <onboarding@resend.dev>";

const authMigrationNames = [
  "0003_better-auth-organization.sql",
  "0004_email-verification-challenges.sql",
  "0005_quick_wallflower.sql",
  "0008_auth-email-rate-limits.sql",
  "0022_consent-records.sql",
  "0025_two-factor.sql",
];

async function createDatabase() {
  const miniflare = new Miniflare({
    workers: [
      {
        config: {
          name: "resend-email-test",
          type: "worker",
          compatibilityDate: "2026-09-21",
          compatibilityFlags: ["nodejs_compat"],
          manifest: {
            mainModule: "index.js",
            modulesRoot: process.cwd(),
            modules: {
              "index.js": {
                type: "esm",
                contents:
                  "export default { fetch() { return new Response('ok') } }",
              },
            },
          },
          env: { DB: { type: "d1", name: "resend-email-test" } },
        },
      },
    ],
  });
  const database = await miniflare.getD1Database("DB");
  for (const name of authMigrationNames) {
    const migration = await readFile(
      new URL(`../../../packages/db/drizzle/${name}`, import.meta.url),
      "utf8",
    );
    for (const statement of migration.split("--> statement-breakpoint")) {
      if (statement.trim().length > 0) await database.prepare(statement).run();
    }
  }
  return { miniflare, database };
}

function bindingsWith(database, overrides = {}) {
  return {
    APP_ENV: "development",
    AUTH_EMAIL_DELIVERY: "resend",
    AUTH_SECRET: secret,
    AUTH_TRUSTED_ORIGIN: "http://localhost:5173",
    RESEND_API_KEY: apiKey,
    AUTH_EMAIL_FROM: from,
    DB: database,
    FILES: {},
    ...overrides,
  };
}

function recordingFetch(status = 200) {
  const calls = [];
  const send = async (url, init) => {
    calls.push({ url, init });
    return new Response(JSON.stringify({ id: "synthetic" }), {
      status,
      headers: { "content-type": "application/json" },
    });
  };
  return { calls, send };
}

function signUpRequest(email) {
  return new Request(`${origin}/api/auth/sign-up/email`, {
    method: "POST",
    headers: { "content-type": "application/json", origin },
    body: JSON.stringify({ name: "Resend Teacher", email, password, consents }),
  });
}

function resendRequest(email) {
  return new Request(`${origin}/api/auth/send-verification-email`, {
    method: "POST",
    headers: { "content-type": "application/json", origin },
    body: JSON.stringify({ email }),
  });
}

async function activeLinkCount(database) {
  const row = await database
    .prepare("SELECT COUNT(*) AS count FROM email_verification_challenges WHERE active_token_hash IS NOT NULL")
    .first();
  return row.count;
}

function verificationUrlFrom(text) {
  const match = text.match(/https?:\/\/\S+/u);
  assert.ok(match, "verification URL is present in the email text");
  return new URL(match[0]);
}

async function withoutExpectedServerError(run) {
  const original = console.error;
  console.error = () => undefined;
  try {
    return await run();
  } finally {
    console.error = original;
  }
}

const delivery = {
  to: "teacher624@example.test",
  verificationUrl: `${origin}/verify-email?token=synthetic-token`,
};

test("Resend sender posts one verification email with the configured key and sender", async () => {
  const { calls, send } = recordingFetch();
  const sender = createResendVerificationEmailSender(send);

  await sender(delivery, { database: {}, bindings: bindingsWith({}) });

  assert.equal(calls.length, 1);
  const [{ url, init }] = calls;
  assert.equal(url, RESEND_EMAILS_ENDPOINT);
  assert.equal(init.method, "POST");
  assert.equal(init.headers.authorization, `Bearer ${apiKey}`);
  assert.equal(init.headers["content-type"], "application/json");
  const body = JSON.parse(init.body);
  assert.deepEqual(Object.keys(body).sort(), ["from", "subject", "text", "to"]);
  assert.equal(body.from, from);
  assert.deepEqual(body.to, [delivery.to]);
  assert.equal(body.subject, VERIFICATION_EMAIL_SUBJECT);
  assert.equal(verificationUrlFrom(body.text).href, delivery.verificationUrl);
  assert.match(body.text, /有効期限は60分/u);
  assert.doesNotMatch(body.text, new RegExp(apiKey, "u"));
});

test("Resend sender refuses to send without a key or sender address", async () => {
  for (const overrides of [
    { RESEND_API_KEY: undefined },
    { RESEND_API_KEY: "" },
    { AUTH_EMAIL_FROM: undefined },
    { AUTH_EMAIL_FROM: "" },
  ]) {
    const { calls, send } = recordingFetch();
    const sender = createResendVerificationEmailSender(send);
    await assert.rejects(
      sender(delivery, { database: {}, bindings: bindingsWith({}, overrides) }),
      { message: "EMAIL_DELIVERY_NOT_CONFIGURED" },
    );
    assert.equal(calls.length, 0);
  }
});

test("Resend rejection fails with only the status and never the key", async () => {
  for (const status of [401, 403, 422, 429, 500]) {
    const { send } = recordingFetch(status);
    const sender = createResendVerificationEmailSender(send);
    await assert.rejects(
      sender(delivery, { database: {}, bindings: bindingsWith({}) }),
      (error) => {
        assert.equal(error.message, `EMAIL_DELIVERY_FAILED_${status}`);
        assert.doesNotMatch(String(error.stack), new RegExp(apiKey, "u"));
        return true;
      },
    );
  }
});

test("Resend network failure and timeout fail with a fixed message", async () => {
  const leaking = new TypeError(`invalid header value "Bearer ${apiKey}"`);
  for (const failure of [leaking, new DOMException("timed out", "TimeoutError")]) {
    let signal;
    const sender = createResendVerificationEmailSender(async (_url, init) => {
      signal = init.signal;
      throw failure;
    });
    await assert.rejects(
      sender(delivery, { database: {}, bindings: bindingsWith({}) }),
      (error) => {
        assert.equal(error.message, "EMAIL_DELIVERY_FAILED_NETWORK");
        assert.equal(error.cause, undefined);
        assert.doesNotMatch(String(error.stack), new RegExp(apiKey, "u"));
        return true;
      },
    );
    assert.ok(signal instanceof AbortSignal);
  }
});

test("registration through Resend sends one email whose link verifies once", async (t) => {
  const { miniflare, database } = await createDatabase();
  t.after(() => miniflare.dispose());
  const { calls, send } = recordingFetch();
  const app = createApp({
    sendVerificationEmail: createResendVerificationEmailSender(send),
    verificationEmailChannel: "email",
  });
  const bindings = bindingsWith(database);

  const response = await app.request(signUpRequest("resend624@example.test"), undefined, bindings);

  assert.equal(response.status, 202);
  assert.deepEqual(await response.json(), {
    status: "verification_required",
    emailDelivery: "email",
    resendAvailable: true,
    message: "登録を受け付けました。届いた確認メールのリンクを開いてください。届かないときは再送してください。",
  });
  assert.equal(response.headers.get("set-cookie"), null);
  assert.equal(calls.length, 1);
  const body = JSON.parse(calls[0].init.body);
  assert.deepEqual(body.to, ["resend624@example.test"]);
  const token = verificationUrlFrom(body.text).searchParams.get("token");
  assert.ok(token);
  assert.equal(await activeLinkCount(database), 1);

  const verifyRequest = () =>
    new Request(`${origin}/api/auth/verify-email`, {
      method: "POST",
      headers: { "content-type": "application/json", origin },
      body: JSON.stringify({ token, returnTo: "/" }),
    });
  const verified = await app.request(verifyRequest(), undefined, bindings);
  assert.equal(verified.status, 200);
  const replay = await app.request(verifyRequest(), undefined, bindings);
  assert.equal(replay.status, 400);
  assert.equal((await replay.json()).code, "VERIFICATION_LINK_INVALID");
});

test("a Resend failure leaves no usable verification link", async (t) => {
  const { miniflare, database } = await createDatabase();
  t.after(() => miniflare.dispose());
  const { calls, send } = recordingFetch(500);
  const app = createApp({
    sendVerificationEmail: createResendVerificationEmailSender(send),
    verificationEmailChannel: "email",
  });

  const response = await withoutExpectedServerError(() =>
    app.request(signUpRequest("failed624@example.test"), undefined, bindingsWith(database)),
  );

  assert.equal(response.status, 202);
  assert.equal((await response.json()).emailDelivery, "email");
  assert.equal(calls.length, 1);
  assert.equal(await activeLinkCount(database), 0);

  const resend = await withoutExpectedServerError(() =>
    app.request(resendRequest("failed624@example.test"), undefined, bindingsWith(database)),
  );
  assert.equal(resend.status, 200);
  assert.deepEqual(await resend.json(), { status: "accepted" });
  assert.equal(calls.length, 2);
  assert.equal(await activeLinkCount(database), 0);
});

function stubGlobalFetch(t, status = 200) {
  const original = globalThis.fetch;
  const stub = recordingFetch(status);
  globalThis.fetch = stub.send;
  t.after(() => {
    globalThis.fetch = original;
  });
  return stub;
}

const workerContext = { waitUntil() {}, passThroughOnException() {} };

test("the worker sends through Resend when delivery is resend and fully configured", async (t) => {
  const { miniflare, database } = await createDatabase();
  t.after(() => miniflare.dispose());
  const { calls } = stubGlobalFetch(t);

  const response = await worker.fetch(
    signUpRequest("worker624@example.test"),
    bindingsWith(database),
    workerContext,
  );

  assert.equal(response.status, 202);
  assert.equal((await response.json()).emailDelivery, "email");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, RESEND_EMAILS_ENDPOINT);
  assert.equal(await activeLinkCount(database), 1);
});

test("the worker treats missing settings and unknown modes as unavailable", async (t) => {
  const { miniflare, database } = await createDatabase();
  t.after(() => miniflare.dispose());
  const { calls } = stubGlobalFetch(t);
  const cases = [
    ["unavailable", { AUTH_EMAIL_DELIVERY: "unavailable" }, "unconfigured"],
    ["no-mode", { AUTH_EMAIL_DELIVERY: undefined }, "unconfigured"],
    ["capitalized", { AUTH_EMAIL_DELIVERY: "Resend" }, "invalid"],
    ["no-key", { RESEND_API_KEY: undefined }, "invalid"],
    ["empty-key", { RESEND_API_KEY: "" }, "invalid"],
    ["no-from", { AUTH_EMAIL_FROM: undefined }, "invalid"],
  ];

  for (const [label, overrides, kind] of cases) {
    assert.deepEqual(parseResendConfig(bindingsWith(database, overrides)), { kind }, label);
    const email = `${label}624@example.test`;
    const bindings = bindingsWith(database, overrides);
    const response = await worker.fetch(signUpRequest(email), bindings, workerContext);
    assert.equal(response.status, 202, label);
    assert.equal((await response.json()).emailDelivery, "unavailable", label);

    const resend = await worker.fetch(resendRequest(email), bindings, workerContext);
    assert.equal(resend.status, 503, label);
    assert.equal((await resend.json()).code, "EMAIL_DELIVERY_UNAVAILABLE", label);
  }
  assert.equal(calls.length, 0);
  assert.equal(await activeLinkCount(database), 0);
});

test("the worker warns once per mail setting that is present but invalid, and never names a value", async (t) => {
  const { miniflare, database } = await createDatabase();
  t.after(() => miniflare.dispose());
  stubGlobalFetch(t);
  const warnings = [];
  t.mock.method(console, "warn", (...values) => warnings.push(values));
  const warned = (problem) => [[JSON.stringify({ event: "email_config_invalid", problem })]];
  for (const [label, overrides, expected] of [
    ["configured", {}, []],
    ["unavailable", { AUTH_EMAIL_DELIVERY: "unavailable", RESEND_API_KEY: undefined }, []],
    ["no-key", { RESEND_API_KEY: undefined }, warned("delivery")],
    ["unknown-mode", { AUTH_EMAIL_DELIVERY: "Resend" }, warned("delivery")],
    ["no-origin", { AUTH_TRUSTED_ORIGIN: undefined }, warned("invitation_origin")],
  ]) {
    const { default: handler } = await import(`../dist/index.js?email-config=${label}`);
    for (let index = 0; index < 3; index += 1) await handler.fetch(new Request(`${origin}/api/health`), bindingsWith(database, overrides), workerContext);
    assert.deepEqual(warnings.splice(0), expected, label);
  }
});

test("a successful resend activates only the newest link", async (t) => {
  const { miniflare, database } = await createDatabase();
  t.after(() => miniflare.dispose());
  const { calls, send } = recordingFetch();
  const app = createApp({
    sendVerificationEmail: createResendVerificationEmailSender(send),
    verificationEmailChannel: "email",
  });
  const bindings = bindingsWith(database);
  const email = "rotate624@example.test";

  await app.request(signUpRequest(email), undefined, bindings);
  const resend = await app.request(resendRequest(email), undefined, bindings);
  assert.equal(resend.status, 200);
  assert.equal(calls.length, 2);
  assert.equal(await activeLinkCount(database), 1);

  const tokens = calls.map(({ init }) =>
    verificationUrlFrom(JSON.parse(init.body).text).searchParams.get("token"),
  );
  assert.notEqual(tokens[0], tokens[1]);
  const verify = (token) =>
    app.request(
      new Request(`${origin}/api/auth/verify-email`, {
        method: "POST",
        headers: { "content-type": "application/json", origin },
        body: JSON.stringify({ token, returnTo: "/" }),
      }),
      undefined,
      bindings,
    );
  const old = await verify(tokens[0]);
  assert.equal(old.status, 400);
  assert.equal((await old.json()).code, "VERIFICATION_LINK_INVALID");
  assert.equal((await verify(tokens[1])).status, 200);
});
