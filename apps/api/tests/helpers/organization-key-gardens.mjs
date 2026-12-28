import assert from "node:assert/strict";

import { readAiWorkerRuntime } from "../../dist/transport/ai-runs/worker-runtime.js";
import { randomEncryptionKey } from "./ai-keys-fixture.mjs";
import { FEATURE_INPUTS, createWorkerFixture, featureConfig, imageConfig, organizationId, runsPathFor } from "./ai-worker-fixture.mjs";
import { insertOrganizationAiKey } from "./organization-ai-key.mjs";

export const OTHER_GARDEN = "garden-worker-ai-other";
export const KEYS = { [organizationId]: "AQ.garden-a-marker-key", [OTHER_GARDEN]: "AIzaGardenBMarkerKey" };
export const ENVIRONMENT_KEY = "environment-marker-key";

export function captureLogs(t) {
  const lines = [];
  for (const method of ["log", "info", "warn", "error"]) t.mock.method(console, method, (...args) => lines.push(args.map(String).join(" ")));
  return lines;
}

export async function createGardens(t, env = {}) {
  const fixture = await createWorkerFixture(t, {
    AI_KEY_ENCRYPTION_KEY_V1: randomEncryptionKey(), GEMINI_API_KEY: ENVIRONMENT_KEY,
    AI_PUBLISHED_FEATURES: "nurie,illust,mail",
    AI_FEATURE_CONFIG: JSON.stringify({ nurie: imageConfig({ providerId: "gemini" }), illust: imageConfig({ providerId: "gemini" }), mail: featureConfig() }),
    ...env,
  });
  const { database } = fixture;
  let sequence = 0;
  const nextKey = () => `organization-key-run-${sequence += 1}`;
  const ledger = async (runId) => {
    const { results } = await database.prepare("SELECT provider_id, model_id, pricing_version, fx_version, jpy_cost_micros AS cost FROM usage_ledger WHERE run_id = ? AND kind = 'provider_cost'").bind(runId).all();
    assert.equal(results.length, 1);
    return { ...results[0] };
  };
  return {
    ...fixture,
    ledger,
    addKey: (gardenId, overrides) => insertOrganizationAiKey(database, fixture.env, { organizationId: gardenId, apiKey: KEYS[gardenId], ...overrides }),
    async submit(cookie, { gardenId = organizationId, featureId = "nurie", key = nextKey(), input = FEATURE_INPUTS[featureId].input, env: callEnv } = {}) {
      return fixture.call(runsPathFor(gardenId), { cookie, key, body: { feature_id: featureId, input, file_ids: [] } }, callEnv);
    },
    accept: (cookie, gardenId = organizationId, featureId = "nurie") => fixture.acceptWithoutDispatch(featureId, cookie, nextKey(), fixture.env, runsPathFor(gardenId)),
    dispatch: (env) => readAiWorkerRuntime(env).dispatch(env, 1),
    outcome: async (runId) => {
      const { outcome_code: code } = await database.prepare("SELECT outcome_code FROM ai_runs WHERE id = ?").bind(runId).first();
      const { cost } = await ledger(runId);
      const { run, reservation, consumed } = await fixture.runState(runId);
      return { run, code, reservation, consumed, cost };
    },
    credential: async (gardenId = organizationId) => {
      const row = await database.prepare("SELECT status, last_failure_kind AS failure FROM organization_ai_credentials WHERE organization_id = ?").bind(gardenId).first();
      return row === null ? null : { ...row };
    },
    storedText: async () => {
      const { results } = await database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'").all();
      const tables = await Promise.all(results.map(async ({ name }) => (await database.prepare(`SELECT * FROM "${name}"`).all()).results));
      return JSON.stringify(tables);
    },
  };
}

export async function runIdOf(response) {
  assert.equal(response.status, 202, await response.clone().text());
  return (await response.json()).run_id;
}
