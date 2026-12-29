import assert from "node:assert/strict";

import { CURRENT_CONSENT_VERSIONS as consents } from "@minori/contracts";

import { sleep } from "../../../../scripts/sleep.mjs";
import { startBundledWorker } from "./bundled-worker.mjs";
import { applyAllMigrations } from "./migrations.mjs";
import { nextSourceAddress } from "./source-address.mjs";

export const TRIAL_BINDING = { CHAT_RUN_TRIALS: "ChatRunTrial" };
export const TRIAL_WORKER = "chat-run-trial-test";
const origin = "http://minori.test";
const password = "local-only-chat-run-password";

export async function startTrialWorker(t, { vars = {}, durableObjects = TRIAL_BINDING, resourcePersistencePath } = {}) {
  const { miniflare, database } = await startBundledWorker(t, {
    name: TRIAL_WORKER, bundle: "test-worker/index.js", durableObjects, resourcePersistencePath,
    bindings: { CF_VERSION_METADATA: { type: "version-metadata" } },
    vars: {
      APP_ENV: "development", AUTH_EMAIL_DELIVERY: "unavailable", AUTH_TRUSTED_ORIGIN: origin,
      AUTH_SECRET: "test-only-chat-run-secret-with-at-least-32-characters", ...vars,
    },
  });
  return { miniflare, database };
}

export async function trialNamespace(miniflare) {
  const namespace = await miniflare.getDurableObjectNamespace("CHAT_RUN_TRIALS");
  return (name) => {
    const stub = namespace.get(namespace.idFromName(name));
    return {
      start: async (seconds, cpuLoad = false) => (await stub.fetch("https://trial/", { method: "PUT", body: JSON.stringify({ seconds, cpu_load: cpuLoad }) })).json(),
      partial: async (cursor = 0) => (await stub.fetch(`https://trial/partial?cursor=${cursor}`)).json(),
    };
  };
}

export async function startTrialApi(t, options) {
  const { miniflare, database } = await startTrialWorker(t, options);
  await applyAllMigrations(database);
  const call = (path, { method = "GET", body, headers } = {}) => miniflare.dispatchFetch(`${origin}${path}`, {
    method,
    headers: { "cf-connecting-ip": nextSourceAddress(), ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return {
    call,
    database,
    async signIn(email, { operator }) {
      const post = (path, body) => call(path, { method: "POST", body, headers: { origin } });
      assert.equal((await post("/api/auth/sign-up/email", { name: "試しの利用者", email, password, consents })).status, 202);
      await database.prepare("UPDATE user SET email_verified = 1 WHERE email = ?").bind(email).run();
      if (operator) await database.prepare("INSERT INTO platform_operators (user_id, created_at_ms) SELECT id, 1 FROM user WHERE email = ?").bind(email).run();
      const signedIn = await post("/api/auth/sign-in/email", { email, password });
      assert.equal(signedIn.status, 200);
      return { origin, cookie: signedIn.headers.get("set-cookie").split(";")[0] };
    },
  };
}

export async function until(read, isDone, { timeoutMs = 60_000, intervalMs = 200 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (true) {
    const value = await read();
    if (isDone(value)) return value;
    assert.ok(Date.now() < deadline, `${timeoutMs}ms 待っても終わらない: ${JSON.stringify(value)}`);
    await sleep(intervalMs);
  }
}
