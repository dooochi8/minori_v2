import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import fc from "fast-check";

import { fuzzOptions } from "./helpers/fuzz-runs.mjs";
import { edgeKeys, readStateCharts, unionLiterals } from "./helpers/state-chart.mjs";
import {
  OFFLINE_DRAFT_TTL_MS,
  clearDraftsForAccountSwitch,
  clearDraftsForLogout,
  clearExpiredOfflineDrafts,
  clearOfflineDraft,
  clearOfflineDraftScope,
  createOfflineDraft,
  decideOfflineDraftResend,
  listOfflineDrafts,
  updateOfflineDraft,
  upsertOfflineDraft,
} from "../packages/features/dist/offline/index.js";

const START = 1_800_000_000_000;
const DAY = 24 * 60 * 60 * 1_000;
const CONTRACT = Object.freeze({ allowedFields: Object.freeze(["tone"]) });
const USERS = ["user-a", "user-b"];
const ORGS = ["org-a", "org-b"];
const SLOTS = ["d1", "d2", "d3"];

const userArb = fc.constantFrom(...USERS);
const orgArb = fc.constantFrom(...ORGS);
const action = fc.oneof(
  fc.record({ kind: fc.constant("save"), user: userArb, org: orgArb, slot: fc.constantFrom(...SLOTS), text: fc.string({ minLength: 1, maxLength: 8 }) }),
  fc.record({ kind: fc.constant("advance"), ms: fc.oneof(fc.integer({ min: 1, max: DAY }), fc.integer({ min: DAY, max: 8 * DAY })) }),
  fc.record({ kind: fc.constant("logout"), user: userArb }),
  fc.record({ kind: fc.constant("switch"), user: userArb }),
  fc.record({ kind: fc.constant("clearScope"), user: userArb, org: orgArb }),
  fc.record({ kind: fc.constant("expire") }),
);

function draftId(user, org, slot) {
  return `${user}:${org}:${slot}`;
}

function live(entry, now) {
  return now - entry.createdAtMs < OFFLINE_DRAFT_TTL_MS;
}

function replay(actions) {
  let now = START;
  let drafts = Object.freeze([]);
  const model = new Map();
  for (const step of actions) {
    if (step.kind === "advance") now += step.ms;
    if (step.kind === "save") {
      const id = draftId(step.user, step.org, step.slot);
      const existing = drafts.find((draft) => draft.draftId === id);
      const known = model.get(id);
      if (existing && known && live(known, now) && now > existing.updatedAtMs) {
        drafts = upsertOfflineDraft(drafts, updateOfflineDraft(existing, { text: step.text }, now, CONTRACT));
        model.set(id, { ...known, text: step.text });
      } else if (!existing) {
        drafts = upsertOfflineDraft(drafts, createOfflineDraft({
          draftId: id,
          userId: step.user,
          organizationId: step.org,
          text: step.text,
          submission: { featureId: "mail", clientOperationId: `op-${id}`, idempotencyKey: `idem-${id}` },
        }, { nowMs: now, ttlMs: OFFLINE_DRAFT_TTL_MS }, CONTRACT));
        model.set(id, { user: step.user, org: step.org, text: step.text, createdAtMs: now });
      }
    }
    if (step.kind === "logout") {
      drafts = clearDraftsForLogout(drafts, step.user);
      for (const [id, entry] of model) if (entry.user === step.user) model.delete(id);
    }
    if (step.kind === "switch") {
      drafts = clearDraftsForAccountSwitch(drafts, step.user);
      for (const [id, entry] of model) if (entry.user === step.user) model.delete(id);
    }
    if (step.kind === "clearScope") {
      drafts = clearOfflineDraftScope(drafts, { userId: step.user, organizationId: step.org });
      for (const [id, entry] of model) if (entry.user === step.user && entry.org === step.org) model.delete(id);
    }
    if (step.kind === "expire") {
      drafts = clearExpiredOfflineDrafts(drafts, now);
      for (const [id, entry] of model) if (!live(entry, now)) model.delete(id);
    }
    checkInvariants(drafts, model, now, step);
  }
  return { drafts, model, now };
}

function checkInvariants(drafts, model, now, step) {
  for (const user of USERS) {
    for (const org of ORGS) {
      const listed = listOfflineDrafts(drafts, { userId: user, organizationId: org }, now);
      const expected = [...model.entries()]
        .filter(([, entry]) => entry.user === user && entry.org === org && live(entry, now))
        .map(([id, entry]) => [id, entry.text])
        .sort();
      assert.deepEqual(listed.map((draft) => [draft.draftId, draft.text]).sort(), expected, `${user}/${org}`);
      for (const draft of listed) {
        assert.equal(draft.userId, user);
        assert.equal(draft.organizationId, org);
      }
      const keys = drafts.filter((draft) => draft.userId === user && draft.organizationId === org).map((draft) => draft.submission.idempotencyKey);
      assert.equal(new Set(keys).size, keys.length, "同じ範囲で冪等キーが重複した");
    }
  }
  if (step.kind === "logout" || step.kind === "switch") {
    assert.equal(drafts.some((draft) => draft.userId === step.user), false, `${step.user} の下書きが残った`);
  }
  for (const draft of drafts) {
    const entry = model.get(draft.draftId);
    assert.ok(entry, `モデルにない下書き ${draft.draftId}`);
    assert.equal(draft.expiresAtMs, entry.createdAtMs + OFFLINE_DRAFT_TTL_MS);
    assert.equal(draft.submission.idempotencyKey, `idem-${draft.draftId}`);
  }
}

test("ランダムな操作列で、実装の下書き一覧はモデルと一致し、ログアウト後に本人の下書きが残らない", () => {
  fc.assert(fc.property(fc.array(action, { maxLength: 30 }), (actions) => {
    replay(actions);
  }), fuzzOptions({ numRuns: 300 }));
});

const session = fc.option(fc.record({
  userId: userArb,
  valid: fc.boolean(),
  emailVerified: fc.boolean(),
  expiresAtMs: fc.integer({ min: START - DAY, max: START + 9 * DAY }),
}), { nil: null });
const membership = fc.option(fc.record({
  userId: userArb,
  organizationId: orgArb,
  state: fc.constantFrom("active", "left", "suspended"),
}), { nil: null });

test("再送が許可されるのは条件をすべて満たすときだけで、必ず元の園と冪等キーを使う", () => {
  const draft = createOfflineDraft({
    draftId: "draft-1",
    userId: "user-a",
    organizationId: "org-a",
    text: "本文",
    submission: { featureId: "mail", clientOperationId: "op-1", idempotencyKey: "idem-1" },
  }, { nowMs: START, ttlMs: OFFLINE_DRAFT_TTL_MS }, CONTRACT);
  fc.assert(fc.property(
    fc.integer({ min: 0, max: 8 * DAY }),
    fc.option(orgArb, { nil: null }),
    fc.boolean(),
    fc.integer({ min: -1, max: 1 }),
    session,
    membership,
    (elapsed, currentOrganizationId, hasCheck, skew, sessionValue, membershipValue) => {
      const nowMs = START + elapsed;
      const serverCheck = hasCheck ? { checkedAtMs: nowMs + skew, session: sessionValue, membership: membershipValue } : null;
      const decision = decideOfflineDraftResend(draft, { nowMs, currentOrganizationId, serverCheck });
      const expected =
        elapsed < OFFLINE_DRAFT_TTL_MS &&
        serverCheck !== null && skew === 0 &&
        sessionValue !== null && sessionValue.valid && nowMs < sessionValue.expiresAtMs && sessionValue.emailVerified &&
        sessionValue.userId === draft.userId &&
        currentOrganizationId === draft.organizationId &&
        membershipValue !== null && membershipValue.userId === draft.userId && membershipValue.organizationId === draft.organizationId &&
        membershipValue.state === "active";
      assert.equal(decision.allowed, expected, JSON.stringify(decision));
      if (decision.allowed) {
        assert.deepEqual(decision, { allowed: true, draftId: "draft-1", userId: "user-a", organizationId: "org-a", idempotencyKey: "idem-1" });
      }
    },
  ), fuzzOptions({ numRuns: 2_000 }));
});

test("状態遷移図の「再送しない理由」は実装の OfflineDraftResendBlockedReason と一致する", async () => {
  const source = await readFile(new URL("../packages/features/src/offline/offline-draft.ts", import.meta.url), "utf8");
  const chart = await readFile(new URL("../docs/harness/state-charts/offline-draft.md", import.meta.url), "utf8");
  const documented = [...chart.matchAll(/^\| `(\w+)` \|/gmu)].map((match) => match[1]).sort();
  assert.deepEqual(documented, unionLiterals(source, "OfflineDraftResendBlockedReason"));
});

const [draftChart] = await readStateCharts(new URL("../docs/harness/state-charts/offline-draft.md", import.meta.url));

function chartDraft() {
  return createOfflineDraft({
    draftId: "draft-1",
    userId: "user-a",
    organizationId: "org-a",
    text: "本文",
    submission: { featureId: "mail", clientOperationId: "op-1", idempotencyKey: "idem-1" },
  }, { nowMs: START, ttlMs: OFFLINE_DRAFT_TTL_MS }, CONTRACT);
}

function scopeOf(draft) {
  return { userId: draft.userId, organizationId: draft.organizationId };
}

function listedDraft(drafts, draft, nowMs) {
  return listOfflineDrafts(drafts, scopeOf(draft), nowMs).find((candidate) => candidate.draftId === draft.draftId);
}

function kept(drafts, draft, nowMs) {
  return listedDraft(drafts, draft, nowMs) !== undefined;
}

function present(drafts, draft) {
  return drafts.some((candidate) => candidate.draftId === draft.draftId);
}

function readyContext(nowMs, scope) {
  return {
    nowMs,
    currentOrganizationId: scope.organizationId,
    serverCheck: {
      checkedAtMs: nowMs,
      session: { userId: scope.userId, valid: true, emailVerified: true, expiresAtMs: nowMs + DAY },
      membership: { userId: scope.userId, organizationId: scope.organizationId, state: "active" },
    },
  };
}

function blockedContexts(nowMs, scope) {
  const ready = readyContext(nowMs, scope);
  return [
    ["server_check_missing", { ...ready, serverCheck: null }],
    ["organization_mismatch", { ...ready, currentOrganizationId: `${scope.organizationId}-other` }],
    ["membership_inactive", { ...ready, serverCheck: { ...ready.serverCheck, membership: { ...ready.serverCheck.membership, state: "left" } } }],
  ];
}

function observedDraftTransitions() {
  const edges = [];
  const observe = (from, to, tag = null) => edges.push({ from, to, tag });
  const draft = chartDraft();
  const scope = scopeOf(draft);
  const drafts = upsertOfflineDraft(Object.freeze([]), draft);
  if (kept(drafts, draft, START)) observe("[*]", "saved");

  const updated = updateOfflineDraft(draft, { text: "更新" }, START + 1, CONTRACT);
  const afterUpdate = upsertOfflineDraft(drafts, updated);
  if (
    kept(afterUpdate, draft, START + 1) &&
    updated.expiresAtMs === draft.expiresAtMs &&
    updated.submission.idempotencyKey === draft.submission.idempotencyKey
  ) observe("saved", "saved");

  const decidedAt = START + DAY;
  assert.ok(kept(drafts, draft, decidedAt), "再送を判定する時刻に下書きが残っていない");
  observe("saved", "deciding");

  const accepted = decideOfflineDraftResend(draft, readyContext(decidedAt, scope));
  if (accepted.allowed) {
    observe("deciding", "resending");
    if (!present(clearOfflineDraft(drafts, accepted), draft)) observe("resending", "cleared");
  }

  const later = readyContext(decidedAt + DAY, scope);
  for (const [reason, context] of blockedContexts(decidedAt, scope)) {
    const decision = decideOfflineDraftResend(draft, context);
    assert.equal(decision.allowed, false, reason);
    assert.equal(decision.reason, reason);
    observe("deciding", "blocked");
    const again = listedDraft(drafts, draft, later.nowMs);
    if (again && decideOfflineDraftResend(again, later).allowed) observe("blocked", "saved");
  }

  const clearings = {
    expired: [clearExpiredOfflineDrafts(drafts, START + OFFLINE_DRAFT_TTL_MS)],
    signout: [clearDraftsForLogout(drafts, draft.userId), clearDraftsForAccountSwitch(drafts, draft.userId)],
    discard: [clearOfflineDraft(drafts, draft)],
    scope: [clearOfflineDraftScope(drafts, scope)],
  };
  for (const [reason, results] of Object.entries(clearings)) {
    if (results.every((cleared) => !present(cleared, draft))) observe("saved", "cleared", reason);
  }
  if (edges.some((candidate) => candidate.to === "cleared")) observe("cleared", "[*]");
  return edges;
}

function distinctEdgeKeys(edges) {
  return [...new Set(edgeKeys(edges, { includeTerminals: true, withTag: true }))];
}

test("状態遷移図の辺は、実装の操作で観測できる遷移と一致する", () => {
  assert.deepEqual(distinctEdgeKeys(draftChart.edges), distinctEdgeKeys(observedDraftTransitions()));
});
