import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { CURRENT_CONSENT_VERSIONS as consents } from "@minori/contracts";
import { Miniflare } from "miniflare";

import { createApp } from "../dist/index.js";
import { nextSourceAddress } from "./helpers/source-address.mjs";

const origin = "http://minori.test";
const secret = "test-only-auth-secret-with-at-least-32-characters";
const password = "safe-test-password-633";
const PATH = "/api/v1/user-preferences/home-apps";

const MIGRATIONS = [
  "0003_better-auth-organization.sql",
  "0004_email-verification-challenges.sql",
  "0005_quick_wallflower.sql",
  "0008_auth-email-rate-limits.sql",
  "0022_consent-records.sql",
  "0025_two-factor.sql",
  "0027_user-preferences.sql",
  "0033_account-deletion.sql",
];

async function applyMigration(database, name) {
  const migration = await readFile(new URL(`../../../packages/db/drizzle/${name}`, import.meta.url), "utf8");
  for (const statement of migration.split("--> statement-breakpoint")) {
    if (statement.trim()) await database.prepare(statement).run();
  }
}

async function createFixture(t) {
  const miniflare = new Miniflare({
    workers: [{
      config: {
        name: "home-app-preferences-test",
        type: "worker",
        compatibilityDate: "2026-09-22",
        compatibilityFlags: ["nodejs_compat"],
        manifest: {
          mainModule: "index.js",
          modulesRoot: process.cwd(),
          modules: { "index.js": { type: "esm", contents: "export default { fetch() { return new Response('ok') } }" } },
        },
        env: { DB: { type: "d1", name: "home-app-preferences-test" } },
      },
    }],
  });
  t.after(() => miniflare.dispose());
  const database = await miniflare.getD1Database("DB");
  for (const name of MIGRATIONS) await applyMigration(database, name);
  const deliveries = [];
  const app = createApp({ sendVerificationEmail: async (delivery) => deliveries.push(delivery) });
  const bindings = {
    APP_ENV: "development",
    AUTH_EMAIL_DELIVERY: "unavailable",
    AUTH_SECRET: secret,
    AUTH_TRUSTED_ORIGIN: "http://localhost:5173",
    DB: database,
    FILES: {},
  };
  const call = (path, options = {}) => app.request(request(path, options), undefined, bindings);
  return { call, database, deliveries };
}

let keySequence = 0;
function request(path, { body, cookie, method = body === undefined ? "GET" : "POST", requestOrigin = origin, idempotencyKey } = {}) {
  const headers = new Headers({ origin: requestOrigin, "cf-connecting-ip": nextSourceAddress() });
  if (body !== undefined) headers.set("content-type", "application/json");
  if (cookie) headers.set("cookie", cookie);
  if (method !== "GET" && path.startsWith("/api/v1/")) {
    keySequence += 1;
    if (idempotencyKey !== null) headers.set("idempotency-key", idempotencyKey ?? `home-pref-test-key-${String(keySequence).padStart(6, "0")}`);
  }
  return new Request(`${origin}${path}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });
}

async function register(fixture, email) {
  const registration = await fixture.call("/api/auth/sign-up/email", {
    body: { name: "Home Teacher", email, password, consents },
  });
  assert.equal(registration.status, 202);
  const token = new URL(fixture.deliveries.at(-1).verificationUrl).searchParams.get("token");
  assert.equal((await fixture.call("/api/auth/verify-email", { body: { token, returnTo: "/login" } })).status, 200);
  return (await fixture.database.prepare("SELECT id FROM user WHERE email = ?").bind(email).first()).id;
}

async function signIn(fixture, email) {
  const response = await fixture.call("/api/auth/sign-in/email", { body: { email, password } });
  assert.equal(response.status, 200);
  return response.headers.get("set-cookie").split(";")[0];
}

function save(fixture, cookie, body, options = {}) {
  return fixture.call(PATH, { cookie, method: "PUT", body, ...options });
}

test("favorites start empty, keep their order across reloads and devices, and can be removed", async (t) => {
  const fixture = await createFixture(t);
  await register(fixture, "favorite633@example.test");
  const cookie = await signIn(fixture, "favorite633@example.test");
  const secondDevice = await signIn(fixture, "favorite633@example.test");

  const initial = await fixture.call(PATH, { cookie });
  assert.equal(initial.status, 200);
  assert.equal(initial.headers.get("cache-control"), "no-store");
  assert.deepEqual(await initial.json(), { favorite_app_ids: [], updated_at: null });

  const added = await save(fixture, cookie, { favorite_app_ids: ["youroku", "mail"] });
  assert.equal(added.status, 200);
  const addedBody = await added.json();
  assert.deepEqual(addedBody.favorite_app_ids, ["youroku", "mail"]);
  assert.ok(!Number.isNaN(Date.parse(addedBody.updated_at)));

  const reordered = await save(fixture, cookie, { favorite_app_ids: ["mail", "geki", "youroku"] });
  assert.equal(reordered.status, 200);
  const fromOtherDevice = await (await fixture.call(PATH, { cookie: secondDevice })).json();
  assert.deepEqual(fromOtherDevice.favorite_app_ids, ["mail", "geki", "youroku"]);

  assert.equal((await save(fixture, cookie, { favorite_app_ids: [] })).status, 200);
  assert.deepEqual((await (await fixture.call(PATH, { cookie })).json()).favorite_app_ids, []);
  assert.equal(
    (await fixture.database.prepare("SELECT COUNT(*) AS count FROM user_preferences").first()).count,
    1,
  );
});

test("unknown app IDs, duplicates and malformed bodies are rejected without changing the saved order", async (t) => {
  const fixture = await createFixture(t);
  await register(fixture, "reject633@example.test");
  const cookie = await signIn(fixture, "reject633@example.test");
  assert.equal((await save(fixture, cookie, { favorite_app_ids: ["nurie"] })).status, 200);

  const cases = [
    [{ favorite_app_ids: ["not-an-app"] }, "存在しないAppはお気に入りにできません。"],
    [{ favorite_app_ids: ["mail", "mail"] }, "同じAppを重ねてお気に入りにできません。"],
    [{ favorite_app_ids: "mail" }, "入力内容を確認してください。"],
    [{ favorite_app_ids: [1] }, "入力内容を確認してください。"],
    [{ favorite_app_ids: ["mail"], organization_id: "org" }, "入力内容を確認してください。"],
    [["mail"], "入力内容を確認してください。"],
  ];
  for (const [body, message] of cases) {
    const response = await save(fixture, cookie, body);
    assert.equal(response.status, 400, JSON.stringify(body));
    assert.deepEqual(await response.json(), { code: "INVALID_HOME_APP_PREFERENCES", message });
  }
  const broken = await save(fixture, cookie, "{");
  assert.equal(broken.status, 400);
  assert.equal((await broken.json()).code, "INVALID_REQUEST");

  assert.deepEqual((await (await fixture.call(PATH, { cookie })).json()).favorite_app_ids, ["nurie"]);
});

test("each user reads and writes only their own preferences", async (t) => {
  const fixture = await createFixture(t);
  const ownerId = await register(fixture, "owner633@example.test");
  const otherId = await register(fixture, "other633@example.test");
  const owner = await signIn(fixture, "owner633@example.test");
  const other = await signIn(fixture, "other633@example.test");

  assert.equal((await save(fixture, owner, { favorite_app_ids: ["seisaku", "illust"] })).status, 200);
  assert.deepEqual((await (await fixture.call(PATH, { cookie: other })).json()).favorite_app_ids, []);

  assert.equal((await save(fixture, other, { favorite_app_ids: ["mail"] })).status, 200);
  assert.deepEqual((await (await fixture.call(PATH, { cookie: owner })).json()).favorite_app_ids, ["seisaku", "illust"]);

  const rows = await fixture.database.prepare("SELECT user_id, home_favorite_app_ids FROM user_preferences ORDER BY user_id").all();
  assert.deepEqual(
    Object.fromEntries(rows.results.map((row) => [row.user_id, JSON.parse(row.home_favorite_app_ids)])),
    { [ownerId]: ["seisaku", "illust"], [otherId]: ["mail"] },
  );
});

test("signed-out, untrusted-origin and keyless writes are refused", async (t) => {
  const fixture = await createFixture(t);
  await register(fixture, "guard633@example.test");
  const cookie = await signIn(fixture, "guard633@example.test");

  assert.equal((await fixture.call(PATH)).status, 401);
  assert.equal((await save(fixture, undefined, { favorite_app_ids: ["mail"] })).status, 401);
  assert.equal((await fixture.call(PATH, { cookie, requestOrigin: "https://attacker.example" })).status, 403);
  assert.equal((await save(fixture, cookie, { favorite_app_ids: ["mail"] }, { requestOrigin: "https://attacker.example" })).status, 403);
  assert.equal((await save(fixture, cookie, { favorite_app_ids: ["mail"] }, { idempotencyKey: null })).status, 400);
  assert.equal((await save(fixture, cookie, { favorite_app_ids: ["mail"] }, { idempotencyKey: "short" })).status, 400);
  assert.equal(
    (await fixture.database.prepare("SELECT COUNT(*) AS count FROM user_preferences").first()).count,
    0,
  );
});

test("stored IDs of apps that no longer exist are dropped when read", async (t) => {
  const fixture = await createFixture(t);
  const userId = await register(fixture, "stale633@example.test");
  const cookie = await signIn(fixture, "stale633@example.test");
  await fixture.database
    .prepare("INSERT INTO user_preferences (user_id, home_favorite_app_ids, updated_at) VALUES (?, ?, ?)")
    .bind(userId, JSON.stringify(["retired-app", "mail", "mail", "geki"]), "2026-12-12T00:00:00.000Z")
    .run();

  assert.deepEqual(await (await fixture.call(PATH, { cookie })).json(), {
    favorite_app_ids: ["mail", "geki"],
    updated_at: "2026-12-12T00:00:00.000Z",
  });
  await assert.rejects(
    fixture.database
      .prepare("INSERT INTO user_preferences (user_id, home_favorite_app_ids, updated_at) VALUES (?, ?, ?)")
      .bind(userId, "{\"mail\":true}", "2026-12-12T00:00:00.000Z")
      .run(),
  );
});
