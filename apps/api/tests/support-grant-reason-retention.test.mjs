import assert from "node:assert/strict";
import test from "node:test";

import fc from "fast-check";

import { SUPPORT_RESOURCE_TYPES } from "@minori/contracts";

import { fuzzOptions } from "../../../tests/helpers/fuzz-runs.mjs";
import { eraseEndedSupportGrantReasons } from "../dist/domain/support-access/reason-retention.js";
import { runScheduledRetention } from "../dist/transport/retention/scheduled.js";
import { DAY_MS, iso } from "./helpers/conversation-bodies.mjs";
import { codeOf, createSupportAccessFixture, HOUR_MS, NOW, REASON, TARGETS } from "./helpers/support-access-fixture.mjs";

const KEPT_FOR_MS = 90 * DAY_MS;
const WITHOUT_REASON = `SELECT id, organization_id, grantor_user_id, grantor_member_id, operator_user_id, consent_id, resource_type, idempotency_key, granted_at_ms, expires_at_ms
  FROM support_access_grants ORDER BY id`;

async function recordsOf(fixture) {
  const [grants, resources, consents, audits] = await Promise.all([
    fixture.rows(WITHOUT_REASON),
    fixture.rows("SELECT * FROM support_access_grant_resources ORDER BY grant_id, resource_id"),
    fixture.rows("SELECT * FROM consent_records ORDER BY id"),
    fixture.rows("SELECT * FROM audit_logs WHERE target_type = 'support_access_grant' ORDER BY id"),
  ]);
  return { grants, resources, consents, audits };
}

test("相談の内容は、期限と取り消しの早いほうから90日たった定時処理で消え、許可・対象・同意・監査の行は残る", async (t) => {
  const fixture = await createSupportAccessFixture(t);
  const logs = [];
  for (const level of ["info", "warn", "error"]) t.mock.method(console, level, (line) => logs.push(JSON.parse(line)));
  const lasting = (days, target) => ({ ...target, expires_at: iso(NOW + days * DAY_MS) });
  const expired = await fixture.grant("member-a", lasting(1, TARGETS.ai_run));
  const revoked = await fixture.grant("owner-a", lasting(3, TARGETS.shared_artifact));
  const withdrawnAfterExpiry = await fixture.grant("admin-a", lasting(2, TARGETS.organization_settings));
  const longest = await fixture.grant("owner-a", lasting(7, TARGETS.organization_settings));
  fixture.state.now = NOW + HOUR_MS;
  await fixture.revoke("owner-a", revoked.grant_id);
  fixture.state.now = NOW + 5 * DAY_MS;
  assert.equal((await fixture.call("admin-a", "POST", "/consents/current-terms-admin-a/withdraw")).status, 200);
  const before = await recordsOf(fixture);
  assert.equal(before.consents.find(({ id }) => id === withdrawnAfterExpiry.consent_id).withdrawn_at_ms, NOW + 5 * DAY_MS, "期限のあとに同意が撤回された");

  const inOrder = [[expired, NOW + DAY_MS], [revoked, NOW + HOUR_MS], [withdrawnAfterExpiry, NOW + 2 * DAY_MS], [longest, NOW + 7 * DAY_MS]].sort(([, one], [, other]) => one - other);
  for (const [index, [, endedAt]] of inOrder.entries()) {
    assert.deepEqual(await eraseEndedSupportGrantReasons(fixture.database, endedAt + KEPT_FOR_MS - 1), { erased: 0 }, "90日の1ミリ秒前");
    logs.length = 0;
    const outcomes = await runScheduledRetention({ DB: fixture.database }, endedAt + KEPT_FOR_MS);
    assert.deepEqual(outcomes.filter(({ ok }) => !ok), []);
    assert.equal(logs.find(({ event }) => event === "retention.support_grant_reasons").erased, 1, "ちょうど90日");
    assert.deepEqual(
      await fixture.rows("SELECT id, reason FROM support_access_grants WHERE reason IS NOT NULL ORDER BY id"),
      inOrder.slice(index + 1).map(([{ grant_id: id }]) => ({ id, reason: REASON })).sort((one, other) => (one.id < other.id ? -1 : 1)),
    );
    assert.deepEqual(await recordsOf(fixture), before, "相談の内容のほかは変えない");
  }
});

test("相談の内容が消えたあとも、利用者と運営の一覧は新しい許可を出し、古い操作キーの再送は新しい許可に化けない", async (t) => {
  const fixture = await createSupportAccessFixture(t);
  t.mock.method(console, "info", () => {});
  const headers = { "idempotency-key": "support-erased-0001" };
  const ended = await (await fixture.request("owner-a", TARGETS.organization_settings, { headers })).json();
  const later = NOW + DAY_MS + KEPT_FOR_MS;
  await fixture.database.prepare("UPDATE session SET created_at = ?1, updated_at = ?1, expires_at = ?2").bind(later, later + DAY_MS).run();
  fixture.state.now = later;
  await runScheduledRetention({ DB: fixture.database }, later);
  assert.deepEqual(await fixture.rows("SELECT id, reason FROM support_access_grants"), [{ id: ended.grant_id, reason: null }]);
  assert.deepEqual([await fixture.memberGrants("owner-a"), await fixture.operatorGrants()], [[], []]);

  const open = await fixture.grant("owner-a", { ...TARGETS.organization_settings, reason: "新しい相談" });
  for (const listed of [await fixture.memberGrants("owner-a"), await fixture.operatorGrants()]) {
    assert.deepEqual(listed.map(({ id, reason }) => ({ id, reason })), [{ id: open.grant_id, reason: "新しい相談" }]);
  }
  assert.equal(await codeOf(await fixture.request("owner-a", TARGETS.organization_settings, { headers })), "409 IDEMPOTENCY_PAYLOAD_CONFLICT");
  const revocation = await fixture.revoke("owner-a", ended.grant_id);
  assert.deepEqual([revocation.status, await revocation.json()], [200, { revoked: false }]);
});

async function insertGrants(fixture, grants) {
  const rows = JSON.stringify(grants);
  await fixture.database.batch([
    fixture.database.prepare(`INSERT INTO consent_records (id, user_id, purpose, resource_scope, consent_version, recorded_at_ms, withdrawn_at_ms)
      SELECT value ->> 'id', 'owner-a', 'support_view', value ->> 'id', 'v1', value ->> 'grantedAt', value ->> 'withdrawnAt' FROM json_each(?)`).bind(rows),
    fixture.database.prepare(`INSERT INTO support_access_grants (id, organization_id, grantor_user_id, grantor_member_id, operator_user_id, consent_id, resource_type, reason, idempotency_key, granted_at_ms, expires_at_ms)
      SELECT value ->> 'id', 'garden-a', 'owner-a', 'garden-a-owner-a', 'operator-a', value ->> 'id', value ->> 'resourceType', value ->> 'reason',
        'idempotency-key-' || (value ->> 'id'), value ->> 'grantedAt', value ->> 'expiresAt' FROM json_each(?)`).bind(rows),
  ]);
}

const grantHistory = fc.record({
  resourceType: fc.constantFrom(...SUPPORT_RESOURCE_TYPES),
  lengthMs: fc.constantFrom(1, HOUR_MS, DAY_MS, 7 * DAY_MS),
  withdrawnAfterMs: fc.option(fc.constantFrom(0, 1, HOUR_MS, DAY_MS, 7 * DAY_MS, 60 * DAY_MS)),
  edge: fc.constantFrom("granted", "expired", "withdrawn"),
  offsetMs: fc.constantFrom(-DAY_MS, -1, 0, 1, DAY_MS),
});
const REVOKED_AT_ONCE_JUST_DUE = SUPPORT_RESOURCE_TYPES.map((resourceType) => ({ resourceType, lengthMs: 7 * DAY_MS, withdrawnAfterMs: 0, edge: "withdrawn", offsetMs: 0 }));

test("許可の長さと取り消しの時刻がどう重なっても、残る相談の内容は、終わって90日たっていない許可のものだけ", async (t) => {
  const fixture = await createSupportAccessFixture(t);
  let round = 0;
  await fc.assert(fc.asyncProperty(fc.array(grantHistory, { minLength: 1, maxLength: 12 }), async (histories) => {
    round += 1;
    await fixture.database.prepare("DELETE FROM support_access_grants").run();
    const grants = histories.map(({ resourceType, lengthMs, withdrawnAfterMs, edge, offsetMs }, index) => {
      const sinceGrant = { granted: 0, expired: lengthMs, withdrawn: withdrawnAfterMs ?? 0 }[edge];
      const grantedAt = NOW - KEPT_FOR_MS - sinceGrant + offsetMs;
      return { id: `grant-${round}-${String(index).padStart(2, "0")}`, resourceType, grantedAt, expiresAt: grantedAt + lengthMs, withdrawnAt: withdrawnAfterMs === null ? null : grantedAt + withdrawnAfterMs, reason: REASON };
    });
    await insertGrants(fixture, grants);
    const kept = grants.filter(({ expiresAt, withdrawnAt }) => NOW - Math.min(expiresAt, withdrawnAt ?? Infinity) < KEPT_FOR_MS).map(({ id }) => id);

    const { erased } = await eraseEndedSupportGrantReasons(fixture.database, NOW);

    assert.deepEqual((await fixture.rows("SELECT id FROM support_access_grants WHERE reason IS NOT NULL ORDER BY id")).map(({ id }) => id), kept);
    assert.equal(erased, grants.length - kept.length);
  }), fuzzOptions({ numRuns: 30, examples: [[REVOKED_AT_ONCE_JUST_DUE]] }));
});

test("消し終わった許可と、終わっていない許可がいくら増えても、定時処理が読む行は増えない", async (t) => {
  const fixture = await createSupportAccessFixture(t);
  const many = (name, grantedAt, reason) => Array.from({ length: 300 }, (_, index) => ({ id: `${name}-${index}`, resourceType: "organization_settings", grantedAt, expiresAt: grantedAt + DAY_MS, withdrawnAt: null, reason }));
  await insertGrants(fixture, [...many("erased", NOW - 400 * DAY_MS, null), ...many("open", NOW, REASON)]);
  await insertGrants(fixture, [{ id: "due", resourceType: "organization_settings", grantedAt: NOW - 200 * DAY_MS, expiresAt: NOW - 199 * DAY_MS, withdrawnAt: null, reason: REASON }]);
  const read = [];
  const counted = {
    prepare: (query) => ({ bind: (...bindings) => ({ run: async () => {
      const result = await fixture.database.prepare(query).bind(...bindings).run();
      read.push(result.meta.rows_read);
      return result;
    } }) }),
  };
  assert.deepEqual(await eraseEndedSupportGrantReasons(counted, NOW), { erased: 1 });
  assert.deepEqual(await eraseEndedSupportGrantReasons(counted, NOW), { erased: 0 });
  t.diagnostic(`読んだ行 ${read.join("、")}`);
  assert.ok(read.every((rows) => rows <= 10), `読んだ行が ${read.join("、")}`);
});
