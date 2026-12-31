import assert from "node:assert/strict";
import test from "node:test";

import { SUPPORT_GRANT_MAX_MS, SUPPORT_RESOURCE_TYPES } from "../packages/contracts/dist/index.js";
import { getTableConfig } from "../packages/db/node_modules/drizzle-orm/sqlite-core/index.js";
import { supportAccessGrantResources, supportAccessGrants } from "../packages/db/dist/schema.js";
import { migratedDatabase } from "./helpers/migrated-database.mjs";

const GRANTED_AT = 1_000;

async function supportGrantStorage() {
  const database = await migratedDatabase();
  database.exec("PRAGMA foreign_keys = OFF;");
  const inserts = {
    support_access_grants: database.prepare("INSERT INTO support_access_grants (id, organization_id, grantor_user_id, grantor_member_id, operator_user_id, consent_id, resource_type, reason, idempotency_key, granted_at_ms, expires_at_ms) VALUES (?1, 'org-1', 'user-1', 'member-1', 'operator-1', ?1, ?2, '崩れの確認', 'idempotency-' || ?1, ?3, ?4)"),
    operator_audit_logs: database.prepare("INSERT INTO operator_audit_logs (id, operator_user_id, action, target_type, target_id, support_grant_id, created_at_ms) VALUES (?1, 'operator-1', 'ops.support_access_grant.view', ?2, 'resource-1', 'grant-1', ?3)"),
  };
  let sequence = 0;
  const accepts = (table, ...values) => {
    sequence += 1;
    try {
      inserts[table].run(`row-${sequence}`, ...values);
      return true;
    } catch (error) {
      assert.match(error.message, /CHECK constraint failed/u);
      return false;
    }
  };
  return {
    acceptedBy: (resourceType) => [
      ...(accepts("support_access_grants", resourceType, GRANTED_AT, GRANTED_AT + 1) ? ["support_access_grants"] : []),
      ...(accepts("operator_audit_logs", resourceType, GRANTED_AT) ? ["operator_audit_logs"] : []),
    ],
    acceptsPeriod: (length) => accepts("support_access_grants", "ai_run", GRANTED_AT, GRANTED_AT + length),
  };
}

test("契約のサポート閲覧の対象は、許可と運営の監査のどちらにも保存でき、契約にない対象は保存できない", async () => {
  const storage = await supportGrantStorage();
  for (const resourceType of SUPPORT_RESOURCE_TYPES) {
    assert.deepEqual(storage.acceptedBy(resourceType), ["support_access_grants", "operator_audit_logs"], resourceType);
  }
  for (const unknown of ["conversation", "organization_feature", "AI_RUN", ""]) assert.deepEqual(storage.acceptedBy(unknown), [], unknown);
});

test("許可の期間は、契約の上限ちょうどまで保存でき、1ミリ秒でも超えると保存できない", async () => {
  const storage = await supportGrantStorage();
  assert.equal(storage.acceptsPeriod(SUPPORT_GRANT_MAX_MS), true);
  assert.equal(storage.acceptsPeriod(SUPPORT_GRANT_MAX_MS + 1), false);
  assert.equal(storage.acceptsPeriod(0), false);
});

test("園・利用者・担当者・同意・許可のどれが消えても、許可と対象が残らない", async () => {
  const database = await migratedDatabase();
  const cascades = (table) => database.prepare("SELECT \"from\", \"table\", on_delete FROM pragma_foreign_key_list(?) ORDER BY \"from\"").all(table)
    .map((key) => `${key.from} → ${key.table} ${key.on_delete}`);
  const declared = (table) => getTableConfig(table).foreignKeys.map((key) => {
    const { columns, foreignTable } = key.reference();
    return `${columns.map((column) => column.name).join()} → ${getTableConfig(foreignTable).name} ${key.onDelete.toUpperCase()}`;
  }).sort();
  assert.deepEqual(cascades("support_access_grants"), [
    "consent_id → consent_records CASCADE", "grantor_user_id → user CASCADE", "operator_user_id → user CASCADE", "organization_id → organization CASCADE",
  ]);
  assert.deepEqual(cascades("support_access_grant_resources"), ["grant_id → support_access_grants CASCADE"]);
  assert.deepEqual(declared(supportAccessGrants), cascades("support_access_grants"), "次の migration の元になる定義も同じ");
  assert.deepEqual(declared(supportAccessGrantResources), cascades("support_access_grant_resources"));
});
