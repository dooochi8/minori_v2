import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { CURRENT_CONSENT_VERSIONS as consents } from "@minori/contracts";
import fc from "fast-check";
import { Miniflare } from "miniflare";

import { applyAllMigrations } from "./helpers/migrations.mjs";
import { assertAuthenticated } from "./helpers/session-assertions.mjs";

const origin = "http://minori.test";
const password = "safe-test-password-817";
const wrongPassword = "wrong-test-password-817";
const SESSION_CHECKS = 130;
const SIGN_IN_ATTEMPTS = 3;

const textBinding = (value) => ({ type: "text", value });

async function productionWorker(t) {
  const bundle = await readFile(new URL("../dist/test-worker/index.js", import.meta.url), "utf8");
  const miniflare = new Miniflare({
    workers: [{
      config: {
        name: "auth-upstream-rate-limit-test",
        type: "worker",
        compatibilityDate: "2026-09-21",
        compatibilityFlags: ["nodejs_compat"],
        manifest: {
          mainModule: "index.js",
          modulesRoot: process.cwd(),
          modules: { "index.js": { type: "esm", contents: bundle } },
        },
        env: {
          DB: { type: "d1", name: "auth-upstream-rate-limit-test" },
          APP_ENV: textBinding("production"),
          NODE_ENV: textBinding("production"),
          AUTH_EMAIL_DELIVERY: textBinding("unavailable"),
          AUTH_SECRET: textBinding("test-only-auth-secret-with-at-least-32-characters"),
        },
      },
    }],
  });
  t.after(() => miniflare.dispose());
  const database = await miniflare.getD1Database("DB");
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

async function useUpSignInAttempts(worker, email, headersFor) {
  for (let attempt = 0; attempt < SIGN_IN_ATTEMPTS; attempt += 1) {
    assert.equal(await rejectedCode(await worker.signIn(email, wrongPassword, headersFor(attempt))), "SIGN_IN_REJECTED");
  }
}

async function statusCounts(responses) {
  const counts = {};
  for (const respond of responses) {
    const response = await respond();
    await response.arrayBuffer();
    counts[response.status] = (counts[response.status] ?? 0) + 1;
  }
  return counts;
}

test("同じ IP から Session 確認と保護 API を130回ずつ続けて呼んでも 503 にならない", async (t) => {
  const worker = await productionWorker(t);
  const ip = "203.0.113.10";
  await worker.createVerifiedUser("steady@example.test", ip);
  const cookie = await signedInCookie(worker, "steady@example.test", ip);
  const repeat = (path) => Array.from({ length: SESSION_CHECKS }, () => () => worker.get(path, { cookie, "cf-connecting-ip": ip }));

  assert.deepEqual(await statusCounts(repeat("/api/auth/get-session")), { 200: SESSION_CHECKS });
  assert.deepEqual(await statusCounts(repeat("/api/v1/organizations")), { 200: SESSION_CHECKS });
});

test("1人がログインの試行を使い切っても、別の IP の利用者はログインできる", async (t) => {
  const worker = await productionWorker(t);
  await worker.createVerifiedUser("first@example.test", "203.0.113.20");
  await worker.createVerifiedUser("second@example.test", "203.0.113.21");

  await useUpSignInAttempts(worker, "first@example.test", () => ({ "cf-connecting-ip": "203.0.113.20" }));

  await assertAuthenticated(await worker.signIn("second@example.test", password, { "cf-connecting-ip": "203.0.113.21" }));
});

test("同じ IP から3回間違えると、10秒以内の4回目は正しいパスワードでもログインできない", async (t) => {
  const worker = await productionWorker(t);
  await worker.createVerifiedUser("guessed@example.test", "203.0.113.30");

  await useUpSignInAttempts(worker, "guessed@example.test", () => ({ "cf-connecting-ip": "203.0.113.30" }));

  const fourth = await worker.signIn("guessed@example.test", password, { "cf-connecting-ip": "203.0.113.30" });
  assert.equal(await rejectedCode(fourth), "SIGN_IN_REJECTED");
  assert.equal(fourth.headers.get("set-cookie"), null);
});

test("2段階認証のコードも、同じ IP からの4回目は照合せずに止める", async (t) => {
  const worker = await productionWorker(t);
  const headers = { "cf-connecting-ip": "203.0.113.40" };
  for (let attempt = 0; attempt < SIGN_IN_ATTEMPTS; attempt += 1) {
    assert.equal(await rejectedCode(await worker.verifyTotp(headers)), "TWO_FACTOR_CHALLENGE_EXPIRED");
  }
  const limited = await worker.verifyTotp(headers);
  assert.equal(limited.status, 503);
  assert.equal((await limited.json()).code, "TWO_FACTOR_UNAVAILABLE");
});

const SPOOFABLE_HEADERS = ["x-forwarded-for", "x-real-ip", "true-client-ip", "x-client-ip", "forwarded", "cf-connecting-ipv6"];
const spoofedHeaders = fc.dictionary(
  fc.constantFrom(...SPOOFABLE_HEADERS),
  fc.oneof(fc.ipV4(), fc.ipV6(), fc.tuple(fc.ipV4(), fc.ipV4()).map((pair) => pair.join(", "))),
  { minKeys: 1 },
);

test("利用者が送る転送ヘッダーを毎回変えても、ログインの制限をすり抜けられない", async (t) => {
  const worker = await productionWorker(t);
  await worker.createVerifiedUser("spoofed@example.test", "203.0.113.50");
  let run = 0;
  await fc.assert(
    fc.asyncProperty(fc.array(spoofedHeaders, { minLength: SIGN_IN_ATTEMPTS + 1, maxLength: SIGN_IN_ATTEMPTS + 1 }), async (spoofed) => {
      run += 1;
      const headersFor = (attempt) => ({ ...spoofed[attempt], "cf-connecting-ip": `198.51.100.${run}` });
      await useUpSignInAttempts(worker, "spoofed@example.test", headersFor);
      const last = await worker.signIn("spoofed@example.test", password, headersFor(SIGN_IN_ATTEMPTS));
      assert.equal(await rejectedCode(last), "SIGN_IN_REJECTED");
    }),
    { numRuns: 20, endOnFailure: true, examples: [[["1", "2", "3", "4"].map((last) => ({ "x-forwarded-for": `192.0.2.${last}` }))]] },
  );
});

test("IPv6 は同じ /64 の中でアドレスを変えても、ログインの制限をすり抜けられない", async (t) => {
  const worker = await productionWorker(t);
  await worker.createVerifiedUser("ipv6@example.test", "203.0.113.60");

  await useUpSignInAttempts(worker, "ipv6@example.test", (attempt) => ({ "cf-connecting-ip": `2001:db8:0:1::${attempt + 1}` }));

  const sameSubnet = await worker.signIn("ipv6@example.test", password, { "cf-connecting-ip": "2001:db8:0:1:ffff::9" });
  assert.equal(await rejectedCode(sameSubnet), "SIGN_IN_REJECTED");
  await assertAuthenticated(await worker.signIn("ipv6@example.test", password, { "cf-connecting-ip": "2001:db8:0:2::1" }));
});

test("制限に使う IP も、利用者が送った転送ヘッダーの値も、Session に保存しない", async (t) => {
  const worker = await productionWorker(t);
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
