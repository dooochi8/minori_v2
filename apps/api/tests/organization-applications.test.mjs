import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";

import { CURRENT_CONSENT_VERSIONS as consents, isMyOrganizationApplications, isOpsOrganizationApplications } from "@minori/contracts";
import { Miniflare } from "miniflare";

import { createApp } from "../dist/index.js";
import { nextSourceAddress } from "./helpers/source-address.mjs";
import { grantOperatorStatement } from "./helpers/platform-operator.mjs";

const origin = "http://minori.test";
const secret = "test-only-auth-secret-with-at-least-32-characters";
const password = "safe-test-password-638";
const MINE = "/api/v1/organization-applications";
const OPS = "/api/v1/ops/organization-applications";
const MIGRATION_DIRECTORY = new URL("../../../packages/db/drizzle/", import.meta.url);
const VALID = {
  organization_name: "ひまわり保育園",
  prefecture: "東京都",
  applicant_role: "園長",
  contact_email: "Contact638@Example.test",
};

async function applyMigrations(database) {
  for (const name of (await readdir(MIGRATION_DIRECTORY)).filter((value) => value.endsWith(".sql")).sort()) {
    const migration = await readFile(new URL(name, MIGRATION_DIRECTORY), "utf8");
    for (const statement of migration.split("--> statement-breakpoint")) {
      if (statement.trim()) await database.prepare(statement).run();
    }
  }
}

async function createFixture(t, { accepting = true } = {}) {
  const name = `organization-applications-${crypto.randomUUID()}`;
  const miniflare = new Miniflare({
    workers: [{
      config: {
        name,
        type: "worker",
        compatibilityDate: "2026-09-22",
        compatibilityFlags: ["nodejs_compat"],
        manifest: {
          mainModule: "index.js",
          modulesRoot: process.cwd(),
          modules: { "index.js": { type: "esm", contents: "export default { fetch() { return new Response('ok') } }" } },
        },
        env: { DB: { type: "d1", name } },
      },
    }],
  });
  t.after(() => miniflare.dispose());
  const database = await miniflare.getD1Database("DB");
  await applyMigrations(database);
  const deliveries = [];
  const app = createApp({ sendVerificationEmail: async (delivery) => deliveries.push(delivery) });
  const bindings = {
    APP_ENV: "development",
    AUTH_EMAIL_DELIVERY: "unavailable",
    AUTH_SECRET: secret,
    AUTH_TRUSTED_ORIGIN: "http://localhost:5173",
    DB: database,
    FILES: {},
    ...(accepting ? { ORGANIZATION_APPLICATIONS: "open" } : {}),
  };
  const call = (path, options = {}) => app.request(request(path, options), undefined, bindings);
  return { call, database, deliveries };
}

let keySequence = 0;
function request(path, { body, cookie, method = body === undefined ? "GET" : "POST", requestOrigin = origin, idempotencyKey } = {}) {
  const headers = new Headers({ "cf-connecting-ip": nextSourceAddress() });
  if (requestOrigin !== null) headers.set("origin", requestOrigin);
  if (body !== undefined) headers.set("content-type", "application/json");
  if (cookie) headers.set("cookie", cookie);
  if (method !== "GET" && path.startsWith("/api/v1/")) {
    keySequence += 1;
    if (idempotencyKey !== null) headers.set("idempotency-key", idempotencyKey ?? `org-request-test-key-${String(keySequence).padStart(6, "0")}`);
  }
  return new Request(`${origin}${path}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });
}

async function register(fixture, email) {
  const registration = await fixture.call("/api/auth/sign-up/email", {
    body: { name: "Garden Applicant", email, password, consents },
  });
  assert.equal(registration.status, 202);
  const token = new URL(fixture.deliveries.at(-1).verificationUrl).searchParams.get("token");
  assert.equal((await fixture.call("/api/auth/verify-email", { body: { token, returnTo: "/login" } })).status, 200);
  return (await fixture.database.prepare("SELECT id FROM user WHERE email = ?").bind(email).first()).id;
}

async function signIn(fixture, email) {
  const response = await fixture.call("/api/auth/sign-in/email", { body: { email, password } });
  assert.equal(response.status, 200);
  return response.headers.get("set-cookie").split(";")[0];
}

async function registerOperator(fixture, email) {
  const userId = await register(fixture, email);
  await grantOperatorStatement(fixture.database, userId).run();
  return { userId, cookie: await signIn(fixture, email) };
}

function submit(fixture, cookie, body = VALID, options = {}) {
  return fixture.call(MINE, { cookie, body, ...options });
}

function decide(fixture, cookie, applicationId, action, body = action === "reject" ? { reason: "園の実在を確認できませんでした。" } : undefined, options = {}) {
  return fixture.call(`${OPS}/${applicationId}/${action}`, { cookie, method: "POST", body, ...options });
}

async function count(fixture, sql, ...bindings) {
  return (await fixture.database.prepare(sql).bind(...bindings).first()).count;
}

test("申請→承認で園ができ、申請者が owner になり、承認が監査に残る", async (t) => {
  const fixture = await createFixture(t);
  const applicantId = await register(fixture, "applicant638@example.test");
  const applicant = await signIn(fixture, "applicant638@example.test");
  const operator = await registerOperator(fixture, "operator638@example.test");

  const initial = await fixture.call(MINE, { cookie: applicant });
  assert.equal(initial.status, 200);
  assert.equal(initial.headers.get("cache-control"), "no-store");
  assert.deepEqual(await initial.json(), { accepting: true, applications: [] });

  const created = await submit(fixture, applicant);
  assert.equal(created.status, 201);
  const pending = await created.json();
  assert.equal(pending.status, "pending");
  assert.equal(pending.contact_email, "contact638@example.test");
  assert.equal(pending.organization_name, "ひまわり保育園");

  const mine = await (await fixture.call(MINE, { cookie: applicant })).json();
  assert.ok(isMyOrganizationApplications(mine));
  assert.deepEqual(mine.applications.map((item) => item.status), ["pending"]);

  const listed = await (await fixture.call(OPS, { cookie: operator.cookie })).json();
  assert.ok(isOpsOrganizationApplications(listed));
  assert.equal(listed.applications[0].id, pending.id);
  assert.equal(listed.applications[0].applicant_user_id, applicantId);
  assert.equal(await count(fixture,
    "SELECT COUNT(*) AS count FROM operator_audit_logs WHERE operator_user_id = ? AND action = 'ops.organization_application.list' AND target_type IS NULL AND target_id IS NULL",
    operator.userId), 1);

  const approved = await decide(fixture, operator.cookie, pending.id, "approve");
  assert.equal(approved.status, 200);
  const approvedBody = await approved.json();
  assert.equal(approvedBody.status, "approved");
  assert.ok(approvedBody.organization_id);

  const membership = await fixture.database.prepare(
    `SELECT member.role, membership_states.status AS membership_status, organization.name, organization_states.status AS organization_status
       FROM member
       JOIN membership_states ON membership_states.member_id = member.id
       JOIN organization ON organization.id = member.organization_id
       JOIN organization_states ON organization_states.organization_id = organization.id
      WHERE member.user_id = ? AND member.organization_id = ?`,
  ).bind(applicantId, approvedBody.organization_id).first();
  assert.deepEqual({ ...membership }, { role: "owner", membership_status: "active", name: "ひまわり保育園", organization_status: "active" });

  const gardens = await (await fixture.call("/api/v1/organizations", { cookie: applicant })).json();
  assert.ok(JSON.stringify(gardens).includes(approvedBody.organization_id));

  assert.equal(await count(fixture,
    "SELECT COUNT(*) AS count FROM audit_logs WHERE organization_id = ? AND actor_user_id = ? AND action = 'organization.application_approved' AND target_id = ?",
    approvedBody.organization_id, operator.userId, pending.id), 1);
  assert.equal(await count(fixture,
    "SELECT COUNT(*) AS count FROM operator_audit_logs WHERE operator_user_id = ? AND action = 'ops.organization_application.approve' AND target_type = 'organization_application' AND target_id = ?",
    operator.userId, pending.id), 1);

  const after = await (await fixture.call(MINE, { cookie: applicant })).json();
  assert.equal(after.applications[0].status, "approved");
  assert.equal(after.applications[0].organization_id, approvedBody.organization_id);
});

test("却下は理由つきで本人に見え、監査に残り、その後に新しく申請できる", async (t) => {
  const fixture = await createFixture(t);
  await register(fixture, "rejected638@example.test");
  const applicant = await signIn(fixture, "rejected638@example.test");
  const operator = await registerOperator(fixture, "operator-reject638@example.test");
  const pending = await (await submit(fixture, applicant)).json();

  for (const body of ["{", "null", {}, { reason: "" }, { reason: "   " }, { reason: "あ".repeat(501) }, { reason: "理由", extra: 1 }]) {
    const response = await decide(fixture, operator.cookie, pending.id, "reject", body);
    assert.equal(response.status, 400, JSON.stringify(body));
    assert.equal((await response.json()).code, "INVALID_REJECTION_REASON");
  }

  const rejected = await decide(fixture, operator.cookie, pending.id, "reject");
  assert.equal(rejected.status, 200);
  assert.equal((await rejected.json()).status, "rejected");
  const mine = await (await fixture.call(MINE, { cookie: applicant })).json();
  assert.equal(mine.applications[0].status, "rejected");
  assert.equal(mine.applications[0].rejection_reason, "園の実在を確認できませんでした。");
  assert.equal(await count(fixture, "SELECT COUNT(*) AS count FROM organization"), 0);
  assert.equal(await count(fixture,
    "SELECT COUNT(*) AS count FROM operator_audit_logs WHERE operator_user_id = ? AND action = 'ops.organization_application.reject' AND target_id = ?",
    operator.userId, pending.id), 1);
  const auditRows = [
    ...(await fixture.database.prepare("SELECT * FROM operator_audit_logs").all()).results,
    ...(await fixture.database.prepare("SELECT * FROM audit_logs").all()).results,
  ];
  assert.ok(!JSON.stringify(auditRows).includes("園の実在を確認できませんでした。"));

  assert.equal((await decide(fixture, operator.cookie, pending.id, "approve")).status, 409);
  assert.equal((await submit(fixture, applicant)).status, 201);
});

test("未確認・未ログインの人、重複申請、必須項目の欠けや不正な値は受け付けない", async (t) => {
  const fixture = await createFixture(t);
  await register(fixture, "invalid638@example.test");
  const applicant = await signIn(fixture, "invalid638@example.test");

  assert.equal((await fixture.call(MINE)).status, 401);
  assert.equal((await submit(fixture, undefined)).status, 401);

  const cases = [
    [{ ...VALID, organization_name: "" }, "園名を256文字以内で入力してください。"],
    [{ ...VALID, organization_name: " ひまわり" }, "園名を256文字以内で入力してください。"],
    [{ ...VALID, organization_name: "あ".repeat(257) }, "園名を256文字以内で入力してください。"],
    [{ ...VALID, prefecture: "東京" }, "都道府県を選んでください。"],
    [{ ...VALID, applicant_role: "" }, "申請者の役職を40文字以内で入力してください。"],
    [{ ...VALID, applicant_role: "あ".repeat(41) }, "申請者の役職を40文字以内で入力してください。"],
    [{ ...VALID, contact_email: "not-an-email" }, "連絡先のメールアドレスを確認してください。"],
    [{ organization_name: "ひまわり保育園", prefecture: "東京都", applicant_role: "園長" }, "入力内容を確認してください。"],
    [{ ...VALID, address: "東京都千代田区" }, "入力内容を確認してください。"],
  ];
  for (const [body, message] of cases) {
    const response = await submit(fixture, applicant, body);
    assert.equal(response.status, 400, JSON.stringify(body));
    assert.deepEqual(await response.json(), { code: "INVALID_ORGANIZATION_APPLICATION", message });
  }
  assert.equal((await submit(fixture, applicant, "{")).status, 400);
  assert.equal((await submit(fixture, applicant, VALID, { idempotencyKey: null })).status, 400);
  assert.equal((await submit(fixture, applicant, VALID, { requestOrigin: "https://attacker.example" })).status, 403);
  assert.equal(await count(fixture, "SELECT COUNT(*) AS count FROM organization_applications"), 0);

  const key = "org-request-replay-key-000001";
  const first = await submit(fixture, applicant, VALID, { idempotencyKey: key });
  assert.equal(first.status, 201);
  const replay = await submit(fixture, applicant, VALID, { idempotencyKey: key });
  assert.equal(replay.status, 201);
  assert.equal((await replay.json()).id, (await first.json()).id);
  const conflict = await submit(fixture, applicant, { ...VALID, organization_name: "別の園" }, { idempotencyKey: key });
  assert.equal(conflict.status, 409);
  assert.equal((await conflict.json()).code, "IDEMPOTENCY_CONFLICT");
  const duplicate = await submit(fixture, applicant, { ...VALID, organization_name: "別の園" });
  assert.equal(duplicate.status, 409);
  assert.equal((await duplicate.json()).code, "ORGANIZATION_APPLICATION_PENDING");
  assert.equal(await count(fixture, "SELECT COUNT(*) AS count FROM organization_applications"), 1);

  await fixture.database.prepare("UPDATE user SET email_verified = 0 WHERE email = ?").bind("invalid638@example.test").run();
  assert.equal((await submit(fixture, applicant, { ...VALID, organization_name: "未確認の園" })).status, 401);
});

test("一般登録を止めた設定では申請を受け付けず、状態の確認だけできる", async (t) => {
  const fixture = await createFixture(t, { accepting: false });
  await register(fixture, "closed638@example.test");
  const applicant = await signIn(fixture, "closed638@example.test");

  assert.deepEqual(await (await fixture.call(MINE, { cookie: applicant })).json(), { accepting: false, applications: [] });
  const refused = await submit(fixture, applicant);
  assert.equal(refused.status, 403);
  assert.equal((await refused.json()).code, "ORGANIZATION_APPLICATIONS_CLOSED");
  assert.equal(await count(fixture, "SELECT COUNT(*) AS count FROM organization_applications"), 0);
});

test("承認と却下は運営者だけができ、運営者以外には申請の一覧も 404 になる", async (t) => {
  const fixture = await createFixture(t);
  await register(fixture, "owner-only638@example.test");
  const applicant = await signIn(fixture, "owner-only638@example.test");
  await register(fixture, "bystander638@example.test");
  const bystander = await signIn(fixture, "bystander638@example.test");
  const operator = await registerOperator(fixture, "operator-guard638@example.test");
  const pending = await (await submit(fixture, applicant)).json();

  for (const cookie of [undefined, applicant, bystander]) {
    assert.equal((await fixture.call(OPS, { cookie })).status, 404);
    assert.equal((await decide(fixture, cookie, pending.id, "approve")).status, 404);
    assert.equal((await decide(fixture, cookie, pending.id, "reject")).status, 404);
  }
  assert.equal((await decide(fixture, operator.cookie, pending.id, "approve", undefined, { requestOrigin: null })).status, 404);
  assert.equal((await decide(fixture, operator.cookie, pending.id, "approve", undefined, { requestOrigin: "https://attacker.example" })).status, 404);
  assert.equal((await decide(fixture, operator.cookie, "missing-request-id", "approve")).status, 404);
  assert.equal(await count(fixture, "SELECT COUNT(*) AS count FROM organization"), 0);
  assert.equal(await count(fixture, "SELECT COUNT(*) AS count FROM organization_applications WHERE status = 'pending'"), 1);
});

test("同時に承認しても園は1つだけでき、二重承認は 409 になる", async (t) => {
  const fixture = await createFixture(t);
  await register(fixture, "double638@example.test");
  const applicant = await signIn(fixture, "double638@example.test");
  const first = await registerOperator(fixture, "operator-one638@example.test");
  const second = await registerOperator(fixture, "operator-two638@example.test");
  const pending = await (await submit(fixture, applicant)).json();

  const responses = await Promise.all([
    decide(fixture, first.cookie, pending.id, "approve"),
    decide(fixture, second.cookie, pending.id, "approve"),
    decide(fixture, first.cookie, pending.id, "reject"),
  ]);
  const statuses = responses.map((response) => response.status).sort();
  assert.deepEqual(statuses, [200, 409, 409]);
  const row = await fixture.database.prepare("SELECT status FROM organization_applications WHERE id = ?").bind(pending.id).first();
  const organizations = await count(fixture, "SELECT COUNT(*) AS count FROM organization");
  assert.equal(organizations, row.status === "approved" ? 1 : 0);
  assert.equal(await count(fixture, "SELECT COUNT(*) AS count FROM member WHERE role = 'owner'"), organizations);
  assert.equal((await decide(fixture, second.cookie, pending.id, "approve")).status, 409);
});

test("申請者が停止されていたら承認せず、申請は審査中のまま残る", async (t) => {
  const fixture = await createFixture(t);
  const applicantId = await register(fixture, "suspended638@example.test");
  const applicant = await signIn(fixture, "suspended638@example.test");
  const operator = await registerOperator(fixture, "operator-suspend638@example.test");
  const pending = await (await submit(fixture, applicant)).json();
  await fixture.database.prepare("UPDATE user_account_states SET status = 'suspended' WHERE user_id = ?").bind(applicantId).run();

  const refused = await decide(fixture, operator.cookie, pending.id, "approve");
  assert.equal(refused.status, 409);
  assert.equal((await refused.json()).code, "ORGANIZATION_APPLICATION_APPLICANT_UNAVAILABLE");
  assert.equal(await count(fixture, "SELECT COUNT(*) AS count FROM organization"), 0);
  assert.equal(await count(fixture, "SELECT COUNT(*) AS count FROM organization_applications WHERE status = 'pending'"), 1);
});

test("申請はアカウントの削除で一緒に消える", async (t) => {
  const fixture = await createFixture(t);
  const applicantId = await register(fixture, "erase638@example.test");
  const applicant = await signIn(fixture, "erase638@example.test");
  assert.equal((await submit(fixture, applicant)).status, 201);
  await fixture.database.prepare("DELETE FROM user WHERE id = ?").bind(applicantId).run();
  assert.equal(await count(fixture, "SELECT COUNT(*) AS count FROM organization_applications"), 0);
});

test("運営者は自分の申請を承認も却下もできない", async (t) => {
  const fixture = await createFixture(t);
  const operator = await registerOperator(fixture, "operator-self638@example.test");
  const own = await (await submit(fixture, operator.cookie)).json();

  for (const action of ["approve", "reject"]) {
    const refused = await decide(fixture, operator.cookie, own.id, action);
    assert.equal(refused.status, 409);
    assert.equal((await refused.json()).code, "ORGANIZATION_APPLICATION_OWN");
  }
  assert.equal(await count(fixture, "SELECT COUNT(*) AS count FROM organization"), 0);
  assert.equal(await count(fixture, "SELECT COUNT(*) AS count FROM organization_applications WHERE status = 'pending'"), 1);

  const other = await registerOperator(fixture, "operator-other638@example.test");
  assert.equal((await decide(fixture, other.cookie, own.id, "approve")).status, 200);
});
