import assert from "node:assert/strict";
import test from "node:test";

import {
  OfflineDraftValidationError,
  clearDraftsForAccountSwitch,
  clearDraftsForLogout,
  clearExpiredOfflineDrafts,
  clearOfflineDraft,
  clearOfflineDraftScope,
  createOfflineDraft,
  decideOfflineDraftResend,
  listOfflineDrafts,
  restoreOfflineDraft,
  updateOfflineDraft,
  upsertOfflineDraft,
} from "../packages/features/dist/offline/index.js";

const NOW = 1_800_000_000_000;
const TTL = 60_000;

function input(overrides = {}) {
  return {
    draftId: "draft-1",
    userId: "user-1",
    organizationId: "org-1",
    text: "未送信の本文",
    formValues: {
      tone: "gentle",
      count: 2,
      approved: false,
      optional: null,
      tags: ["spring", "indoor"],
    },
    submission: {
      featureId: "mail-reply",
      clientOperationId: "operation-1",
      idempotencyKey: "idem-original",
    },
    ...overrides,
  };
}

function draft(overrides = {}, clock = { nowMs: NOW, ttlMs: TTL }) {
  return createOfflineDraft(input(overrides), clock);
}

function serverCheck(overrides = {}) {
  return {
    checkedAtMs: NOW,
    session: {
      userId: "user-1",
      valid: true,
      emailVerified: true,
      expiresAtMs: NOW + TTL,
    },
    membership: {
      userId: "user-1",
      organizationId: "org-1",
      state: "active",
    },
    ...overrides,
  };
}

function resendContext(overrides = {}) {
  return {
    nowMs: NOW,
    currentOrganizationId: "org-1",
    serverCheck: serverCheck(),
    ...overrides,
  };
}

function assertValidationCode(action, code) {
  assert.throws(action, (error) => {
    assert.equal(error instanceof OfflineDraftValidationError, true);
    assert.equal(error.code, code);
    return true;
  });
}

test("creates only the allowlisted offline draft shape with an explicit finite TTL", () => {
  const created = draft();

  assert.deepEqual(Object.keys(created).sort(), [
    "createdAtMs",
    "draftId",
    "expiresAtMs",
    "formValues",
    "organizationId",
    "schemaVersion",
    "submission",
    "text",
    "updatedAtMs",
    "userId",
  ]);
  assert.equal(created.expiresAtMs, NOW + TTL);
  assert.deepEqual(Object.keys(created.submission).sort(), [
    "clientOperationId",
    "featureId",
    "idempotencyKey",
  ]);
});

test("requires a positive finite safe-integer TTL without inventing a default", () => {
  for (const ttlMs of [undefined, 0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assertValidationCode(
      () => createOfflineDraft(input(), { nowMs: NOW, ttlMs }),
      "invalid_ttl",
    );
  }
  assertValidationCode(
    () =>
      createOfflineDraft(input(), {
        nowMs: Number.MAX_SAFE_INTEGER - 1,
        ttlMs: 2,
      }),
    "invalid_ttl",
  );
});

test("rejects invalid clock values", () => {
  for (const nowMs of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assertValidationCode(
      () => createOfflineDraft(input(), { nowMs, ttlMs: TTL }),
      "invalid_timestamp",
    );
  }
});

test("supports form-only drafts but rejects an empty payload", () => {
  assert.equal(draft({ text: null, formValues: { ageGroup: "four" } }).text, null);
  assertValidationCode(
    () => draft({ text: null, formValues: {} }),
    "empty_payload",
  );
});

test("rejects auth, attachment and binary fields", () => {
  for (const fieldName of [
    "access_token",
    "sessionToken",
    "authorization",
    "attachmentId",
    "file",
    "photo",
    "audioId",
    "blob",
    "base64",
  ]) {
    assertValidationCode(
      () => draft({ formValues: { [fieldName]: "not-stored" } }),
      "forbidden_form_field",
    );
  }
});

test("rejects objects, binary values and non-string arrays in form values", () => {
  for (const value of [
    { nested: "value" },
    new Uint8Array([1, 2]),
    ["ok", 1],
    Number.NaN,
    Number.POSITIVE_INFINITY,
  ]) {
    assertValidationCode(
      () => draft({ formValues: { unsafe: value } }),
      "invalid_form_value",
    );
  }
});

test("copies and freezes input records and arrays", () => {
  const tags = ["before"];
  const formValues = { tags, label: "before" };
  const created = draft({ formValues });

  tags.push("after");
  formValues.label = "after";

  assert.deepEqual(created.formValues.tags, ["before"]);
  assert.equal(created.formValues.label, "before");
  assert.equal(Object.isFrozen(created), true);
  assert.equal(Object.isFrozen(created.formValues), true);
  assert.equal(Object.isFrozen(created.formValues.tags), true);
});

test("restore rejects unknown root and submission properties", () => {
  const serialized = JSON.parse(JSON.stringify(draft()));
  assertValidationCode(
    () => restoreOfflineDraft({ ...serialized, authToken: "secret" }, NOW + 1),
    "invalid_draft",
  );
  assertValidationCode(
    () =>
      restoreOfflineDraft(
        {
          ...serialized,
          submission: { ...serialized.submission, endpoint: "https://example.test" },
        },
        NOW + 1,
      ),
    "invalid_draft",
  );
});

test("restore rejects future, inconsistent and boundary-expired timestamps", () => {
  const serialized = JSON.parse(JSON.stringify(draft()));
  assertValidationCode(
    () => restoreOfflineDraft({ ...serialized, createdAtMs: NOW + 2 }, NOW + 1),
    "invalid_draft",
  );
  assertValidationCode(
    () => restoreOfflineDraft({ ...serialized, expiresAtMs: NOW }, NOW),
    "invalid_draft",
  );
  assertValidationCode(
    () => restoreOfflineDraft(serialized, serialized.expiresAtMs),
    "draft_expired",
  );
});

test("restore copies nested values instead of retaining source references", () => {
  const serialized = JSON.parse(JSON.stringify(draft()));
  const restored = restoreOfflineDraft(serialized, NOW + 1);

  serialized.formValues.tags.push("mutated");
  serialized.submission.idempotencyKey = "changed";

  assert.deepEqual(restored.formValues.tags, ["spring", "indoor"]);
  assert.equal(restored.submission.idempotencyKey, "idem-original");
});

test("lists drafts only inside the requested user and organization scope", () => {
  const drafts = [
    draft(),
    draft({ draftId: "draft-2", organizationId: "org-2" }),
    draft({ draftId: "draft-3", userId: "user-2" }),
  ];

  assert.deepEqual(
    listOfflineDrafts(drafts, { userId: "user-1", organizationId: "org-1" }, NOW)
      .map(({ draftId }) => draftId),
    ["draft-1"],
  );
});

test("upsert cannot move a draft across user, organization or operation", () => {
  const original = draft();
  for (const changed of [
    draft({ userId: "user-2" }),
    draft({ organizationId: "org-2" }),
    draft({
      submission: {
        ...input().submission,
        clientOperationId: "operation-2",
      },
    }),
  ]) {
    assertValidationCode(
      () => upsertOfflineDraft([original], changed),
      "draft_scope_conflict",
    );
  }
});

test("upsert preserves the original idempotency key", () => {
  const original = draft();
  const changedKey = draft({
    submission: { ...input().submission, idempotencyKey: "idem-changed" },
  });

  assertValidationCode(
    () => upsertOfflineDraft([original], changedKey),
    "idempotency_conflict",
  );
});

test("upsert rejects reuse of one idempotency key by another draft in the same scope", () => {
  assertValidationCode(
    () => upsertOfflineDraft([draft()], draft({ draftId: "draft-2" })),
    "idempotency_conflict",
  );
});

test("update changes payload without extending expiry or changing submission identity", () => {
  const original = draft();
  const updated = updateOfflineDraft(
    original,
    { text: "更新本文", formValues: { tags: ["updated"] } },
    NOW + 1,
  );

  assert.equal(updated.text, "更新本文");
  assert.equal(updated.updatedAtMs, NOW + 1);
  assert.equal(updated.expiresAtMs, original.expiresAtMs);
  assert.equal(updated.submission, original.submission);
  assert.equal(updated.submission.idempotencyKey, "idem-original");
});

test("update rejects stale clocks and the exact expiry boundary", () => {
  const original = draft();
  assertValidationCode(
    () => updateOfflineDraft(original, { text: "stale" }, NOW - 1),
    "draft_expired",
  );
  assertValidationCode(
    () => updateOfflineDraft(original, { text: "expired" }, original.expiresAtMs),
    "draft_expired",
  );
});

test("explicit clear requires the full draft scope", () => {
  const original = draft();
  assert.equal(
    clearOfflineDraft([original], {
      draftId: original.draftId,
      userId: original.userId,
      organizationId: "org-2",
    }).length,
    1,
  );
  assert.equal(
    clearOfflineDraft([original], {
      draftId: original.draftId,
      userId: original.userId,
      organizationId: original.organizationId,
    }).length,
    0,
  );
});

test("scope clear does not remove another organization or user", () => {
  const drafts = [
    draft(),
    draft({ draftId: "draft-2", organizationId: "org-2" }),
    draft({ draftId: "draft-3", userId: "user-2" }),
  ];
  const remaining = clearOfflineDraftScope(drafts, {
    userId: "user-1",
    organizationId: "org-1",
  });

  assert.deepEqual(
    remaining.map(({ draftId }) => draftId),
    ["draft-2", "draft-3"],
  );
});

test("logout and account switch clear every draft owned by the previous user", () => {
  const drafts = [
    draft(),
    draft({ draftId: "draft-2", organizationId: "org-2" }),
    draft({ draftId: "draft-3", userId: "user-2" }),
  ];

  assert.deepEqual(
    clearDraftsForLogout(drafts, "user-1").map(({ draftId }) => draftId),
    ["draft-3"],
  );
  assert.deepEqual(
    clearDraftsForAccountSwitch(drafts, "user-1").map(({ draftId }) => draftId),
    ["draft-3"],
  );
});

test("expiry cleanup removes a draft at the exact expiry boundary", () => {
  const original = draft();
  assert.equal(clearExpiredOfflineDrafts([original], original.expiresAtMs - 1).length, 1);
  assert.equal(clearExpiredOfflineDrafts([original], original.expiresAtMs).length, 0);
});

test("resend allows only the original identity, organization and idempotency key", () => {
  const decision = decideOfflineDraftResend(draft(), resendContext());

  assert.deepEqual(decision, {
    allowed: true,
    draftId: "draft-1",
    userId: "user-1",
    organizationId: "org-1",
    idempotencyKey: "idem-original",
  });
});

test("resend rejects missing or non-current server checks", () => {
  assert.deepEqual(
    decideOfflineDraftResend(draft(), resendContext({ serverCheck: null })),
    { allowed: false, reason: "server_check_missing" },
  );
  assert.deepEqual(
    decideOfflineDraftResend(
      draft(),
      resendContext({ serverCheck: serverCheck({ checkedAtMs: NOW - 1 }) }),
    ),
    { allowed: false, reason: "server_check_not_current" },
  );
});

test("resend rejects expired drafts and invalid session states", () => {
  const original = draft();
  assert.deepEqual(
    decideOfflineDraftResend(
      original,
      resendContext({
        nowMs: original.expiresAtMs,
        serverCheck: serverCheck({ checkedAtMs: original.expiresAtMs }),
      }),
    ),
    { allowed: false, reason: "draft_expired" },
  );

  const sessionCases = [
    [null, "session_missing"],
    [{ ...serverCheck().session, valid: false }, "session_invalid"],
    [{ ...serverCheck().session, valid: "true" }, "session_invalid"],
    [{ ...serverCheck().session, expiresAtMs: NOW }, "session_invalid"],
    [{ ...serverCheck().session, expiresAtMs: Number.NaN }, "session_invalid"],
    [
      { ...serverCheck().session, expiresAtMs: Number.POSITIVE_INFINITY },
      "session_invalid",
    ],
    [{ ...serverCheck().session, emailVerified: false }, "email_unverified"],
    [{ ...serverCheck().session, emailVerified: "true" }, "email_unverified"],
    [{ ...serverCheck().session, userId: "user-2" }, "user_mismatch"],
  ];
  for (const [session, reason] of sessionCases) {
    assert.deepEqual(
      decideOfflineDraftResend(
        original,
        resendContext({ serverCheck: serverCheck({ session }) }),
      ),
      { allowed: false, reason },
    );
  }
});

test("resend never silently crosses from the visible organization to the original one", () => {
  assert.deepEqual(
    decideOfflineDraftResend(draft(), resendContext({ currentOrganizationId: null })),
    { allowed: false, reason: "organization_not_selected" },
  );
  assert.deepEqual(
    decideOfflineDraftResend(
      draft(),
      resendContext({ currentOrganizationId: "org-2" }),
    ),
    { allowed: false, reason: "organization_mismatch" },
  );
});

test("resend rejects missing, mismatched, left and suspended memberships", () => {
  const membershipCases = [
    [null, "membership_missing"],
    [{ ...serverCheck().membership, userId: "user-2" }, "membership_mismatch"],
    [
      { ...serverCheck().membership, organizationId: "org-2" },
      "membership_mismatch",
    ],
    [{ ...serverCheck().membership, state: "left" }, "membership_inactive"],
    [{ ...serverCheck().membership, state: "suspended" }, "membership_inactive"],
  ];

  for (const [membership, reason] of membershipCases) {
    assert.deepEqual(
      decideOfflineDraftResend(
        draft(),
        resendContext({ serverCheck: serverCheck({ membership }) }),
      ),
      { allowed: false, reason },
    );
  }
});
