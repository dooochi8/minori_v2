import assert from "node:assert/strict";
import test from "node:test";

import { COST_LINE_MAX_JPY, COST_STOPPED_FEATURE_IDS, ORGANIZATION_COST_STOPPED_MESSAGE, organizationCostStoppedMessage } from "@minori/contracts";

import { createDurableAiRepository } from "../dist/domain/ai/index.js";
import { commitCostLinesChange, costAttention, imageReservationJpy } from "../dist/domain/usage/cost-lines.js";
import { currentJstMonthlyPeriod } from "../dist/domain/usage/index.js";
import { OTHER_GARDEN, createGardens, runIdOf } from "./helpers/organization-key-gardens.mjs";
import { featureConfig, imageConfig, organizationId } from "./helpers/ai-worker-fixture.mjs";
import { gardenMemberStatements } from "./helpers/garden-member.mjs";
import { ownershipLosses } from "./helpers/ownership-losses.mjs";
import { providerCostStatement } from "./helpers/provider-cost.mjs";
import { refusalOf } from "./helpers/refusal.mjs";

const IMAGE_YEN = 50;
const YEN = 1_000_000;
const linesPath = (gardenId = organizationId) => `/api/v1/organizations/${gardenId}/cost-lines`;

async function createCostGardens(t) {
  const garden = await createGardens(t, {
    AI_FEATURE_CONFIG: JSON.stringify({ nurie: imageConfig(), illust: imageConfig(), mail: featureConfig() }),
  });
  const month = () => currentJstMonthlyPeriod(Date.now()).key;
  const listed = async (cookie, gardenId = organizationId) => {
    const { organizations } = await (await garden.call("/api/v1/organizations", { cookie })).json();
    return organizations.find(({ id }) => id === gardenId).aiCost;
  };
  return {
    ...garden, listed,
    change: (cookie, body, gardenId) => garden.call(linesPath(gardenId), { method: "PUT", cookie, body }),
    setLines: (warningJpy, stopJpy, gardenId = organizationId) => garden.database.prepare(`INSERT INTO organization_cost_lines (organization_id, warning_jpy, stop_jpy, version, updated_at_ms)
      VALUES (?1, ?2, ?3, 1, 1) ON CONFLICT (organization_id) DO UPDATE SET warning_jpy = excluded.warning_jpy, stop_jpy = excluded.stop_jpy`).bind(gardenId, warningJpy, stopJpy).run(),
    spend: (consumed, { held = 0, featureId = "seisaku", gardenId = organizationId, periodKey = month() } = {}) =>
      providerCostStatement(garden.database, { organizationId: gardenId, featureId, periodKey, held, consumed }).run(),
    costLines: async (cookie, gardenId = organizationId) => {
      const response = await garden.call(`/api/v1/organizations/${gardenId}/usage`, { cookie });
      assert.equal(response.status, 200, await response.clone().text());
      return (await response.json()).cost_lines;
    },
    stored: async () => (await garden.database.prepare("SELECT organization_id, warning_jpy, stop_jpy, version FROM organization_cost_lines ORDER BY organization_id").all()).results.map((row) => ({ ...row })),
    audits: async () => (await garden.database.prepare("SELECT organization_id, target_type, target_id, result FROM audit_logs WHERE action = 'cost_lines.changed' ORDER BY created_at_ms, rowid").all()).results.map((row) => ({ ...row, result: JSON.parse(row.result) })),
    guards: () => garden.database.prepare("SELECT (SELECT COUNT(*) FROM ai_dispatch_transaction_guards) + (SELECT COUNT(*) FROM tenant_transaction_guards) AS n").first("n"),
  };
}

async function assertStopped(response) {
  assert.equal(response.status, 429, await response.clone().text());
  assert.deepEqual(await response.json(), { code: "ORGANIZATION_COST_STOPPED", message: ORGANIZATION_COST_STOPPED_MESSAGE });
}

test("T-COST-02 同時に受け付けても、画像の予約の合計は止める額を超えず、断った分は Run も予約も残さない", async (t) => {
  const garden = await createCostGardens(t);
  const cookie = await garden.addOwner("cost-race@example.test");
  await garden.setLines(1, IMAGE_YEN * 3 + 10);
  const accept = async (index) => garden.submit(cookie, { featureId: index % 2 === 0 ? "nurie" : "illust" });
  const responses = await Promise.all(Array.from({ length: 8 }, (_, index) => accept(index)));

  const accepted = responses.filter(({ status }) => status === 202);
  assert.equal(accepted.length, 3);
  for (const response of responses.filter((candidate) => !accepted.includes(candidate))) await assertStopped(response);
  assert.deepEqual(await garden.counts(), { runs: 3, reservations: 3 });
  assert.equal(await garden.guards(), 0);
  await garden.settle();
});

test("T-COST-02 いつも検索する絵本ソムリエは、同時に受け付けても止める額に収まる分だけ通り、同じ園の検索しない文章は止めない", async (t) => {
  const garden = await createCostGardens(t);
  await garden.addOwner("cost-ehon@example.test");
  await garden.setLines(1, IMAGE_YEN * 2 + 10);
  const { id: userId } = await garden.database.prepare("SELECT id FROM user").first();
  const repository = createDurableAiRepository(garden.database);
  const now = Date.now();
  const accept = (featureId, index) => repository.acceptRun({
    organizationId, userId, featureId, operation: `form-run:${featureId}`, idempotencyKey: `cost-ehon-${featureId}-${index}`, payloadFingerprint: `cost-ehon-${index}`,
    acceptedAt: new Date(now).toISOString(), providerId: "synthetic", modelId: "synthetic-text", inputJson: JSON.stringify({ feature_id: featureId, input: {} }),
    inputRetention: { expiresAt: new Date(now + 86_400_000).toISOString(), days: 365, decidedAt: new Date(now).toISOString() },
    usage: {
      userCreditLimit: 100, providerCostJpyMicrosLimit: 5_000 * YEN,
      reservation: { period: currentJstMonthlyPeriod(now), userCreditUnit: "generation_credit", reservedUserCredits: 1, reservedProviderCostJpyMicros: IMAGE_YEN * YEN },
    },
  }).then(() => "accepted", ({ code }) => code);

  const results = await Promise.all(Array.from({ length: 5 }, (_, index) => accept("ehon", index)));
  assert.deepEqual(results.sort(), ["ORGANIZATION_COST_STOPPED", "ORGANIZATION_COST_STOPPED", "ORGANIZATION_COST_STOPPED", "accepted", "accepted"]);
  assert.deepEqual(await garden.counts(), { runs: 2, reservations: 2 });
  assert.equal(await accept("otayori", 0), "accepted");
  assert.equal(await garden.guards(), 0);
});

test("T-COST-02 止めている間も文章は受け付け、合計には足し、ほかの園の画像は止めない", async (t) => {
  const garden = await createCostGardens(t);
  const cookie = await garden.addOwner("cost-text@example.test");
  const otherCookie = await garden.addOwner("cost-other@example.test", OTHER_GARDEN);
  await garden.setLines(1, 100);
  await garden.setLines(1, 200, OTHER_GARDEN);
  await garden.spend(100 * YEN);
  await garden.spend(150 * YEN, { gardenId: OTHER_GARDEN });
  await assertStopped(await garden.submit(cookie));
  await runIdOf(await garden.submit(cookie, { featureId: "mail" }));
  await runIdOf(await garden.submit(otherCookie, { gardenId: OTHER_GARDEN }));
  assert.deepEqual(await garden.listed(cookie), { reached: "stop", stoppedFeatureIds: ["illust", "nurie"], stopLineBelowOneImage: false });
  assert.deepEqual(await garden.listed(otherCookie, OTHER_GARDEN), { reached: "stop", stoppedFeatureIds: ["illust", "nurie"], stopLineBelowOneImage: false });
  await garden.settle();
});

test("T-COST-02 処理中と照合待ちの予約も合計に入れ、次の1枚が止める額ちょうどに収まるまで受け付ける", async (t) => {
  const garden = await createCostGardens(t);
  const cookie = await garden.addOwner("cost-edge@example.test");
  await garden.setLines(1, 200);
  await garden.spend(100 * YEN, { held: 50 * YEN + 1 });
  assert.deepEqual(await garden.listed(cookie), { reached: "stop", stoppedFeatureIds: ["illust", "nurie"], stopLineBelowOneImage: false });
  await assertStopped(await garden.submit(cookie));
  await garden.database.prepare("UPDATE quota_balances SET held_amount = ?1 WHERE feature_id = 'seisaku'").bind(50 * YEN).run();
  assert.deepEqual(await garden.listed(cookie), { reached: "warning", stoppedFeatureIds: [], stopLineBelowOneImage: false });
  await runIdOf(await garden.submit(cookie));
  await assertStopped(await garden.submit(cookie));
  await garden.settle();
});

test("T-COST-02 止まった後の同じ Idempotency-Key の再送には、受け付け済みの同じ Run を返す", async (t) => {
  const garden = await createCostGardens(t);
  const cookie = await garden.addOwner("cost-resend@example.test");
  await garden.setLines(1, IMAGE_YEN);
  const key = "cost-lines-resend-0001";
  const runId = await runIdOf(await garden.submit(cookie, { key }));
  await assertStopped(await garden.submit(cookie));
  assert.equal(await runIdOf(await garden.submit(cookie, { key })), runId);
  await garden.settle();
});

test("T-COST-01 月の合計は日本時間の1日0時に切り替わる", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-31T14:59:30.000Z") });
  const garden = await createCostGardens(t);
  const cookie = await garden.addOwner("cost-month@example.test");
  await garden.setLines(IMAGE_YEN, IMAGE_YEN);
  await runIdOf(await garden.submit(cookie));
  await garden.settle();
  t.mock.timers.setTime(Date.parse("2026-12-31T14:59:59.999Z"));
  await assertStopped(await garden.submit(cookie));
  assert.equal((await garden.listed(cookie)).reached, "stop");
  t.mock.timers.setTime(Date.parse("2026-12-31T15:00:00.000Z"));
  assert.deepEqual(await garden.listed(cookie), { reached: null, stoppedFeatureIds: [], stopLineBelowOneImage: false });
  await runIdOf(await garden.submit(cookie));
  await garden.settle();
});

test("T-COST-01 額を決めていない園は1,000円で知らせ、3,000円で止める", async (t) => {
  const garden = await createCostGardens(t);
  const cookie = await garden.addOwner("cost-default@example.test");
  assert.deepEqual(await garden.costLines(cookie), { warning_jpy: 1_000, stop_jpy: 3_000, version: 0, reached: null, image_reservation_jpy: IMAGE_YEN });
  await garden.spend(999 * YEN);
  const at = async (yen) => {
    await garden.database.prepare("UPDATE quota_balances SET consumed_amount = ?1").bind(yen * YEN).run();
    const { reached } = await garden.costLines(cookie);
    assert.equal((await garden.listed(cookie)).reached, reached);
    return reached;
  };
  assert.deepEqual([await at(999), await at(1_000), await at(2_950), await at(2_951), await at(3_000)], [null, "warning", "warning", "stop", "stop"]);
  await assertStopped(await garden.submit(cookie));
});

test("T-COST-01 園長は額を変えられ、変えた額で受付が開き、前後の額を監査ログに残す", async (t) => {
  const garden = await createCostGardens(t);
  const cookie = await garden.addOwner("cost-change@example.test");
  await garden.spend(3_000 * YEN);
  await assertStopped(await garden.submit(cookie));
  const changed = await garden.change(cookie, { warning_jpy: 2_000, stop_jpy: 5_000, expected_version: 0 });
  assert.equal(changed.status, 200, await changed.clone().text());
  assert.equal(changed.headers.get("cache-control"), "no-store");
  assert.deepEqual(await changed.json(), { warning_jpy: 2_000, stop_jpy: 5_000, version: 1 });
  assert.deepEqual(await garden.costLines(cookie), { warning_jpy: 2_000, stop_jpy: 5_000, version: 1, reached: "warning", image_reservation_jpy: IMAGE_YEN });
  await runIdOf(await garden.submit(cookie));
  assert.equal((await garden.change(cookie, { warning_jpy: 1, stop_jpy: 1, expected_version: 1 })).status, 200);
  await assertStopped(await garden.submit(cookie));
  assert.deepEqual((await garden.audits()).map(({ organization_id: gardenId, target_type: type, target_id: target, result }) => [gardenId, type, target, result]), [
    [organizationId, "organization", organizationId, { previous_warning_jpy: 1_000, previous_stop_jpy: 3_000, warning_jpy: 2_000, stop_jpy: 5_000 }],
    [organizationId, "organization", organizationId, { previous_warning_jpy: 2_000, previous_stop_jpy: 5_000, warning_jpy: 1, stop_jpy: 1 }],
  ]);
  assert.equal(await garden.guards(), 0);
  await garden.settle();
});

test("T-COST-01 同じ版から同時に変えたら1つだけ通し、ほかは409で断って額も監査ログも変えない", async (t) => {
  const garden = await createCostGardens(t);
  const cookie = await garden.addOwner("cost-version@example.test");
  const responses = await Promise.all([10, 20, 30, 40].map((stop) => garden.change(cookie, { warning_jpy: 1, stop_jpy: stop, expected_version: 0 })));
  assert.deepEqual(responses.map(({ status }) => status).sort(), [200, 409, 409, 409]);
  const winner = await responses.find(({ status }) => status === 200).json();
  for (const response of responses.filter(({ status }) => status === 409)) assert.equal((await response.json()).code, "COST_LINES_CHANGED");
  assert.deepEqual(await garden.stored(), [{ organization_id: organizationId, ...winner }]);
  assert.equal((await garden.audits()).length, 1);
  for (const expected of [0, 2]) assert.equal((await garden.change(cookie, { warning_jpy: 1, stop_jpy: 50, expected_version: expected })).status, 409);
});

test("T-COST-01 額を変えられるのは、その園の園長だけ", async (t) => {
  const garden = await createCostGardens(t);
  const owner = await garden.addOwner("cost-owner@example.test");
  const outsider = await garden.addOwner("cost-outsider@example.test", OTHER_GARDEN);
  const body = { warning_jpy: 10, stop_jpy: 20, expected_version: 0 };
  assert.deepEqual(await refusalOf(await garden.change(undefined, body)), [401, "VERIFIED_SESSION_REQUIRED"]);
  assert.deepEqual(await refusalOf(await garden.change(outsider, body)), [404, "ORGANIZATION_NOT_FOUND"]);
  const { id: outsiderId } = await garden.database.prepare("SELECT id FROM user WHERE email = 'cost-outsider@example.test'").first();
  await garden.database.batch(gardenMemberStatements(garden.database, { organizationId, userId: outsiderId, role: "admin", now: Date.now() }));
  for (const role of ["admin", "member"]) {
    await garden.database.prepare("UPDATE member SET role = ?1 WHERE organization_id = ?2 AND user_id = ?3").bind(role, organizationId, outsiderId).run();
    assert.deepEqual(await refusalOf(await garden.change(outsider, body)), [403, "COST_LINES_OWNER_REQUIRED"], role);
  }
  await garden.database.prepare("UPDATE organization_states SET status = 'suspended' WHERE organization_id = ?1").bind(organizationId).run();
  assert.deepEqual(await refusalOf(await garden.change(owner, body)), [404, "ORGANIZATION_NOT_FOUND"]);
  assert.deepEqual(await garden.stored(), []);
  assert.deepEqual(await garden.audits(), []);
});

for (const [label, statement] of Object.entries(ownershipLosses(organizationId))) {
  test(`T-COST-01 権限を確かめた後、保存の前に${label}が起きたら、額も監査ログも変えない`, async (t) => {
    const garden = await createCostGardens(t);
    await garden.addOwner("cost-loss@example.test");
    const { id: userId } = await garden.database.prepare("SELECT id FROM user").first();
    const { id: sessionId } = await garden.database.prepare("SELECT id FROM session").first();
    const change = (stopJpy, expectedVersion) => commitCostLinesChange(garden.database, { sessionId, userId, organizationId }, { warning_jpy: 1, stop_jpy: stopJpy, expected_version: expectedVersion }, Date.now());
    assert.deepEqual(await change(10, 0), { warning_jpy: 1, stop_jpy: 10, version: 1 });
    await garden.database.prepare(statement).bind(userId).run();
    assert.equal(await change(20, 1), null);
    assert.deepEqual(await garden.stored(), [{ organization_id: organizationId, warning_jpy: 1, stop_jpy: 10, version: 1 }]);
    assert.equal((await garden.audits()).length, 1);
  });
}

test("T-COST-01 止める額の上限は1万円で、API と DB で同じ", async (t) => {
  assert.equal(COST_LINE_MAX_JPY, 10_000);
  const garden = await createCostGardens(t);
  const cookie = await garden.addOwner("cost-limit@example.test");
  const refused = await garden.change(cookie, { warning_jpy: 1, stop_jpy: 10_001, expected_version: 0 });
  assert.equal((await refused.json()).message, "額は1円から10,000円までの整数で、知らせる額を止める額以下にしてください。");
  assert.equal((await garden.change(cookie, { warning_jpy: 1, stop_jpy: 10_000, expected_version: 0 })).status, 200);
  await garden.setLines(1, COST_LINE_MAX_JPY);
  await assert.rejects(garden.setLines(1, COST_LINE_MAX_JPY + 1), /organization_cost_lines_amounts/u);
});

test("T-COST-02 断った直後に合計が下がったら、1回だけ受け付け直す", async (t) => {
  const garden = await createCostGardens(t);
  const cookie = await garden.addOwner("cost-released@example.test");
  await garden.setLines(1, 100);
  await garden.spend(60 * YEN);
  let refusals = 0;
  const DB = new Proxy(garden.database, {
    get(target, property) {
      if (property === "batch") return async (statements) => target.batch(statements).catch(async (error) => {
        refusals += 1;
        await target.prepare("UPDATE quota_balances SET consumed_amount = ?1 WHERE feature_id = 'seisaku'").bind(40 * YEN).run();
        throw error;
      });
      const value = Reflect.get(target, property);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  await runIdOf(await garden.submit(cookie, { env: { ...garden.env, DB } }));
  assert.equal(refusals, 1);
  assert.deepEqual(await garden.counts(), { runs: 1, reservations: 1 });
  await garden.settle();
});

test("止める額が画像1枚の見積もりより低い園には、来月になっても作れないと分かる印を返す", async (t) => {
  const garden = await createCostGardens(t);
  const cookie = await garden.addOwner("cost-low@example.test");
  await garden.setLines(1, IMAGE_YEN);
  assert.deepEqual(await garden.listed(cookie), { reached: null, stoppedFeatureIds: [], stopLineBelowOneImage: false });
  await garden.setLines(1, IMAGE_YEN - 1);
  assert.deepEqual(await garden.listed(cookie), { reached: "stop", stoppedFeatureIds: ["illust", "nurie"], stopLineBelowOneImage: true });
  await assertStopped(await garden.submit(cookie));
});

test("T-COST-01 止める額をなくす・範囲を外れる・知らせる額が上回る変更は、保存しない", async (t) => {
  const garden = await createCostGardens(t);
  const cookie = await garden.addOwner("cost-range@example.test");
  const code = async (body) => {
    const response = await garden.change(cookie, body);
    assert.equal(response.status, 400, JSON.stringify(body));
    return (await response.json()).code;
  };
  for (const [warning, stop] of [[0, 3_000], [-1, 3_000], [1_000, 10_001], [3_001, 3_000], [1.5, 3_000], [1, 2.5]]) {
    assert.equal(await code({ warning_jpy: warning, stop_jpy: stop, expected_version: 0 }), "COST_LINES_NOT_ALLOWED", `${warning}/${stop}`);
  }
  for (const body of [null, [], {}, { warning_jpy: 1, stop_jpy: null, expected_version: 0 }, { warning_jpy: "1", stop_jpy: 2, expected_version: 0 }, { warning_jpy: 1, stop_jpy: 2 },
    { warning_jpy: 1, stop_jpy: 2, expected_version: -1 }, { warning_jpy: 1, stop_jpy: 2, expected_version: 0, enabled: false }]) {
    assert.equal(await code(body), "INVALID_REQUEST", JSON.stringify(body));
  }
  assert.equal((await garden.call(`${linesPath()}?x=1`, { method: "PUT", cookie, body: { warning_jpy: 1, stop_jpy: 2, expected_version: 0 } })).status, 400);
  assert.deepEqual(await garden.stored(), []);
});

test("園の一覧は、職員には止まったAppだけを伝え、園の利用額の段階は伝えない", async (t) => {
  const garden = await createCostGardens(t);
  const cookie = await garden.addOwner("cost-role@example.test");
  await garden.spend(3_000 * YEN);
  const as = async (role) => {
    await garden.database.prepare("UPDATE member SET role = ?1").bind(role).run();
    return garden.listed(cookie);
  };
  const stoppedFeatureIds = ["illust", "nurie"];
  assert.deepEqual(await as("owner"), { reached: "stop", stoppedFeatureIds, stopLineBelowOneImage: false });
  assert.deepEqual(await as("admin"), { reached: "stop", stoppedFeatureIds, stopLineBelowOneImage: false });
  assert.deepEqual(await as("member"), { reached: null, stoppedFeatureIds, stopLineBelowOneImage: false });
});

test("画面に出す画像1枚の額は1円未満を切り上げ、その額を止める額にすれば必ず1枚作れる", () => {
  const image = 47 * YEN;
  assert.equal(imageReservationJpy({ nurie: image, illust: image }), 47);
  assert.equal(imageReservationJpy({ nurie: image, illust: image + 1 }), 48);
  assert.equal(imageReservationJpy({}), null);
  const attentionAt = (stopJpy) => costAttention({ lines: { warning_jpy: 1, stop_jpy: stopJpy }, version: 1, totalJpyMicros: 0 }, { nurie: image + 1, illust: image + 1 });
  assert.deepEqual(attentionAt(48), { reached: null, stoppedFeatureIds: [], stopLineBelowOneImage: false });
  assert.deepEqual(attentionAt(47), { reached: "stop", stoppedFeatureIds: ["illust", "nurie"], stopLineBelowOneImage: true });
});

test("画像1枚の額と「画像1枚分より低い」の判定に、検索する文章の予約額を混ぜない", () => {
  const reservations = { nurie: 47 * YEN, illust: 47 * YEN, ehon: 120 * YEN };
  const attentionAt = (stopJpy) => costAttention({ lines: { warning_jpy: 1, stop_jpy: stopJpy }, version: 1, totalJpyMicros: 0 }, reservations);
  assert.equal(imageReservationJpy(reservations), 47);
  assert.equal(imageReservationJpy({ ehon: 120 * YEN }), null);
  assert.deepEqual(attentionAt(120), { reached: null, stoppedFeatureIds: [], stopLineBelowOneImage: false });
  assert.deepEqual(attentionAt(119), { reached: "stop", stoppedFeatureIds: ["ehon"], stopLineBelowOneImage: false });
  assert.deepEqual(attentionAt(46), { reached: "stop", stoppedFeatureIds: ["illust", "nurie", "ehon"], stopLineBelowOneImage: true });
});

test("止めたことを伝える文は、画像と、検索する文章とで分け、使えないAppを使えると書かない", () => {
  assert.deepEqual(COST_STOPPED_FEATURE_IDS, ["illust", "nurie", "ehon"]);
  for (const featureId of ["illust", "nurie"]) assert.equal(organizationCostStoppedMessage(featureId), ORGANIZATION_COST_STOPPED_MESSAGE);
  assert.match(organizationCostStoppedMessage("ehon"), /止める額に達したか、次の1回で超えます。検索しない文章のAppは使えます。/u);
});
