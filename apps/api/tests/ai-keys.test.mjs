import assert from "node:assert/strict";
import test from "node:test";
import { format } from "node:util";

import { decodeAiKeySettings, decodeManagedAiKey } from "@minori/contracts";

import { AiKeyError, createAiKeyService } from "../dist/domain/ai-keys/service.js";
import { reserveAiKeyAttempt, returnAiKeyAttempt } from "../dist/domain/ai-keys/attempt-limits.js";
import { recordAiKeyFailure } from "../dist/domain/ai-keys/credentials.js";
import { resolveAiKeyring } from "../dist/domain/ai-keys/encryption.js";
import { reencryptOutdatedAiKeys } from "../dist/domain/ai-keys/reencryption.js";
import { runScheduledRetention } from "../dist/transport/retention/scheduled.js";
import { createAiKeysFixture, providerReplies, randomEncryptionKey, readJson, refusedWith } from "./helpers/ai-keys-fixture.mjs";
import { ownershipLosses } from "./helpers/ownership-losses.mjs";
import { readAiKeyStatuses } from "../dist/domain/ai-keys/states.js";
import { grantOperatorStatement } from "./helpers/platform-operator.mjs";

const GARDEN = "garden-a";
const OTHER_GARDEN = "garden-b";
const MINUTE = 60_000;

const reencrypt = async ({ database, bindings }) => reencryptOutdatedAiKeys(database, await resolveAiKeyring(bindings));

async function registeredKey(fixture, owner, provider = "anthropic", overrides = {}) {
  const registered = await readJson(await fixture.register(owner, provider, overrides), 200);
  assert.deepEqual(decodeManagedAiKey(registered), registered);
  return registered;
}

test("T-KEY-01 owner は登録・差し替え・確かめ直し・削除ができ、admin は状態だけ、member は使えるかだけを見る", async (t) => {
  const fixture = await createAiKeysFixture(t);
  const owner = await fixture.addMember("owner-a", GARDEN, "owner");
  const admin = await fixture.addMember("admin-a", GARDEN, "admin");
  const member = await fixture.addMember("member-a", GARDEN, "member");

  const opened = await fixture.settings(owner);
  assert.equal(opened.headers.get("cache-control"), "no-store");
  assert.deepEqual(await readJson(opened, 200), {
    organization_id: GARDEN, view: "manager", can_change: true, registration_open: true,
    providers: [{ provider: "anthropic", status: "unregistered" }, { provider: "google", status: "unregistered" }],
  });

  const first = await registeredKey(fixture, owner);
  assert.equal(first.status, "usable");
  assert.equal(first.registered_by_name, "名前-owner-a");
  assert.equal(first.paid_key_confirmed_at, null);
  assert.equal(first.last_failure, null);
  fixture.provider.reply = providerReplies.googleConfirmed;
  const google = await registeredKey(fixture, owner, "google");
  assert.equal(google.paid_key_confirmed_at, google.registered_at);

  const adminView = await readJson(await fixture.settings(admin), 200);
  assert.deepEqual(decodeAiKeySettings(adminView), adminView);
  assert.deepEqual({ ...adminView, can_change: true }, await readJson(await fixture.settings(owner), 200));
  assert.equal(adminView.can_change, false);
  assert.deepEqual(await readJson(await fixture.settings(member), 200), {
    organization_id: GARDEN, view: "member", providers: [{ provider: "anthropic", usable: true }, { provider: "google", usable: true }],
  });

  fixture.provider.reply = providerReplies.anthropicConfirmed;
  const replaced = await registeredKey(fixture, owner, "anthropic", { api_key: "test-key-0002", expected_credential_id: first.credential_id });
  assert.notEqual(replaced.credential_id, first.credential_id);
  assert.equal((await fixture.credentials()).length, 2);

  fixture.provider.reply = providerReplies.anthropicRejected;
  const stopped = await readJson(await fixture.recheck(owner, "anthropic", replaced.credential_id), 200);
  assert.equal(stopped.status, "needs_check");
  assert.equal(stopped.last_failure.kind, "key_rejected");
  assert.equal((await readJson(await fixture.settings(member), 200)).providers[0].usable, false);
  assert.equal(fixture.providerCalls.at(-1).init.headers["x-api-key"], "test-key-0002");

  fixture.provider.reply = providerReplies.anthropicConfirmed;
  fixture.clock.offsetMs = MINUTE;
  const recovered = await readJson(await fixture.recheck(owner, "anthropic", replaced.credential_id), 200);
  assert.equal(recovered.status, "usable");
  assert.deepEqual(recovered.last_failure, stopped.last_failure);
  assert.equal(stopped.confirmed_at, replaced.confirmed_at);
  assert.ok(recovered.confirmed_at > replaced.confirmed_at);
  assert.equal(recovered.registered_at, replaced.registered_at);

  assert.deepEqual(await readJson(await fixture.remove(owner, "anthropic", replaced.credential_id), 200), { provider: "anthropic", status: "unregistered" });
  assert.deepEqual((await fixture.credentials()).map((row) => row.provider), ["google"]);
  const audits = await fixture.auditActions();
  assert.deepEqual(audits.map((row) => row.action), [
    "ai_key.registered", "ai_key.registered", "ai_key.replaced", "ai_key.rechecked", "ai_key.rechecked", "ai_key.deleted",
  ]);
  assert.ok(audits.every((row) => row.actor_user_id === owner.userId));
  assert.deepEqual(audits.map((row) => JSON.parse(row.result)), [
    { provider: "anthropic" }, { provider: "google" }, { provider: "anthropic" },
    { provider: "anthropic", outcome: "rejected" }, { provider: "anthropic", outcome: "confirmed" }, { provider: "anthropic" },
  ]);
});

test("T-KEY-01 admin・member・別の園の owner・運営者は、登録・差し替え・確かめ直し・削除のどれもできない", async (t) => {
  const fixture = await createAiKeysFixture(t);
  const owner = await fixture.addMember("owner-a", GARDEN, "owner");
  const outsider = await fixture.addMember("owner-b", OTHER_GARDEN, "owner");
  const operator = await fixture.addMember("operator", OTHER_GARDEN, "member");
  await grantOperatorStatement(fixture.database, operator.userId).run();
  const refused = [
    [await fixture.addMember("admin-a", GARDEN, "admin"), 403, "AI_KEY_OWNER_REQUIRED"],
    [await fixture.addMember("member-a", GARDEN, "member"), 403, "AI_KEY_OWNER_REQUIRED"],
    [{ ...outsider, organizationId: GARDEN }, 404, "ORGANIZATION_NOT_FOUND"],
    [{ ...operator, organizationId: GARDEN }, 404, "ORGANIZATION_NOT_FOUND"],
    [{ ...owner, cookie: undefined }, 401, "VERIFIED_SESSION_REQUIRED"],
  ];
  const { credential_id: credentialId } = await registeredKey(fixture, owner);
  const before = await fixture.credentials();
  const calls = fixture.providerCalls.length;
  for (const [actor, status, code] of refused) {
    await refusedWith(await fixture.register(actor, "google"), status, code);
    await refusedWith(await fixture.register(actor, "anthropic", { expected_credential_id: credentialId }), status, code);
    await refusedWith(await fixture.recheck(actor, "anthropic", credentialId), status, code);
    await refusedWith(await fixture.remove(actor, "anthropic", credentialId), status, code);
  }
  await refusedWith(await fixture.settings({ ...outsider, organizationId: GARDEN }), 404, "ORGANIZATION_NOT_FOUND");
  assert.deepEqual(await fixture.credentials(), before);
  assert.equal(fixture.providerCalls.length, calls);
  await refusedWith(await fixture.remove(outsider, "anthropic", credentialId), 409, "AI_KEY_CHANGED");
});

test("T-KEY-01 運営画面は、所属しない園のキーも事業者ごとの状態だけを見せ、登録した人・日時・失敗の分類を出さず、閲覧を監査に残す", async (t) => {
  const fixture = await createAiKeysFixture(t);
  const owner = await fixture.addMember("owner-a", GARDEN, "owner");
  const outsider = await fixture.addMember("owner-b", OTHER_GARDEN, "owner");
  const operator = await fixture.addMember("operator", "garden-ops", "member");
  await grantOperatorStatement(fixture.database, operator.userId).run();
  const readKeys = async () => {
    const response = await fixture.call("/api/v1/ops/overview", { cookie: operator.cookie });
    const { organizations } = await readJson(response, 200);
    return Object.fromEntries(organizations.map(({ id, ai_keys: aiKeys }) => [id, aiKeys]));
  };
  const unregistered = { anthropic: "unregistered", google: "unregistered" };
  assert.deepEqual(await readKeys(), { [GARDEN]: unregistered, [OTHER_GARDEN]: unregistered, "garden-ops": unregistered });

  const claude = await registeredKey(fixture, owner);
  fixture.provider.reply = providerReplies.googleConfirmed;
  await registeredKey(fixture, outsider, "google");
  assert.deepEqual(await readKeys(), {
    [GARDEN]: { anthropic: "usable", google: "unregistered" }, [OTHER_GARDEN]: { anthropic: "unregistered", google: "usable" }, "garden-ops": unregistered,
  });

  await fixture.database.prepare("UPDATE organization_ai_credentials SET last_failure_kind = 'billing_blocked', last_failure_at_ms = ? WHERE organization_id = ?").bind(Date.now(), GARDEN).run();
  assert.deepEqual((await readKeys())[GARDEN], { anthropic: "usable", google: "unregistered" }, "直近に失敗があっても、使えるキーは使えると見せる");

  fixture.provider.reply = providerReplies.anthropicRejected;
  await readJson(await fixture.recheck(owner, "anthropic", claude.credential_id), 200);
  assert.deepEqual((await readKeys())[GARDEN], { anthropic: "needs_check", google: "unregistered" });
  await readJson(await fixture.remove(owner, "anthropic", claude.credential_id), 200);
  assert.deepEqual((await readKeys())[GARDEN], unregistered);

  const { results: views } = await fixture.database.prepare("SELECT operator_user_id, action FROM operator_audit_logs").all();
  assert.deepEqual(views, Array.from({ length: 5 }, () => ({ operator_user_id: operator.userId, action: "ops.overview.view" })));
});

test("運営画面のキーの状態は、知らない事業者・状態や読めない形を未登録と見せず、読めないものとして扱う", () => {
  const state = { provider: "google", status: "usable", failing: 0 };
  assert.deepEqual(readAiKeyStatuses(JSON.stringify([state])), { anthropic: "unregistered", google: "usable" });
  for (const broken of [{ ...state, status: "paused" }, { ...state, provider: "openai" }, { ...state, failing: null }, null]) {
    assert.equal(readAiKeyStatuses(JSON.stringify([state, broken])), null, JSON.stringify(broken));
  }
  assert.equal(readAiKeyStatuses("{"), null);
});

test("形の違う要求と別の送信元は、事業者にもパスワードの確認にも進まずに断る", async (t) => {
  const fixture = await createAiKeysFixture(t);
  const owner = await fixture.addMember("owner-a", GARDEN, "owner");
  const path = `/api/v1/organizations/${GARDEN}/ai-keys`;
  const formats = ["", "   ", "途中 空白", "half space", "全角キー", "a\u0000b", "x".repeat(513)];
  for (const apiKey of formats) await refusedWith(await fixture.register(owner, "anthropic", { api_key: apiKey }), 400, "AI_KEY_FORMAT_INVALID");
  await refusedWith(await fixture.register(owner, "google", { paid_key_confirmed: false }), 400, "AI_KEY_PAID_CONFIRMATION_REQUIRED");
  for (const overrides of [{ password: "" }, { password: "x".repeat(129) }, { api_key: 1 }, { extra: true }, { expected_credential_id: "" }, { paid_key_confirmed: true }]) {
    await refusedWith(await fixture.register(owner, "anthropic", overrides), 400, "INVALID_REQUEST");
  }
  for (const [suffix, method] of [["/anthropic", "PUT"], ["/anthropic/recheck", "POST"], ["/anthropic/deletion", "POST"]]) {
    for (const body of [undefined, "{", "[]", "null", "{}"]) {
      await refusedWith(await fixture.call(`${path}${suffix}`, { method, cookie: owner.cookie, body }), 400, "INVALID_REQUEST");
    }
    await refusedWith(await fixture.call(`${path}${suffix}`, { method, cookie: owner.cookie, body: "{}", origin: "http://foreign.example" }), 403, "UNTRUSTED_ORIGIN");
    await refusedWith(await fixture.call(`${path}${suffix}`, { method, cookie: owner.cookie, body: "{}", origin: null }), 403, "UNTRUSTED_ORIGIN");
  }
  await refusedWith(await fixture.register(owner, "openai"), 404, "AI_KEY_PROVIDER_NOT_FOUND");
  await refusedWith(await fixture.call(path, { cookie: owner.cookie, origin: "http://foreign.example" }), 403, "UNTRUSTED_ORIGIN");
  await readJson(await fixture.call(path, { cookie: owner.cookie, origin: null }), 200);
  await refusedWith(await fixture.call(`${path}?api_key=x`, { cookie: owner.cookie }), 400, "INVALID_REQUEST");
  assert.equal(fixture.providerCalls.length, 0);
  assert.deepEqual((await fixture.database.prepare("SELECT * FROM ai_key_attempt_limits").all()).results, []);
  await registeredKey(fixture, owner, "anthropic", { api_key: "  test-key-0001\n" });
  assert.equal(fixture.providerCalls[0].init.headers["x-api-key"], "test-key-0001");
});

test("T-KEY-01 差し替えが途中で失敗しても、前のキーがそのまま残る", async (t) => {
  const fixture = await createAiKeysFixture(t);
  const owner = await fixture.addMember("owner-a", GARDEN, "owner");
  const { credential_id: credentialId } = await registeredKey(fixture, owner);
  const before = await fixture.credentials();
  const replace = (overrides = {}) => fixture.register(owner, "anthropic", { api_key: "test-key-0002", expected_credential_id: credentialId, ...overrides });

  fixture.provider.reply = providerReplies.anthropicRejected;
  await refusedWith(await replace(), 422, "AI_KEY_REJECTED");
  fixture.provider.reply = providerReplies.outage;
  await refusedWith(await replace(), 503, "AI_KEY_UNCONFIRMED");
  await refusedWith(await fixture.recheck(owner, "anthropic", credentialId), 503, "AI_KEY_UNCONFIRMED");
  fixture.provider.reply = providerReplies.anthropicConfirmed;
  await refusedWith(await replace({ password: "wrong-password" }), 403, "REAUTHENTICATION_FAILED");
  await refusedWith(await replace({ expected_credential_id: null }), 409, "AI_KEY_CHANGED");
  await refusedWith(await replace({ expected_credential_id: "someone-elses" }), 409, "AI_KEY_CHANGED");
  await fixture.database.prepare("CREATE TRIGGER fail_insert BEFORE INSERT ON organization_ai_credentials BEGIN SELECT RAISE(ABORT, 'synthetic failure'); END").run();
  await refusedWith(await replace(), 503, "AI_KEY_UNAVAILABLE");
  await fixture.database.prepare("DROP TRIGGER fail_insert").run();

  assert.deepEqual(await fixture.credentials(), before);
  assert.deepEqual((await fixture.auditActions()).map((row) => row.action), ["ai_key.registered"]);
  await registeredKey(fixture, owner, "anthropic", { api_key: "test-key-0002", expected_credential_id: credentialId });
});

const losses = ownershipLosses(GARDEN);
const interruptions = [
  ["降格", losses["降格"], 403, "AI_KEY_OWNER_REQUIRED"],
  ["退園", losses["退園"], 404, "ORGANIZATION_NOT_FOUND"],
  ["在籍の停止", losses["在籍の停止"], 404, "ORGANIZATION_NOT_FOUND"],
  ["ログアウト", losses["ログアウト"], 401, "VERIFIED_SESSION_REQUIRED"],
  ["Session の期限切れ", losses["Session の期限切れ"], 401, "VERIFIED_SESSION_REQUIRED"],
  ["Session の無操作の期限切れ", losses["Session の無操作の期限切れ"], 401, "VERIFIED_SESSION_REQUIRED"],
  ["Session の開始からの期限切れ", losses["Session の開始からの期限切れ"], 401, "VERIFIED_SESSION_REQUIRED"],
  ["メール確認の取り消し", losses["メール確認の取り消し"], 401, "VERIFIED_SESSION_REQUIRED"],
  ["所属の重複", losses["所属の重複"], 404, "ORGANIZATION_NOT_FOUND"],
  ["アカウントの停止", losses["アカウントの停止"], 401, "VERIFIED_SESSION_REQUIRED"],
  ["園の停止", losses["園の停止"], 503, "AI_KEY_REGISTRATION_CLOSED"],
  ["別の owner の削除", `DELETE FROM organization_ai_credentials WHERE organization_id = '${GARDEN}' AND ?1 IS NOT NULL`, 409, "AI_KEY_CHANGED"],
];

for (const [label, statement, status, code] of interruptions) {
  test(`T-KEY-01 事業者の確認を待つ間に${label}が起きたら、差し替えも確かめ直しも保存しない`, async (t) => {
    const fixture = await createAiKeysFixture(t);
    for (const change of ["register", "recheck"]) {
      const owner = await fixture.addMember(`owner-${change}`, GARDEN, "owner");
      await fixture.database.prepare("DELETE FROM organization_ai_credentials").run();
      await fixture.database.prepare("UPDATE organization_states SET status = 'active'").run();
      fixture.provider.reply = providerReplies.anthropicConfirmed;
      const { credential_id: credentialId } = await registeredKey(fixture, owner);
      let interrupted;
      fixture.provider.reply = async () => {
        await fixture.database.prepare(statement).bind(owner.userId).run();
        interrupted = await fixture.credentials();
        return providerReplies.anthropicConfirmed();
      };
      const response = change === "register"
        ? await fixture.register(owner, "anthropic", { api_key: "test-key-0002", expected_credential_id: credentialId })
        : await fixture.recheck(owner, "anthropic", credentialId);
      await refusedWith(response, status, code);
      assert.deepEqual(await fixture.credentials(), interrupted);
    }
  });
}

test("T-KEY-01 古いキーの遅れた失敗は、差し替えた新しいキーを止めず、要確認の間の古い確認の成功でも戻らない", async (t) => {
  const fixture = await createAiKeysFixture(t);
  const owner = await fixture.addMember("owner-a", GARDEN, "owner");
  const first = await registeredKey(fixture, owner);
  const second = await registeredKey(fixture, owner, "anthropic", { api_key: "test-key-0002", expected_credential_id: first.credential_id });
  const before = await fixture.credentials();
  for (const kind of ["key_rejected", "billing_blocked"]) {
    await recordAiKeyFailure(fixture.database, { credentialId: first.credential_id, kind, nowEpochMs: Date.now() });
  }
  assert.deepEqual(await fixture.credentials(), before);

  for (const kind of ["permission_denied", "model_unavailable", "billing_blocked"]) {
    await recordAiKeyFailure(fixture.database, { credentialId: second.credential_id, kind, nowEpochMs: 1000 });
    const [row] = await fixture.credentials();
    assert.deepEqual([row.status, row.state_version, row.last_failure_kind, row.last_failure_at_ms], ["usable", 1, kind, 1000]);
  }

  fixture.provider.reply = async () => {
    await recordAiKeyFailure(fixture.database, { credentialId: second.credential_id, kind: "key_rejected", nowEpochMs: Date.now() });
    return providerReplies.anthropicConfirmed();
  };
  await refusedWith(await fixture.recheck(owner, "anthropic", second.credential_id), 409, "AI_KEY_CHANGED");
  assert.equal((await fixture.credentials())[0].status, "needs_check");
  await recordAiKeyFailure(fixture.database, { credentialId: second.credential_id, kind: "key_rejected", nowEpochMs: Date.now() });
  const marked = (await fixture.auditActions()).filter((row) => row.action === "ai_key.marked_needs_check");
  assert.deepEqual(marked.map((row) => [row.actor_user_id, row.target_id]), [[null, second.credential_id]]);
});

test("パスワードの失敗は操作をまたいで5回で止まり、正しい入力は回数に数えず、時間がたてば戻る", async (t) => {
  const fixture = await createAiKeysFixture(t);
  const owner = await fixture.addMember("owner-a", GARDEN, "owner");
  const other = await fixture.addMember("owner-a2", GARDEN, "owner");
  const { credential_id: credentialId } = await registeredKey(fixture, owner);
  fixture.clock.offsetMs = 15 * MINUTE - (Date.now() % (15 * MINUTE));
  for (let round = 0; round < 6; round += 1) {
    await refusedWith(await fixture.register(owner, "anthropic", { expected_credential_id: null }), 409, "AI_KEY_CHANGED");
  }
  const wrong = [
    () => fixture.register(owner, "google", { password: "wrong-password" }),
    () => fixture.register(owner, "anthropic", { password: "wrong-password", expected_credential_id: credentialId }),
    () => fixture.remove(owner, "anthropic", credentialId, "wrong-password"),
  ];
  for (let attempt = 0; attempt < 4; attempt += 1) await refusedWith(await wrong[attempt % 3](), 403, "REAUTHENTICATION_FAILED");
  fixture.provider.reply = providerReplies.googleConfirmed;
  const google = await registeredKey(fixture, owner, "google");
  await readJson(await fixture.remove(owner, "google", google.credential_id), 200);
  await refusedWith(await wrong[0](), 403, "REAUTHENTICATION_FAILED");
  const limited = await refusedWith(await fixture.remove(owner, "anthropic", credentialId), 429, "REAUTHENTICATION_LIMITED");
  const retryAfter = Number(limited.headers.get("retry-after"));
  assert.ok(retryAfter > 0 && retryAfter <= 15 * 60, String(retryAfter));
  assert.equal((await fixture.credentials()).length, 1);
  await registeredKey(fixture, other, "google");
  fixture.clock.offsetMs += 15 * MINUTE;
  await readJson(await fixture.remove(owner, "anthropic", credentialId), 200);
});

test("登録と確かめ直しの確認は園ごとに1時間10回までで、別の園には影響せず、同時に送っても超えない", async (t) => {
  const fixture = await createAiKeysFixture(t);
  const owner = await fixture.addMember("owner-a", GARDEN, "owner");
  const outsider = await fixture.addMember("owner-b", OTHER_GARDEN, "owner");
  fixture.clock.offsetMs = 60 * MINUTE - (Date.now() % (60 * MINUTE));
  const { credential_id: credentialId } = await registeredKey(fixture, owner);
  fixture.provider.reply = providerReplies.outage;
  const responses = await Promise.all(Array.from({ length: 14 }, () => fixture.recheck(owner, "anthropic", credentialId)));
  const statuses = responses.map((response) => response.status);
  assert.equal(statuses.filter((status) => status === 503).length, 9);
  assert.equal(statuses.filter((status) => status === 429).length, 5);
  assert.equal(fixture.providerCalls.length, 10);
  const limited = await refusedWith(await fixture.register(owner, "google"), 429, "AI_KEY_CONFIRMATION_LIMITED");
  assert.ok(Number(limited.headers.get("retry-after")) > 0);
  fixture.provider.reply = providerReplies.anthropicConfirmed;
  await registeredKey(fixture, outsider);
  await readJson(await fixture.remove(owner, "anthropic", credentialId), 200);
});

test("同じ未登録の枠へ同時に登録しても、残るキーは1つだけ", async (t) => {
  const fixture = await createAiKeysFixture(t);
  const owners = [await fixture.addMember("owner-a", GARDEN, "owner"), await fixture.addMember("owner-a2", GARDEN, "owner")];
  const responses = await Promise.all(owners.map((owner, index) => fixture.register(owner, "anthropic", { api_key: `test-key-000${index}` })));
  assert.deepEqual(responses.map((response) => response.status).sort(), [200, 409]);
  assert.equal((await fixture.credentials()).length, 1);
});

test("止まっている園では登録と確かめ直しを断るが、owner は状態を見てキーを消せる", async (t) => {
  const fixture = await createAiKeysFixture(t);
  const owner = await fixture.addMember("owner-a", GARDEN, "owner");
  const admin = await fixture.addMember("admin-a", GARDEN, "admin");
  const { credential_id: credentialId } = await registeredKey(fixture, owner);
  await fixture.database.prepare("UPDATE organization_states SET status = 'suspended'").run();
  assert.equal((await readJson(await fixture.settings(owner), 200)).registration_open, false);
  await refusedWith(await fixture.settings(admin), 404, "ORGANIZATION_NOT_FOUND");
  await refusedWith(await fixture.register(owner, "google"), 503, "AI_KEY_REGISTRATION_CLOSED");
  await refusedWith(await fixture.recheck(owner, "anthropic", credentialId), 503, "AI_KEY_REGISTRATION_CLOSED");
  await readJson(await fixture.remove(owner, "anthropic", credentialId), 200);
  await fixture.database.prepare("UPDATE organization_states SET status = 'deleted'").run();
  await refusedWith(await fixture.settings(owner), 404, "ORGANIZATION_NOT_FOUND");
});

for (const [label, encryptionKeys] of [["無い", {}], ["形が違う", { AI_KEY_ENCRYPTION_KEY_V1: "broken" }]]) {
  test(`暗号化の鍵が${label}ときは登録を閉じ、事業者へも送らない`, async (t) => {
    const fixture = await createAiKeysFixture(t, { encryptionKeys });
    const owner = await fixture.addMember("owner-a", GARDEN, "owner");
    assert.equal((await readJson(await fixture.settings(owner), 200)).registration_open, false);
    await refusedWith(await fixture.register(owner, "anthropic"), 503, "AI_KEY_REGISTRATION_CLOSED");
    assert.equal(fixture.providerCalls.length, 0);
  });
}

test("登録した owner の行が消えても、キーは残って登録者だけが空になる", async (t) => {
  const fixture = await createAiKeysFixture(t);
  const leaving = await fixture.addMember("owner-a", GARDEN, "owner");
  const staying = await fixture.addMember("owner-a2", GARDEN, "owner");
  await registeredKey(fixture, leaving);
  await fixture.database.batch([
    fixture.database.prepare("PRAGMA defer_foreign_keys = ON"),
    fixture.database.prepare("DELETE FROM user WHERE id = ?").bind(leaving.userId),
  ]);
  const [anthropic] = (await readJson(await fixture.settings(staying), 200)).providers;
  assert.equal(anthropic.status, "usable");
  assert.equal(anthropic.registered_by_name, null);
});

test("鍵の入れ替え：定期処理が古い版の行だけを新しい版で封をし直し、キーと状態は変わらない", async (t) => {
  const firstKey = randomEncryptionKey();
  const fixture = await createAiKeysFixture(t, { encryptionKeys: { AI_KEY_ENCRYPTION_KEY_V1: firstKey } });
  const owner = await fixture.addMember("owner-a", GARDEN, "owner");
  const { credential_id: credentialId } = await registeredKey(fixture, owner, "anthropic", { api_key: "test-key-rotation" });
  const [before] = await fixture.credentials();
  fixture.bindings.AI_KEY_ENCRYPTION_KEY_V2 = randomEncryptionKey();
  assert.deepEqual(await reencrypt(fixture), { reencrypted: 1, undecryptable: 0, remaining: 0 });
  assert.deepEqual(await reencrypt(fixture), { reencrypted: 0, undecryptable: 0, remaining: 0 });
  const [after] = await fixture.credentials();
  assert.equal(after.key_version, 2);
  assert.deepEqual({ ...after, ciphertext: before.ciphertext, iv: before.iv, key_version: 1 }, before);
  delete fixture.bindings.AI_KEY_ENCRYPTION_KEY_V1;
  await readJson(await fixture.recheck(owner, "anthropic", credentialId), 200);
  assert.equal(fixture.providerCalls.at(-1).init.headers["x-api-key"], "test-key-rotation");
});

test("T-KEY-01 復号できない行は運営側の障害として知らせ、園のキーを要確認にしない", async (t) => {
  const fixture = await createAiKeysFixture(t);
  const owner = await fixture.addMember("owner-a", GARDEN, "owner");
  const outsider = await fixture.addMember("owner-b", OTHER_GARDEN, "owner");
  const { credential_id: credentialId } = await registeredKey(fixture, owner, "anthropic", { api_key: "test-key-garden-a" });
  await registeredKey(fixture, outsider, "anthropic", { api_key: "test-key-garden-b" });
  await fixture.database.prepare(`UPDATE organization_ai_credentials SET
    ciphertext = (SELECT ciphertext FROM organization_ai_credentials WHERE organization_id = '${OTHER_GARDEN}'),
    iv = (SELECT iv FROM organization_ai_credentials WHERE organization_id = '${OTHER_GARDEN}') WHERE organization_id = '${GARDEN}'`).run();
  const calls = fixture.providerCalls.length;
  const logs = [];
  t.mock.method(console, "error", (line) => logs.push(JSON.parse(line)));
  t.mock.method(console, "info", () => undefined);
  await refusedWith(await fixture.recheck(owner, "anthropic", credentialId), 503, "AI_KEY_UNAVAILABLE");
  assert.equal(fixture.providerCalls.length, calls);
  assert.equal((await fixture.credentials())[0].status, "usable");
  assert.deepEqual(logs, [{ event: "ai_keys.unavailable", error: "AiKeyUndecryptableError" }]);

  fixture.bindings.AI_KEY_ENCRYPTION_KEY_V2 = randomEncryptionKey();
  const outcomes = await runScheduledRetention(fixture.bindings, Date.now());
  assert.deepEqual(outcomes.filter((outcome) => !outcome.ok).map((outcome) => outcome.task), ["ai_keys.reencrypt"]);
  assert.match(logs.at(-1).error, /AI_KEYS_UNDECRYPTABLE: \{"reencrypted":1,"undecryptable":1,"remaining":1\}/u);

  for (const [broken, message] of [[{}, /ENCRYPTION_KEY_MISSING/u], [{ AI_KEY_ENCRYPTION_KEY_V1: "broken" }, /ENCRYPTION_KEY_INVALID/u]]) {
    await assert.rejects(reencrypt({ ...fixture, bindings: broken }), message);
  }
});

test("T-KEY-01 今の版の Secret を別の値で上書きしたら、定期処理が失敗として知らせる", async (t) => {
  const fixture = await createAiKeysFixture(t);
  const owner = await fixture.addMember("owner-a", GARDEN, "owner");
  const outsider = await fixture.addMember("owner-b", OTHER_GARDEN, "owner");
  await registeredKey(fixture, owner);
  assert.deepEqual(await reencrypt(fixture), { reencrypted: 0, undecryptable: 0, remaining: 0 });
  fixture.bindings.AI_KEY_ENCRYPTION_KEY_V1 = randomEncryptionKey();
  fixture.clock.offsetMs = MINUTE;
  await registeredKey(fixture, outsider);
  assert.deepEqual(await reencrypt(fixture), { reencrypted: 0, undecryptable: 1, remaining: 0 });
});

test("T-KEY-01 入れ替えの途中で新しい版の Secret を上書きしたら、直るまで暗号化し直しを止めて失敗を知らせ続ける", async (t) => {
  const fixture = await createAiKeysFixture(t);
  const owner = await fixture.addMember("owner-a", GARDEN, "owner");
  const outsider = await fixture.addMember("owner-b", OTHER_GARDEN, "owner");
  await registeredKey(fixture, owner);
  fixture.clock.offsetMs = MINUTE;
  const intended = randomEncryptionKey();
  fixture.bindings.AI_KEY_ENCRYPTION_KEY_V2 = intended;
  await registeredKey(fixture, outsider);
  fixture.bindings.AI_KEY_ENCRYPTION_KEY_V2 = randomEncryptionKey();
  for (let run = 0; run < 3; run += 1) assert.deepEqual(await reencrypt(fixture), { reencrypted: 0, undecryptable: 1, remaining: 1 });
  fixture.bindings.AI_KEY_ENCRYPTION_KEY_V2 = intended;
  assert.deepEqual(await reencrypt(fixture), { reencrypted: 1, undecryptable: 0, remaining: 0 });
});

test("暗号化し直しは1回10件までで D1 の文を14以下に抑え、開けない行があっても残りはいつか終わる", async (t) => {
  const fixture = await createAiKeysFixture(t);
  const owner = await fixture.addMember("owner-a", GARDEN, "owner");
  await registeredKey(fixture, owner);
  const copies = Array.from({ length: 12 }, (_, index) => `unreadable-${index}`);
  await fixture.database.batch(copies.flatMap((id) => [
    fixture.database.prepare("INSERT INTO organization (id, name, slug, created_at) VALUES (?1, ?1, ?1, 1)").bind(id),
    fixture.database.prepare(`INSERT INTO organization_ai_credentials (id, organization_id, provider, ciphertext, iv, key_version, status, state_version, registered_at_ms, confirmed_at_ms)
      SELECT ?1, ?1, provider, ciphertext, iv, key_version, status, state_version, registered_at_ms, confirmed_at_ms FROM organization_ai_credentials WHERE organization_id = ?2`).bind(id, GARDEN),
  ]));
  fixture.bindings.AI_KEY_ENCRYPTION_KEY_V2 = randomEncryptionKey();
  let statements = 0;
  const counted = { prepare: (text) => { statements += 1; return fixture.database.prepare(text); } };
  const summaries = [];
  for (let run = 0; run < 100 && !summaries.some(({ reencrypted }) => reencrypted === 1); run += 1) {
    statements = 0;
    summaries.push(await reencrypt({ ...fixture, database: counted }));
    assert.ok(statements <= 14, String(statements));
    assert.equal(summaries.at(-1).reencrypted + summaries.at(-1).undecryptable, 10);
  }
  assert.deepEqual(summaries.at(-1), { reencrypted: 1, undecryptable: 9, remaining: 12 });
});

test("パスワードを確認できない障害の間は、登録も削除もせず、事業者へ送らず、回数にも数えない", async (t) => {
  const fixture = await createAiKeysFixture(t);
  const owner = await fixture.addMember("owner-a", GARDEN, "owner");
  const { credential_id: credentialId } = await registeredKey(fixture, owner);
  const before = await fixture.credentials();
  const calls = fixture.providerCalls.length;
  const { id: sessionId } = await fixture.database.prepare("SELECT id FROM session WHERE user_id = ?").bind(owner.userId).first();
  const service = createAiKeyService({
    database: fixture.database, attemptSecret: fixture.bindings.AUTH_SECRET, resolveKeyring: () => resolveAiKeyring(fixture.bindings),
    actor: { sessionId, userId: owner.userId, organizationId: GARDEN }, now: Date.now,
    confirmProviderApiKey: () => assert.fail("事業者へ送った"), verifyPassword: async () => "unavailable",
  });
  const unavailable = (error) => error instanceof AiKeyError && error.code === "REAUTHENTICATION_UNAVAILABLE";
  for (let attempt = 0; attempt < 6; attempt += 1) {
    await assert.rejects(service.register("google", { password: "x", api_key: "test-key-0002", expected_credential_id: null, paid_key_confirmed: true }), unavailable);
    await assert.rejects(service.remove("anthropic", { password: "x", expected_credential_id: credentialId }), unavailable);
  }
  assert.deepEqual(await fixture.credentials(), before);
  assert.equal(fixture.providerCalls.length, calls);
  await readJson(await fixture.remove(owner, "anthropic", credentialId), 200);
});

test("回数の返却は、予約した窓の回数だけを減らし、0 より下げない", async (t) => {
  const fixture = await createAiKeysFixture(t);
  const input = { scope: "password", subjectId: "user-a", secret: fixture.bindings.AUTH_SECRET };
  const counts = async () => (await fixture.database.prepare("SELECT attempt_count FROM ai_key_attempt_limits").first()).attempt_count;
  const early = await reserveAiKeyAttempt(fixture.database, { ...input, nowEpochMs: 0 });
  const late = await reserveAiKeyAttempt(fixture.database, { ...input, nowEpochMs: 15 * MINUTE });
  await returnAiKeyAttempt(fixture.database, early.slot);
  assert.equal(await counts(), 1);
  for (let returned = 0; returned < 2; returned += 1) await returnAiKeyAttempt(fixture.database, late.slot);
  assert.equal(await counts(), 0);
});

test("回数の記録は、最も長い窓を過ぎたものだけを定期処理が消し、利用者や園の ID を残さない", async (t) => {
  const fixture = await createAiKeysFixture(t);
  const owner = await fixture.addMember("owner-a", GARDEN, "owner");
  await registeredKey(fixture, owner);
  const rows = async () => (await fixture.database.prepare("SELECT * FROM ai_key_attempt_limits").all()).results;
  const stored = await rows();
  assert.equal(stored.length, 2);
  assert.equal(JSON.stringify(stored).includes(owner.userId) || JSON.stringify(stored).includes(GARDEN), false);
  t.mock.method(console, "info", () => undefined);
  await runScheduledRetention(fixture.bindings, Date.now());
  assert.ok((await rows()).some((row) => row.scope === "confirmation"));
  await runScheduledRetention(fixture.bindings, Date.now() + 120 * MINUTE);
  assert.deepEqual(await rows(), []);
});

const KEY_MARKER = "Kq7ZvT1mXw9LrB3nYc5HsD8fGj2PeU6a";
const FRAGMENT_LENGTH = 6;

async function digestForms(value) {
  const digest = Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
  return [digest.toString("hex"), digest.toString("base64"), digest.toString("base64url")];
}

test("T-KEY-01 キーの値は、一部もハッシュも、応答・ログ・監査・書き出し・D1 のどこにも出ない", async (t) => {
  const seen = [];
  for (const level of ["log", "info", "warn", "error", "debug"]) t.mock.method(console, level, (...values) => seen.push(["console", format(...values)]));
  const fixture = await createAiKeysFixture(t);
  const owner = await fixture.addMember("owner-a", GARDEN, "owner");
  const admin = await fixture.addMember("admin-a", GARDEN, "admin");
  const observe = async (label, response) => {
    const text = await response.text();
    seen.push([label, `${[...response.headers].join("\n")}\n${text}`]);
    return JSON.parse(text);
  };
  const echo = (status, extra) => () => Response.json({
    data: [{ id: KEY_MARKER }], error: { type: "synthetic_error", message: `bad key ${KEY_MARKER}`, ...extra },
  }, { status, headers: { "x-echo": KEY_MARKER } });

  fixture.provider.reply = echo(200);
  const registered = await observe("登録", await fixture.register(owner, "anthropic", { api_key: KEY_MARKER }));
  assert.equal(registered.status, "usable");
  for (const [status, extra] of [[401, { type: "authentication_error" }], [400, {}], [500, {}]]) {
    fixture.provider.reply = echo(status, extra);
    await observe(`確かめ直し ${status}`, await fixture.recheck(owner, "anthropic", registered.credential_id));
    await observe(`差し替え ${status}`, await fixture.register(owner, "anthropic", { api_key: KEY_MARKER, expected_credential_id: registered.credential_id }));
  }
  fixture.provider.reply = () => { throw new Error(`socket failed for ${KEY_MARKER}`); };
  await observe("つながらない", await fixture.recheck(owner, "anthropic", registered.credential_id));
  await observe("形が違う", await fixture.register(owner, "anthropic", { api_key: `${KEY_MARKER} x` }));
  await observe("パスワードが違う", await fixture.register(owner, "anthropic", { api_key: KEY_MARKER, password: "wrong-password", expected_credential_id: registered.credential_id }));
  await fixture.database.prepare(`CREATE TRIGGER fail_insert BEFORE INSERT ON organization_ai_credentials BEGIN SELECT RAISE(ABORT, 'synthetic failure'); END`).run();
  fixture.provider.reply = echo(200);
  await observe("保存の失敗", await fixture.register(owner, "anthropic", { api_key: KEY_MARKER, expected_credential_id: registered.credential_id }));
  await fixture.database.prepare("DROP TRIGGER fail_insert").run();
  fixture.bindings.AI_KEY_ENCRYPTION_KEY_V2 = randomEncryptionKey();
  await runScheduledRetention(fixture.bindings, Date.now());
  for (const actor of [owner, admin]) await observe("状態", await fixture.settings(actor));
  const exported = await fixture.app.request(new Request("http://minori.test/api/v1/exports", {
    method: "POST",
    headers: { origin: "http://minori.test", cookie: owner.cookie, "content-type": "application/json", "idempotency-key": "ai-keys-export-0001" },
    body: JSON.stringify({ organization_id: GARDEN, scope: "organization_management", format: "json" }),
  }), undefined, fixture.bindings);
  assert.equal(exported.status, 202);
  const { id: exportId } = await observe("書き出しの受付", exported);
  await observe("書き出し", await fixture.call(`/api/v1/exports/${exportId}`, { cookie: owner.cookie }));
  const operator = await fixture.addMember("operator", OTHER_GARDEN, "member");
  await grantOperatorStatement(fixture.database, operator.userId).run();
  const overview = await observe("運営画面", await fixture.call("/api/v1/ops/overview", { cookie: operator.cookie }));
  assert.equal(overview.organizations.find(({ id }) => id === GARDEN).ai_keys.anthropic, "needs_check");

  const tables = await fixture.database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT GLOB 'sqlite_*' AND name NOT GLOB '_cf_*'").all();
  for (const { name } of tables.results) {
    for (const row of (await fixture.database.prepare(`SELECT * FROM "${name}"`).all()).results) seen.push([`D1 ${name}`, JSON.stringify(row)]);
  }
  for (const { key } of (await fixture.bucket.list()).objects) seen.push([`R2 ${key}`, await (await fixture.bucket.get(key)).text()]);

  const fragments = Array.from({ length: KEY_MARKER.length - FRAGMENT_LENGTH + 1 }, (_, start) => KEY_MARKER.slice(start, start + FRAGMENT_LENGTH));
  const secrets = [
    ...fragments, Buffer.from(KEY_MARKER).toString("base64"), Buffer.from(KEY_MARKER).toString("hex"), ...await digestForms(KEY_MARKER),
    fixture.bindings.AI_KEY_ENCRYPTION_KEY_V1, fixture.bindings.AI_KEY_ENCRYPTION_KEY_V2,
  ];
  assert.deepEqual(seen.filter(([, text]) => secrets.some((secret) => text.includes(secret))).map(([label]) => label), []);
  assert.ok(seen.some(([label]) => label === "D1 organization_ai_credentials"));
  assert.ok(seen.some(([label]) => label === "D1 audit_logs"));
  assert.ok(seen.some(([label]) => label === "console"));
  assert.ok(fixture.providerCalls.every(({ url }) => !url.includes(KEY_MARKER)));
});
