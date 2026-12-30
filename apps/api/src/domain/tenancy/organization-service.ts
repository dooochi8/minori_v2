import type { Core6FeatureId, OrganizationAiKeyAttention, OrganizationCostAttention } from "@minori/contracts";

import { readAiKeyAttention, type FeatureKeyProviders } from "../ai-keys/attention.js";
import { AI_KEY_STATES_JSON_COLUMN } from "../ai-keys/states.js";
import { parseSuspendedFeatureIdsJson, SUSPENDED_FEATURE_IDS_JSON_COLUMN } from "../feature-suspensions/store.js";
import { staticSql } from "../retention/sql.js";
import { SESSION_ABSOLUTE_MS, SESSION_IDLE_MS } from "../session-deadlines.js";
import { costAttention, monthlyCostJson, parseMonthlyCost, type CostStoppedReservations } from "../usage/cost-lines.js";
import { currentJstMonthlyPeriod } from "../usage/index.js";
import { type TenantRole, TENANT_ROLES } from "./policy.js";
import { systemClock } from "../../platform/clock.js";

export const ORGANIZATION_LIST_MAX_ITEMS = 128;
export const ORGANIZATION_IDENTIFIER_MAX_LENGTH = 128;
export const ORGANIZATION_NAME_MAX_LENGTH = 256;
export const ORGANIZATION_SLUG_MAX_LENGTH = 128;
const ORGANIZATION_ROLE_MAX_LENGTH = 16;
const LIFECYCLE_STATUS_MAX_LENGTH = 16;
const tenantRoles = new Set<string>(TENANT_ROLES);

export interface VerifiedTenantSession {
  readonly sessionId: string;
  readonly userId: string;
}

export interface OrganizationSummary {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly role: TenantRole;
  readonly suspendedFeatureIds: readonly Core6FeatureId[];
  readonly aiKeys: OrganizationAiKeyAttention;
  readonly aiCost: OrganizationCostAttention;
}

export interface AcceptedFeatures {
  readonly keyProviders: FeatureKeyProviders;
  readonly costStoppedReservations: CostStoppedReservations;
}

export type ListOrganizationsResult =
  | Readonly<{
      ok: true;
      userId: string;
      organizations: readonly OrganizationSummary[];
    }>
  | Readonly<{ ok: false; reason: "session_invalid" | "state_invalid" }>;

interface SessionRow {
  readonly session_id: string;
  readonly session_user_id: string;
  readonly session_expires_at: number;
  readonly session_created_at: number;
  readonly session_updated_at: number;
  readonly email_verified: number;
  readonly user_status: string | null;
  readonly user_status_length: number | null;
}

interface OrganizationMembershipRow {
  readonly member_id: string;
  readonly member_id_length: number;
  readonly member_organization_id: string;
  readonly member_organization_id_length: number;
  readonly member_user_id: string;
  readonly member_user_id_length: number;
  readonly member_role: string;
  readonly member_role_length: number;
  readonly organization_id: string;
  readonly organization_id_length: number;
  readonly organization_name: string;
  readonly organization_name_length: number;
  readonly organization_slug: string;
  readonly organization_slug_length: number;
  readonly organization_status: string | null;
  readonly organization_status_length: number | null;
  readonly organization_state_version: number | null;
  readonly membership_state_member_id: string | null;
  readonly membership_state_member_id_length: number | null;
  readonly membership_state_organization_id: string | null;
  readonly membership_state_organization_id_length: number | null;
  readonly membership_state_user_id: string | null;
  readonly membership_state_user_id_length: number | null;
  readonly membership_status: string | null;
  readonly membership_status_length: number | null;
  readonly membership_state_version: number | null;
  readonly member_count: number;
  readonly membership_state_count: number;
  readonly suspended_feature_ids: string;
  readonly ai_key_states: string;
  readonly monthly_cost: string;
}


function validIdentifier(value: unknown, maxLength = ORGANIZATION_IDENTIFIER_MAX_LENGTH): value is string {
  return typeof value === "string" &&
    value.length > 0 &&
    value.length <= maxLength &&
    value.trim() === value;
}

function characterCount(value: string): number {
  return [...value].length;
}

function validTimestamp(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function validVersion(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 1;
}

function validFieldLength(value: unknown, maxLength: number): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 1 && (value as number) <= maxLength;
}

async function readVerifiedSession(
  database: D1Database,
  session: VerifiedTenantSession,
  nowEpochMs: number,
): Promise<SessionRow | null> {
  if (!validIdentifier(session.sessionId) || !validIdentifier(session.userId)) return null;

  const row = await database
    .prepare(
      `SELECT session.id AS session_id,
              session.user_id AS session_user_id,
              session.expires_at AS session_expires_at,
              session.created_at AS session_created_at,
              session.updated_at AS session_updated_at,
              user.email_verified AS email_verified,
              substr(user_account_states.status, 1, ${LIFECYCLE_STATUS_MAX_LENGTH + 1}) AS user_status,
              length(user_account_states.status) AS user_status_length
       FROM session
       JOIN user ON user.id = session.user_id
       LEFT JOIN user_account_states
         ON user_account_states.user_id = user.id
       WHERE session.id = ? AND session.user_id = ?`,
    )
    .bind(session.sessionId, session.userId)
    .first<SessionRow>();

  if (row === null) return null;
  if (
    row.session_id !== session.sessionId ||
    row.session_user_id !== session.userId ||
    row.email_verified !== 1 ||
    row.user_status !== "active" ||
    row.user_status_length !== "active".length ||
    !validTimestamp(row.session_expires_at) ||
    !validTimestamp(row.session_created_at) ||
    !validTimestamp(row.session_updated_at) ||
    row.session_expires_at <= nowEpochMs ||
    row.session_created_at <= nowEpochMs - SESSION_ABSOLUTE_MS ||
    row.session_updated_at <= nowEpochMs - SESSION_IDLE_MS
  ) {
    return null;
  }
  return row;
}

function readOrganizationSummary(
  row: OrganizationMembershipRow,
  userId: string,
  accepted: AcceptedFeatures,
): OrganizationSummary | "skip" | null {
  if (
    !validIdentifier(row.member_id) ||
    !validFieldLength(row.member_id_length, ORGANIZATION_IDENTIFIER_MAX_LENGTH) ||
    row.member_id.length !== row.member_id_length ||
    !validIdentifier(row.member_organization_id) ||
    !validFieldLength(row.member_organization_id_length, ORGANIZATION_IDENTIFIER_MAX_LENGTH) ||
    row.member_organization_id.length !== row.member_organization_id_length ||
    row.member_user_id !== userId ||
    !validFieldLength(row.member_user_id_length, ORGANIZATION_IDENTIFIER_MAX_LENGTH) ||
    row.member_user_id.length !== row.member_user_id_length ||
    !validIdentifier(row.organization_id) ||
    !validFieldLength(row.organization_id_length, ORGANIZATION_IDENTIFIER_MAX_LENGTH) ||
    row.organization_id.length !== row.organization_id_length ||
    row.organization_id !== row.member_organization_id ||
    !validIdentifier(row.organization_name, ORGANIZATION_NAME_MAX_LENGTH) ||
    !validFieldLength(row.organization_name_length, ORGANIZATION_NAME_MAX_LENGTH) ||
    characterCount(row.organization_name) !== row.organization_name_length ||
    !validIdentifier(row.organization_slug, ORGANIZATION_SLUG_MAX_LENGTH) ||
    !validFieldLength(row.organization_slug_length, ORGANIZATION_SLUG_MAX_LENGTH) ||
    row.organization_slug.length !== row.organization_slug_length ||
    !validFieldLength(row.member_role_length, ORGANIZATION_ROLE_MAX_LENGTH) ||
    row.member_role.length !== row.member_role_length ||
    row.member_count !== 1 ||
    row.membership_state_count !== 1 ||
    !validIdentifier(row.membership_state_member_id) ||
    !validFieldLength(row.membership_state_member_id_length, ORGANIZATION_IDENTIFIER_MAX_LENGTH) ||
    row.membership_state_member_id.length !== row.membership_state_member_id_length ||
    !validIdentifier(row.membership_state_organization_id) ||
    !validFieldLength(row.membership_state_organization_id_length, ORGANIZATION_IDENTIFIER_MAX_LENGTH) ||
    row.membership_state_organization_id.length !== row.membership_state_organization_id_length ||
    !validIdentifier(row.membership_state_user_id) ||
    !validFieldLength(row.membership_state_user_id_length, ORGANIZATION_IDENTIFIER_MAX_LENGTH) ||
    row.membership_state_user_id.length !== row.membership_state_user_id_length ||
    row.membership_state_member_id !== row.member_id ||
    row.membership_state_organization_id !== row.member_organization_id ||
    row.membership_state_user_id !== row.member_user_id ||
    !validVersion(row.organization_state_version) ||
    !validVersion(row.membership_state_version) ||
    !tenantRoles.has(row.member_role)
  ) {
    return null;
  }

  if (
    !validFieldLength(row.organization_status_length, LIFECYCLE_STATUS_MAX_LENGTH) ||
    row.organization_status !== null && row.organization_status.length !== row.organization_status_length ||
    !validFieldLength(row.membership_status_length, LIFECYCLE_STATUS_MAX_LENGTH) ||
    row.membership_status !== null && row.membership_status.length !== row.membership_status_length
  ) {
    return null;
  }

  if (row.organization_status !== "active") {
    if (row.organization_status === "suspended" || row.organization_status === "deleted") {
      return "skip";
    }
    return null;
  }
  if (row.membership_status !== "active") {
    if (row.membership_status === "suspended") return "skip";
    return null;
  }

  const suspendedFeatureIds = parseSuspendedFeatureIdsJson(row.suspended_feature_ids);
  const aiKeys = readAiKeyAttention(row.ai_key_states, accepted.keyProviders, row.member_role === "owner");
  const monthlyCost = parseMonthlyCost(row.monthly_cost);
  if (suspendedFeatureIds === null || aiKeys === null || monthlyCost === null) return null;
  const aiCost = costAttention(monthlyCost, accepted.costStoppedReservations);

  return {
    id: row.organization_id,
    name: row.organization_name,
    slug: row.organization_slug,
    role: row.member_role as TenantRole,
    suspendedFeatureIds,
    aiKeys,
    aiCost: row.member_role === "member" ? { ...aiCost, reached: null } : aiCost,
  };
}

/**
 * Read the caller's current organization memberships.
 *
 * The caller-provided session is only a lookup hint. Every lifecycle row is
 * read again from D1 before any organization is returned. A missing or
 * ambiguous lifecycle row therefore never becomes an empty successful list.
 */
export async function listUserOrganizations(
  database: D1Database,
  session: VerifiedTenantSession,
  accepted: AcceptedFeatures,
  nowEpochMs = systemClock.epochMs(),
): Promise<ListOrganizationsResult> {
  if (!validTimestamp(nowEpochMs)) return { ok: false, reason: "state_invalid" };
  const verifiedSession = await readVerifiedSession(database, session, nowEpochMs);
  if (verifiedSession === null) return { ok: false, reason: "session_invalid" };

  const monthlyCost = monthlyCostJson(staticSql("organization.id"), currentJstMonthlyPeriod(nowEpochMs).key);
  const result = await database
    .prepare(
      `SELECT substr(member.id, 1, ${ORGANIZATION_IDENTIFIER_MAX_LENGTH + 1}) AS member_id,
              length(member.id) AS member_id_length,
              substr(member.organization_id, 1, ${ORGANIZATION_IDENTIFIER_MAX_LENGTH + 1}) AS member_organization_id,
              length(member.organization_id) AS member_organization_id_length,
              substr(member.user_id, 1, ${ORGANIZATION_IDENTIFIER_MAX_LENGTH + 1}) AS member_user_id,
              length(member.user_id) AS member_user_id_length,
              substr(member.role, 1, ${ORGANIZATION_ROLE_MAX_LENGTH + 1}) AS member_role,
              length(member.role) AS member_role_length,
              substr(organization.id, 1, ${ORGANIZATION_IDENTIFIER_MAX_LENGTH + 1}) AS organization_id,
              length(organization.id) AS organization_id_length,
              substr(organization.name, 1, ${ORGANIZATION_NAME_MAX_LENGTH + 1}) AS organization_name,
              length(organization.name) AS organization_name_length,
              substr(organization.slug, 1, ${ORGANIZATION_SLUG_MAX_LENGTH + 1}) AS organization_slug,
              length(organization.slug) AS organization_slug_length,
              substr(organization_states.status, 1, ${LIFECYCLE_STATUS_MAX_LENGTH + 1}) AS organization_status,
              length(organization_states.status) AS organization_status_length,
              organization_states.version AS organization_state_version,
              substr(membership_states.member_id, 1, ${ORGANIZATION_IDENTIFIER_MAX_LENGTH + 1}) AS membership_state_member_id,
              length(membership_states.member_id) AS membership_state_member_id_length,
              substr(membership_states.organization_id, 1, ${ORGANIZATION_IDENTIFIER_MAX_LENGTH + 1}) AS membership_state_organization_id,
              length(membership_states.organization_id) AS membership_state_organization_id_length,
              substr(membership_states.user_id, 1, ${ORGANIZATION_IDENTIFIER_MAX_LENGTH + 1}) AS membership_state_user_id,
              length(membership_states.user_id) AS membership_state_user_id_length,
              substr(membership_states.status, 1, ${LIFECYCLE_STATUS_MAX_LENGTH + 1}) AS membership_status,
              length(membership_states.status) AS membership_status_length,
              membership_states.version AS membership_state_version,
              (SELECT COUNT(*) FROM (
                 SELECT 1
                   FROM member AS duplicate_member
                  WHERE duplicate_member.organization_id = member.organization_id
                    AND duplicate_member.user_id = member.user_id
                  LIMIT 2
              )) AS member_count,
              (SELECT COUNT(*) FROM (
                 SELECT 1
                   FROM membership_states AS duplicate_state
                  WHERE duplicate_state.member_id = member.id
                  LIMIT 2
              )) AS membership_state_count,
              ${SUSPENDED_FEATURE_IDS_JSON_COLUMN} AS suspended_feature_ids,
              ${AI_KEY_STATES_JSON_COLUMN} AS ai_key_states,
              ${monthlyCost.text} AS monthly_cost
       FROM member
       JOIN organization ON organization.id = member.organization_id
       LEFT JOIN organization_states
         ON organization_states.organization_id = organization.id
       LEFT JOIN membership_states
         ON membership_states.member_id = member.id
       WHERE member.user_id = ?
       ORDER BY member.created_at ASC, member.id ASC
       LIMIT ${ORGANIZATION_LIST_MAX_ITEMS + 1}`,
    )
    .bind(...monthlyCost.bindings, verifiedSession.session_user_id)
    .all<OrganizationMembershipRow>();

  if (result.results.length > ORGANIZATION_LIST_MAX_ITEMS) {
    return { ok: false, reason: "state_invalid" };
  }

  const organizations: OrganizationSummary[] = [];
  for (const row of result.results) {
    const summary = readOrganizationSummary(row, verifiedSession.session_user_id, accepted);
    if (summary === null) return { ok: false, reason: "state_invalid" };
    if (summary !== "skip") organizations.push(summary);
  }

  return { ok: true, userId: verifiedSession.session_user_id, organizations };
}
