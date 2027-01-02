import assert from "node:assert/strict";
import test from "node:test";

import { SUPPORT_VIEW_CONSENT_VERSION } from "@minori/contracts";

import { createDurableAiRepository } from "../dist/domain/ai/persistence.js";
import { readAiAuthorizationSnapshot } from "../dist/domain/ai/authorization.js";
import { createFileLifecycleService } from "../dist/domain/files/lifecycle.js";
import { createFileStorageService } from "../dist/domain/files/index.js";
import { changeMembershipRole, exitMembership } from "../dist/domain/tenancy/membership-service.js";
import { createJstMonthlyPeriod } from "../dist/domain/usage/index.js";
import { recordSessionActivity } from "../dist/session-state.js";
import { createTextDocumentsRouter } from "../dist/transport/content/router.js";
import { createExportRouter } from "../dist/transport/export/router.js";
import { createRetentionRouter } from "../dist/transport/retention/router.js";
import { createSupportAccessRouter } from "../dist/transport/support-access/router.js";
import { readBoundedBody } from "../dist/transport/request-body.js";
import { externalAiConsentStatement } from "./helpers/external-ai-consent.mjs";
import { beforeBatch } from "./helpers/failing-bindings.mjs";
import { gardenMemberStatements } from "./helpers/garden-member.mjs";
import { createMigratedLocalStorage } from "./helpers/local-d1-r2.mjs";
import { ownershipLosses } from "./helpers/ownership-losses.mjs";
import { grantOperatorStatement } from "./helpers/platform-operator.mjs";
import { refusalOf } from "./helpers/refusal.mjs";
import { termsConsentStatements } from "./helpers/terms-consent.mjs";

const NOW = 1_800_000_000_000;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const ORIGIN = "http://minori.test";
const IDEMPOTENCY_KEY = "session-activity-race-0001";
const iso = (epochMs) => new Date(epochMs).toISOString();

const RECORD_ONLY = "操作の記録だけ";
const LOGOUT_ONLY = ["ログアウト"];

const membershipLosses = (garden) => ({
  版を進めない降格: "UPDATE member SET role = 'admin' WHERE user_id = ?1",
  対象者の所属の重複: `INSERT INTO member (id, organization_id, user_id, role, created_at) SELECT 'twice-' || user_id, organization_id, user_id, 'member', 1 FROM member WHERE organization_id = '${garden}' AND user_id <> ?1`,
});

const accessLosses = (garden) => ({
  ...ownershipLosses(garden),
  降格: ["UPDATE member SET role = 'member' WHERE user_id = ?1", "UPDATE membership_states SET version = version + 1 WHERE user_id = ?1"],
  ログアウト: "DELETE FROM session WHERE id = 'session-' || ?1",
  期限の作り直し: "UPDATE session SET expires_at = expires_at + 1 WHERE id = 'session-' || ?1",
  開始の作り直し: "UPDATE session SET created_at = created_at + 1 WHERE id = 'session-' || ?1",
  アカウントの停止と再開: "UPDATE user_account_states SET version = version + 2 WHERE user_id = ?1",
  在籍の停止と再開: "UPDATE membership_states SET version = version + 2 WHERE user_id = ?1",
  園の停止と再開: `UPDATE organization_states SET version = version + 2 WHERE organization_id = '${garden}' AND ?1 IS NOT NULL`,
  退園と再参加: [
    "DELETE FROM member WHERE user_id = ?1",
    `INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES ('again-' || ?1, '${garden}', ?1, 'owner', 1)`,
    `INSERT INTO membership_states (member_id, organization_id, user_id, status, version, created_at_ms, updated_at_ms) VALUES ('again-' || ?1, '${garden}', ?1, 'active', 1, 1, 1)`,
  ],
});
const LOSS_NAMES = Object.keys(accessLosses(""));
const MEMBERSHIP_LOSS_NAMES = Object.keys(membershipLosses(""));

const lose = (database, name, { garden, owner }) =>
  database.batch([{ ...accessLosses(garden), ...membershipLosses(garden) }[name]].flat().map((sql) => database.prepare(sql).bind(owner)));

function routerCall(createRouter, options) {
  return async ({ owner, garden }, database, path, { method = "GET", body } = {}) => {
    const router = createRouter({
      getVerifiedSession: async () => ({ sessionId: `session-${owner}`, userId: owner }),
      isTrustedOrigin: () => true,
      readBody: (request) => readBoundedBody(request, 65_536),
      readJson: (request) => request.json(),
      now: () => NOW,
      ...options,
    });
    const response = await router.request(new Request(`${ORIGIN}${path}`, {
      method,
      headers: { origin: ORIGIN, "content-type": "application/json", "idempotency-key": IDEMPOTENCY_KEY, "x-minori-organization-id": garden },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }), undefined, { DB: database });
    if (response.ok) return "done";
    return (await refusalOf(response)).join(" ");
  };
}

const callContent = routerCall(createTextDocumentsRouter);
const callExport = routerCall(createExportRouter);
const callRetention = routerCall(createRetentionRouter);
const callSupportAccess = routerCall(createSupportAccessRouter);

const outcomeOf = (operation) => operation.then(() => "done", (error) => error.code ?? String(error));
const reasonOf = async (operation) => {
  const result = await operation;
  return result.ok ? "done" : result.reason;
};

const countWhere = (from) => async (database, { garden }) =>
  (await database.prepare(`SELECT COUNT(*) AS count FROM ${from}`).bind(garden).first()).count;

async function seedResult(database, { garden, owner }) {
  await database.batch([
    database.prepare("INSERT INTO ai_runs (id,organization_id,user_id,feature_id,operation,idempotency_key,payload_fingerprint,status,settlement_status,result_reference,created_at,updated_at) VALUES (?1,?2,?3,'mail','run',?1,'fingerprint','succeeded','settled',?4,?5,?5)")
      .bind(`run-${owner}`, garden, owner, `result-${owner}`, iso(NOW)),
    database.prepare("INSERT INTO ai_run_results (run_id,organization_id,user_id,result_reference,content,retention_expires_at,created_at) VALUES (?1,?2,?3,?4,?5,?6,?7)")
      .bind(`run-${owner}`, garden, owner, `result-${owner}`, JSON.stringify({ subject: "件名", body: "本文" }), iso(NOW + DAY), iso(NOW)),
  ]);
}

const fileActor = ({ garden, owner }) => ({ sessionId: `session-${owner}`, actorUserId: owner, organizationId: garden, nowEpochMs: NOW });
const membershipActor = (scope) => ({ ...fileActor(scope), targetMembershipId: `${scope.garden}-${scope.colleague}`, operationId: `operation-${scope.owner}` });

const requestSupportGrant = (scope, database) => callSupportAccess(scope, database, "/support-access-grants", { method: "POST", body: {
  organization_id: scope.garden, resource_type: "organization_settings", resource_ids: [scope.garden], operator_id: scope.colleague,
  reason: "相談", expires_at: iso(NOW + DAY), consent_version: SUPPORT_VIEW_CONSENT_VERSION,
} });
const seedSupportGrantParties = (database, { owner, colleague }) =>
  database.batch([grantOperatorStatement(database, colleague, NOW), ...termsConsentStatements(database, owner, NOW)]);

async function seedReadyFile(database, scope, { bucket }) {
  const { fileId } = await createFileStorageService({ database, bucket }).initialize({
    ...fileActor(scope), extension: "png", contentType: "image/png", maxBytes: 1_048_576, uploadExpiresAtMs: NOW + 15 * 60_000,
  });
  await database.prepare("UPDATE private_files SET status = 'ready', object_version = 'version-1', object_etag = 'etag-1', size_bytes = 4, sha256 = ?, revision = revision + 1, updated_at_ms = ? WHERE id = ?")
    .bind("a".repeat(64), NOW, fileId).run();
  return { fileId };
}

async function acceptRun({ garden, owner }, database) {
  const principal = { userId: owner, organizationId: garden };
  const checked = await readAiAuthorizationSnapshot(database, { ...principal, sessionId: `session-${owner}`, nowEpochMs: NOW });
  assert.equal(checked.ok, true);
  return createDurableAiRepository(database).acceptRun({
    ...principal,
    featureId: "mail",
    operation: "form-run:mail",
    idempotencyKey: IDEMPOTENCY_KEY,
    payloadFingerprint: "fingerprint",
    acceptedAt: iso(NOW),
    providerId: "provider-mail",
    modelId: "model-mail",
    inputJson: '{"feature_id":"mail"}',
    inputRetention: { expiresAt: iso(NOW + DAY), days: 365, decidedAt: iso(NOW) },
    authorization: checked.snapshot,
    usage: {
      userCreditLimit: 5,
      providerCostJpyMicrosLimit: 1_000,
      reservation: { period: createJstMonthlyPeriod(2027, 1), userCreditUnit: "generation_credit", reservedUserCredits: 1, reservedProviderCostJpyMicros: 100 },
    },
  });
}

const OPERATIONS = [
  {
    name: "園の共有の一覧",
    run: (scope, database) => callContent(scope, database, `/organizations/${scope.garden}/shared-artifacts`),
    refusal: "409 AUTHORIZATION_CHANGED",
  },
  {
    name: "下書きの作成",
    lossNames: LOGOUT_ONLY,
    seed: seedResult,
    run: (scope, database) => callContent(scope, database, `/artifacts/result-${scope.owner}/drafts`, { method: "POST" }),
    refusal: "409 AUTHORIZATION_CHANGED",
    effects: countWhere("drafts WHERE organization_id = ?1"),
  },
  {
    name: "履歴の書き出し",
    lossNames: LOGOUT_ONLY,
    run: (scope, database) => callExport(scope, database, "/exports", { method: "POST", body: { organization_id: scope.garden, scope: "own_history", format: "json" } }),
    refusal: "409 AUTHORIZATION_CHANGED",
    effects: countWhere("export_jobs WHERE organization_id = ?1"),
  },
  {
    name: "保持期間の変更",
    lossNames: LOGOUT_ONLY,
    run: (scope, database) => callRetention(scope, database, `/organizations/${scope.garden}/retention-policy`, { method: "PATCH", body: { data_type: "conversation", days: 30 } }),
    refusal: "409 RETENTION_CHANGED",
    effects: countWhere("organization_retention_policies WHERE organization_id = ?1"),
  },
  {
    name: "AI の受付",
    lossNames: LOGOUT_ONLY,
    seed: (database, { owner }) => externalAiConsentStatement(database, owner, NOW).run(),
    run: (scope, database) => outcomeOf(acceptRun(scope, database)),
    refusal: "AUTHORIZATION_CONFLICT",
    effects: countWhere("ai_runs WHERE organization_id = ?1"),
  },
  {
    name: "ファイルの削除",
    seed: seedReadyFile,
    run: (scope, database, { bucket, seeded }) => outcomeOf(createFileLifecycleService({ database, bucket }).requestDeletion({ ...fileActor(scope), fileId: seeded.fileId })),
    refusal: "operation_conflict",
    effects: countWhere("private_files WHERE organization_id = ?1 AND status = 'deleted'"),
  },
  {
    name: "ファイルの削除の取消",
    lossNames: LOGOUT_ONLY,
    seed: async (database, scope, storage) => {
      const { fileId } = await seedReadyFile(database, scope, storage);
      const { deletionId, fileRevision } = await createFileLifecycleService({ database, ...storage }).requestDeletion({ ...fileActor(scope), fileId });
      return { fileId, deletionId, deletionRevision: fileRevision };
    },
    run: (scope, database, { bucket, seeded }) => outcomeOf(createFileLifecycleService({ database, bucket }).cancelDeletion({ ...fileActor(scope), ...seeded })),
    refusal: "operation_conflict",
    effects: countWhere("private_files WHERE organization_id = ?1 AND status = 'ready'"),
  },
  {
    name: "役割の変更",
    lossNames: [...LOSS_NAMES, ...MEMBERSHIP_LOSS_NAMES],
    run: (scope, database) => reasonOf(changeMembershipRole(database, { ...membershipActor(scope), nextRole: "admin" })),
    refusal: "stale_state",
    effects: countWhere("membership_events WHERE organization_id = ?1"),
  },
  {
    name: "メンバーを外す操作",
    lossNames: [...LOGOUT_ONLY, ...MEMBERSHIP_LOSS_NAMES],
    run: (scope, database) => reasonOf(exitMembership(database, membershipActor(scope))),
    refusal: "stale_state",
    effects: countWhere("membership_events WHERE organization_id = ?1"),
  },
  {
    name: "サポートの閲覧の許可",
    lossNames: Object.keys(ownershipLosses("")),
    seed: seedSupportGrantParties,
    run: requestSupportGrant,
    refusal: "409 AUTHORIZATION_CHANGED",
    effects: countWhere("support_access_grants WHERE organization_id = ?1"),
  },
  {
    name: "サポートの閲覧の許可の取消",
    lossNames: LOGOUT_ONLY,
    seed: async (database, scope) => {
      await seedSupportGrantParties(database, scope);
      assert.equal(await requestSupportGrant(scope, database), "done");
      return database.prepare("SELECT id FROM support_access_grants WHERE organization_id = ?").bind(scope.garden).first();
    },
    run: (scope, database, { seeded }) => callSupportAccess(scope, database, `/support-access-grants/${seeded.id}`, { method: "DELETE" }),
    refusal: "404 SUPPORT_GRANT_NOT_FOUND",
    effects: countWhere("support_access_grants AS support_grant JOIN consent_records AS consent ON consent.id = support_grant.consent_id WHERE support_grant.organization_id = ?1 AND consent.withdrawn_at_ms IS NOT NULL"),
  },
];

async function createGardens(t) {
  const { database, bucket } = await createMigratedLocalStorage(t, "session-activity-race");
  let gardens = 0;
  async function openGarden(operation) {
    gardens += 1;
    const scope = { garden: `garden-${gardens}`, owner: `owner-${gardens}`, colleague: `colleague-${gardens}` };
    const people = [[scope.owner, "owner"], [scope.colleague, "member"]];
    await database.batch([
      ...people.flatMap(([userId, role]) => [
        database.prepare("INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES (?1, ?1, ?1 || '@example.test', 1, ?2, ?2)").bind(userId, NOW - DAY),
        ...gardenMemberStatements(database, { organizationId: scope.garden, userId, role, now: NOW - DAY }),
      ]),
      ...["session", "other-session"].map((prefix) =>
        database.prepare("INSERT INTO session (id, expires_at, token, created_at, updated_at, user_id) VALUES (?1, ?2, 'token-' || ?1, ?3, ?4, ?5)")
          .bind(`${prefix}-${scope.owner}`, NOW + DAY, NOW - DAY, NOW - HOUR, scope.owner)),
    ]);
    const seeded = await operation.seed?.(database, scope, { bucket });
    return { scope, seeded };
  }
  async function attempt(operation, at, interrupt) {
    const { scope, seeded } = await openGarden(operation);
    const before = await operation.effects?.(database, scope);
    const raced = beforeBatch(database, at, () => interrupt(scope));
    const outcome = await operation.run(scope, raced.database, { bucket, seeded });
    const after = await operation.effects?.(database, scope);
    return { outcome, changed: before !== after, batches: raced.seen.batches };
  }
  return { database, attempt };
}

test("操作の記録が認可の照合と重なっても通し、権限を失った後の記録では通さない", async (t) => {
  const { database, attempt } = await createGardens(t);

  async function interruptWith(name, scope) {
    if (name !== RECORD_ONLY) await lose(database, name, scope);
    const recorded = await recordSessionActivity(database, `session-${scope.owner}`, scope.owner, NOW + 1);
    if (name === RECORD_ONLY) assert.equal(recorded, true);
  }

  for (const operation of OPERATIONS) {
    await t.test(operation.name, async () => {
      const succeeded = { outcome: "done", changed: operation.effects !== undefined };
      const refused = { outcome: operation.refusal, changed: false };
      const { batches, ...undisturbed } = await attempt(operation, 0, () => {});
      assert.deepEqual(undisturbed, succeeded);
      assert.ok(batches >= 1);

      const expected = { [RECORD_ONLY]: succeeded, ...Object.fromEntries((operation.lossNames ?? LOSS_NAMES).map((name) => [name, refused])) };
      for (let at = 1; at <= batches; at += 1) {
        const outcomes = await Promise.all(Object.keys(expected).map(async (name) => {
          const { outcome, changed } = await attempt(operation, at, (scope) => interruptWith(name, scope));
          return [name, { outcome, changed }];
        }));
        assert.deepEqual(Object.fromEntries(outcomes), expected, `${at}回目の照合の前`);
      }
    });
  }
});
