import assert from "node:assert/strict";
import test from "node:test";

import { CORE6_MANIFEST } from "../packages/contracts/dist/index.js";
import { migratedDatabase } from "./helpers/migrated-database.mjs";

const CREATED = "2026-12-29T00:00:00.000Z";
const EXPIRES = "2027-12-29T00:00:00.000Z";

async function featureStorage() {
  const database = await migratedDatabase();
  database.exec("INSERT INTO organization (id, name, slug, created_at) VALUES ('org-1', 'One', 'one', 1);");
  const insertRun = database.prepare("INSERT INTO ai_runs (id, organization_id, user_id, feature_id, operation, idempotency_key, payload_fingerprint, status, settlement_status, created_at, updated_at, version) VALUES (?1, 'org-1', 'user-1', ?1, 'generate', ?1, ?1, 'succeeded', 'not_started', ?2, ?2, 1)");
  const inserts = {
    drafts: database.prepare("INSERT INTO drafts (id, run_id, organization_id, user_id, artifact_id, feature_id, text, retention_expires_at, created_at, updated_at) VALUES (?1, ?1, 'org-1', 'user-1', ?1, ?1, '{}', ?3, ?2, ?2)"),
    shared_artifacts: database.prepare("INSERT INTO shared_artifacts (id, organization_id, author_member_id, feature_id, visibility, text, created_at, retention_expires_at) VALUES (?1, 'org-1', 'member-1', ?1, 'organization', '{}', ?2, ?3)"),
    organization_feature_suspensions: database.prepare("INSERT INTO organization_feature_suspensions (organization_id, feature_id, reason, suspended_by_user_id, suspended_at_ms) VALUES ('org-1', ?1, '点検', 'operator-1', 1)"),
    organization_quota_grants: database.prepare("INSERT INTO organization_quota_grants (id, organization_id, feature_id, user_credits, reason, granted_by_user_id, granted_at_ms, expires_at_ms) VALUES (?1, 'org-1', ?1, 1, '行事', 'operator-1', 1, 2)"),
    operator_audit_logs: database.prepare("INSERT INTO operator_audit_logs (id, operator_user_id, action, target_type, target_id, feature_id, reason, created_at_ms) VALUES (?1, 'operator-1', 'ops.organization_feature.suspend', 'organization_feature', 'org-1', ?1, '点検', 1)"),
  };
  const accepts = (table, featureId) => {
    try {
      inserts[table].run(...(table === "drafts" || table === "shared_artifacts" ? [featureId, CREATED, EXPIRES] : [featureId]));
      return true;
    } catch (error) {
      assert.match(error.message, /CHECK constraint failed/u);
      return false;
    }
  };
  return {
    acceptedBy(featureId) {
      insertRun.run(featureId, CREATED);
      return Object.keys(inserts).filter((table) => accepts(table, featureId));
    },
  };
}

const OPERATION_TABLES = ["organization_feature_suspensions", "organization_quota_grants", "operator_audit_logs"];
const TEXT_TABLES = ["drafts", "shared_artifacts"];

test("登録した App の id は、停止・一時追加枠・運営の監査で必ず保存でき、文章の App は下書きと共有でも保存できる", async () => {
  const storage = await featureStorage();
  for (const { featureId, uiType, imageOutput } of CORE6_MANIFEST) {
    const writesText = uiType === "form" && imageOutput === undefined;
    assert.deepEqual(storage.acceptedBy(featureId), writesText ? [...TEXT_TABLES, ...OPERATION_TABLES] : OPERATION_TABLES, featureId);
  }
  for (const unknown of ["text", "manual", "Otayori", "otayori "]) assert.deepEqual(storage.acceptedBy(unknown), [], unknown);
});
