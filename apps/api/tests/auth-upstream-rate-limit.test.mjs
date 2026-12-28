import assert from "node:assert/strict";
import test from "node:test";

import { CURRENT_CONSENT_VERSIONS as consents } from "@minori/contracts";
import fc from "fast-check";

import { fuzzOptions } from "../../../tests/helpers/fuzz-runs.mjs";
import { startBundledWorker } from "./helpers/bundled-worker.mjs";
import { applyAllMigrations } from "./helpers/migrations.mjs";
import { assertAuthenticated } from "./helpers/session-assertions.mjs";
import { nextSourceAddress } from "./helpers/source-address.mjs";

const origin = "http://minori.test";
const password = "safe-test-password-817";
const wrongPassword = "wrong-test-password-817";
const SESSION_CHECKS = 130;
const ATTEMPTS_PER_WINDOW = 3;

async function deployedWorker(t) {
  const { miniflare, database } = await startBundledWorker(t, {
    name: "auth-upstream-rate-limit-test",
    bundle: "test-worker/index.js",
    vars: {
      APP_ENV: "production",
      AUTH_EMAIL_DELIVERY: "unavailable",
      AUTH_SECRET: "test-only-auth-secret-with-at-least-32-characters",
    },
  });
  await applyAllMigrations(database);

  const post = (path, body, headers) => miniflare.dispatchFetch(`${origin}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin, ...headers },
    body: JSON.stringify(body),
  });
  return {
    database,
    get: (path, headers) => miniflare.dispatchFetch(`${origin}${path}`, { headers }),
    signIn: (email, secret, headers) => post("/api/auth/sign-in/email", { email, password: secret }, headers),
    verifyTotp: (headers) => post("/api/auth/two-factor/verify-totp", { code: "123456" }, headers),
    verifyRecoveryCode: (headers) => post("/api/auth/two-factor/verify-recovery-code", { code: "abcde-12345" }, headers),
    async createVerifiedUser(email, ip) {
      const registered = await post(
        "/api/auth/sign-up/email",
        { name: "流量制限の先生", email, password, consents },
        { "cf-connecting-ip": ip },
      );
      assert.equal(registered.status, 202);
      await registered.arrayBuffer();
      const verified = await database.prepare("UPDATE user SET email_verified = 1 WHERE email = ?").bind(email).run();
      assert.equal(verified.meta.changes, 1);
    },
  };
}

async function signedInCookie(worker, email, ip) {
  const response = await worker.signIn(email, password, { "cf-connecting-ip": ip });
  await assertAuthenticated(response);
  return response.headers.get("set-cookie").split(";")[0];
}

async function rejectedCode(response) {
  assert.equal(response.status, 401);
  return (await response.json()).code;
}

async function assertRateLimited(response, code) {
  assert.equal(response.status, 429);
  const body = await response.json();
  assert.equal(body.code, code);
  assert.match(body.message, /10秒ほど待ってから/u);
  const retryAfter = Number(response.headers.get("retry-after"));
  assert.ok(Number.isInteger(retryAfter) && retryAfter >= 1 && retryAfter <= 10, `retry-after: ${retryAfter}`);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("set-cookie"), null);
}

async function useUpSignInAttempts(worker, email, headersFor) {
  for (let attempt = 0; attempt < ATTEMPTS_PER_WINDOW; attempt += 1) {
    assert.equal(await rejectedCode(await worker.signIn(email, wrongPassword, headersFor(attempt))), "SIGN_IN_REJECTED");
  }
}

async function statusCounts(count, request) {
  const counts = {};
  for (let index = 0; index < count; index += 1) {
    const response = await request();
    await response.arrayBuffer();
    counts[response.status] = (counts[response.status] ?? 0) + 1;
  }
  return counts;
}

test("同じ IP から Session 確認と保護 API を130回ずつ続けて呼んでも 503 にならない", async (t) => {
  const worker = await deployedWorker(t);
  const ip = "203.0.113.10";
  await worker.createVerifiedUser("steady@example.test", ip);
  const headers = { cookie: await signedInCookie(worker, "steady@example.test", ip), "cf-connecting-ip": ip };

  for (const path of ["/api/auth/get-session", "/api/v1/organizations"]) {
    assert.deepEqual(await statusCounts(SESSION_CHECKS, () => worker.get(path, headers)), { 200: SESSION_CHECKS }, path);
  }
});

test("1人がログインの試行を使い切っても、別の IP の利用者はログインできる", async (t) => {
  const worker = await deployedWorker(t);
  await worker.createVerifiedUser("first@example.test", "203.0.113.20");
  await worker.createVerifiedUser("second@example.test", "203.0.113.21");

  await useUpSignInAttempts(worker, "first@example.test", () => ({ "cf-connecting-ip": "203.0.113.20" }));

  await assertAuthenticated(await worker.signIn("second@example.test", password, { "cf-connecting-ip": "203.0.113.21" }));
});

test("NODE_ENV がなくても、同じ IP から3回間違えると、10秒以内の4回目は正しいパスワードでも「待つ」案内で止める", async (t) => {
  const worker = await deployedWorker(t);
  await worker.createVerifiedUser("guessed@example.test", "203.0.113.30");

  await useUpSignInAttempts(worker, "guessed@example.test", () => ({ "cf-connecting-ip": "203.0.113.30" }));

  const fourth = await worker.signIn("guessed@example.test", password, { "cf-connecting-ip": "203.0.113.30" });
  await assertRateLimited(fourth, "SIGN_IN_RATE_LIMITED");
  await assertAuthenticated(await worker.signIn("guessed@example.test", password, { "cf-connecting-ip": "203.0.113.31" }));
});

test("ログインの2段階認証は、同じ IP からの4回目をコードの誤りや期限切れと区別して止める", async (t) => {
  const worker = await deployedWorker(t);
  for (const [verify, ip] of [[worker.verifyTotp, "203.0.113.40"], [worker.verifyRecoveryCode, "203.0.113.41"]]) {
    const headers = { "cf-connecting-ip": ip };
    for (let attempt = 0; attempt < ATTEMPTS_PER_WINDOW; attempt += 1) {
      assert.equal(await rejectedCode(await verify(headers)), "TWO_FACTOR_CHALLENGE_EXPIRED");
    }
    await assertRateLimited(await verify(headers), "TWO_FACTOR_RATE_LIMITED");
  }
});

const SPOOFABLE_HEADERS = ["x-forwarded-for", "x-real-ip", "true-client-ip", "x-client-ip", "forwarded", "cf-connecting-ipv6"];
const spoofedHeaders = fc.dictionary(
  fc.constantFrom(...SPOOFABLE_HEADERS),
  fc.oneof(fc.ipV4(), fc.ipV6(), fc.tuple(fc.ipV4(), fc.ipV4()).map((pair) => pair.join(", "))),
  { minKeys: 1 },
);

test("利用者が送る転送ヘッダーを毎回変えても、ログインの制限をすり抜けられない", async (t) => {
  const worker = await deployedWorker(t);
  await worker.createVerifiedUser("spoofed@example.test", "203.0.113.50");
  await fc.assert(
    fc.asyncProperty(fc.array(spoofedHeaders, { minLength: ATTEMPTS_PER_WINDOW + 1, maxLength: ATTEMPTS_PER_WINDOW + 1 }), async (spoofed) => {
      const ip = nextSourceAddress();
      const headersFor = (attempt) => ({ ...spoofed[attempt], "cf-connecting-ip": ip });
      await useUpSignInAttempts(worker, "spoofed@example.test", headersFor);
      const last = await worker.signIn("spoofed@example.test", password, headersFor(ATTEMPTS_PER_WINDOW));
      await assertRateLimited(last, "SIGN_IN_RATE_LIMITED");
    }),
    fuzzOptions({
      numRuns: 20,
      endOnFailure: true,
      examples: [[["1", "2", "3", "4"].map((last) => ({ "x-forwarded-for": `192.0.2.${last}` }))]],
    }),
  );
  await assertAuthenticated(await worker.signIn("spoofed@example.test", password, { "cf-connecting-ip": "203.0.113.51" }));
});

test("CF-Connecting-IP がない要求は、転送ヘッダーを毎回変えても1つの枠で数える", async (t) => {
  const worker = await deployedWorker(t);
  await worker.createVerifiedUser("no-source@example.test", "203.0.113.55");
  const headersFor = (attempt) => ({ "x-forwarded-for": `192.0.2.${attempt + 1}` });

  await useUpSignInAttempts(worker, "no-source@example.test", headersFor);

  const last = await worker.signIn("no-source@example.test", password, headersFor(ATTEMPTS_PER_WINDOW));
  await assertRateLimited(last, "SIGN_IN_RATE_LIMITED");
  await assertAuthenticated(await worker.signIn("no-source@example.test", password, { "cf-connecting-ip": "203.0.113.55" }));
});

test("IPv6 は同じ /64 の中でアドレスを変えても、ログインの制限をすり抜けられない", async (t) => {
  const worker = await deployedWorker(t);
  await worker.createVerifiedUser("ipv6@example.test", "203.0.113.60");

  await useUpSignInAttempts(worker, "ipv6@example.test", (attempt) => ({ "cf-connecting-ip": `2001:db8:0:1::${attempt + 1}` }));

  const sameSubnet = await worker.signIn("ipv6@example.test", password, { "cf-connecting-ip": "2001:db8:0:1:ffff::9" });
  await assertRateLimited(sameSubnet, "SIGN_IN_RATE_LIMITED");
  await assertAuthenticated(await worker.signIn("ipv6@example.test", password, { "cf-connecting-ip": "2001:db8:0:2::1" }));
});

test("制限に使う IP も、利用者が送った転送ヘッダーの値も、Session に保存しない", async (t) => {
  const worker = await deployedWorker(t);
  await worker.createVerifiedUser("private@example.test", "203.0.113.70");
  const response = await worker.signIn("private@example.test", password, {
    "cf-connecting-ip": "203.0.113.70",
    "x-forwarded-for": "192.0.2.70",
    "user-agent": "minori-test",
  });
  await assertAuthenticated(response);

  const { results } = await worker.database.prepare("SELECT ip_address, user_agent FROM session").all();
  assert.deepEqual(results, [{ ip_address: null, user_agent: "minori-test" }]);
});
