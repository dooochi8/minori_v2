import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { Miniflare } from "miniflare";

import {
  createApp,
  createAuthRuntime,
} from "../dist/index.js";

const origin = "http://minori.test";
const secret = "test-only-auth-secret-with-at-least-32-characters";
const password = "safe-test-password-386";

async function createFixture() {
  const miniflare = new Miniflare({
    workers: [
      {
        config: {
          name: "registration-test",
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
          env: { DB: { type: "d1", name: "registration-test" } },
        },
      },
    ],
  });
  const database = await miniflare.getD1Database("DB");
  const migration = await readFile(
    new URL("../../../packages/db/drizzle/0003_better-auth-organization.sql", import.meta.url),
    "utf8",
  );
  try {
    for (const statement of migration.split("--> statement-breakpoint")) {
      if (statement.trim().length > 0) {
        await database.prepare(statement).run();
      }
    }
  } catch (error) {
    await miniflare.dispose();
    throw error;
  }

  const deliveries = [];
  const app = createApp({
    sendVerificationEmail: async (delivery) => {
      deliveries.push(delivery);
    },
  });
  const bindings = {
    APP_ENV: "development",
    AUTH_EMAIL_DELIVERY: "unavailable",
    AUTH_SECRET: secret,
    AUTH_TRUSTED_ORIGIN: "http://localhost:5173",
    DB: database,
    FILES: {},
  };

  return { app, bindings, database, deliveries, miniflare };
}

function postJson(path, body, headers = {}) {
  return new Request(`${origin}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin,
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

function postStream(path, stream, headers = {}) {
  return new Request(`${origin}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin,
      ...headers,
    },
    body: stream,
    duplex: "half",
  });
}

function oversizedStream({ close = false, chunkSize = 1_024 } = {}) {
  let pulls = 0;
  let cancelled = false;
  const stream = new ReadableStream({
    pull(controller) {
      pulls += 1;
      controller.enqueue(new Uint8Array(chunkSize).fill(0x20));
      if (close && pulls >= 40) controller.close();
    },
    cancel() {
      cancelled = true;
    },
  });
  return {
    stream,
    state: () => ({ pulls, cancelled }),
  };
}

test("registration creates only an unverified user and keeps protected routes closed", async (t) => {
  const fixture = await createFixture();
  t.after(() => fixture.miniflare.dispose());

  const capturedLogs = [];
  const originalConsole = {
    debug: console.debug,
    error: console.error,
    info: console.info,
    warn: console.warn,
  };
  for (const level of Object.keys(originalConsole)) {
    console[level] = (...values) => capturedLogs.push({ level, values });
  }
  t.after(() => {
    for (const [level, logger] of Object.entries(originalConsole)) {
      console[level] = logger;
    }
  });

  const input = {
    name: "Test Teacher",
    email: "teacher386@example.test",
    password,
  };
  const response = await fixture.app.request(
    postJson("/api/auth/sign-up/email", input),
    undefined,
    fixture.bindings,
  );
  const body = await response.json();

  assert.equal(response.status, 202);
  assert.deepEqual(body, {
    status: "verification_required",
    emailDelivery: "test-only",
    resendAvailable: true,
    message: "登録を受け付けました。テスト用の確認手段で確認してください。",
  });
  assert.equal(response.headers.get("set-cookie"), null);
  assert.doesNotMatch(JSON.stringify(body), /teacher386|safe-test-password|token/iu);

  const user = await fixture.database
    .prepare("SELECT id, email, email_verified FROM user WHERE email = ?")
    .bind(input.email)
    .first();
  const account = await fixture.database
    .prepare("SELECT password FROM account WHERE user_id = ?")
    .bind(user.id)
    .first();
  const sessionsAfterSignUp = await fixture.database
    .prepare("SELECT COUNT(*) AS count FROM session")
    .first();

  assert.equal(user.email_verified, 0);
  assert.notEqual(account.password, password);
  assert.ok(account.password.length > password.length);
  assert.equal(sessionsAfterSignUp.count, 0);
  assert.equal(fixture.deliveries.length, 1);
  assert.equal(fixture.deliveries[0].to, input.email);

  const duplicate = await fixture.app.request(
    postJson("/api/auth/sign-up/email", input),
    undefined,
    fixture.bindings,
  );
  assert.equal(duplicate.status, 202);
  assert.deepEqual(await duplicate.json(), body);
  const userCount = await fixture.database
    .prepare("SELECT COUNT(*) AS count FROM user")
    .first();
  assert.equal(userCount.count, 1);

  const auth = createAuthRuntime(fixture.bindings, {
    sendVerificationEmail: async (delivery) => {
      fixture.deliveries.push(delivery);
    },
  });
  const unverifiedSignIn = await auth.handler(
    postJson("/api/auth/sign-in/email", {
      email: input.email,
      password,
    }),
  );
  const unverifiedBody = await unverifiedSignIn.text();
  assert.equal(unverifiedSignIn.status, 403);
  assert.equal(unverifiedSignIn.headers.get("set-cookie"), null);
  assert.doesNotMatch(unverifiedBody, /safe-test-password|session_token|"token"/iu);
  const sessionsAfterRejectedSignIn = await fixture.database
    .prepare("SELECT COUNT(*) AS count FROM session")
    .first();
  assert.equal(sessionsAfterRejectedSignIn.count, 0);

  const protectedResponse = await fixture.app.request(
    new Request(`${origin}/api/v1/features`),
    undefined,
    fixture.bindings,
  );
  assert.equal(protectedResponse.status, 401);
  assert.equal((await protectedResponse.json()).code, "VERIFIED_SESSION_REQUIRED");

  const organizationResponse = await fixture.app.request(
    postJson("/api/auth/organization/create", {
      name: "Blocked Kindergarten",
      slug: "blocked-kindergarten",
    }),
    undefined,
    fixture.bindings,
  );
  assert.equal(organizationResponse.status, 401);
  const organizationCount = await fixture.database
    .prepare("SELECT COUNT(*) AS count FROM organization")
    .first();
  assert.equal(organizationCount.count, 0);

  const publicSignIn = await fixture.app.request(
    postJson("/api/auth/sign-in/email", {
      email: input.email,
      password,
    }),
    undefined,
    fixture.bindings,
  );
  const publicSignInBody = await publicSignIn.text();
  assert.equal(publicSignIn.status, 404);
  assert.doesNotMatch(publicSignInBody, /safe-test-password|session_token|"token"/iu);

  const verification = await auth.handler(
    new Request(fixture.deliveries[0].verificationUrl, {
      headers: { origin },
    }),
  );
  assert.equal(verification.status, 302);
  assert.equal(verification.headers.get("location"), "/");
  assert.equal(verification.headers.get("set-cookie"), null);
  const sessionsAfterVerification = await fixture.database
    .prepare("SELECT COUNT(*) AS count FROM session")
    .first();
  assert.equal(sessionsAfterVerification.count, 0);

  const verifiedSignIn = await auth.handler(
    postJson("/api/auth/sign-in/email", {
      email: input.email,
      password,
    }),
  );
  assert.equal(verifiedSignIn.status, 200);
  const setCookie = verifiedSignIn.headers.get("set-cookie");
  assert.ok(setCookie);
  const cookie = setCookie.split(";")[0];

  const verifiedButClosedOrganization = await fixture.app.request(
    postJson(
      "/api/auth/organization/create",
      { name: "Approval Required", slug: "approval-required" },
      { cookie },
    ),
    undefined,
    fixture.bindings,
  );
  assert.equal(verifiedButClosedOrganization.status, 404);
  assert.equal(
    (await verifiedButClosedOrganization.json()).code,
    "ORGANIZATION_ROUTE_NOT_AVAILABLE",
  );

  const pluginCreation = await auth.handler(
    postJson(
      "/api/auth/organization/create",
      { name: "Plugin Closed", slug: "plugin-closed" },
      { cookie },
    ),
  );
  assert.ok(pluginCreation.status >= 400);
  assert.equal(
    (await fixture.database.prepare("SELECT COUNT(*) AS count FROM organization").first())
      .count,
    0,
  );

  await fixture.database
    .prepare("UPDATE user SET email_verified = 0 WHERE id = ?")
    .bind(user.id)
    .run();
  const forgedUnverifiedOrganization = await fixture.app.request(
    postJson(
      "/api/auth/organization/create",
      { name: "Still Blocked", slug: "still-blocked" },
      { cookie },
    ),
    undefined,
    fixture.bindings,
  );
  assert.equal(forgedUnverifiedOrganization.status, 401);
  assert.equal(
    (await fixture.database.prepare("SELECT COUNT(*) AS count FROM organization").first())
      .count,
    0,
  );

  const serializedLogs = JSON.stringify(capturedLogs);
  assert.doesNotMatch(serializedLogs, /teacher386@example\.test|safe-test-password|session_token/iu);
});

test("public validation, origin checks and unavailable resend fail safely", async (t) => {
  const fixture = await createFixture();
  t.after(() => fixture.miniflare.dispose());

  const invalid = await fixture.app.request(
    postJson("/api/auth/sign-up/email", {
      name: "",
      email: "invalid",
      password: "short",
    }),
    undefined,
    fixture.bindings,
  );
  assert.equal(invalid.status, 400);
  assert.equal(
    (await fixture.database.prepare("SELECT COUNT(*) AS count FROM user").first()).count,
    0,
  );

  const wrongOrigin = await fixture.app.request(
    new Request(`${origin}/api/auth/sign-up/email`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "https://attacker.example",
      },
      body: JSON.stringify({
        name: "Blocked",
        email: "blocked@example.test",
        password,
      }),
    }),
    undefined,
    fixture.bindings,
  );
  assert.equal(wrongOrigin.status, 403);

  const proxiedBody = JSON.stringify({
    name: "Proxy Teacher",
    email: "proxy386@example.test",
    password,
  });
  const proxyRequest = () =>
    new Request("http://127.0.0.1:8787/api/auth/sign-up/email", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://localhost:5173",
      },
      body: proxiedBody,
    });
  const allowedDevelopmentProxy = await fixture.app.request(
    proxyRequest(),
    undefined,
    fixture.bindings,
  );
  assert.equal(allowedDevelopmentProxy.status, 202);

  for (const bindings of [
    { ...fixture.bindings, APP_ENV: "production" },
    { ...fixture.bindings, AUTH_TRUSTED_ORIGIN: undefined },
  ]) {
    const blockedProxy = await fixture.app.request(
      proxyRequest(),
      undefined,
      bindings,
    );
    assert.equal(blockedProxy.status, 403);
  }

  const runtimeApp = createApp();
  const resend = await runtimeApp.request(
    postJson("/api/auth/send-verification-email", {
      email: "unknown@example.test",
    }),
    undefined,
    fixture.bindings,
  );
  assert.equal(resend.status, 503);
  assert.deepEqual(await resend.json(), {
    code: "EMAIL_DELIVERY_UNAVAILABLE",
    message: "確認メールの再送は現在利用できません。",
  });
});

test("registration body limit stops streaming input before buffering the full body", async (t) => {
  const fixture = await createFixture();
  t.after(() => fixture.miniflare.dispose());

  for (const headers of [{}, { "content-length": "1" }]) {
    const source = oversizedStream({ close: true });
    const response = await fixture.app.request(
      postStream("/api/auth/sign-up/email", source.stream, headers),
      undefined,
      fixture.bindings,
    );
    assert.equal(response.status, 400);
    assert.equal(source.state().cancelled, true);
    assert.ok(source.state().pulls < 40);
  }

  const oneLargeChunk = oversizedStream({ close: true, chunkSize: 4_097 });
  const largeResponse = await fixture.app.request(
    postStream("/api/auth/sign-up/email", oneLargeChunk.stream),
    undefined,
    fixture.bindings,
  );
  assert.equal(largeResponse.status, 400);
  assert.equal(oneLargeChunk.state().cancelled, true);
  assert.ok(oneLargeChunk.state().pulls <= 2);

  const neverEnding = oversizedStream({ chunkSize: 4_097 });
  const neverEndingResponse = await fixture.app.request(
    postStream("/api/auth/sign-up/email", neverEnding.stream),
    undefined,
    fixture.bindings,
  );
  assert.equal(neverEndingResponse.status, 400);
  assert.equal(neverEnding.state().cancelled, true);
  assert.ok(neverEnding.state().pulls <= 2);

  const prefix = JSON.stringify({
    name: "Boundary",
    email: "boundary@example.test",
    password,
    pad: "",
  });
  const exactBody = prefix.replace('""}', `"${"x".repeat(4_096 - prefix.length)}"}`);
  assert.equal(new TextEncoder().encode(exactBody).byteLength, 4_096);
  const boundaryResponse = await fixture.app.request(
    postStream(
      "/api/auth/sign-up/email",
      new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(exactBody));
          controller.close();
        },
      }),
      { "content-length": "4096" },
    ),
    undefined,
    fixture.bindings,
  );
  assert.equal(boundaryResponse.status, 202);
});

test("Wrangler bundle runs registration inside workerd with local D1", async (t) => {
  const bundle = await readFile(
    new URL("../dist/test-worker/index.js", import.meta.url),
    "utf8",
  );
  const textBinding = (value) => ({ type: "text", value });
  const miniflare = new Miniflare({
    workers: [
      {
        config: {
          name: "registration-worker-test",
          type: "worker",
          compatibilityDate: "2026-09-21",
          compatibilityFlags: ["nodejs_compat"],
          manifest: {
            mainModule: "index.js",
            modulesRoot: process.cwd(),
            modules: { "index.js": { type: "esm", contents: bundle } },
          },
          env: {
            DB: { type: "d1", name: "registration-worker-test" },
            APP_ENV: textBinding("test"),
            AUTH_EMAIL_DELIVERY: textBinding("unavailable"),
            AUTH_SECRET: textBinding(secret),
          },
        },
      },
    ],
  });
  t.after(() => miniflare.dispose());
  const database = await miniflare.getD1Database("DB");
  const migration = await readFile(
    new URL("../../../packages/db/drizzle/0003_better-auth-organization.sql", import.meta.url),
    "utf8",
  );
  for (const statement of migration.split("--> statement-breakpoint")) {
    if (statement.trim().length > 0) await database.prepare(statement).run();
  }

  const response = await miniflare.dispatchFetch(
    `${origin}/api/auth/sign-up/email`,
    {
      method: "POST",
      headers: { "content-type": "application/json", origin },
      body: JSON.stringify({
      name: "Workerd Teacher",
      email: "workerd386@example.test",
      password,
      }),
    },
  );
  assert.equal(response.status, 202);
  assert.deepEqual(await response.json(), {
    status: "verification_required",
    emailDelivery: "unavailable",
    resendAvailable: false,
    message: "登録を受け付けました。確認メールの配送は現在準備中です。",
  });
  const user = await database
    .prepare("SELECT email_verified FROM user WHERE email = ?")
    .bind("workerd386@example.test")
    .first();
  assert.equal(user.email_verified, 0);
  assert.equal(
    (await database.prepare("SELECT COUNT(*) AS count FROM session").first()).count,
    0,
  );
});
