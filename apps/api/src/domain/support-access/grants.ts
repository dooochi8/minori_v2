import {
  isSupportGrant,
  SUPPORT_GRANT_LIST_MAX_ITEMS,
  SUPPORT_GRANTS_ACTIVE_MAX_ITEMS,
  type CreatedSupportGrant,
  type SupportGrant,
  type SupportGrantInput,
} from "@minori/contracts";

import { parseJsonArray } from "../json-array.js";
import { prepareSql, sql, staticSql, type SqlFragment } from "../retention/sql.js";
import { commitWhen } from "../tenancy/guarded-commit.js";
import { actorHasRole, sessionIsLive, type OrganizationActor, type SessionActor } from "../tenancy/organization-actor.js";
import { TENANT_ROLES } from "../tenancy/policy.js";
import {
  activeMembershipOf,
  activeOperator,
  SUPPORT_GRANT_RESOURCE_IDS,
  SUPPORT_VIEW_ROLES,
  SUPPORT_VIEW_ROLES_SQL,
  supportGrantIsOpen,
  supportResourceIsVisible,
} from "./conditions.js";

export interface SupportGrantCreate {
  readonly actor: OrganizationActor;
  readonly input: SupportGrantInput;
  readonly idempotencyKey: string;
  readonly nowEpochMs: number;
}

export type SupportGrantCreateResult =
  | Readonly<{ kind: "created"; grant: CreatedSupportGrant }>
  | Readonly<{ kind: "idempotency_conflict" | "operator_not_found" | "resource_not_found" | "too_many_grants" | "authorization_changed" }>;

interface StoredGrantRow {
  readonly id: string;
  readonly organization_id: string;
  readonly operator_user_id: string;
  readonly consent_id: string;
  readonly resource_type: string;
  readonly resource_ids: string;
  readonly reason: string;
  readonly expires_at_ms: number;
}

function requestedResourcesAreVisible({ actor, input, nowEpochMs }: SupportGrantCreate): SqlFragment {
  const owner = { organizationId: sql`${actor.organizationId}`, grantorUserId: sql`${actor.userId}` };
  return sql`NOT EXISTS (SELECT 1 FROM json_each(${JSON.stringify(input.resource_ids)}) AS requested
    WHERE NOT ${supportResourceIsVisible(input.resource_type, staticSql("requested.value"), owner, nowEpochMs)})`;
}

function grantorHasRoom({ actor, nowEpochMs }: SupportGrantCreate): SqlFragment {
  return sql`(SELECT COUNT(*) FROM support_access_grants AS support_grant
    WHERE support_grant.grantor_user_id = ${actor.userId} AND ${supportGrantIsOpen(nowEpochMs)}) < ${SUPPORT_GRANTS_ACTIVE_MAX_ITEMS}`;
}

function sameRequest(row: StoredGrantRow, input: SupportGrantInput): boolean {
  const storedIds = parseJsonArray(row.resource_ids);
  const requestedIds = [...input.resource_ids].sort();
  return row.organization_id === input.organization_id && row.resource_type === input.resource_type &&
    row.operator_user_id === input.operator_id && row.reason === input.reason &&
    row.expires_at_ms === Date.parse(input.expires_at) &&
    storedIds !== null && JSON.stringify([...storedIds].sort()) === JSON.stringify(requestedIds);
}

async function readEarlierRequest(database: D1Database, write: SupportGrantCreate): Promise<SupportGrantCreateResult | null> {
  const row = await prepareSql(database, sql`SELECT support_grant.id, support_grant.organization_id, support_grant.operator_user_id,
      support_grant.consent_id, support_grant.resource_type, ${SUPPORT_GRANT_RESOURCE_IDS} AS resource_ids,
      support_grant.reason, support_grant.expires_at_ms
    FROM support_access_grants AS support_grant
    WHERE support_grant.grantor_user_id = ${write.actor.userId} AND support_grant.idempotency_key = ${write.idempotencyKey}`).first<StoredGrantRow>();
  if (row === null) return null;
  if (!sameRequest(row, write.input)) return { kind: "idempotency_conflict" };
  return { kind: "created", grant: { grant_id: row.id, consent_id: row.consent_id, expires_at: new Date(row.expires_at_ms).toISOString() } };
}

async function explainRefusal(database: D1Database, write: SupportGrantCreate): Promise<SupportGrantCreateResult> {
  const row = await prepareSql(database, sql`SELECT ${activeOperator(sql`${write.input.operator_id}`)} AS operator_known,
    ${requestedResourcesAreVisible(write)} AS resources_visible, ${grantorHasRoom(write)} AS has_room`)
    .first<{ operator_known: number; resources_visible: number; has_room: number }>();
  if (row?.resources_visible === 0) return { kind: "resource_not_found" };
  if (row?.operator_known === 0) return { kind: "operator_not_found" };
  if (row?.has_room === 0) return { kind: "too_many_grants" };
  return { kind: "authorization_changed" };
}

export async function createSupportGrant(database: D1Database, write: SupportGrantCreate): Promise<SupportGrantCreateResult> {
  const { actor, input, idempotencyKey, nowEpochMs } = write;
  const earlier = await readEarlierRequest(database, write);
  if (earlier !== null) return earlier;
  const grantId = crypto.randomUUID();
  const consentId = crypto.randomUUID();
  const roles = input.resource_type === "ai_run" ? TENANT_ROLES : SUPPORT_VIEW_ROLES;
  const condition = sql`${actorHasRole(actor, nowEpochMs, roles, "active")}
    AND NOT EXISTS (SELECT 1 FROM support_access_grants WHERE grantor_user_id = ${actor.userId} AND idempotency_key = ${idempotencyKey})
    AND ${activeOperator(sql`${input.operator_id}`)} AND ${requestedResourcesAreVisible(write)} AND ${grantorHasRoom(write)}`;
  const committed = await commitWhen(database, condition, [
    prepareSql(database, sql`INSERT INTO consent_records (id, user_id, purpose, resource_scope, consent_version, recorded_at_ms, withdrawn_at_ms)
      VALUES (${consentId}, ${actor.userId}, 'support_view', ${grantId}, ${input.consent_version}, ${nowEpochMs}, NULL)`),
    prepareSql(database, sql`INSERT INTO support_access_grants (id, organization_id, grantor_user_id, grantor_member_id, operator_user_id,
        consent_id, resource_type, reason, idempotency_key, granted_at_ms, expires_at_ms)
      SELECT ${grantId}, organization_id, user_id, id, ${input.operator_id}, ${consentId}, ${input.resource_type}, ${input.reason},
        ${idempotencyKey}, ${nowEpochMs}, ${Date.parse(input.expires_at)}
      FROM member WHERE organization_id = ${actor.organizationId} AND user_id = ${actor.userId}`),
    prepareSql(database, sql`INSERT INTO support_access_grant_resources (grant_id, resource_id)
      SELECT ${grantId}, value FROM json_each(${JSON.stringify(input.resource_ids)})`),
    prepareSql(database, sql`INSERT INTO audit_logs (id, organization_id, actor_user_id, action, target_type, target_id, result, created_at_ms)
      VALUES (${crypto.randomUUID()}, ${actor.organizationId}, ${actor.userId}, 'support_access_grant.created', 'support_access_grant', ${grantId},
        ${JSON.stringify({ status: "success", resource_type: input.resource_type, resource_count: input.resource_ids.length })}, ${nowEpochMs})`),
  ]);
  if (committed !== null) return { kind: "created", grant: { grant_id: grantId, consent_id: consentId, expires_at: input.expires_at } };
  return await readEarlierRequest(database, write) ?? explainRefusal(database, write);
}

function grantIsManagedBy(actor: SessionActor): SqlFragment {
  return sql`(support_grant.grantor_user_id = ${actor.userId} OR (support_grant.resource_type <> 'ai_run'
    AND EXISTS (SELECT 1 FROM member AS manager
      WHERE manager.organization_id = support_grant.organization_id AND manager.user_id = ${actor.userId}
        AND ${activeMembershipOf("manager")} AND manager.role IN (${SUPPORT_VIEW_ROLES_SQL}))))`;
}

export async function revokeSupportGrant(
  database: D1Database,
  actor: SessionActor,
  grantId: string,
  nowEpochMs: number,
): Promise<boolean | null> {
  const results = await commitWhen<{ revoked: number }>(database, sql`${sessionIsLive(actor, nowEpochMs)}
    AND EXISTS (SELECT 1 FROM support_access_grants AS support_grant WHERE support_grant.id = ${grantId} AND ${grantIsManagedBy(actor)})`, [
    prepareSql(database, sql`INSERT INTO audit_logs (id, organization_id, actor_user_id, action, target_type, target_id, result, created_at_ms)
      SELECT ${crypto.randomUUID()}, support_grant.organization_id, ${actor.userId}, 'support_access_grant.revoked', 'support_access_grant',
        support_grant.id, json_object('status', 'success', 'resource_type', support_grant.resource_type), ${nowEpochMs}
      FROM support_access_grants AS support_grant WHERE support_grant.id = ${grantId} AND ${supportGrantIsOpen(nowEpochMs)}`),
    prepareSql(database, sql`UPDATE consent_records SET withdrawn_at_ms = max(${nowEpochMs}, recorded_at_ms)
      WHERE withdrawn_at_ms IS NULL AND id = (SELECT support_grant.consent_id FROM support_access_grants AS support_grant
        WHERE support_grant.id = ${grantId} AND support_grant.expires_at_ms > ${nowEpochMs})`),
    prepareSql(database, sql`SELECT consent.withdrawn_at_ms IS NOT NULL AS revoked FROM support_access_grants AS support_grant
      JOIN consent_records AS consent ON consent.id = support_grant.consent_id WHERE support_grant.id = ${grantId}`),
  ]);
  if (results === null) return null;
  const revoked = results.at(-1)?.results[0]?.revoked;
  if (revoked !== 0 && revoked !== 1) throw new Error("support grant revocation is unreadable");
  return revoked === 1;
}

export interface ListedGrantRow {
  readonly id: string;
  readonly organization_id: string;
  readonly resource_type: string;
  readonly resource_ids: string;
  readonly reason: string;
  readonly granted_at_ms: number;
  readonly expires_at_ms: number;
}

export function supportGrantFields(row: ListedGrantRow) {
  return {
    id: row.id,
    organization_id: row.organization_id,
    resource_type: row.resource_type,
    resource_ids: parseJsonArray(row.resource_ids),
    reason: row.reason,
    granted_at: new Date(row.granted_at_ms).toISOString(),
    expires_at: new Date(row.expires_at_ms).toISOString(),
  };
}

export async function listSupportGrants(database: D1Database, actor: OrganizationActor, nowEpochMs: number): Promise<readonly SupportGrant[]> {
  const { results } = await prepareSql(database, sql`SELECT support_grant.id, support_grant.organization_id, support_grant.resource_type,
      ${SUPPORT_GRANT_RESOURCE_IDS} AS resource_ids, support_grant.reason, support_grant.granted_at_ms, support_grant.expires_at_ms,
      support_grant.grantor_user_id = ${actor.userId} AS granted_by_viewer
    FROM support_access_grants AS support_grant
    WHERE support_grant.organization_id = ${actor.organizationId} AND ${supportGrantIsOpen(nowEpochMs)} AND ${grantIsManagedBy(actor)}
    ORDER BY support_grant.granted_at_ms DESC, support_grant.id LIMIT ${SUPPORT_GRANT_LIST_MAX_ITEMS}`)
    .all<ListedGrantRow & { readonly granted_by_viewer: number }>();
  const grants = results.map((row) => ({ ...supportGrantFields(row), granted_by_viewer: row.granted_by_viewer === 1 }));
  if (!grants.every(isSupportGrant)) throw new Error("stored support grant is invalid");
  return grants;
}
