import assert from "node:assert/strict";
import test from "node:test";

import { EXTERNAL_AI_CONSENT_SCOPE, EXTERNAL_AI_CONSENT_VERSION, FORM_RUN_REPLAY } from "@minori/contracts";

import { syntheticGeminiImageFetch } from "../dist/domain/ai/synthetic-gemini-image.js";
import { imageConfig, organizationId, stubFetch } from "./helpers/ai-worker-fixture.mjs";
import { createGardens, runIdOf } from "./helpers/organization-key-gardens.mjs";

const FEATURE = "nurie";
const ENOUGH_CREDITS = 100;
const BOTH_ACCEPTED_RUNS = 2;
const NEVER_MORE = { counts: { runs: 2, reservations: 2 }, sent: 2 };

const CAUSES = {
  QUOTA_EXCEEDED: { userCreditLimit: BOTH_ACCEPTED_RUNS },
  AI_FEATURE_SUSPENDED: { sql: `INSERT INTO organization_feature_suspensions (organization_id, feature_id, reason, suspended_by_user_id, suspended_at_ms) VALUES ('${organizationId}', '${FEATURE}', '試験', 'operator', 1)` },
  EXTERNAL_AI_CONSENT_REQUIRED: { sql: "UPDATE consent_records SET withdrawn_at_ms = recorded_at_ms + 1 WHERE purpose = 'external_ai'" },
  ORGANIZATION_AI_KEY_UNAVAILABLE: { sql: "DELETE FROM organization_ai_credentials" },
  ORGANIZATION_COST_STOPPED: { sql: `INSERT INTO organization_cost_lines (organization_id, warning_jpy, stop_jpy, version, updated_at_ms) VALUES ('${organizationId}', 1, 2, 1, 1)` },
};

async function acceptThenRefuse(t, { userCreditLimit = ENOUGH_CREDITS, sql }) {
  const garden = await createGardens(t, {
    AI_PUBLISHED_FEATURES: FEATURE,
    AI_FEATURE_CONFIG: JSON.stringify({ [FEATURE]: imageConfig({ providerId: "gemini", userCreditLimit }) }),
  });
  const cookie = await garden.addOwner("replay@example.test");
  await garden.addKey(organizationId);
  const requests = stubFetch(t, () => syntheticGeminiImageFetch("https://generativelanguage.googleapis.com/", {}));
  const create = (key) => garden.submit(cookie, { featureId: FEATURE, key });
  const runId = await runIdOf(await create("accepted-form-run"));
  await garden.settle();
  const regenerate = (key) => garden.call(`/api/v1/ai-runs/${runId}/regenerations`, { cookie, key, body: {} });
  const childId = await runIdOf(await regenerate("accepted-regeneration"));
  await garden.settle();
  if (sql !== undefined) await garden.database.prepare(sql).run();
  const spent = async () => {
    await garden.settle();
    return { counts: await garden.counts(), sent: requests.length };
  };
  return { garden, cookie, create, regenerate, runId, childId, spent };
}

async function assertRefused(response, code) {
  assert.ok([403, 429].includes(response.status), await response.clone().text());
  assert.equal((await response.json()).code, code);
}

test("受付を断る理由の表は、ここで確かめる理由とそろう", () => {
  assert.deepEqual(Object.keys(CAUSES).sort(), Object.keys(FORM_RUN_REPLAY).sort());
});

for (const [code, replay] of Object.entries(FORM_RUN_REPLAY)) {
  const outcome = replay === "refused" ? "断る" : "最初の Run を返す";
  test(`${code}：新しい依頼は断り、受付済みの生成の再送は${outcome}。再生成の再送は受付済みの Run を返し、どれも Run と送信を増やさない`, async (t) => {
    const { create, regenerate, runId, childId, spent } = await acceptThenRefuse(t, CAUSES[code]);

    await assertRefused(await create("new-form-run-key"), code);
    await assertRefused(await regenerate("new-regeneration-key"), code);
    const again = await create("accepted-form-run");
    if (replay === "refused") await assertRefused(again, code);
    else assert.equal(await runIdOf(again), runId);
    assert.equal(await runIdOf(await regenerate("accepted-regeneration")), childId);

    assert.deepEqual(await spent(), NEVER_MORE);
  });
}

test("許可し直したあとの同じキーの再送は、新しく作らずに最初の Run を返す", async (t) => {
  const { garden, cookie, create, runId, spent } = await acceptThenRefuse(t, CAUSES.EXTERNAL_AI_CONSENT_REQUIRED);
  await assertRefused(await create("accepted-form-run"), "EXTERNAL_AI_CONSENT_REQUIRED");

  const allowed = await garden.call("/api/v1/consents", { cookie, key: "allow-again-after-withdrawal", body: { purpose: "external_ai", resource_scope: EXTERNAL_AI_CONSENT_SCOPE, consent_version: EXTERNAL_AI_CONSENT_VERSION } });
  assert.equal(allowed.status, 201, await allowed.clone().text());

  assert.equal(await runIdOf(await create("accepted-form-run")), runId);
  assert.deepEqual(await spent(), NEVER_MORE);
});
