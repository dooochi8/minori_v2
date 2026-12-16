import assert from "node:assert/strict";
import test from "node:test";

import {
  CONSENT_DOCUMENTS,
  CURRENT_CONSENT_VERSIONS,
  hasCurrentTermsPrivacyConsent,
  validateRegistrationInput,
  validateConsentInput,
  QUALITY_IMPROVEMENT_CONSENT_VERSION,
} from "../packages/contracts/dist/index.js";
import { restoreSession } from "../apps/client/dist/types/app/app-shell-model.js";
import {
  agreeToCurrentDocuments,
  currentConsentRows,
  fetchConsents,
  withdrawConsentRecord,
} from "../apps/client/dist/types/app/consent/model.js";

const credentials = { name: "みのり先生", email: "teacher@example.test", password: "safe-test-password-563" };

function record(overrides = {}) {
  return {
    id: "consent-1",
    purpose: "terms_privacy",
    actor_user_id: "user-1",
    resource_scope: "terms",
    consent_version: CURRENT_CONSENT_VERSIONS.terms,
    recorded_at: "2026-12-02T00:00:00.000Z",
    withdrawn_at: null,
    ...overrides,
  };
}

test("登録は両文書の最新版への同意がないと受け付けない", () => {
  const accepted = validateRegistrationInput({ ...credentials, consents: { ...CURRENT_CONSENT_VERSIONS } });
  assert.equal(accepted.ok, true);
  assert.deepEqual(accepted.value.consents, CURRENT_CONSENT_VERSIONS);

  for (const consents of [undefined, null, {}, { terms: CURRENT_CONSENT_VERSIONS.terms }, { terms: "old", privacy: CURRENT_CONSENT_VERSIONS.privacy }, { terms: true, privacy: true }]) {
    const rejected = validateRegistrationInput({ ...credentials, ...(consents === undefined ? {} : { consents }) });
    assert.equal(rejected.ok, false);
    assert.equal(rejected.field, "consents");
  }
});

test("同意APIの入力は規約・プライバシーの最新版と、AI結果1件への品質改善の同意だけを受け付ける", () => {
  assert.deepEqual(
    validateConsentInput({ purpose: "terms_privacy", resource_scope: "privacy", consent_version: CURRENT_CONSENT_VERSIONS.privacy }),
    { ok: true, value: { purpose: "terms_privacy", resource_scope: "privacy", consent_version: CURRENT_CONSENT_VERSIONS.privacy } },
  );
  assert.deepEqual(
    validateConsentInput({ purpose: "terms_privacy", resource_scope: "terms", consent_version: "2000-01-01" }),
    { ok: false, reason: "stale_version" },
  );
  assert.deepEqual(
    validateConsentInput({ purpose: "recording", resource_scope: "terms", consent_version: "1" }),
    { ok: false, reason: "unsupported_purpose" },
  );
  assert.deepEqual(
    validateConsentInput({ purpose: "quality_improvement", resource_scope: "run-1", consent_version: QUALITY_IMPROVEMENT_CONSENT_VERSION }),
    { ok: true, value: { purpose: "quality_improvement", resource_scope: "run-1", consent_version: QUALITY_IMPROVEMENT_CONSENT_VERSION } },
  );
  assert.deepEqual(
    validateConsentInput({ purpose: "quality_improvement", resource_scope: "run-1", consent_version: "2000-01-01" }),
    { ok: false, reason: "stale_version" },
  );
  for (const input of [
    { purpose: "quality_improvement", resource_scope: "run 1", consent_version: QUALITY_IMPROVEMENT_CONSENT_VERSION },
    { purpose: "quality_improvement", resource_scope: "", consent_version: QUALITY_IMPROVEMENT_CONSENT_VERSION },
    { purpose: "quality_improvement", resource_scope: "r".repeat(129), consent_version: QUALITY_IMPROVEMENT_CONSENT_VERSION },

    null,
    [],
    { purpose: "terms_privacy", resource_scope: "cookies", consent_version: "1" },
    { purpose: "unknown", resource_scope: "terms", consent_version: CURRENT_CONSENT_VERSIONS.terms },
    { purpose: "terms_privacy", resource_scope: "terms", consent_version: CURRENT_CONSENT_VERSIONS.terms, text: "本文" },
    { purpose: "terms_privacy", resource_scope: "terms" },
  ]) {
    assert.deepEqual(validateConsentInput(input), { ok: false, reason: "invalid" });
  }
});

test("版が上がると以前の同意は現在の同意として数えない", () => {
  const records = [record(), record({ id: "consent-2", resource_scope: "privacy", consent_version: CURRENT_CONSENT_VERSIONS.privacy })];
  assert.equal(hasCurrentTermsPrivacyConsent(records), true);
  assert.equal(hasCurrentTermsPrivacyConsent(records, { ...CURRENT_CONSENT_VERSIONS, terms: "2099-01-01" }), false);
  assert.equal(hasCurrentTermsPrivacyConsent([records[0], { ...records[1], withdrawn_at: "2026-12-03T00:00:00.000Z" }]), false);
  assert.equal(hasCurrentTermsPrivacyConsent([records[0]]), false);
});

test("Session復元は同意待ちを他の403と区別する", async () => {
  assert.deepEqual(
    await restoreSession(async () => new Response(JSON.stringify({ code: "CONSENT_REQUIRED", message: "同意が必要です。" }), { status: 403 })),
    { kind: "consent_required" },
  );
  assert.equal(
    (await restoreSession(async () => new Response(JSON.stringify({ code: "FORBIDDEN", message: "拒否" }), { status: 403 }))).kind,
    "error",
  );
});

test("同意画面は両文書を最新版で記録し、Sessionが切れたら止まる", async () => {
  const calls = [];
  const recorded = await agreeToCurrentDocuments(async (url, init) => {
    calls.push({ url, init });
    const body = JSON.parse(init.body);
    return new Response(JSON.stringify(record({ id: `consent-${body.resource_scope}`, resource_scope: body.resource_scope, consent_version: body.consent_version })), { status: 201 });
  });
  assert.equal(recorded, "recorded");
  assert.deepEqual(calls.map(({ url, init }) => [url, init.method, JSON.parse(init.body).resource_scope]), [
    ["/api/v1/consents", "POST", "terms"],
    ["/api/v1/consents", "POST", "privacy"],
  ]);
  const keys = calls.map(({ init }) => init.headers["idempotency-key"]);
  assert.equal(new Set(keys).size, 2);
  assert.ok(keys.every((key) => /^[0-9a-f-]{36}$/u.test(key)));

  let count = 0;
  assert.equal(await agreeToCurrentDocuments(async () => {
    count += 1;
    return new Response("{}", { status: 401 });
  }), "signed_out");
  assert.equal(count, 1);
  assert.equal(await agreeToCurrentDocuments(async () => new Response("{}", { status: 503 })), "failed");
  assert.equal(await agreeToCurrentDocuments(async () => Response.json({ code: "CONSENT_VERSION_OUTDATED", message: "版が新しくなりました。" }, { status: 409 })), "stale");
});

test("撤回は撤回済みの記録が返ったときだけ成功とする", async () => {
  const urls = [];
  assert.equal(await withdrawConsentRecord("consent/1", async (url) => {
    urls.push(url);
    return new Response(JSON.stringify(record({ withdrawn_at: "2026-12-03T00:00:00.000Z" })), { status: 200 });
  }), "withdrawn");
  assert.deepEqual(urls, ["/api/v1/consents/consent%2F1/withdraw"]);
  assert.equal(await withdrawConsentRecord("consent-1", async () => new Response(JSON.stringify(record()), { status: 200 })), "failed");
  assert.equal(await withdrawConsentRecord("consent-1", async () => new Response("{}", { status: 401 })), "signed_out");
  assert.equal(await withdrawConsentRecord("consent-1", async () => new Response("{}", { status: 404 })), "failed");
});

test("設定画面は文書ごとに現在有効な同意だけを示す", () => {
  const rows = currentConsentRows([
    record({ id: "withdrawn", withdrawn_at: "2026-12-01T00:00:00.000Z" }),
    record({ id: "stale", resource_scope: "privacy", consent_version: "2000-01-01" }),
    record({ id: "current" }),
  ]);
  assert.deepEqual(rows.map((row) => [row.document.kind, row.record?.id ?? null]), [
    ["terms", "current"],
    ["privacy", null],
  ]);
  assert.deepEqual([CONSENT_DOCUMENTS.terms.path, CONSENT_DOCUMENTS.privacy.path], ["/legal/terms", "/legal/privacy"]);
});

test("同意の一覧は撤回と再同意を500回くり返した1,000件まで上限内で読める", async () => {
  const consents = Array.from({ length: 1_000 }, (_, index) => record({
    id: crypto.randomUUID(),
    actor_user_id: "u".repeat(64),
    resource_scope: index % 2 === 0 ? "terms" : "privacy",
    withdrawn_at: "2026-12-02T00:00:00.000Z",
  }));
  const result = await fetchConsents(new AbortController().signal, async () => Response.json({ consents }));
  assert.equal(result.kind, "ready");
  assert.equal(result.consents.length, 1_000);
});
