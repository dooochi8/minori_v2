import assert from "node:assert/strict";
import {
  APP_RELEASE_POLICY_INVALID_CODE,
  APP_UPDATE_REQUIRED_CODE,
  APP_UPDATE_REQUIRED_MESSAGE,
  CURRENT_CONSENT_VERSIONS as consents,
  IOS_APP_BUILD_HEADER,
  IOS_APP_VERSION_HEADER,
} from "@minori/contracts";
import test from "node:test";

import { Miniflare } from "miniflare";

import { createApp } from "../dist/index.js";
import { applyAllMigrations } from "./helpers/migrations.mjs";

const origin = "http://minori.test";
const password = "safe-test-password-773";
const MINIMUM = "1.2 (30)";

async function createFixture(minimum) {
  const miniflare = new Miniflare({
    workers: [{
      config: {
        name: "ios-release-gate-test",
        type: "worker",
        compatibilityDate: "2026-09-22",
        compatibilityFlags: ["nodejs_compat"],
        manifest: {
          mainModule: "index.js",
          modulesRoot: process.cwd(),
          modules: { "index.js": { type: "esm", contents: "export default { fetch() { return new Response('ok') } }" } },
        },
        env: { DB: { type: "d1", name: "ios-release-gate-test" } },
      },
    }],
  });
  const database = await miniflare.getD1Database("DB");
  await applyAllMigrations(database);
  const deliveries = [];
  const app = createApp({ sendVerificationEmail: async (delivery) => deliveries.push(delivery) });
  const bindings = {
    APP_ENV: "development",
    AUTH_EMAIL_DELIVERY: "unavailable",
    AUTH_SECRET: "test-only-auth-secret-with-at-least-32-characters",
    AUTH_TRUSTED_ORIGIN: "http://localhost:5173",
    DB: database,
    FILES: {},
    ...(minimum === undefined ? {} : { IOS_MIN_APP_RELEASE: minimum }),
  };
  return { app, bindings, deliveries, miniflare };
}

function request(path, { release, body, cookie } = {}) {
  const headers = new Headers({ origin });
  if (release?.version !== undefined) headers.set(IOS_APP_VERSION_HEADER, release.version);
  if (release?.build !== undefined) headers.set(IOS_APP_BUILD_HEADER, release.build);
  if (body !== undefined) headers.set("content-type", "application/json");
  if (cookie !== undefined) headers.set("cookie", cookie);
  return new Request(`${origin}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function send(fixture, path, options) {
  return fixture.app.request(request(path, options), undefined, fixture.bindings);
}

async function assertUpdateRequired(response, situation) {
  assert.equal(response.status, 403, situation);
  assert.equal(response.headers.get("cache-control"), "no-store", situation);
  assert.deepEqual(await response.json(), { code: APP_UPDATE_REQUIRED_CODE, message: APP_UPDATE_REQUIRED_MESSAGE }, situation);
}

async function assertSignedOut(response, situation) {
  assert.equal(response.status, 200, situation);
  assert.deepEqual(await response.json(), { status: "signed_out" }, situation);
}

test("下限より古い版は止め、同じ版・新しい版・版なし（Web）は通す", async (t) => {
  const fixture = await createFixture(MINIMUM);
  t.after(() => fixture.miniflare.dispose());
  const cases = [
    { name: "下限より古い版（build だけ古い）", release: { version: "1.2", build: "29" }, allowed: false },
    { name: "下限より古い版（version が古い）", release: { version: "1.1.9", build: "999" }, allowed: false },
    { name: "下限と同じ版", release: { version: "1.2", build: "30" }, allowed: true },
    { name: "下限と同じ版（patch の 0 を書いた）", release: { version: "1.2.0", build: "30" }, allowed: true },
    { name: "下限より新しい版（build）", release: { version: "1.2", build: "31" }, allowed: true },
    { name: "下限より新しい版（version、build は小さい）", release: { version: "1.3", build: "1" }, allowed: true },
    { name: "版なし（Web）", release: undefined, allowed: true },
  ];
  for (const { name, release, allowed } of cases) {
    const response = await send(fixture, "/api/auth/get-session", { release });
    if (allowed) await assertSignedOut(response, name);
    else await assertUpdateRequired(response, name);
  }
});

test("版の見出しが片方だけ・形が違うときは古い版と同じく止める", async (t) => {
  const fixture = await createFixture(MINIMUM);
  t.after(() => fixture.miniflare.dispose());
  for (const release of [
    { version: "1.2" },
    { build: "30" },
    { version: "", build: "30" },
    { version: "1.2", build: "" },
    { version: "v1.2", build: "30" },
    { version: "1.2.3.4", build: "30" },
    { version: "01.2", build: "30" },
    { version: "1.2", build: "0" },
    { version: "1.2", build: "30.1" },
    { version: "1.2", build: "9999999" },
  ]) {
    await assertUpdateRequired(await send(fixture, "/api/auth/get-session", { release }), JSON.stringify(release));
  }
});

test("下限が未設定なら古い版も止めない", async (t) => {
  const fixture = await createFixture(undefined);
  t.after(() => fixture.miniflare.dispose());
  await assertSignedOut(await send(fixture, "/api/auth/get-session", { release: { version: "0.1", build: "1" } }), "古い版");
  await assertSignedOut(await send(fixture, "/api/auth/get-session", { release: { version: "x" } }), "形の違う版");
  await assertSignedOut(await send(fixture, "/api/auth/get-session"), "版なし");
});

test("下限が空文字なら未設定と同じく止めない", async (t) => {
  const fixture = await createFixture("");
  t.after(() => fixture.miniflare.dispose());
  await assertSignedOut(await send(fixture, "/api/auth/get-session", { release: { version: "0.1", build: "1" } }), "古い版");
});

test("下限の形が違うときは版に関係なく 503 で止め、health だけは答える", async (t) => {
  for (const minimum of ["1.2", "1.2(30)", "1.2 (0)", "latest", "1.2 (30) "]) {
    const fixture = await createFixture(minimum);
    t.after(() => fixture.miniflare.dispose());
    for (const release of [undefined, { version: "9.9", build: "999" }]) {
      const response = await send(fixture, "/api/auth/get-session", { release });
      assert.equal(response.status, 503, `${minimum} ${JSON.stringify(release)}`);
      assert.equal((await response.json()).code, APP_RELEASE_POLICY_INVALID_CODE);
    }
    const health = await send(fixture, "/api/health", { release: { version: "0.1", build: "1" } });
    assert.equal(health.status, 200, minimum);
  }
});

test("health は下限より古い版にも答える", async (t) => {
  const fixture = await createFixture(MINIMUM);
  t.after(() => fixture.miniflare.dispose());
  const response = await send(fixture, "/api/health", { release: { version: "1.0", build: "1" } });
  assert.equal(response.status, 200);
});

test("ログイン済みでも古い版はログイン・Session・/api/v1 のすべてで止まり、更新した版では続けて使える", async (t) => {
  const fixture = await createFixture(MINIMUM);
  t.after(() => fixture.miniflare.dispose());
  const email = "ios-release773@example.test";
  const current = { version: "1.2", build: "30" };
  const stale = { version: "1.2", build: "29" };
  assert.equal((await send(fixture, "/api/auth/sign-up/email", { body: { name: "版 検証", email, password, consents } })).status, 202);
  const token = new URL(fixture.deliveries.at(-1).verificationUrl).searchParams.get("token");
  assert.equal((await send(fixture, "/api/auth/verify-email", { body: { token, returnTo: "/login" } })).status, 200);

  await assertUpdateRequired(await send(fixture, "/api/auth/sign-in/email", { release: stale, body: { email, password } }), "古い版のログイン");
  const signedIn = await send(fixture, "/api/auth/sign-in/email", { release: current, body: { email, password } });
  assert.equal(signedIn.status, 200);
  const cookie = signedIn.headers.get("set-cookie")?.split(";")[0];
  assert.ok(cookie);

  await assertUpdateRequired(await send(fixture, "/api/auth/get-session", { release: stale, cookie }), "古い版の Session");
  await assertUpdateRequired(await send(fixture, "/api/v1/organizations", { release: stale, cookie }), "古い版の園一覧");

  const session = await send(fixture, "/api/auth/get-session", { release: current, cookie });
  assert.equal(session.status, 200);
  assert.equal((await session.json()).status, "authenticated");
  const organizations = await send(fixture, "/api/v1/organizations", { release: current, cookie });
  assert.equal(organizations.status, 200);
  const web = await send(fixture, "/api/v1/organizations", { cookie });
  assert.equal(web.status, 200, "Web（版なし）は同じ Session で使える");
});
