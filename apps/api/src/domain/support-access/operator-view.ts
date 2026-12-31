import {
  isConversationRetentionDays,
  isOpsSupportGrant,
  isOpsSupportResource,
  isPendingRetention,
  isSupportResourceType,
  savedTextDraft,
  SUPPORT_GRANT_LIST_MAX_ITEMS,
  type OpsSupportGrant,
  type OpsSupportGrantList,
  type OpsSupportResource,
  type OpsSupportRunResult,
  type SupportResourceType,
} from "@minori/contracts";

import { AI_KEY_STATES_JSON_COLUMN, readAiKeyStatuses } from "../ai-keys/states.js";
import { decodeStoredInput, ownLiveInputJson } from "../ai/stored-input.js";
import { FileStorageError, readFileAuthorizedElsewhere, type RetrievedFile } from "../files/index.js";
import { OPERATOR_AUDIT_ACTIONS, operatorAuditStatement } from "../ops/operator-audit.js";
import { prepareSql, sql, staticSql, type SqlFragment } from "../retention/sql.js";
import { effectiveRetentionDays, liveConversationRow } from "../retention/visibility.js";
import { commitWhen } from "../tenancy/guarded-commit.js";
import { sessionIsLive, type SessionActor } from "../tenancy/organization-actor.js";
import { currentJstMonthlyPeriod } from "../usage/index.js";
import { monthlyCostJson, parseMonthlyCost } from "../usage/cost-lines.js";
import { activeMembershipOf, activeOperator, grantedResourceIsVisible, SUPPORT_GRANT_RESOURCE_IDS, supportGrantIsInEffect } from "./conditions.js";
import { supportGrantFields, type ListedGrantRow } from "./grants.js";

export interface SupportResourceRequest {
  readonly operator: SessionActor;
  readonly grantId: string;
  readonly resourceId: string;
  readonly nowEpochMs: number;
}

interface OpsGrantRow extends ListedGrantRow {
  readonly organization_name: string;
  readonly grantor_email: string;
}

export async function listOperatorSupportGrants(
  database: D1Database,
  operator: SessionActor,
  nowEpochMs: number,
): Promise<OpsSupportGrantList | null> {
  const results = await commitWhen<OpsGrantRow>(
    database,
    sql`${sessionIsLive(operator, nowEpochMs)} AND ${activeOperator(sql`${operator.userId}`)}`,
    [
      operatorAuditStatement(database, {
        operatorUserId: operator.userId, action: OPERATOR_AUDIT_ACTIONS.supportGrantsList, target: null, nowEpochMs,
      }),
      prepareSql(database, sql`SELECT support_grant.id, support_grant.organization_id, support_grant.resource_type,
          ${SUPPORT_GRANT_RESOURCE_IDS} AS resource_ids, support_grant.reason, support_grant.granted_at_ms, support_grant.expires_at_ms,
          organization.name AS organization_name, grantor.email AS grantor_email
        FROM support_access_grants AS support_grant
        JOIN organization ON organization.id = support_grant.organization_id
        JOIN user AS grantor ON grantor.id = support_grant.grantor_user_id
        WHERE support_grant.operator_user_id = ${operator.userId} AND ${supportGrantIsInEffect(nowEpochMs)}
        ORDER BY support_grant.expires_at_ms, support_grant.id LIMIT ${SUPPORT_GRANT_LIST_MAX_ITEMS + 1}`),
    ],
  );
  if (results === null) return null;
  const rows = results.at(-1)?.results ?? [];
  const candidates: readonly unknown[] = rows.slice(0, SUPPORT_GRANT_LIST_MAX_ITEMS).map((row) => ({
    ...supportGrantFields(row), organization_name: row.organization_name, grantor_email: row.grantor_email,
  }));
  const grants: readonly OpsSupportGrant[] = candidates.filter(isOpsSupportGrant);
  return {
    operator_id: operator.userId, grants, truncated: rows.length > SUPPORT_GRANT_LIST_MAX_ITEMS, skipped_rows: candidates.length - grants.length,
  };
}

interface AddressedGrant {
  readonly organizationId: string;
  readonly resourceType: SupportResourceType;
}

async function readAddressedGrant(database: D1Database, { operator, grantId }: SupportResourceRequest): Promise<AddressedGrant | null> {
  const row = await prepareSql(database, sql`SELECT organization_id, resource_type FROM support_access_grants
    WHERE id = ${grantId} AND operator_user_id = ${operator.userId}`).first<{ organization_id: string; resource_type: string }>();
  return row !== null && isSupportResourceType(row.resource_type)
    ? { organizationId: row.organization_id, resourceType: row.resource_type }
    : null;
}

function resourceMayBeOpened(request: SupportResourceRequest, resourceType: SupportResourceType): SqlFragment {
  return sql`${sessionIsLive(request.operator, request.nowEpochMs)}
    AND EXISTS (SELECT 1 FROM support_access_grants AS support_grant
      JOIN support_access_grant_resources AS granted ON granted.grant_id = support_grant.id AND granted.resource_id = ${request.resourceId}
      WHERE support_grant.id = ${request.grantId} AND support_grant.operator_user_id = ${request.operator.userId}
        AND ${supportGrantIsInEffect(request.nowEpochMs)} AND ${grantedResourceIsVisible(resourceType, request.nowEpochMs)})`;
}

async function openAudited<Row>(
  database: D1Database,
  request: SupportResourceRequest,
  resourceType: SupportResourceType,
  content: SqlFragment,
): Promise<Row | null> {
  const results = await commitWhen<Row>(database, resourceMayBeOpened(request, resourceType), [
    operatorAuditStatement(database, {
      operatorUserId: request.operator.userId,
      action: OPERATOR_AUDIT_ACTIONS.supportResourceView,
      target: { type: resourceType, id: request.resourceId, supportGrantId: request.grantId },
      nowEpochMs: request.nowEpochMs,
    }),
    prepareSql(database, content),
  ]);
  if (results === null) return null;
  const row = results.at(-1)?.results[0];
  if (row === undefined) throw new Error("support resource is unreadable");
  return row;
}

type OpenedContent = OpsSupportResource extends infer Resource
  ? Resource extends OpsSupportResource ? Omit<Resource, "grant_id" | "resource_id"> : never
  : never;

const RESULT_IMAGE_FILE_ID = staticSql(`(SELECT artifact.file_id FROM artifacts AS artifact WHERE artifact.run_id = run.id AND artifact.id = run.result_reference
  AND artifact.organization_id = run.organization_id AND artifact.user_id = run.user_id AND artifact.kind = 'image')`);

function openedRunResult(row: OpenedRunRow): OpsSupportRunResult {
  if (row.content !== null) return { kind: "text", content: savedTextDraft(row.feature_id, row.content) ?? row.content };
  if (row.image_file_id === null) throw new Error("support run has no readable result");
  return { kind: "image" };
}

interface OpenedRunRow {
  readonly feature_id: string;
  readonly created_at: string;
  readonly input_json: string | null;
  readonly content: string | null;
  readonly image_file_id: string | null;
}

async function openRun(database: D1Database, request: SupportResourceRequest): Promise<OpenedContent | null> {
  const at = new Date(request.nowEpochMs).toISOString();
  const row = await openAudited<OpenedRunRow>(database, request, "ai_run", sql`SELECT run.feature_id, run.created_at,
      (${staticSql(ownLiveInputJson("support_clock.at"))}) AS input_json,
      (SELECT result.content FROM ai_run_results AS result WHERE result.run_id = run.id AND result.result_reference = run.result_reference
        AND ${staticSql(liveConversationRow("result", "support_clock.at"))}) AS content, ${RESULT_IMAGE_FILE_ID} AS image_file_id
    FROM ai_runs AS run JOIN (SELECT ${at} AS at) AS support_clock WHERE run.id = ${request.resourceId}`);
  return row === null ? null : {
    resource_type: "ai_run",
    feature_id: row.feature_id,
    created_at: row.created_at,
    input: decodeStoredInput(row.input_json),
    result: openedRunResult(row),
  };
}

async function openShare(database: D1Database, request: SupportResourceRequest): Promise<OpenedContent | null> {
  const row = await openAudited<{ feature_id: string; created_at: string; text: string }>(database, request, "shared_artifact",
    sql`SELECT feature_id, created_at, text FROM shared_artifacts WHERE id = ${request.resourceId}`);
  return row === null ? null : { resource_type: "shared_artifact", feature_id: row.feature_id, created_at: row.created_at, content: row.text };
}

interface OpenedSettingsRow {
  readonly name: string;
  readonly retention_days: number;
  readonly pending_days: number | null;
  readonly pending_effective_at: string | null;
  readonly cost: string;
  readonly ai_keys: string;
  readonly owner_count: number;
  readonly admin_count: number;
  readonly member_count: number;
}

function activeMembersWithRole(role: string): SqlFragment {
  return sql`(SELECT COUNT(*) FROM member WHERE member.organization_id = organization.id AND member.role = ${role} AND ${activeMembershipOf("member")})`;
}

async function openSettings(database: D1Database, request: SupportResourceRequest, organizationId: string): Promise<OpenedContent | null> {
  const at = new Date(request.nowEpochMs).toISOString();
  const row = await openAudited<OpenedSettingsRow>(database, request, "organization_settings", sql`SELECT organization.name,
      ${effectiveRetentionDays(organizationId, at)} AS retention_days,
      policy.pending_days, policy.pending_effective_at,
      ${monthlyCostJson(staticSql("organization.id"), currentJstMonthlyPeriod(request.nowEpochMs).key)} AS cost,
      ${staticSql(AI_KEY_STATES_JSON_COLUMN)} AS ai_keys,
      ${activeMembersWithRole("owner")} AS owner_count, ${activeMembersWithRole("admin")} AS admin_count,
      ${activeMembersWithRole("member")} AS member_count
    FROM organization LEFT JOIN organization_retention_policies AS policy
      ON policy.organization_id = organization.id AND policy.pending_effective_at > ${at}
    WHERE organization.id = ${organizationId}`);
  if (row === null) return null;
  const cost = parseMonthlyCost(row.cost);
  const aiKeys = readAiKeyStatuses(row.ai_keys);
  const pending = row.pending_days === null ? null : { days: row.pending_days, effective_at: row.pending_effective_at };
  if (cost === null || aiKeys === null || !isConversationRetentionDays(row.retention_days) || !isPendingRetention(pending)) {
    throw new Error("support settings are unreadable");
  }
  return {
    resource_type: "organization_settings",
    organization_name: row.name,
    retention_days: row.retention_days,
    pending_retention: pending,
    warning_jpy: cost.lines.warning_jpy,
    stop_jpy: cost.lines.stop_jpy,
    ai_keys: aiKeys,
    active_members: { owner: row.owner_count, admin: row.admin_count, member: row.member_count },
  };
}

export async function openSupportResource(database: D1Database, request: SupportResourceRequest): Promise<OpsSupportResource | null> {
  const grant = await readAddressedGrant(database, request);
  if (grant === null) return null;
  const opened = await {
    ai_run: () => openRun(database, request),
    shared_artifact: () => openShare(database, request),
    organization_settings: () => openSettings(database, request, grant.organizationId),
  }[grant.resourceType]();
  if (opened === null) return null;
  const resource = { grant_id: request.grantId, resource_id: request.resourceId, ...opened };
  if (!isOpsSupportResource(resource)) throw new Error("support resource is invalid");
  return resource;
}

const IMAGE_GONE: ReadonlySet<FileStorageError["code"]> = new Set(["file_not_found", "retention_expired", "file_not_ready"]);

export async function openSupportRunImage(
  storage: { readonly database: D1Database; readonly bucket: R2Bucket },
  request: SupportResourceRequest,
): Promise<RetrievedFile | null> {
  const grant = await readAddressedGrant(storage.database, request);
  if (grant?.resourceType !== "ai_run") return null;
  const row = await openAudited<{ file_id: string | null }>(storage.database, request, "ai_run",
    sql`SELECT ${RESULT_IMAGE_FILE_ID} AS file_id FROM ai_runs AS run WHERE run.id = ${request.resourceId}`);
  if (row === null || row.file_id === null) return null;
  try {
    return await readFileAuthorizedElsewhere(storage, row.file_id, request.nowEpochMs);
  } catch (error) {
    if (error instanceof FileStorageError && IMAGE_GONE.has(error.code)) return null;
    throw error;
  }
}
