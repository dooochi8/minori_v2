import { Hono } from "hono";

import { isOpsSupportGrantList, isSupportGrantList, SUPPORT_VIEW_CONSENT_VERSION } from "@minori/contracts";

import { createConsentRouter } from "../../dist/transport/consent/router.js";
import { createOpsRouter } from "../../dist/transport/ops/router.js";
import { createSupportAccessRouter } from "../../dist/transport/support-access/router.js";
import { DAY_MS, insertConversation, insertShare, iso } from "./conversation-bodies.mjs";
import { gardenMemberStatements } from "./garden-member.mjs";
import { createMigratedLocalStorage } from "./local-d1-r2.mjs";
import { grantOperatorStatement } from "./platform-operator.mjs";
import { refusalOf } from "./refusal.mjs";
import { termsConsentStatements } from "./terms-consent.mjs";

export const ORIGIN = "http://minori.test";
export const NOW = Date.UTC(2026, 11, 31, 3, 0, 0);
export const HOUR_MS = 3_600_000;
export const GARDEN = "garden-a";
export const RUN_INPUT = { reply_points: "入力の本文-要点" };
export const REASON = "相談の内容-結果の文字が欠けて見える";
export const OPERATORS = ["operator-a", "operator-b"];
const MEMBERS = [
  ["owner-a", GARDEN, "owner"],
  ["admin-a", GARDEN, "admin"],
  ["member-a", GARDEN, "member"],
  ["member-a2", GARDEN, "member"],
  ["owner-b", "garden-b", "owner"],
];
export const RUN_OWNERS = ["owner-a", "admin-a", "member-a", "member-a2", "owner-b"];
export const runOf = (userId) => `run-${userId}`;
export const TARGETS = {
  ai_run: { resource_type: "ai_run", resource_ids: [runOf("member-a")] },
  shared_artifact: { resource_type: "shared_artifact", resource_ids: ["share-a"] },
  organization_settings: { resource_type: "organization_settings", resource_ids: [GARDEN] },
};
export const codeOf = async (response) => (await refusalOf(response)).join(" ");

function userStatements(database, id) {
  return [
    database.prepare("INSERT INTO user (id,name,email,email_verified,created_at,updated_at) VALUES (?,?,?,1,?,?)").bind(id, `名前-${id}`, `${id}@example.test`, NOW, NOW),
    database.prepare("INSERT INTO session (id,expires_at,token,created_at,updated_at,user_id) VALUES (?,?,?,?,?,?)").bind(`session-${id}`, NOW + 60 * DAY_MS, `token-${id}`, NOW, NOW, id),
  ];
}

function conversationOf(database, userId) {
  const organizationId = userId === "owner-b" ? "garden-b" : GARDEN;
  const id = runOf(userId);
  return [
    ...insertConversation(database, { id, organizationId, userId, createdAt: NOW - DAY_MS, expiresAt: NOW + 30 * DAY_MS }),
    database.prepare("UPDATE ai_run_inputs SET input_json = ? WHERE run_id = ?").bind(JSON.stringify({ feature_id: "mail", input: RUN_INPUT }), id),
  ];
}

export async function createSupportAccessFixture(t) {
  const { database, bucket } = await createMigratedLocalStorage(t, "support-access");
  await database.batch([
    ...OPERATORS.flatMap((id) => [...userStatements(database, id), grantOperatorStatement(database, id, NOW)]),
    ...MEMBERS.flatMap(([userId, organizationId, role]) => [
      ...userStatements(database, userId),
      ...gardenMemberStatements(database, { organizationId, organizationName: `園-${organizationId}`, userId, role, now: NOW }),
      ...termsConsentStatements(database, userId, NOW - DAY_MS),
    ]),
    ...RUN_OWNERS.flatMap((userId) => conversationOf(database, userId)),
    insertShare(database, { id: "share-a", createdAt: NOW - DAY_MS, expiresAt: NOW + 30 * DAY_MS }),
    insertShare(database, { id: "share-a2", createdAt: NOW - DAY_MS, expiresAt: NOW + 30 * DAY_MS }),
    insertShare(database, { id: "share-b", organizationId: "garden-b", createdAt: NOW - DAY_MS, expiresAt: NOW + 30 * DAY_MS }),
    database.prepare("UPDATE shared_artifacts SET author_user_id = 'member-a' WHERE organization_id = 'garden-a'"),
  ]);
  const state = { now: NOW, database };
  const boundary = {
    getVerifiedSession: async (request) => {
      const userId = request.headers.get("x-test-user");
      return userId === null ? null : { sessionId: `session-${userId}`, userId };
    },
    isTrustedOrigin: (request) => request.headers.get("origin") === ORIGIN,
    readJson: (request) => request.json(),
    now: () => state.now,
  };
  const app = new Hono();
  app.route("/", createConsentRouter({
    ...boundary,
    endUserSessions: async () => new Headers(),
    qualityImprovement: { checkTarget: async () => "not_found", withdrawalEffects: () => [] },
  }));
  app.route("/", createOpsRouter(boundary));
  app.route("/", createSupportAccessRouter(boundary));

  const send = (request) => app.request(request, undefined, { DB: state.database, FILES: bucket });
  let sequence = 0;
  function call(userId, method, path, { body, headers = {} } = {}) {
    sequence += 1;
    return send(new Request(`${ORIGIN}${path}`, {
      method,
      headers: {
        ...(userId === null ? {} : { "x-test-user": userId }),
        origin: ORIGIN,
        ...(method === "GET" ? {} : { "idempotency-key": `support-key-${String(sequence).padStart(8, "0")}` }),
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...headers,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }));
  }
  const requestBody = (overrides = {}) => ({
    organization_id: GARDEN, resource_type: "ai_run", resource_ids: [runOf("member-a")], operator_id: "operator-a",
    reason: REASON, expires_at: iso(state.now + DAY_MS), consent_version: SUPPORT_VIEW_CONSENT_VERSION, ...overrides,
  });
  const request = (userId, overrides, options = {}) => call(userId, "POST", "/support-access-grants", { body: requestBody(overrides), ...options });
  return {
    database,
    bucket,
    state,
    call,
    sendAs(userId, request) {
      request.headers.set("x-test-user", userId);
      return send(request);
    },
    requestBody,
    request,
    async grant(userId, overrides) {
      const response = await request(userId, overrides);
      const body = await response.json();
      if (response.status !== 201) throw new Error(`許可を出せない: ${response.status} ${JSON.stringify(body)}`);
      return body;
    },
    setAccountStatus: (userId, status) => database.prepare("UPDATE user_account_states SET status = ? WHERE user_id = ?").bind(status, userId).run(),
    revoke: (userId, grantId) => call(userId, "DELETE", `/support-access-grants/${grantId}`),
    open: (grantId, resourceId, operator = "operator-a") => call(operator, "GET", `/ops/support-access-grants/${grantId}/resources/${resourceId}`),
    async operatorGrants(operator = "operator-a") {
      const response = await call(operator, "GET", "/ops/support-access-grants");
      const body = await response.json();
      if (!isOpsSupportGrantList(body)) throw new Error(`運営の一覧が読めない: ${response.status} ${JSON.stringify(body)}`);
      return body.grants;
    },
    async memberGrants(userId, organizationId = GARDEN) {
      const response = await call(userId, "GET", `/organizations/${organizationId}/support-access-grants`);
      const body = await response.json();
      if (!isSupportGrantList(body)) throw new Error(`許可の一覧が読めない: ${response.status} ${JSON.stringify(body)}`);
      return body.grants;
    },
    async rows(query, ...bindings) {
      return (await database.prepare(query).bind(...bindings).all()).results;
    },
  };
}
