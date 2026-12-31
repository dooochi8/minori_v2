import assert from "node:assert/strict";
import test from "node:test";
import { Miniflare } from "miniflare";

import { CURRENT_CONSENT_VERSIONS, QUALITY_IMPROVEMENT_CONSENT_VERSION } from "@minori/contracts";

import { purgeExpiredFeedbackSnapshots } from "../dist/domain/feedback/submissions.js";
import { createConsentRouter } from "../dist/transport/consent/router.js";
import { createQualityImprovementConsentHooks } from "../dist/transport/feedback/consent-hooks.js";
import { createFeedbackRouter } from "../dist/transport/feedback/router.js";
import { applyAllMigrations } from "./helpers/migrations.mjs";
import { refusalOf } from "./helpers/refusal.mjs";

const NOW_MS = Date.parse("2026-12-16T00:00:00.000Z");
const CREATED_AT = "2026-12-15T00:00:00.000Z";
const RESULT_EXPIRES_AT = "2027-01-01T00:00:00.000Z";
const DAY_MS = 86_400_000;
const RESULT_TEXT = JSON.stringify({ subject: "運動会のお知らせ", body: "園児の名前を含む本文" });

async function createDatabase(t) {
  const name = `feedback-${crypto.randomUUID()}`;
  const runtime = new Miniflare({ workers: [{ config: {
    name,
    type: "worker",
    compatibilityDate: "2026-09-21",
    manifest: { mainModule: "index.js", modulesRoot: process.cwd(), modules: {
      "index.js": { type: "esm", contents: "export default { fetch() { return new Response('ok') } }" },
    } },
    env: { DB: { type: "d1", name } },
  } }] });
  t.after(() => runtime.dispose());
  const database = await runtime.getD1Database("DB");
  await applyAllMigrations(database);
  return database;
}

async function insertUser(database, id, { termsConsent = true } = {}) {
  await database.prepare("INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES (?, ?, ?, 1, 1, 1)")
    .bind(id, id, `${id}@example.test`).run();
  if (!termsConsent) return;
  for (const [kind, version] of Object.entries(CURRENT_CONSENT_VERSIONS)) {
    await database.prepare(`INSERT INTO consent_records (id, user_id, purpose, resource_scope, consent_version, recorded_at_ms)
      VALUES (?, ?, 'terms_privacy', ?, ?, 1)`).bind(crypto.randomUUID(), id, kind, version).run();
  }
}

async function insertRun(database, { id, userId = "user-a", organizationId = "garden-a", featureId = "mail", status = "succeeded", settlement = "settled", text = RESULT_TEXT }) {
  const resultReference = `result-${id}`;
  await database.prepare(`INSERT INTO ai_runs
    (id, organization_id, user_id, feature_id, operation, idempotency_key, payload_fingerprint, status, settlement_status, result_reference, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(id, organizationId, userId, featureId, `op-${id}`, `key-${id}`, `fingerprint-${id}`, status, settlement,
      status === "succeeded" ? resultReference : null, CREATED_AT, CREATED_AT)
    .run();
  if (status !== "succeeded" || text === null) return;
  await database.prepare(`INSERT INTO ai_run_results (run_id, organization_id, user_id, result_reference, content, retention_expires_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .bind(id, organizationId, userId, resultReference, text, RESULT_EXPIRES_AT, CREATED_AT)
    .run();
}

async function seed(t) {
  const database = await createDatabase(t);
  await insertUser(database, "user-a");
  await insertUser(database, "user-b");
  await insertRun(database, { id: "run-a" });
  await insertRun(database, { id: "run-a2" });
  await insertRun(database, { id: "run-b", userId: "user-b" });
  await insertRun(database, { id: "run-other-garden", organizationId: "garden-z" });
  await insertRun(database, { id: "run-image", featureId: "nurie" });
  await insertRun(database, { id: "run-running", status: "running", settlement: "not_started" });
  return database;
}

function apps(database, { userId = "user-a", gardens = ["garden-a"], session = true, trusted = true, now = () => NOW_MS } = {}) {
  const shared = {
    getVerifiedSession: async () => (session ? { sessionId: `session-${userId}`, userId } : null),
    isTrustedOrigin: () => trusted,
  };
  const bindings = { DB: database };
  const authorizeOrganizationAccess = async ({ organizationId, userId: authorizedUser }) =>
    authorizedUser === userId && gardens.includes(organizationId);
  const feedback = createFeedbackRouter({ ...shared, authorizeOrganizationAccess, now });
  const endedSessions = [];
  const consents = createConsentRouter({
    ...shared,
    readJson: (request) => request.json(),
    endUserSessions: async (_request, _bindings, endedUser) => {
      endedSessions.push(endedUser);
      return new Headers();
    },
    qualityImprovement: createQualityImprovementConsentHooks(authorizeOrganizationAccess),
    now,
  });
  let sequence = 0;
  const post = (app, path, body, { idempotencyKey } = {}) => {
    sequence += 1;
    const headers = new Headers({ "content-type": "application/json" });
    const key = idempotencyKey === undefined ? `feedback-test-key-${String(sequence).padStart(6, "0")}` : idempotencyKey;
    if (key !== null) headers.set("idempotency-key", key);
    return app.request(path, { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) }, bindings);
  };
  return {
    endedSessions,
    sendFeedback: (body, options) => post(feedback, "/feedback", body, options),
    agree: (runId, overrides = {}) => post(consents, "/consents", {
      purpose: "quality_improvement", resource_scope: runId, consent_version: QUALITY_IMPROVEMENT_CONSENT_VERSION, ...overrides,
    }),
    withdraw: (consentId) => post(consents, `/consents/${consentId}/withdraw`, {}),
  };
}

async function submissions(database) {
  return (await database.prepare("SELECT user_id, run_id, rating, consent_id, snapshot_content FROM feedback_submissions ORDER BY run_id").all()).results;
}

async function activeQualityConsents(database, userId = "user-a") {
  return (await database.prepare(`SELECT id, resource_scope FROM consent_records
    WHERE user_id = ? AND purpose = 'quality_improvement' AND withdrawn_at_ms IS NULL ORDER BY resource_scope`).bind(userId).all()).results;
}

test("評価だけでは本文を保存せず、応答にも本文を返さない", async (t) => {
  const database = await seed(t);
  const { sendFeedback } = apps(database);

  const helpful = await sendFeedback({ run_id: "run-a", rating: 1 });
  assert.equal(helpful.status, 201);
  assert.equal(helpful.headers.get("cache-control"), "no-store");
  const helpfulBody = await helpful.text();
  assert.doesNotMatch(helpfulBody, /運動会|園児/u);
  const { feedback_id: feedbackId, consent_id: consentId } = JSON.parse(helpfulBody);
  assert.equal(consentId, null);
  assert.ok(feedbackId.length > 0);

  const unhelpful = await sendFeedback({ run_id: "run-a2", rating: -1, consent_id: null });
  assert.equal(unhelpful.status, 201);
  assert.equal((await unhelpful.json()).consent_id, null);

  assert.deepEqual(await submissions(database), [
    { user_id: "user-a", run_id: "run-a", rating: 1, consent_id: null, snapshot_content: null },
    { user_id: "user-a", run_id: "run-a2", rating: -1, consent_id: null, snapshot_content: null },
  ]);

  const changed = await sendFeedback({ run_id: "run-a", rating: -1 });
  assert.equal(changed.status, 201);
  assert.equal((await changed.json()).feedback_id, feedbackId, "同じ結果への評価は1件にまとめ、最後の評価を残す");
  assert.equal((await submissions(database))[0].rating, -1);
});

test("検索する機能の結果は、下書きだけを写し、検索結果の一覧や壊れた中身は写さない", async (t) => {
  const database = await seed(t);
  const output = JSON.stringify({ books: [], note: "下書き" });
  await insertRun(database, { id: "run-ehon", featureId: "ehon", text: JSON.stringify({ output, sources: [{ url: "https://list.example/", title: "一覧" }] }) });
  await insertRun(database, { id: "run-broken", featureId: "ehon", text: "壊れた中身" });
  const { sendFeedback, agree } = apps(database);
  const { id: consentId } = await (await agree("run-ehon")).json();
  assert.equal((await sendFeedback({ run_id: "run-ehon", rating: -1, consent_id: consentId })).status, 201);
  assert.deepEqual((await submissions(database)).map(({ run_id: runId, snapshot_content: content }) => [runId, content]), [["run-ehon", output]]);
  assert.deepEqual(await refusalOf(await agree("run-broken")), await refusalOf(await agree("run-running")), "読めない結果は、本文のない結果と同じ断り方をする");
});

test("同意した結果の本文だけを写して残し、同意を撤回すると本文を消して再び使えない", async (t) => {
  const database = await seed(t);
  const { sendFeedback, agree, withdraw } = apps(database);

  const consent = await agree("run-a");
  assert.equal(consent.status, 201);
  const record = await consent.json();
  assert.deepEqual(
    { purpose: record.purpose, resource_scope: record.resource_scope, consent_version: record.consent_version, withdrawn_at: record.withdrawn_at },
    { purpose: "quality_improvement", resource_scope: "run-a", consent_version: QUALITY_IMPROVEMENT_CONSENT_VERSION, withdrawn_at: null },
  );
  const again = await agree("run-a");
  assert.equal((await again.json()).id, record.id, "同じ結果への有効な同意は1件にまとめる");

  const provided = await sendFeedback({ run_id: "run-a", rating: -1, consent_id: record.id });
  assert.equal(provided.status, 201);
  const providedBody = await provided.json();
  assert.equal(providedBody.consent_id, record.id);
  assert.deepEqual(Object.keys(providedBody).sort(), ["consent_id", "feedback_id"]);

  await database.prepare("UPDATE ai_run_results SET content = ? WHERE run_id = 'run-a'").bind(JSON.stringify({ subject: "後で変わった本文" })).run();
  assert.deepEqual(await submissions(database), [
    { user_id: "user-a", run_id: "run-a", rating: -1, consent_id: record.id, snapshot_content: RESULT_TEXT },
  ], "提供した時点の本文を写し、元の結果が変わっても写しは変わらない");

  assert.deepEqual(await refusalOf(await sendFeedback({ run_id: "run-a2", rating: -1, consent_id: record.id })), [409, "FEEDBACK_CONSENT_INVALID"], "別の結果への同意では提供できない");

  const withdrawn = await withdraw(record.id);
  assert.equal(withdrawn.status, 200);
  assert.notEqual((await withdrawn.json()).withdrawn_at, null);
  assert.deepEqual(await submissions(database), [
    { user_id: "user-a", run_id: "run-a", rating: -1, consent_id: record.id, snapshot_content: null },
  ], "撤回すると評価は残り、写した本文は消える");

  assert.deepEqual(await refusalOf(await sendFeedback({ run_id: "run-a", rating: -1, consent_id: record.id })), [409, "FEEDBACK_CONSENT_INVALID"]);
  assert.equal((await submissions(database))[0].snapshot_content, null);
});

test("提供のあとに評価だけを送り直すと、写した本文を残さず、その結果への提供の同意も撤回する", async (t) => {
  const database = await seed(t);
  const { sendFeedback, agree } = apps(database);
  const record = await (await agree("run-a")).json();
  assert.equal((await sendFeedback({ run_id: "run-a", rating: -1, consent_id: record.id })).status, 201);
  assert.deepEqual(await activeQualityConsents(database), [{ id: record.id, resource_scope: "run-a" }]);
  assert.equal((await sendFeedback({ run_id: "run-a", rating: 1 })).status, 201);
  assert.deepEqual(await submissions(database), [
    { user_id: "user-a", run_id: "run-a", rating: 1, consent_id: null, snapshot_content: null },
  ]);
  assert.deepEqual(await activeQualityConsents(database), [], "写しの無い有効な同意を残さない");

  const renewed = await (await agree("run-a")).json();
  assert.notEqual(renewed.id, record.id, "提供し直すときは新しい同意を記録する");
  assert.equal((await sendFeedback({ run_id: "run-a", rating: -1, consent_id: renewed.id })).status, 201);
  assert.equal((await submissions(database))[0].snapshot_content, RESULT_TEXT);
});

test("写しは提供から90日で消し、評価は残して同意を撤回する", async (t) => {
  const database = await seed(t);
  const { sendFeedback, agree } = apps(database);
  const record = await (await agree("run-a")).json();
  assert.equal((await sendFeedback({ run_id: "run-a", rating: -1, consent_id: record.id })).status, 201);
  const { snapshot_expires_at_ms: expiresAt } = await database.prepare("SELECT snapshot_expires_at_ms FROM feedback_submissions").first();
  assert.equal(expiresAt, NOW_MS + 90 * DAY_MS);

  assert.deepEqual(await purgeExpiredFeedbackSnapshots(database, expiresAt - 1), { purged: 0 });
  assert.equal((await submissions(database))[0].snapshot_content, RESULT_TEXT);
  assert.deepEqual(await purgeExpiredFeedbackSnapshots(database, expiresAt), { purged: 1 });
  assert.deepEqual(await submissions(database), [
    { user_id: "user-a", run_id: "run-a", rating: -1, consent_id: record.id, snapshot_content: null },
  ]);
  assert.deepEqual(await activeQualityConsents(database), [], "写しを消したら、提供中と見えないよう同意も撤回する");
});

test("同じ同意で送り直しても、写しの期限は最初の提供から数える", async (t) => {
  const database = await seed(t);
  const record = await (await apps(database).agree("run-a")).json();
  assert.equal((await apps(database).sendFeedback({ run_id: "run-a", rating: -1, consent_id: record.id })).status, 201);
  const later = apps(database, { now: () => NOW_MS + 10 * DAY_MS });
  assert.equal((await later.sendFeedback({ run_id: "run-a", rating: -1, consent_id: record.id })).status, 201);
  const row = await database.prepare("SELECT snapshot_expires_at_ms, snapshot_content FROM feedback_submissions").first();
  assert.deepEqual(row, { snapshot_expires_at_ms: NOW_MS + 90 * DAY_MS, snapshot_content: RESULT_TEXT });
});

test("他人の結果・他園の結果・他人の同意では評価も提供もできない", async (t) => {
  const database = await seed(t);
  const userA = apps(database);
  const userB = apps(database, { userId: "user-b" });

  assert.deepEqual(await refusalOf(await userA.sendFeedback({ run_id: "run-b", rating: 1 })), [404, "RUN_NOT_FOUND"]);
  assert.deepEqual(await refusalOf(await userA.sendFeedback({ run_id: "run-other-garden", rating: 1 })), [404, "RUN_NOT_FOUND"], "今所属していない園の結果");
  assert.deepEqual(await refusalOf(await userA.sendFeedback({ run_id: "run-missing", rating: 1 })), [404, "RUN_NOT_FOUND"]);
  assert.deepEqual(await refusalOf(await userA.agree("run-b")), [404, "RUN_NOT_FOUND"], "他人の結果への提供の同意は記録しない");
  assert.deepEqual(await refusalOf(await userA.agree("run-other-garden")), [404, "RUN_NOT_FOUND"], "所属していない園の結果への同意も記録しない");

  const bConsent = await (await userB.agree("run-b")).json();
  assert.deepEqual(await refusalOf(await userA.sendFeedback({ run_id: "run-b", rating: -1, consent_id: bConsent.id })), [404, "RUN_NOT_FOUND"]);
  assert.deepEqual(await refusalOf(await userB.withdraw("missing-consent")), [404, "CONSENT_NOT_FOUND"]);

  const aConsent = await (await userA.agree("run-a")).json();
  assert.deepEqual(await refusalOf(await userB.sendFeedback({ run_id: "run-b", rating: -1, consent_id: aConsent.id })), [409, "FEEDBACK_CONSENT_INVALID"], "他人の同意IDは使えない");
  assert.deepEqual(
    [...await activeQualityConsents(database), ...await activeQualityConsents(database, "user-b")].map(({ id }) => id).sort(),
    [aConsent.id, bConsent.id].sort(),
    "断った送信では、ほかの有効な同意を撤回しない",
  );
  assert.deepEqual(await refusalOf(await userB.withdraw(aConsent.id)), [404, "CONSENT_NOT_FOUND"], "他人の同意は撤回できない");
  assert.deepEqual(await submissions(database), []);
});

test("提供は文章の完了した結果だけ、同意つきは低評価だけ、規約に同意していない人は提供に同意できない", async (t) => {
  const database = await seed(t);
  await insertUser(database, "user-c", { termsConsent: false });
  await insertRun(database, { id: "run-c", userId: "user-c" });
  const { sendFeedback, agree } = apps(database);

  assert.deepEqual(await refusalOf(await agree("run-image")), [409, "FEEDBACK_SNAPSHOT_UNAVAILABLE"], "画像の結果への提供の同意は記録しない");
  assert.deepEqual(await refusalOf(await agree("run-running")), [409, "FEEDBACK_SNAPSHOT_UNAVAILABLE"]);
  await database.prepare(`INSERT INTO consent_records (id, user_id, purpose, resource_scope, consent_version, recorded_at_ms)
    VALUES ('image-consent', 'user-a', 'quality_improvement', 'run-image', ?, 1)`).bind(QUALITY_IMPROVEMENT_CONSENT_VERSION).run();
  assert.deepEqual(await refusalOf(await sendFeedback({ run_id: "run-image", rating: -1, consent_id: "image-consent" })), [409, "FEEDBACK_SNAPSHOT_UNAVAILABLE"], "本文の行があっても画像の結果は提供できない");
  assert.equal((await sendFeedback({ run_id: "run-image", rating: -1 })).status, 201, "画像の結果も評価だけはできる");
  assert.deepEqual(await refusalOf(await sendFeedback({ run_id: "run-running", rating: 1 })), [409, "FEEDBACK_RUN_NOT_RATEABLE"]);

  const consent = await (await agree("run-a")).json();
  assert.deepEqual(await refusalOf(await sendFeedback({ run_id: "run-a", rating: 1, consent_id: consent.id })), [400, "FEEDBACK_CONSENT_NOT_ALLOWED"]);
  const terms = await database.prepare("SELECT id FROM consent_records WHERE user_id = 'user-a' AND purpose = 'terms_privacy' LIMIT 1").first();
  assert.deepEqual(await refusalOf(await sendFeedback({ run_id: "run-a", rating: -1, consent_id: terms.id })), [409, "FEEDBACK_CONSENT_INVALID"], "規約の同意IDでは提供できない");
  await database.prepare(`INSERT INTO consent_records (id, user_id, purpose, resource_scope, consent_version, recorded_at_ms)
    VALUES ('old-version', 'user-a', 'quality_improvement', 'run-a2', '2000-01-01', 1)`).run();
  assert.deepEqual(await refusalOf(await sendFeedback({ run_id: "run-a2", rating: -1, consent_id: "old-version" })), [409, "FEEDBACK_CONSENT_INVALID"], "古い文面の版への同意では提供できない");

  await database.prepare("UPDATE ai_run_results SET retention_expires_at = ? WHERE run_id = 'run-a'").bind("2026-12-15T12:00:00.000Z").run();
  assert.deepEqual(await refusalOf(await sendFeedback({ run_id: "run-a", rating: -1, consent_id: consent.id })), [409, "FEEDBACK_SNAPSHOT_UNAVAILABLE"], "保持期限を過ぎた本文は提供できない");

  assert.deepEqual(await refusalOf(await apps(database, { userId: "user-c" }).agree("run-c")), [403, "CONSENT_REQUIRED"]);
  assert.deepEqual(await refusalOf(await agree("run-a", { consent_version: "2000-01-01" })), [409, "CONSENT_VERSION_OUTDATED"]);
  assert.deepEqual(await refusalOf(await agree("run a")), [400, "INVALID_CONSENT"]);
  assert.deepEqual(await submissions(database), [
    { user_id: "user-a", run_id: "run-image", rating: -1, consent_id: null, snapshot_content: null },
  ]);
});

test("規約の同意が切れていても、提供の取り消しではログアウトさせない", async (t) => {
  const database = await seed(t);
  const app = apps(database);
  const record = await (await app.agree("run-a")).json();
  assert.equal((await app.sendFeedback({ run_id: "run-a", rating: -1, consent_id: record.id })).status, 201);
  await database.prepare("UPDATE consent_records SET withdrawn_at_ms = recorded_at_ms WHERE user_id = 'user-a' AND purpose = 'terms_privacy'").run();
  assert.equal((await app.withdraw(record.id)).status, 200);
  assert.deepEqual(app.endedSessions, []);
  assert.equal((await submissions(database))[0].snapshot_content, null);
});

test("入力・送信元・ログイン・Idempotency-Key が正しくない評価は受け付けない", async (t) => {
  const database = await seed(t);
  const { sendFeedback } = apps(database);
  for (const body of [
    {}, [], "null", "{", { run_id: "run-a" }, { rating: 1 }, { run_id: "run-a", rating: 0 }, { run_id: "run-a", rating: 5 },
    { run_id: "run-a", rating: "1" }, { run_id: "run-a", rating: 1.5 }, { run_id: "", rating: 1 }, { run_id: "run a", rating: 1 },
    { run_id: "r".repeat(129), rating: 1 }, { run_id: "run-a", rating: -1, consent_id: "" }, { run_id: "run-a", rating: -1, consent_id: 1 },
    { run_id: "run-a", rating: 1, extra: true }, { run_id: "run-a", rating: 1, snapshot: "本文" },
    JSON.stringify({ run_id: "run-a", rating: 1, padding: "x".repeat(2_000) }),
  ]) {
    assert.deepEqual(await refusalOf(await sendFeedback(body)), [400, "INVALID_REQUEST"], JSON.stringify(body));
  }
  assert.deepEqual(await refusalOf(await sendFeedback({ run_id: "run-a", rating: 1 }, { idempotencyKey: null })), [400, "INVALID_REQUEST"]);
  assert.deepEqual(await refusalOf(await apps(database, { trusted: false }).sendFeedback({ run_id: "run-a", rating: 1 })), [403, "UNTRUSTED_ORIGIN"]);
  assert.deepEqual(await refusalOf(await apps(database, { session: false }).sendFeedback({ run_id: "run-a", rating: 1 })), [401, "VERIFIED_SESSION_REQUIRED"]);
  assert.deepEqual(await submissions(database), []);
});
