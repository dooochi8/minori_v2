import assert from "node:assert/strict";
import test from "node:test";

import { AI_ACCEPTANCE_REPLAY, EXTERNAL_AI_CONSENT_SCOPE, EXTERNAL_AI_CONSENT_VERSION } from "@minori/contracts";

import { syntheticGeminiImageFetch } from "../dist/domain/ai/synthetic-gemini-image.js";
import { imageConfig, organizationId, stubFetch } from "./helpers/ai-worker-fixture.mjs";
import { createGardens, runIdOf } from "./helpers/organization-key-gardens.mjs";

const FEATURE = "nurie";
const gardenWith = (userCreditLimit) => ({
  AI_PUBLISHED_FEATURES: FEATURE,
  AI_FEATURE_CONFIG: JSON.stringify({ [FEATURE]: imageConfig({ providerId: "gemini", userCreditLimit }) }),
});

const CAUSES = {
  QUOTA_EXCEEDED: async () => {},
  AI_FEATURE_SUSPENDED: async ({ database }) => {
    await database.prepare("INSERT INTO organization_feature_suspensions (organization_id, feature_id, reason, suspended_by_user_id, suspended_at_ms) VALUES (?1, ?2, '試験', 'operator', 1)").bind(organizationId, FEATURE).run();
  },
  EXTERNAL_AI_CONSENT_REQUIRED: async ({ database }) => {
    await database.prepare("UPDATE consent_records SET withdrawn_at_ms = recorded_at_ms + 1 WHERE purpose = 'external_ai'").run();
  },
  ORGANIZATION_AI_KEY_UNAVAILABLE: async ({ database }) => {
    await database.prepare("DELETE FROM organization_ai_credentials").run();
  },
  ORGANIZATION_COST_STOPPED: async ({ database }) => {
    await database.prepare("INSERT INTO organization_cost_lines (organization_id, warning_jpy, stop_jpy, version, updated_at_ms) VALUES (?1, 1, 2, 1, 1)").bind(organizationId).run();
  },
};

async function acceptedRun(t, code) {
  const garden = await createGardens(t, gardenWith(code === "QUOTA_EXCEEDED" ? 1 : 100));
  const cookie = await garden.addOwner("replay@example.test");
  await garden.addKey(organizationId);
  const requests = stubFetch(t, () => syntheticGeminiImageFetch("https://generativelanguage.googleapis.com/", {}));
  const first = { featureId: FEATURE, key: "accepted-before-refusal" };
  const runId = await runIdOf(await garden.submit(cookie, first));
  await garden.settle();
  return { garden, cookie, requests, first, runId };
}

async function assertRefused(response, code) {
  assert.ok([403, 429].includes(response.status), await response.clone().text());
  assert.equal((await response.json()).code, code);
}

test("受付を断る理由の表は、ここで確かめる理由とそろう", () => {
  assert.deepEqual(Object.keys(CAUSES).sort(), Object.keys(AI_ACCEPTANCE_REPLAY).sort());
});

for (const [code, replay] of Object.entries(AI_ACCEPTANCE_REPLAY)) {
  const outcome = replay === "refused" ? "断り、Run も送信も増やさない" : "最初の Run を返す";
  test(`${code}：新しい依頼は断り、受付済みの同じキーの再送は${outcome}`, async (t) => {
    const { garden, cookie, requests, first, runId } = await acceptedRun(t, code);
    await CAUSES[code](garden);
    const before = { counts: await garden.counts(), sent: requests.length };
    assert.deepEqual(before, { counts: { runs: 1, reservations: 1 }, sent: 1 });

    await assertRefused(await garden.submit(cookie, { featureId: FEATURE }), code);
    const again = await garden.submit(cookie, first);
    if (replay === "refused") await assertRefused(again, code);
    else assert.equal(await runIdOf(again), runId);
    await garden.settle();

    assert.deepEqual({ counts: await garden.counts(), sent: requests.length }, before);
  });
}

test("許可を取り消したあとの再送は断り、許可し直した同じキーの再送は、新しく作らずに最初の Run を返す", async (t) => {
  const { garden, cookie, requests, first, runId } = await acceptedRun(t, "EXTERNAL_AI_CONSENT_REQUIRED");
  await CAUSES.EXTERNAL_AI_CONSENT_REQUIRED(garden);
  await assertRefused(await garden.submit(cookie, first), "EXTERNAL_AI_CONSENT_REQUIRED");

  const allowed = await garden.call("/api/v1/consents", { cookie, key: "allow-again-after-withdrawal", body: { purpose: "external_ai", resource_scope: EXTERNAL_AI_CONSENT_SCOPE, consent_version: EXTERNAL_AI_CONSENT_VERSION } });
  assert.equal(allowed.status, 201, await allowed.clone().text());

  assert.equal(await runIdOf(await garden.submit(cookie, first)), runId);
  await garden.settle();
  assert.deepEqual({ counts: await garden.counts(), sent: requests.length }, { counts: { runs: 1, reservations: 1 }, sent: 1 });
});
