import assert from "node:assert/strict";
import test from "node:test";

import fc from "fast-check";
import { CURRENT_CONSENT_VERSIONS as consents, MAINTENANCE_CODE, MAINTENANCE_RETRY_AFTER_SECONDS, publishFeatures } from "@minori/contracts";

import worker, { createApp } from "../dist/index.js";
import { MAINTENANCE_OPEN_PATHS, parseMaintenanceMode } from "../dist/maintenance.js";
import { externalAiConsentStatement } from "./helpers/external-ai-consent.mjs";
import { gardenMemberStatements } from "./helpers/garden-member.mjs";
import { withSetTimeoutHeld } from "./helpers/held-set-timeout.mjs";
import { createMigratedLocalStorage } from "./helpers/local-d1-r2.mjs";
import { nextSourceAddress } from "./helpers/source-address.mjs";

const origin = "http://minori.test";
const sessionCookieName = "better-auth.session_token";
const gardenId = "garden-maintenance";
const allMethods = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"];
const mailAcceptance = {
  providerId: "synthetic-provider", modelId: "synthetic-model", userCreditUnit: "generation_credit",
  reservedUserCredits: 1, reservedProviderCostJpyMicros: 1,
  userCreditLimit: 100, providerCostJpyMicrosLimit: 10_000,
  validateInput: (input) => Object.keys(input).length === 1 && typeof input.message === "string" && input.message.length > 0,
};

async function createFixture(t) {
  const { database, bucket } = await createMigratedLocalStorage(t, "maintenance-mode");
  const verificationDeliveries = [];
  const app = createApp(
    { sendVerificationEmail: async (delivery) => verificationDeliveries.push(delivery) },
    {
      featureManifest: publishFeatures(["mail"]),
      aiAcceptance: { features: { mail: mailAcceptance } },
      invitations: { deliverInvitation: async () => undefined },
    },
  );
  const baseBindings = {
    APP_ENV: "development",
    AUTH_EMAIL_DELIVERY: "unavailable",
    AUTH_SECRET: "test-only-maintenance-mode-secret-at-least-thirty-two-characters",
    AUTH_TRUSTED_ORIGIN: "http://localhost:5173",
    DB: database,
    FILES: bucket,
  };
  const bindingsFor = (mode) => (mode === undefined ? baseBindings : { ...baseBindings, MAINTENANCE_MODE: mode });
  async function call(path, { method = "GET", body, cookie, mode } = {}) {
    const headers = new Headers({ origin, "idempotency-key": crypto.randomUUID(), "cf-connecting-ip": nextSourceAddress() });
    if (cookie) headers.set("cookie", cookie);
    const sendsBody = method !== "GET" && method !== "HEAD";
    if (sendsBody) headers.set("content-type", "application/json");
    return app.request(new Request(`${origin}${path}`, {
      method,
      headers,
      ...(sendsBody ? { body: JSON.stringify(body ?? {}) } : {}),
    }), undefined, bindingsFor(mode));
  }
  const email = "maintenance-owner@example.test";
  const password = `maintenance-password-${crypto.randomUUID()}`;
  assert.equal((await call("/api/auth/sign-up/email", { method: "POST", body: { name: "メンテ 確認", email, password, consents } })).status, 202);
  const token = new URL(verificationDeliveries.at(-1).verificationUrl).searchParams.get("token");
  assert.equal((await call("/api/auth/verify-email", { method: "POST", body: { token, returnTo: "/login" } })).status, 200);
  const signedIn = await call("/api/auth/sign-in/email", { method: "POST", body: { email, password } });
  assert.equal(signedIn.status, 200);
  const cookie = signedIn.headers.getSetCookie().map((header) => header.split(";")[0]).find((pair) => pair.startsWith(`${sessionCookieName}=`));
  assert.ok(cookie);
  const user = await database.prepare("SELECT id FROM user WHERE email = ?").bind(email).first();
  await externalAiConsentStatement(database, user.id).run();
  await database.batch(gardenMemberStatements(database, { organizationId: gardenId, userId: user.id, role: "owner", now: Date.now() }));
  return { app, database, call, cookie, email, password };
}

function concretePath(path) {
  return path
    .replaceAll(":organizationId", gardenId)
    .replace(/:[A-Za-z]+/gu, "maintenance-probe")
    .replace(/\*$/u, "maintenance-probe");
}

function probesFor(routes) {
  const probes = new Map();
  for (const route of routes) {
    const path = concretePath(route.path);
    if (MAINTENANCE_OPEN_PATHS.has(path)) continue;
    for (const method of route.method === "ALL" ? allMethods : [route.method]) {
      probes.set(`${method} ${path}`, { method, path });
    }
  }
  return [...probes.values()];
}

async function snapshot(database) {
  const tables = await database.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name",
  ).all();
  const rows = {};
  for (const { name } of tables.results) {
    rows[name] = (await database.prepare(`SELECT * FROM "${name}" ORDER BY rowid`).all()).results;
  }
  return rows;
}

test("止める値は空と off だけを開いているとみなし、ほかの値はすべて止める", () => {
  assert.equal(parseMaintenanceMode(undefined), "open");
  assert.equal(parseMaintenanceMode(""), "open");
  assert.equal(parseMaintenanceMode("off"), "open");
  assert.equal(parseMaintenanceMode("on"), "closed");
  for (const typo of ["ON", " on", "true", "1", "Off", "off "]) assert.equal(parseMaintenanceMode(typo), "closed", typo);
  fc.assert(fc.property(fc.string(), (value) => {
    assert.equal(parseMaintenanceMode(value), value === "" || value === "off" ? "open" : "closed");
  }), { numRuns: 500 });
});

test("止めているあいだ、登録されたすべてのルートとメソッドが 503 MAINTENANCE を返し、D1 の行が1つも変わらない", async (t) => {
  const { app, database, call, cookie } = await createFixture(t);
  const probes = probesFor(app.routes);
  const writes = probes.filter((probe) => probe.method !== "GET" && probe.method !== "HEAD");
  const declaredWrites = app.routes.filter((route) => !["GET", "HEAD", "ALL"].includes(route.method));
  assert.ok(writes.length >= new Set(declaredWrites.map((route) => `${route.method} ${route.path}`)).size);
  t.diagnostic(`probes=${probes.length} writes=${writes.length} routes=${app.routes.length}`);

  const before = await snapshot(database);
  const leaked = [];
  for (const probe of probes) {
    const response = await call(probe.path, { method: probe.method, cookie, mode: "on" });
    const body = probe.method === "HEAD" ? null : await response.json().catch(() => null);
    if (response.status !== 503 || (probe.method !== "HEAD" && body?.code !== MAINTENANCE_CODE)) {
      leaked.push(`${probe.method} ${probe.path} → ${response.status} ${body?.code ?? ""}`);
      continue;
    }
    assert.equal(response.headers.get("retry-after"), String(MAINTENANCE_RETRY_AFTER_SECONDS));
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("minori-maintenance"), "closed");
  }
  assert.deepEqual(leaked, []);
  assert.deepEqual(await snapshot(database), before);
});

test("止めていないときは同じ試しの要求（書き込みを含む）がどれもメンテナンスの応答にならない", async (t) => {
  const { app, call, cookie } = await createFixture(t);
  for (const mode of [undefined, "", "off"]) {
    const maintenance = [];
    for (const probe of probesFor(app.routes)) {
      const response = await call(probe.path, { method: probe.method, cookie, mode });
      const body = probe.method === "HEAD" ? null : await response.json().catch(() => null);
      if (response.status === 503 && response.headers.get("retry-after") !== null) maintenance.push(`${probe.method} ${probe.path} (retry-after)`);
      if (body?.code === MAINTENANCE_CODE) maintenance.push(`${probe.method} ${probe.path}`);
    }
    assert.deepEqual(maintenance, [], String(mode));
  }
});

test("止めているあいだも死活確認は止めずに D1・R2 へ届くことを確かめて 200 を返す", async (t) => {
  const { call } = await createFixture(t);
  const response = await withSetTimeoutHeld(t, () => call("/api/health", { mode: "on" }));
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).checks, { database: "ok", files: "ok" });
});

test("止めているあいだは正しいパスワードでもログインできずセッションが増えない。戻すと同じ入力でログインできる", async (t) => {
  const { database, call, email, password } = await createFixture(t);
  const sessions = async () => (await database.prepare("SELECT COUNT(*) AS count FROM session").first()).count;
  const before = await sessions();
  const closed = await call("/api/auth/sign-in/email", { method: "POST", body: { email, password }, mode: "on" });
  assert.equal(closed.status, 503);
  assert.equal((await closed.json()).code, MAINTENANCE_CODE);
  assert.deepEqual(closed.headers.getSetCookie(), []);
  assert.equal(await sessions(), before);
  const reopened = await call("/api/auth/sign-in/email", { method: "POST", body: { email, password } });
  assert.equal(reopened.status, 200);
  assert.equal(await sessions(), before + 1);
});

test("止めているあいだは定時処理を1つも起動せず、戻すと起動する", async (t) => {
  const { database } = await createMigratedLocalStorage(t, "maintenance-scheduled");
  const logs = [];
  t.mock.method(console, "info", (line) => logs.push(line));
  const run = (mode) => {
    const started = [];
    worker.scheduled({ scheduledTime: Date.UTC(2026, 11, 24, 3), cron: "0 * * * *" }, { DB: database, APP_ENV: "development", ...(mode === undefined ? {} : { MAINTENANCE_MODE: mode }) }, {
      waitUntil: (promise) => started.push(promise),
    });
    return started;
  };
  assert.equal(run("on").length, 0);
  assert.deepEqual(logs.map((line) => JSON.parse(line)), [{
    event: "scheduled_run", cron: "0 * * * *", scheduled_time: Date.UTC(2026, 11, 24, 3), outcome: "skipped", reason: "maintenance", duration_ms: 0, tasks: [], failed_tasks: [],
  }]);
  const reopened = run(undefined);
  assert.ok(reopened.length >= 1);
  await Promise.allSettled(reopened);
});
