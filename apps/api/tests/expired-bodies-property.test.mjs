import assert from "node:assert/strict";
import test from "node:test";

import { CONVERSATION_RETENTION_DAYS } from "@minori/contracts";
import fc from "fast-check";

import { fuzzOptions } from "../../../tests/helpers/fuzz-runs.mjs";
import { purgeExpiredBodies } from "../dist/domain/retention/expired-bodies.js";
import { runScheduledRetention } from "../dist/transport/retention/scheduled.js";
import { DAY_MS, REVOKED_SHARE_RETENTION_MS, allBodiesOf, insertConversation, insertPolicy, insertShare, shareBodyOf, storedBodies } from "./helpers/conversation-bodies.mjs";
import { createMigratedLocalStorage } from "./helpers/local-d1-r2.mjs";

const NOW = Date.parse("2027-12-31T15:00:00.000Z");
const GARDENS = ["garden-a", "garden-b"];
const RUN_STATES = {
  finished: {},
  processing: { run: "running", settlement: "not_started", dispatch: "leased" },
  waiting: { run: "queued", settlement: "not_started", dispatch: "pending" },
  unknown: { run: "running", settlement: "reconciliation_pending", dispatch: "unknown" },
};

const retentionDays = fc.constantFrom(...CONVERSATION_RETENTION_DAYS);
const jitterMs = fc.constantFrom(-DAY_MS, -1, 0, 1, DAY_MS);
const policy = fc.record({ days: retentionDays, pendingDays: retentionDays, effectiveInMs: fc.constantFrom(-3 * DAY_MS, -1, 0, 1, 7 * DAY_MS) });
const conversation = fc.record({ garden: fc.nat({ max: GARDENS.length - 1 }), ageDays: retentionDays, jitterMs, state: fc.constantFrom(...Object.keys(RUN_STATES)) });
const revokedAgoMs = fc.option(fc.constantFrom(0, REVOKED_SHARE_RETENTION_MS - 1, REVOKED_SHARE_RETENTION_MS, REVOKED_SHARE_RETENTION_MS + 1));
const sharedCopy = fc.record({ garden: fc.nat({ max: GARDENS.length - 1 }), ageDays: retentionDays, jitterMs, revokedAgoMs });

const EXTENSION_WAITING = [
  [{ days: 30, pendingDays: 90, effectiveInMs: -3 * DAY_MS }, { days: 30, pendingDays: 30, effectiveInMs: 0 }],
  [{ garden: 0, ageDays: 30, jitterMs: -1, state: "finished" }, { garden: 1, ageDays: 30, jitterMs: -1, state: "finished" }],
  [{ garden: 0, ageDays: 30, jitterMs: -1, revokedAgoMs: null }, { garden: 0, ageDays: 30, jitterMs: -1, revokedAgoMs: 0 }],
  true,
];

function expectedExpiry(createdAt, { days, pendingDays, effectiveInMs }) {
  const original = createdAt + days * DAY_MS;
  const effectiveAt = NOW + effectiveInMs;
  if (effectiveAt > NOW) return original;
  const stillOpenAt = pendingDays < days ? NOW : effectiveAt;
  return original > stillOpenAt ? createdAt + pendingDays * DAY_MS : original;
}

function expectedShareDeletion(createdAt, revokedAt, retention) {
  if (revokedAt === null) return expectedExpiry(createdAt, retention);
  const extended = retention.pendingDays > retention.days;
  const expiry = extended ? createdAt + retention.days * DAY_MS : expectedExpiry(createdAt, retention);
  return Math.min(expiry, revokedAt + REVOKED_SHARE_RETENTION_MS);
}

test("保持期間の変更と本文の古さと Run の状態がどう重なっても、定時処理のあとに残る本文は、期限の前の本文と共有、処理中の入力だけ（期限の書き換えより先に消し始めても同じ）", async (t) => {
  const { database } = await createMigratedLocalStorage(t, "expired-bodies-property");
  for (const level of ["info", "warn", "error"]) t.mock.method(console, level, () => {});

  await fc.assert(fc.asyncProperty(fc.tuple(policy, policy), fc.array(conversation, { minLength: 1, maxLength: 8 }), fc.array(sharedCopy, { maxLength: 6 }), fc.boolean(), async (policies, conversations, shares, purgeBeforeApplying) => {
    await database.batch(["ai_runs", "shared_artifacts", "organization", "deletion_tombstones", "audit_logs"].map((table) => database.prepare(`DELETE FROM ${table}`)));
    const expected = [];
    const statements = GARDENS.flatMap((organizationId, index) => {
      const { days, pendingDays, effectiveInMs } = policies[index];
      return days === pendingDays ? [] : insertPolicy(database, { organizationId, days, pendingDays, effectiveAt: NOW + effectiveInMs });
    });
    conversations.forEach(({ garden, ageDays, jitterMs: jitter, state }, index) => {
      const id = `run-${index}`;
      const createdAt = NOW - ageDays * DAY_MS + jitter;
      const { days } = policies[garden];
      statements.push(...insertConversation(database, { id, organizationId: GARDENS[garden], createdAt, expiresAt: createdAt + days * DAY_MS, ...RUN_STATES[state] }));
      const readable = expectedExpiry(createdAt, policies[garden]) > NOW;
      const [input, ...outputs] = allBodiesOf(id);
      if (readable || state === "processing") expected.push(input);
      if (readable && state === "finished") expected.push(...outputs);
    });
    shares.forEach(({ garden, ageDays, jitterMs: jitter, revokedAgoMs: revokedAgo }, index) => {
      const id = `share-${index}`;
      const createdAt = NOW - ageDays * DAY_MS + jitter;
      const revokedAt = revokedAgo === null ? null : Math.max(createdAt, NOW - revokedAgo);
      statements.push(insertShare(database, { id, organizationId: GARDENS[garden], createdAt, expiresAt: createdAt + policies[garden].days * DAY_MS, revokedAt }));
      if (expectedShareDeletion(createdAt, revokedAt, policies[garden]) > NOW) expected.push(shareBodyOf(id));
    });
    await database.batch(statements);

    if (purgeBeforeApplying) await purgeExpiredBodies(database, NOW);
    const outcomes = await runScheduledRetention({ DB: database }, NOW);

    assert.deepEqual(outcomes.filter(({ ok }) => !ok), []);
    assert.deepEqual(await storedBodies(database), expected.sort());
  }), fuzzOptions({ numRuns: 20, examples: [EXTENSION_WAITING] }));
});
