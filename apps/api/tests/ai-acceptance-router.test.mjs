import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { Miniflare } from "miniflare";

import {
  createAiAcceptanceRouter,
} from "../dist/transport/ai-runs/acceptance-router.js";
import {
  createDurableAiRepository,
  DurableAiRepositoryError,
} from "../dist/domain/ai/persistence.js";
import { readAiAuthorizationSnapshot } from "../dist/domain/ai/authorization.js";
import { createJstMonthlyPeriod } from "../dist/domain/usage/index.js";
import { EXTERNAL_AI_CONSENT_SCOPE, EXTERNAL_AI_CONSENT_VERSION } from "@minori/contracts";
import { externalAiConsentStatement } from "./helpers/external-ai-consent.mjs";

const ORIGIN = "http://minori.test";
const NOW = 1_800_000_000_000;
const ACCEPTED_AT = new Date(NOW).toISOString();
const MIGRATIONS = [
  "0000_audit-logs-base.sql",
  "0001_audit-log-targets.sql",
  "0002_audit-log-constraints.sql",
  "0003_better-auth-organization.sql",
  "0004_email-verification-challenges.sql",
  "0005_quick_wallflower.sql",
  "0006_rich_nehzno.sql",
  "0007_rich_sharon_carter.sql",
  "0008_auth-email-rate-limits.sql",
  "0009_magenta_adam_destine.sql",
  "0010_classy_shiva.sql",
  "0011_goofy_wrecker.sql",
  "0014_easy_ted_forrester.sql",
  "0018_fair_dexter_bennett.sql",
  "0022_consent-records.sql",
  "0023_organization-retention-policies.sql",
  "0025_two-factor.sql",
  "0026_platform-operators.sql",
  "0029_organization-applications.sql",
  "0030_organization-feature-suspensions.sql",
  "0032_feedback-submissions.sql",
  "0034_external-ai-consent.sql",
  "0036_organization-quota-grants.sql",
];

async function applyMigrations(database) {
  for (const name of MIGRATIONS) {
    const migration = await readFile(
      new URL(`../../../packages/db/drizzle/${name}`, import.meta.url),
      "utf8",
    );
    for (const statement of migration.split("--> statement-breakpoint")) {
      if (statement.trim()) await database.prepare(statement).run();
    }
  }
}

function serverConfig(overrides = {}) {
  return {
    features: {
      mail: {
        providerId: "provider-mail",
        modelId: "model-mail",
        userCreditUnit: "generation_credit",
        reservedUserCredits: 1,
        reservedProviderCostJpyMicros: 100,
        userCreditLimit: 5,
        providerCostJpyMicrosLimit: 1_000,
        validateInput: (input) => typeof input.subject === "string",
      },
    },
    ...overrides,
  };
}

async function createFixture(t, options = {}) {
  const name = `ai-acceptance-${crypto.randomUUID()}`;
  const miniflare = new Miniflare({
    workers: [
      {
        config: {
          name,
          type: "worker",
          compatibilityDate: "2026-09-21",
          compatibilityFlags: ["nodejs_compat"],
          manifest: {
            mainModule: "index.js",
            modulesRoot: process.cwd(),
            modules: {
              "index.js": {
                type: "esm",
                contents: "export default { fetch() { return new Response('ok') } }",
              },
            },
          },
          env: { DB: { type: "d1", name } },
        },
      },
    ],
  });
  t.after(() => miniflare.dispose());
  const database = await miniflare.getD1Database("DB");
  await applyMigrations(database);
  await database.batch([
    database
      .prepare(
        "INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES ('user-a', 'A先生', 'a@example.test', 1, ?, ?)",
      )
      .bind(NOW, NOW),
    database
      .prepare(
        "INSERT INTO session (id, expires_at, token, created_at, updated_at, user_id) VALUES ('session-a', ?, 'secret-session-token', ?, ?, 'user-a')",
      )
      .bind(NOW + 60_000, NOW, NOW),
    database
      .prepare(
        "INSERT INTO organization (id, name, slug, created_at) VALUES ('garden-a', 'ひかり園', 'hikari', ?)",
      )
      .bind(NOW),
    database
      .prepare(
        "INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES ('membership-a', 'garden-a', 'user-a', 'owner', ?)",
      )
      .bind(NOW),
    database
      .prepare(
        "INSERT INTO organization_states (organization_id, status, version, created_at_ms, updated_at_ms) VALUES ('garden-a', 'active', 1, ?, ?)",
      )
      .bind(NOW, NOW),
    database
      .prepare(
        "INSERT INTO membership_states (member_id, organization_id, user_id, status, version, created_at_ms, updated_at_ms) VALUES ('membership-a', 'garden-a', 'user-a', 'active', 1, ?, ?)",
      )
      .bind(NOW, NOW),
  ]);
  if (options.externalAiConsent !== false) await externalAiConsentStatement(database, "user-a", NOW).run();

  const bindings = { DB: database };
  const routeOptions = {
    getVerifiedSession: async () =>
      options.session === null
        ? null
        : (options.session ?? { sessionId: "session-a", userId: "user-a" }),
    isTrustedOrigin: (request) =>
      options.trustedOrigin === undefined
        ? request.headers.get("origin") === ORIGIN
        : options.trustedOrigin,
    readJson: async (request) => {
      if (request.headers.get("x-test-bounded") === "reject") {
        throw new Error("body exceeds 4KiB");
      }
      return request.json();
    },
    serverConfig:
      options.serverConfig === undefined ? serverConfig() : options.serverConfig,
    now: () => NOW,
  };
  const router = createAiAcceptanceRouter(routeOptions);
  return { database, bindings, router, routeOptions, miniflare };
}

function request(
  body,
  { key = "request-key-000001", origin = ORIGIN, headers = {}, rawBody } = {},
) {
  const requestHeaders = new Headers({
    origin,
    "content-type": "application/json",
    "idempotency-key": key,
    ...headers,
  });
  return new Request(`${ORIGIN}/organizations/garden-a/ai-runs`, {
    method: "POST",
    headers: requestHeaders,
    body: rawBody ?? JSON.stringify(body),
  });
}

async function call(fixture, body, options) {
  return fixture.router.request(
    request(body, options),
    undefined,
    fixture.bindings,
  );
}

const validBody = {
  feature_id: "mail",
  input: { subject: "お知らせ", body: "本文" },
};

test("AI受付はRun+Usage+outbox+private inputを同一受付で保存する", async (t) => {
  const fixture = await createFixture(t);
  const response = await call(fixture, validBody);
  assert.equal(response.status, 202);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const receipt = await response.json();
  assert.match(receipt.run_id, /^[0-9a-f-]{36}$/u);
  assert.equal(receipt.status, "queued");
  assert.equal(receipt.conversation_id, null);
  assert.equal(receipt.turn_id, null);
  assert.equal(receipt.parent_run_id, null);

  const rows = await fixture.database
    .prepare(
      "SELECT (SELECT COUNT(*) FROM ai_runs) AS runs, (SELECT COUNT(*) FROM ai_attempts) AS attempts, (SELECT COUNT(*) FROM ai_run_events) AS events, (SELECT COUNT(*) FROM ai_dispatch_outbox) AS outbox, (SELECT COUNT(*) FROM quota_reservations) AS reservations, (SELECT COUNT(*) FROM ai_run_inputs) AS inputs",
    )
    .first();
  assert.deepEqual(rows, {
    runs: 1,
    attempts: 1,
    events: 1,
    outbox: 1,
    reservations: 1,
    inputs: 1,
  });
  const storedInput = await fixture.database
    .prepare("SELECT input_json, organization_id, user_id, retention_expires_at FROM ai_run_inputs")
    .first();
  assert.equal(storedInput.organization_id, "garden-a");
  assert.equal(storedInput.user_id, "user-a");
  assert.equal(storedInput.retention_expires_at, "2028-01-15T08:00:00.000Z");
  assert.deepEqual(JSON.parse(storedInput.input_json), {
    feature_id: "mail",
    file_ids: [],
    input: { body: "本文", subject: "お知らせ" },
  });
  assert.equal(
    (
      await fixture.database
        .prepare("SELECT payload_json FROM ai_run_events")
        .first()
    ).payload_json,
    "{}",
  );
  assert.doesNotMatch(JSON.stringify(receipt), /お知らせ|本文/u);
});

test("AI受付は園の会話保持期間で入力本文の保持期限を決める", async (t) => {
  const fixture = await createFixture(t);
  await fixture.database
    .prepare("INSERT INTO organization_retention_policies (organization_id, conversation_days, version, updated_at) VALUES ('garden-a', 30, 1, ?)")
    .bind(ACCEPTED_AT)
    .run();
  const response = await call(fixture, validBody, { key: "request-key-retention-30" });
  assert.equal(response.status, 202);
  const stored = await fixture.database.prepare("SELECT retention_expires_at FROM ai_run_inputs").first();
  assert.equal(stored.retention_expires_at, new Date(NOW + 30 * 86_400_000).toISOString());
});

test("AI受付は期限を決めた後に保持期間が変わったら保存せず503で再送を促す", async (t) => {
  const fixture = await createFixture(t);
  const database = fixture.database;
  let raced = false;
  fixture.bindings.DB = {
    prepare: (statement) => database.prepare(statement),
    async batch(statements) {
      if (!raced) {
        raced = true;
        await database
          .prepare("INSERT INTO organization_retention_policies (organization_id, conversation_days, version, updated_at) VALUES ('garden-a', 30, 1, ?)")
          .bind(new Date(NOW).toISOString())
          .run();
      }
      return database.batch(statements);
    },
  };
  const response = await call(fixture, validBody);
  assert.equal(response.status, 503);
  assert.equal((await response.json()).code, "AI_UNAVAILABLE");
  const rows = await database
    .prepare("SELECT (SELECT COUNT(*) FROM ai_runs) AS runs, (SELECT COUNT(*) FROM ai_run_inputs) AS inputs, (SELECT COUNT(*) FROM quota_reservations) AS reservations")
    .first();
  assert.deepEqual(rows, { runs: 0, inputs: 0, reservations: 0 });
  const retried = await call(fixture, validBody);
  assert.equal(retried.status, 202);
  const stored = await database.prepare("SELECT retention_expires_at FROM ai_run_inputs").first();
  assert.equal(stored.retention_expires_at, new Date(NOW + 30 * 86_400_000).toISOString());
});

test("同一key同一payloadは同じRunを返し、異payloadは409で追加保存しない", async (t) => {
  const fixture = await createFixture(t);
  const first = await call(fixture, validBody, { key: "request-key-000002" });
  const firstReceipt = await first.json();
  const duplicate = await call(fixture, validBody, { key: "request-key-000002" });
  assert.equal(duplicate.status, 202);
  assert.equal((await duplicate.json()).run_id, firstReceipt.run_id);

  const conflict = await call(
    fixture,
    { feature_id: "mail", input: { subject: "別本文" } },
    { key: "request-key-000002" },
  );
  assert.equal(conflict.status, 409);
  assert.equal((await conflict.json()).code, "IDEMPOTENCY_CONFLICT");
  const counts = await fixture.database
    .prepare("SELECT COUNT(*) AS runs, (SELECT COUNT(*) FROM ai_run_inputs) AS inputs FROM ai_runs")
    .first();
  assert.deepEqual(counts, { runs: 1, inputs: 1 });
});

test("HTTP冪等再送はprivate inputの欠損・不一致を202として隠さない", async (t) => {
  const missing = await createFixture(t);
  const missingKey = "request-key-input-missing";
  const missingFirst = await call(missing, validBody, { key: missingKey });
  const missingReceipt = await missingFirst.json();
  await missing.database
    .prepare("DELETE FROM ai_run_inputs WHERE run_id = ?1")
    .bind(missingReceipt.run_id)
    .run();
  const missingRetry = await call(missing, validBody, { key: missingKey });
  assert.equal(missingRetry.status, 503);

  const mismatched = await createFixture(t);
  const mismatchedKey = "request-key-input-mismatch";
  const mismatchedFirst = await call(mismatched, validBody, { key: mismatchedKey });
  const mismatchedReceipt = await mismatchedFirst.json();
  await mismatched.database
    .prepare("UPDATE ai_run_inputs SET input_json = ?1 WHERE run_id = ?2")
    .bind('{"feature_id":"mail","file_ids":[],"input":{"subject":"tampered"}}', mismatchedReceipt.run_id)
    .run();
  const mismatchedRetry = await call(mismatched, validBody, { key: mismatchedKey });
  assert.equal(mismatchedRetry.status, 503);
});

test("受付境界はOrigin、Session、添付認可、入力なりすまし、4KiBをfail-closedする", async (t) => {
  const fixture = await createFixture(t);
  assert.equal(
    (await call(fixture, validBody, { origin: "https://attacker.example" })).status,
    403,
  );

  const anonymous = await createFixture(t, { session: null });
  assert.equal((await call(anonymous, validBody)).status, 401);

  const attached = await call(fixture, { ...validBody, file_ids: ["file-1"] });
  assert.equal(attached.status, 503);
  assert.equal((await attached.json()).code, "AI_FILE_INPUT_UNAVAILABLE");

  const spoofed = await call(fixture, {
    feature_id: "mail",
    input: { subject: "x", actor: "user-b" },
  });
  assert.equal(spoofed.status, 400);

  const bounded = await call(
    fixture,
    validBody,
    { key: "request-key-bounded", headers: { "x-test-bounded": "reject" } },
  );
  assert.equal(bounded.status, 400);
  assert.equal((await bounded.json()).code, "INVALID_REQUEST");
});

test("入力のunsafe整数はraw JSONの値差を安全に拒否し、safe整数差は409にする", async (t) => {
  const unsafe = await createFixture(t);
  for (const rawInteger of ["9007199254740992", "9007199254740993"]) {
    const response = await call(
      unsafe,
      undefined,
      {
        key: "request-key-unsafe-number",
        rawBody: `{"feature_id":"mail","input":{"subject":"x","count":${rawInteger}}}`,
      },
    );
    assert.equal(response.status, 400);
  }
  assert.deepEqual(
    await unsafe.database
      .prepare(
        "SELECT (SELECT COUNT(*) FROM ai_runs) AS runs, (SELECT COUNT(*) FROM quota_reservations) AS reservations",
      )
      .first(),
    { runs: 0, reservations: 0 },
  );

  const safe = await createFixture(t);
  const first = await call(
    safe,
    undefined,
    {
      key: "request-key-safe-number",
      rawBody: '{"feature_id":"mail","input":{"subject":"x","count":9007199254740991}}',
    },
  );
  assert.equal(first.status, 202);
  const conflict = await call(
    safe,
    undefined,
    {
      key: "request-key-safe-number",
      rawBody: '{"feature_id":"mail","input":{"subject":"x","count":9007199254740990}}',
    },
  );
  assert.equal(conflict.status, 409);
  assert.deepEqual(
    await safe.database
      .prepare(
        "SELECT (SELECT COUNT(*) FROM ai_runs) AS runs, (SELECT COUNT(*) FROM quota_reservations) AS reservations",
      )
      .first(),
    { runs: 1, reservations: 1 },
  );
});

test("未設定featureは503、feature validator拒否は400、quota超過は429", async (t) => {
  const unavailable = await createFixture(t, { serverConfig: { features: {} } });
  assert.equal((await call(unavailable, validBody)).status, 503);
  const malformed = await createFixture(t, { serverConfig: { features: null } });
  assert.equal((await call(malformed, validBody)).status, 503);

  const rejected = await createFixture(t, {
    serverConfig: {
      features: {
        mail: { ...serverConfig().features.mail, validateInput: () => false },
      },
    },
  });
  assert.equal((await call(rejected, validBody)).status, 400);

  const quota = await createFixture(t, {
    serverConfig: {
      features: {
        mail: {
          ...serverConfig().features.mail,
          userCreditLimit: 1,
          providerCostJpyMicrosLimit: 100,
        },
      },
    },
  });
  assert.equal((await call(quota, validBody, { key: "request-key-quota-1" })).status, 202);
  const over = await call(quota, validBody, { key: "request-key-quota-2" });
  assert.equal(over.status, 429);
  assert.equal((await over.json()).code, "QUOTA_EXCEEDED");
});

test("preflight後に所属versionが変わるとatomic guardが全体をrollbackする", async (t) => {
  const fixture = await createFixture(t);
  const checked = await readAiAuthorizationSnapshot(fixture.database, {
    sessionId: "session-a",
    userId: "user-a",
    organizationId: "garden-a",
    nowEpochMs: NOW,
  });
  assert.equal(checked.ok, true);
  await fixture.database
    .prepare("UPDATE membership_states SET version = version + 1, updated_at_ms = ?1 WHERE member_id = ?2")
    .bind(NOW + 1, "membership-a")
    .run();

  const repository = createDurableAiRepository(fixture.database);
  await assert.rejects(
    repository.acceptRun({
      organizationId: "garden-a",
      userId: "user-a",
      featureId: "mail",
      operation: "form-run:mail",
      idempotencyKey: "request-key-atomic",
      payloadFingerprint: "fingerprint-atomic",
      acceptedAt: ACCEPTED_AT,
      providerId: "provider-mail",
      modelId: "model-mail",
      inputJson: '{"feature_id":"mail","file_ids":[],"input":{"subject":"x"}}',
      inputRetention: { expiresAt: "2028-01-15T08:00:00.000Z", days: 365, decidedAt: "2027-01-01T00:00:00.000Z" },
      authorization: checked.snapshot,
      usage: {
        userCreditLimit: 5,
        providerCostJpyMicrosLimit: 1_000,
        reservation: {
          period: createJstMonthlyPeriod(2027, 1),
          userCreditUnit: "generation_credit",
          reservedUserCredits: 1,
          reservedProviderCostJpyMicros: 100,
        },
      },
    }),
    (error) =>
      error instanceof DurableAiRepositoryError && error.code === "AUTHORIZATION_CONFLICT",
  );
  const rows = await fixture.database
    .prepare(
      "SELECT (SELECT COUNT(*) FROM ai_runs) AS runs, (SELECT COUNT(*) FROM ai_run_inputs) AS inputs, (SELECT COUNT(*) FROM quota_reservations) AS reservations",
    )
    .first();
  assert.deepEqual(rows, { runs: 0, inputs: 0, reservations: 0 });
});

test("repositoryはauthorization snapshotの園・本人・時刻不一致と、期限切れ・版のない控えを副作用前に拒否する", async (t) => {
  const fixture = await createFixture(t);
  const checked = await readAiAuthorizationSnapshot(fixture.database, {
    sessionId: "session-a",
    userId: "user-a",
    organizationId: "garden-a",
    nowEpochMs: NOW,
  });
  assert.equal(checked.ok, true);
  const base = {
    organizationId: "garden-a",
    userId: "user-a",
    featureId: "mail",
    operation: "form-run:mail",
    idempotencyKey: "request-key-auth-match",
    payloadFingerprint: "fingerprint-auth-match",
    acceptedAt: ACCEPTED_AT,
    providerId: "provider-mail",
    modelId: "model-mail",
    inputJson: '{"feature_id":"mail","file_ids":[],"input":{"subject":"x"}}',
    inputRetention: { expiresAt: "2028-01-15T08:00:00.000Z", days: 365, decidedAt: "2027-01-01T00:00:00.000Z" },
    usage: {
      userCreditLimit: 5,
      providerCostJpyMicrosLimit: 1_000,
      reservation: {
        period: createJstMonthlyPeriod(2027, 1),
        userCreditUnit: "generation_credit",
        reservedUserCredits: 1,
        reservedProviderCostJpyMicros: 100,
      },
    },
  };
  for (const authorization of [
    { ...checked.snapshot, organizationId: "garden-other" },
    { ...checked.snapshot, userId: "user-other" },
    { ...checked.snapshot, nowEpochMs: NOW - 1 },
    { ...checked.snapshot, sessionExpiresAt: NOW },
    { ...checked.snapshot, sessionCreatedAt: 0 },
    { ...checked.snapshot, userStateVersion: 0 },
    { ...checked.snapshot, organizationStateVersion: 0 },
    { ...checked.snapshot, membershipStateVersion: 0 },
  ]) {
    await assert.rejects(
      createDurableAiRepository(fixture.database).acceptRun({
        ...base,
        authorization,
      }),
      (error) =>
        error instanceof DurableAiRepositoryError && error.code === "INVALID_INPUT",
    );
  }
  assert.deepEqual(
    await fixture.database
      .prepare(
        "SELECT (SELECT COUNT(*) FROM ai_runs) AS runs, (SELECT COUNT(*) FROM ai_run_inputs) AS inputs, (SELECT COUNT(*) FROM quota_reservations) AS reservations",
      )
      .first(),
    { runs: 0, inputs: 0, reservations: 0 },
  );
});

test("期限切れSessionと停止所属は受付を拒否する", async (t) => {
  const expired = await createFixture(t);
  await expired.database
    .prepare("UPDATE session SET expires_at = ?1 WHERE id = ?2")
    .bind(NOW - 1, "session-a")
    .run();
  assert.equal((await call(expired, validBody)).status, 401);

  const suspended = await createFixture(t);
  await suspended.database
    .prepare("UPDATE membership_states SET status = 'suspended', version = version + 1 WHERE member_id = ?1")
    .bind("membership-a")
    .run();
  const response = await call(suspended, validBody);
  assert.equal(response.status, 403);
  assert.equal((await response.json()).code, "ORGANIZATION_ACCESS_DENIED");
});

async function consentRowCounts(database) {
  const [runs, reservations] = await database.batch([
    database.prepare("SELECT COUNT(*) AS count FROM ai_runs"),
    database.prepare("SELECT COUNT(*) AS count FROM quota_reservations"),
  ]);
  return [runs.results[0].count, reservations.results[0].count];
}

async function assertConsentBlocked(fixture, label) {
  const response = await call(fixture, validBody, { key: `consent-blocked-${label}` });
  assert.equal(response.status, 403, label);
  assert.deepEqual(await response.json(), { code: "EXTERNAL_AI_CONSENT_REQUIRED", message: "外部のAI事業者へ入力を送る許可が必要です。" }, label);
  assert.deepEqual(await consentRowCounts(fixture.database), [0, 0], label);
}

test("外部AI送信の許可がない本人の受付は403で止め、Runも予約も作らない", async (t) => {
  await assertConsentBlocked(await createFixture(t, { externalAiConsent: false }), "missing");
});

test("外部AI送信の許可より園の権限の確認が先で、権限がなければ許可の有無を示さない", async (t) => {
  const outsider = await createFixture(t, { externalAiConsent: false });
  await outsider.database.prepare("UPDATE membership_states SET status = 'suspended', version = version + 1 WHERE member_id = 'membership-a'").run();
  const denied = await call(outsider, validBody);
  assert.equal(denied.status, 403);
  assert.equal((await denied.json()).code, "ORGANIZATION_ACCESS_DENIED");
});

test("送り先の組が古い版の許可しかない本人の受付は403で止める", async (t) => {
  const stale = await createFixture(t, { externalAiConsent: false });
  await stale.database
    .prepare("INSERT INTO consent_records (id, user_id, purpose, resource_scope, consent_version, recorded_at_ms) VALUES ('external-old', 'user-a', 'external_ai', ?, '2026-12-16.google', ?)")
    .bind(EXTERNAL_AI_CONSENT_SCOPE, NOW)
    .run();
  await assertConsentBlocked(stale, "stale-recipients");
});

test("外部AI送信の許可を取り消すと受付は403になり、許可し直すと受け付ける", async (t) => {
  const withdrawn = await createFixture(t);
  await withdrawn.database.prepare("UPDATE consent_records SET withdrawn_at_ms = ? WHERE id = 'external-ai-user-a'").bind(NOW).run();
  await assertConsentBlocked(withdrawn, "withdrawn");

  await withdrawn.database
    .prepare("INSERT INTO consent_records (id, user_id, purpose, resource_scope, consent_version, recorded_at_ms) VALUES ('external-again', 'user-a', 'external_ai', ?, ?, ?)")
    .bind(EXTERNAL_AI_CONSENT_SCOPE, EXTERNAL_AI_CONSENT_VERSION, NOW)
    .run();
  const accepted = await call(withdrawn, validBody, { key: "consent-granted-again" });
  assert.equal(accepted.status, 202);
  assert.deepEqual(await consentRowCounts(withdrawn.database), [1, 1]);
});
