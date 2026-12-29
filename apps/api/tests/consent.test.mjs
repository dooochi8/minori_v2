import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  CURRENT_CONSENT_VERSIONS as consents,
  EXTERNAL_AI_CONSENT_SCOPE,
  EXTERNAL_AI_CONSENT_VERSION,
} from "@minori/contracts";
import { Miniflare } from "miniflare";

import { Hono } from "hono";

import { createApp } from "../dist/index.js";
import { createConsentGate } from "../dist/transport/consent/gate.js";
import { assertAuthenticated, assertSignedOut } from "./helpers/session-assertions.mjs";
import { nextSourceAddress } from "./helpers/source-address.mjs";

const origin = "http://minori.test";
const secret = "test-only-auth-secret-with-at-least-32-characters";
const password = "safe-test-password-563";
const CONSENT_REQUIRED = {
  code: "CONSENT_REQUIRED",
  message: "利用規約とプライバシーポリシーへの同意が必要です。",
};

const MIGRATIONS = [
  "0003_better-auth-organization.sql",
  "0004_email-verification-challenges.sql",
  "0005_quick_wallflower.sql",
  "0008_auth-email-rate-limits.sql",
  "0022_consent-records.sql",
  "0025_two-factor.sql",
  "0032_feedback-submissions.sql",
  "0033_account-deletion.sql",
  "0034_external-ai-consent.sql",
];

async function applyMigration(database, name) {
  const migration = await readFile(new URL(`../../../packages/db/drizzle/${name}`, import.meta.url), "utf8");
  for (const statement of migration.split("--> statement-breakpoint")) {
    if (statement.trim()) await database.prepare(statement).run();
  }
}

async function createFixture(t, migrations = MIGRATIONS) {
  const miniflare = new Miniflare({
    workers: [{
      config: {
        name: "consent-test",
        type: "worker",
        compatibilityDate: "2026-09-22",
        compatibilityFlags: ["nodejs_compat"],
        manifest: {
          mainModule: "index.js",
          modulesRoot: process.cwd(),
          modules: { "index.js": { type: "esm", contents: "export default { fetch() { return new Response('ok') } }" } },
        },
        env: { DB: { type: "d1", name: "consent-test" } },
      },
    }],
  });
  t.after(() => miniflare.dispose());
  const database = await miniflare.getD1Database("DB");
  for (const name of migrations) await applyMigration(database, name);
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
  return { app, bindings, call, database, deliveries };
}

let keySequence = 0;
function request(path, { body, cookie, method = body === undefined ? "GET" : "POST", requestOrigin = origin, idempotencyKey } = {}) {
  const headers = new Headers({ origin: requestOrigin, "cf-connecting-ip": nextSourceAddress() });
  if (body !== undefined) headers.set("content-type", "application/json");
  if (cookie) headers.set("cookie", cookie);
  if (method === "POST" && path.startsWith("/api/v1/")) {
    keySequence += 1;
    headers.set("idempotency-key", idempotencyKey ?? `consent-test-key-${String(keySequence).padStart(6, "0")}`);
  }
  return new Request(`${origin}${path}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function register(fixture, email, registrationConsents = consents) {
  const registration = await fixture.call("/api/auth/sign-up/email", {
    body: { name: "Consent Teacher", email, password, consents: registrationConsents },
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

function termsBody(version = consents.terms) {
  return { purpose: "terms_privacy", resource_scope: "terms", consent_version: version };
}

function privacyBody(version = consents.privacy) {
  return { purpose: "terms_privacy", resource_scope: "privacy", consent_version: version };
}

test("registration consent is listed only to its owner and opens the normal API", async (t) => {
  const fixture = await createFixture(t);
  const userId = await register(fixture, "owner563@example.test");
  await register(fixture, "other563@example.test");
  const cookie = await signIn(fixture, "owner563@example.test");
  const otherCookie = await signIn(fixture, "other563@example.test");

  await assertAuthenticated(await fixture.call("/api/auth/get-session", { cookie }));
  assert.equal((await fixture.call("/api/v1/features", { cookie })).status, 200);

  const listed = await fixture.call("/api/v1/consents", { cookie });
  assert.equal(listed.status, 200);
  assert.equal(listed.headers.get("cache-control"), "no-store");
  const { consents: records } = await listed.json();
  assert.deepEqual(
    records.map(({ purpose, actor_user_id, resource_scope, consent_version, withdrawn_at }) => ({
      purpose, actor_user_id, resource_scope, consent_version, withdrawn_at,
    })).sort((a, b) => a.resource_scope.localeCompare(b.resource_scope)),
    [
      { purpose: "terms_privacy", actor_user_id: userId, resource_scope: "privacy", consent_version: consents.privacy, withdrawn_at: null },
      { purpose: "terms_privacy", actor_user_id: userId, resource_scope: "terms", consent_version: consents.terms, withdrawn_at: null },
    ],
  );
  for (const record of records) {
    assert.deepEqual(Object.keys(record).sort(), ["actor_user_id", "consent_version", "id", "purpose", "recorded_at", "resource_scope", "withdrawn_at"]);
    assert.ok(!Number.isNaN(Date.parse(record.recorded_at)));
  }

  const otherList = await (await fixture.call("/api/v1/consents", { cookie: otherCookie })).json();
  assert.ok(otherList.consents.every((record) => record.actor_user_id !== userId));
  const foreignWithdraw = await fixture.call(`/api/v1/consents/${records[0].id}/withdraw`, { cookie: otherCookie, body: {} });
  assert.equal(foreignWithdraw.status, 404);
  assert.equal(
    (await fixture.database.prepare("SELECT COUNT(*) AS count FROM consent_records WHERE withdrawn_at_ms IS NOT NULL").first()).count,
    0,
  );
  assert.equal((await fixture.call("/api/v1/consents")).status, 401);
});

test("external AI consent keeps purpose, version and time, needs the current terms, and withdraws without logging out", async (t) => {
  const fixture = await createFixture(t);
  const userId = await register(fixture, "external733@example.test");
  const cookie = await signIn(fixture, "external733@example.test");
  const external = { purpose: "external_ai", resource_scope: EXTERNAL_AI_CONSENT_SCOPE, consent_version: EXTERNAL_AI_CONSENT_VERSION };

  const outdated = await fixture.call("/api/v1/consents", { cookie, body: { ...external, consent_version: "2026-12-16.google" } });
  assert.equal(outdated.status, 409);
  assert.equal((await outdated.json()).code, "CONSENT_VERSION_OUTDATED");
  assert.equal((await fixture.call("/api/v1/consents", { cookie, body: { ...external, resource_scope: "terms" } })).status, 400);

  const created = await fixture.call("/api/v1/consents", { cookie, body: external });
  assert.equal(created.status, 201);
  const record = await created.json();
  assert.deepEqual(
    { purpose: record.purpose, actor_user_id: record.actor_user_id, resource_scope: record.resource_scope, consent_version: record.consent_version, withdrawn_at: record.withdrawn_at },
    { ...external, actor_user_id: userId, withdrawn_at: null },
  );
  assert.ok(!Number.isNaN(Date.parse(record.recorded_at)));
  const again = await fixture.call("/api/v1/consents", { cookie, body: external });
  assert.equal(again.status, 201);
  assert.equal((await again.json()).id, record.id);

  const withdrawn = await fixture.call(`/api/v1/consents/${record.id}/withdraw`, { cookie, body: {} });
  assert.equal(withdrawn.status, 200);
  assert.equal(withdrawn.headers.get("set-cookie"), null);
  const withdrawnRecord = await withdrawn.json();
  assert.equal(withdrawnRecord.id, record.id);
  assert.ok(!Number.isNaN(Date.parse(withdrawnRecord.withdrawn_at)));
  await assertAuthenticated(await fixture.call("/api/auth/get-session", { cookie }));
  const listed = (await (await fixture.call("/api/v1/consents", { cookie })).json()).consents.filter((item) => item.purpose === "external_ai");
  assert.deepEqual(listed.map((item) => [item.id, item.consent_version, item.withdrawn_at !== null]), [[record.id, EXTERNAL_AI_CONSENT_VERSION, true]]);

  const terms = (await (await fixture.call("/api/v1/consents", { cookie })).json()).consents.find((item) => item.resource_scope === "terms");
  assert.equal((await fixture.call(`/api/v1/consents/${terms.id}/withdraw`, { cookie, body: {} })).status, 200);
  const reSignedIn = await signIn(fixture, "external733@example.test");
  const blocked = await fixture.call("/api/v1/consents", { cookie: reSignedIn, body: external });
  assert.equal(blocked.status, 403);
  assert.deepEqual(await blocked.json(), CONSENT_REQUIRED);
});

test("withdrawing logs out everywhere and blocks the API until the user agrees again", async (t) => {
  const fixture = await createFixture(t);
  const userId = await register(fixture, "withdraw563@example.test");
  const cookie = await signIn(fixture, "withdraw563@example.test");
  const secondDevice = await signIn(fixture, "withdraw563@example.test");
  const { consents: records } = await (await fixture.call("/api/v1/consents", { cookie })).json();
  const terms = records.find((record) => record.resource_scope === "terms");

  const untrusted = await fixture.call(`/api/v1/consents/${terms.id}/withdraw`, { cookie, body: {}, requestOrigin: "https://attacker.example" });
  assert.equal(untrusted.status, 403);
  const withoutKey = await fixture.app.request(new Request(`${origin}/api/v1/consents/${terms.id}/withdraw`, {
    method: "POST", headers: { origin, cookie, "content-type": "application/json" }, body: "{}",
  }), undefined, fixture.bindings);
  assert.equal(withoutKey.status, 400);

  const withdrawn = await fixture.call(`/api/v1/consents/${terms.id}/withdraw`, { cookie, body: {} });
  assert.equal(withdrawn.status, 200);
  const withdrawnBody = await withdrawn.json();
  assert.equal(withdrawnBody.id, terms.id);
  assert.ok(withdrawnBody.withdrawn_at !== null);
  assert.match(withdrawn.headers.get("set-cookie") ?? "", /Max-Age=0/u);
  assert.equal(
    (await fixture.database.prepare("SELECT COUNT(*) AS count FROM session WHERE user_id = ?").bind(userId).first()).count,
    0,
  );
  for (const revoked of [cookie, secondDevice]) {
    await assertSignedOut(await fixture.call("/api/auth/get-session", { cookie: revoked }));
  }

  const account = await fixture.database.prepare("SELECT status FROM user_account_states WHERE user_id = ?").bind(userId).first();
  assert.equal(account.status, "active");

  const returning = await signIn(fixture, "withdraw563@example.test");
  const blockedSession = await fixture.call("/api/auth/get-session", { cookie: returning });
  assert.equal(blockedSession.status, 403);
  assert.deepEqual(await blockedSession.json(), CONSENT_REQUIRED);
  const blockedFeatures = await fixture.call("/api/v1/features", { cookie: returning });
  assert.equal(blockedFeatures.status, 403);
  assert.deepEqual(await blockedFeatures.json(), CONSENT_REQUIRED);
  assert.equal((await fixture.call("/api/v1/organizations", { cookie: returning })).status, 403);

  const agreedTerms = await fixture.call("/api/v1/consents", { cookie: returning, body: termsBody() });
  assert.equal(agreedTerms.status, 201);
  assert.notEqual((await agreedTerms.json()).id, terms.id);
  await assertAuthenticated(await fixture.call("/api/auth/get-session", { cookie: returning }));
  assert.equal((await fixture.call("/api/v1/features", { cookie: returning })).status, 200);

  const history = await fixture.database
    .prepare("SELECT resource_scope, withdrawn_at_ms IS NOT NULL AS withdrawn FROM consent_records WHERE user_id = ? ORDER BY resource_scope, recorded_at_ms, withdrawn DESC")
    .bind(userId)
    .all();
  assert.deepEqual(history.results.map((row) => [row.resource_scope, row.withdrawn]), [
    ["privacy", 0],
    ["terms", 1],
    ["terms", 0],
  ]);

  const repeatWithdraw = await fixture.call(`/api/v1/consents/${terms.id}/withdraw`, { cookie: returning, body: {} });
  assert.equal(repeatWithdraw.status, 200);
  assert.equal((await repeatWithdraw.json()).withdrawn_at, withdrawnBody.withdrawn_at);
  assert.equal(repeatWithdraw.headers.get("set-cookie"), null);
  await assertAuthenticated(await fixture.call("/api/auth/get-session", { cookie: returning }));
});

test("a newer document version requires consent again on the next login", async (t) => {
  const fixture = await createFixture(t);
  const userId = await register(fixture, "version563@example.test");
  await fixture.database.batch([
    fixture.database.prepare("UPDATE consent_records SET withdrawn_at_ms = recorded_at_ms WHERE user_id = ?").bind(userId),
    fixture.database
      .prepare("INSERT INTO consent_records (id, user_id, purpose, resource_scope, consent_version, recorded_at_ms) VALUES ('old-terms', ?1, 'terms_privacy', 'terms', '2000-01-01', 1), ('old-privacy', ?1, 'terms_privacy', 'privacy', '2000-01-01', 1)")
      .bind(userId),
  ]);
  const cookie = await signIn(fixture, "version563@example.test");
  assert.equal((await fixture.call("/api/auth/get-session", { cookie })).status, 403);
  assert.equal((await fixture.call("/api/v1/features", { cookie })).status, 403);

  const stale = await fixture.call("/api/v1/consents", { cookie, body: termsBody("2000-01-01") });
  assert.equal(stale.status, 409);
  assert.equal((await stale.json()).code, "CONSENT_VERSION_OUTDATED");
  const unsupported = await fixture.call("/api/v1/consents", {
    cookie,
    body: { purpose: "support_view", resource_scope: "conversation", consent_version: "1" },
  });
  assert.equal(unsupported.status, 400);
  const extraField = await fixture.call("/api/v1/consents", { cookie, body: { ...termsBody(), ip: "203.0.113.1" } });
  assert.equal(extraField.status, 400);

  const first = await fixture.call("/api/v1/consents", { cookie, body: termsBody(), idempotencyKey: "version-terms-0001" });
  const replay = await fixture.call("/api/v1/consents", { cookie, body: termsBody(), idempotencyKey: "version-terms-0001" });
  assert.equal(first.status, 201);
  assert.equal(replay.status, 201);
  assert.equal((await first.json()).id, (await replay.json()).id);
  assert.equal((await fixture.call("/api/auth/get-session", { cookie })).status, 403);

  assert.equal((await fixture.call("/api/v1/consents", { cookie, body: privacyBody() })).status, 201);
  await assertAuthenticated(await fixture.call("/api/auth/get-session", { cookie }));
  assert.equal((await fixture.call("/api/v1/features", { cookie })).status, 200);
});

test("consent records are append-only and keep no document text or network data", async (t) => {
  const fixture = await createFixture(t);
  const userId = await register(fixture, "append563@example.test");
  const columns = await fixture.database.prepare("SELECT name FROM pragma_table_info('consent_records') ORDER BY cid").all();
  assert.deepEqual(columns.results.map((row) => row.name), [
    "id", "user_id", "purpose", "resource_scope", "consent_version", "recorded_at_ms", "withdrawn_at_ms",
  ]);
  const record = await fixture.database.prepare("SELECT id FROM consent_records WHERE user_id = ? AND resource_scope = 'terms'").bind(userId).first();

  await assert.rejects(
    fixture.database.prepare("UPDATE consent_records SET consent_version = 'forged' WHERE id = ?").bind(record.id).run(),
    /CONSENT_RECORD_APPEND_ONLY/u,
  );
  await assert.rejects(
    fixture.database.prepare("DELETE FROM consent_records WHERE id = ?").bind(record.id).run(),
    /CONSENT_RECORD_APPEND_ONLY/u,
  );
  await fixture.database.prepare("UPDATE consent_records SET withdrawn_at_ms = recorded_at_ms + 1 WHERE id = ?").bind(record.id).run();
  await assert.rejects(
    fixture.database.prepare("UPDATE consent_records SET withdrawn_at_ms = NULL WHERE id = ?").bind(record.id).run(),
    /CONSENT_RECORD_APPEND_ONLY/u,
  );
  await fixture.database.prepare("DELETE FROM user WHERE id = ?").bind(userId).run();
  assert.equal((await fixture.database.prepare("SELECT COUNT(*) AS count FROM consent_records").first()).count, 0);
});

test("a failed registration consent write still accepts the account and the gate asks for consent", async (t) => {
  const fixture = await createFixture(t, MIGRATIONS.filter((name) => name !== "0022_consent-records.sql" && name !== "0034_external-ai-consent.sql"));
  const registration = await fixture.call("/api/auth/sign-up/email", {
    body: { name: "Consent Teacher", email: "hookfail563@example.test", password, consents },
  });
  assert.equal(registration.status, 202);
  assert.equal((await registration.json()).status, "verification_required");
  await applyMigration(fixture.database, "0022_consent-records.sql");
  await applyMigration(fixture.database, "0034_external-ai-consent.sql");
  const token = new URL(fixture.deliveries.at(-1).verificationUrl).searchParams.get("token");
  assert.equal((await fixture.call("/api/auth/verify-email", { body: { token, returnTo: "/login" } })).status, 200);
  const cookie = await signIn(fixture, "hookfail563@example.test");
  const session = await fixture.call("/api/auth/get-session", { cookie });
  assert.equal(session.status, 403);
  assert.deepEqual(await session.json(), CONSENT_REQUIRED);
});

test("the consent gate stops the request when the session cannot be resolved", async () => {
  const app = new Hono();
  let reached = false;
  app.use("/api/v1/*", createConsentGate(async () => {
    throw new Error("session store unavailable");
  }));
  app.get("/api/v1/organizations", (context) => {
    reached = true;
    return context.json({ organizations: [] });
  });

  const response = await app.request("/api/v1/organizations", {}, { DB: {} });

  assert.equal(response.status, 503);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), {
    code: "CONSENT_UNAVAILABLE",
    message: "同意の記録を現在利用できません。",
  });
  assert.equal(reached, false);
});
