export const TEST_ORGANIZATION_AUDIT_ACTION = "organization.test_flag.changed";

const ORGANIZATION_ID_MAX_LENGTH = 128;

export interface TestOrganizationRequest {
  readonly organizationId: string;
  readonly isTest: boolean;
  readonly nowEpochMs: number;
}

export type TestOrganizationResult =
  | Readonly<{ ok: true; organizationId: string; isTest: boolean; changed: boolean }>
  | Readonly<{ ok: false; reason: "invalid_input" | "organization_not_found" | "concurrent_change" }>;

export const TEST_ORGANIZATION_REASONS = ["invalid_input", "organization_not_found", "concurrent_change"] as const;

interface StateRow {
  readonly is_test: number;
  readonly version: number;
  readonly created_at_ms: number;
}

function validRequest(request: TestOrganizationRequest): boolean {
  return request.organizationId.length > 0 && request.organizationId.length <= ORGANIZATION_ID_MAX_LENGTH &&
    request.organizationId.trim() === request.organizationId &&
    Number.isSafeInteger(request.nowEpochMs) && request.nowEpochMs >= 0;
}

export async function setTestOrganization(database: D1Database, request: TestOrganizationRequest): Promise<TestOrganizationResult> {
  if (!validRequest(request)) return { ok: false, reason: "invalid_input" };
  const state = await database.prepare("SELECT is_test, version, created_at_ms FROM organization_states WHERE organization_id = ?")
    .bind(request.organizationId).first<StateRow>();
  if (state === null) return { ok: false, reason: "organization_not_found" };
  const isTest = request.isTest ? 1 : 0;
  if (state.is_test === isTest) return { ok: true, organizationId: request.organizationId, isTest: request.isTest, changed: false };
  const updatedAtMs = Math.max(request.nowEpochMs, state.created_at_ms);
  const [, updated] = await database.batch([
    database.prepare(
      `INSERT INTO audit_logs (id, organization_id, actor_user_id, action, target_type, target_id, result, created_at_ms)
       SELECT ?, ?, NULL, ?, 'organization', ?, ?, ?
        WHERE EXISTS (SELECT 1 FROM organization_states WHERE organization_id = ? AND version = ? AND is_test = ?)`,
    ).bind(
      crypto.randomUUID(), request.organizationId, TEST_ORGANIZATION_AUDIT_ACTION, request.organizationId,
      request.isTest ? "test" : "production", request.nowEpochMs,
      request.organizationId, state.version, state.is_test,
    ),
    database.prepare("UPDATE organization_states SET is_test = ?, version = version + 1, updated_at_ms = ? WHERE organization_id = ? AND version = ? AND is_test = ?")
      .bind(isTest, updatedAtMs, request.organizationId, state.version, state.is_test),
  ]);
  if (updated?.meta.changes !== 1) return { ok: false, reason: "concurrent_change" };
  return { ok: true, organizationId: request.organizationId, isTest: request.isTest, changed: true };
}
