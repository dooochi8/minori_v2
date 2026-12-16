export const TEST_ORGANIZATION_AUDIT_ACTIONS = {
  marked: "organization.test_flag.set",
  cleared: "organization.test_flag.cleared",
} as const;

export const TEST_ORGANIZATION_REASONS = ["invalid_input", "organization_not_found", "concurrent_change"] as const;

export type TestOrganizationRejection = (typeof TEST_ORGANIZATION_REASONS)[number];

const ORGANIZATION_ID_MAX_LENGTH = 128;

export interface TestOrganizationRequest {
  readonly organizationId: string;
  readonly isTest: boolean;
  readonly nowEpochMs: number;
}

export type TestOrganizationResult =
  | Readonly<{ ok: true; organizationId: string; isTest: boolean; changed: boolean }>
  | Readonly<{ ok: false; reason: TestOrganizationRejection }>;

interface StateRow {
  readonly is_test: number;
}

function validRequest(request: TestOrganizationRequest): boolean {
  return request.organizationId.length > 0 && request.organizationId.length <= ORGANIZATION_ID_MAX_LENGTH &&
    request.organizationId.trim() === request.organizationId &&
    Number.isSafeInteger(request.nowEpochMs) && request.nowEpochMs >= 0;
}

export async function setTestOrganization(database: D1Database, request: TestOrganizationRequest): Promise<TestOrganizationResult> {
  if (!validRequest(request)) return { ok: false, reason: "invalid_input" };
  const state = await database.prepare("SELECT is_test FROM organization_states WHERE organization_id = ?")
    .bind(request.organizationId).first<StateRow>();
  if (state === null) return { ok: false, reason: "organization_not_found" };
  const isTest = request.isTest ? 1 : 0;
  if (state.is_test === isTest) return { ok: true, organizationId: request.organizationId, isTest: request.isTest, changed: false };
  const action = request.isTest ? TEST_ORGANIZATION_AUDIT_ACTIONS.marked : TEST_ORGANIZATION_AUDIT_ACTIONS.cleared;
  const [, updated] = await database.batch([
    database.prepare(
      `INSERT INTO audit_logs (id, organization_id, actor_user_id, action, target_type, target_id, result, created_at_ms)
       SELECT ?1, ?2, NULL, ?3, 'organization', ?2, 'success', ?4
        WHERE EXISTS (SELECT 1 FROM organization_states WHERE organization_id = ?2 AND is_test = ?5)`,
    ).bind(crypto.randomUUID(), request.organizationId, action, request.nowEpochMs, state.is_test),
    database.prepare("UPDATE organization_states SET is_test = ?1, updated_at_ms = max(updated_at_ms, ?2) WHERE organization_id = ?3 AND is_test = ?4")
      .bind(isTest, request.nowEpochMs, request.organizationId, state.is_test),
  ]);
  if (updated?.meta.changes !== 1) return { ok: false, reason: "concurrent_change" };
  return { ok: true, organizationId: request.organizationId, isTest: request.isTest, changed: true };
}
