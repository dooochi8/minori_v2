import assert from "node:assert/strict";

import { CURRENT_CONSENT_VERSIONS as consents } from "@minori/contracts";

import { createApp } from "../../dist/index.js";
import { gardenMemberStatements } from "./garden-member.mjs";
import { createMigratedLocalStorage } from "./local-d1-r2.mjs";
import { nextSourceAddress } from "./source-address.mjs";

export const ORIGIN = "http://minori.test";
export const PASSWORD = "ai-keys-test-password";
const SESSION_COOKIE = "better-auth.session_token";

export function randomEncryptionKey() {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64");
}

export const providerReplies = {
  anthropicConfirmed: () => Response.json({ data: [{ id: "model-a", type: "model" }], has_more: false }),
  anthropicRejected: () => Response.json({ type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } }, { status: 401 }),
  googleConfirmed: () => Response.json({ models: [{ name: "models/model-g" }] }),
  googleRejected: () => Response.json({ error: { code: 400, status: "INVALID_ARGUMENT", details: [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason: "API_KEY_INVALID" }] } }, { status: 400 }),
  outage: () => Response.json({ type: "error", error: { type: "api_error", message: "down" } }, { status: 500 }),
};

export async function createAiKeysFixture(t, { encryptionKeys = { AI_KEY_ENCRYPTION_KEY_V1: randomEncryptionKey() } } = {}) {
  const { database, bucket } = await createMigratedLocalStorage(t, "ai-keys");
  const deliveries = [];
  const providerCalls = [];
  const provider = { reply: providerReplies.anthropicConfirmed };
  const clock = { offsetMs: 0 };
  const app = createApp(
    { sendVerificationEmail: async (delivery) => deliveries.push(delivery) },
    {
      aiKeys: {
        now: () => Date.now() + clock.offsetMs,
        fetchProvider: async (url, init) => {
          providerCalls.push({ url, init });
          return provider.reply();
        },
      },
    },
  );
  const bindings = {
    APP_ENV: "development",
    AUTH_EMAIL_DELIVERY: "unavailable",
    AUTH_SECRET: "test-only-ai-keys-secret-at-least-thirty-two-characters",
    AUTH_TRUSTED_ORIGIN: "http://localhost:5173",
    DB: database,
    FILES: bucket,
    ...encryptionKeys,
  };

  async function call(path, { method = "GET", body, cookie, origin = ORIGIN } = {}) {
    const headers = new Headers({ "cf-connecting-ip": nextSourceAddress() });
    if (origin !== null) headers.set("origin", origin);
    if (cookie !== undefined) headers.set("cookie", cookie);
    if (body !== undefined) headers.set("content-type", "application/json");
    return app.request(new Request(`${ORIGIN}${path}`, {
      method, headers, ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
    }), undefined, bindings);
  }

  async function signIn(email) {
    const response = await call("/api/auth/sign-in/email", { method: "POST", body: { email, password: PASSWORD } });
    assert.equal(response.status, 200);
    return response.headers.getSetCookie().map((header) => header.split(";")[0]).find((pair) => pair.startsWith(`${SESSION_COOKIE}=`));
  }

  async function addMember(name, organizationId, role) {
    const email = `${name}@example.test`;
    assert.equal((await call("/api/auth/sign-up/email", { method: "POST", body: { name: `名前-${name}`, email, password: PASSWORD, consents } })).status, 202);
    const token = new URL(deliveries.at(-1).verificationUrl).searchParams.get("token");
    assert.equal((await call("/api/auth/verify-email", { method: "POST", body: { token, returnTo: "/login" } })).status, 200);
    const cookie = await signIn(email);
    const { id: userId } = await database.prepare("SELECT id FROM user WHERE email = ?").bind(email).first();
    await database.batch(gardenMemberStatements(database, { organizationId, userId, role, now: Date.now() }));
    return { userId, cookie, organizationId };
  }

  const keysPath = (organizationId, suffix = "") => `/api/v1/organizations/${organizationId}/ai-keys${suffix}`;
  const registrationBody = (providerId, overrides) => ({
    ...(providerId === "google" ? { paid_key_confirmed: true } : {}),
    password: PASSWORD, api_key: "test-key-0001", expected_credential_id: null, ...overrides });

  return {
    app, bindings, bucket, call, clock, database, provider, providerCalls, addMember,
    settings: (actor) => call(keysPath(actor.organizationId), { cookie: actor.cookie }),
    register: (actor, providerId, overrides = {}) =>
      call(keysPath(actor.organizationId, `/${providerId}`), { method: "PUT", cookie: actor.cookie, body: registrationBody(providerId, overrides) }),
    recheck: (actor, providerId, credentialId) =>
      call(keysPath(actor.organizationId, `/${providerId}/recheck`), { method: "POST", cookie: actor.cookie, body: { expected_credential_id: credentialId } }),
    remove: (actor, providerId, credentialId, password = PASSWORD) =>
      call(keysPath(actor.organizationId, `/${providerId}/deletion`), { method: "POST", cookie: actor.cookie, body: { password, expected_credential_id: credentialId } }),
    credentials: async () => (await database.prepare("SELECT * FROM organization_ai_credentials ORDER BY organization_id, provider").all()).results,
    auditActions: async () => (await database.prepare("SELECT action, actor_user_id, target_id, result FROM audit_logs WHERE action LIKE 'ai_key.%' ORDER BY created_at_ms, rowid").all()).results,
  };
}

export async function readJson(response, status) {
  const text = await response.text();
  assert.equal(response.status, status, text);
  return JSON.parse(text);
}

export async function refusedWith(response, status, code) {
  const body = await readJson(response, status);
  assert.equal(body.code, code);
  return response;
}
