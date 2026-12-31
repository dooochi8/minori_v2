import {
  isOpsAuditLog,
  isOpsClientErrorGroup,
  isOpsErrorGroup,
  isOpsMembership,
  isOpsOrganization,
  isOpsOverview,
  isOpsUser,
  OPS_AUDIT_LOGS_MAX_ITEMS,
  OPS_CLIENT_ERROR_GROUPS_MAX_ITEMS,
  OPS_EMAIL_MAX_LENGTH,
  OPS_ERROR_GROUPS_MAX_ITEMS,
  OPS_MEMBERSHIPS_MAX_ITEMS,
  OPS_NAME_MAX_LENGTH,
  OPS_ORGANIZATIONS_MAX_ITEMS,
  OPS_RESPONSE_MAX_BYTES,
  OPS_USERS_MAX_ITEMS,
  USAGE_PROVIDER_COST_UNIT,
  type OpsAuditLog,
  type OpsClientErrorGroup,
  type OpsErrorGroup,
  type OpsOrganization,
  type OpsOverview,
  type OpsUser,
} from "@minori/contracts";

import { AI_KEY_STATES_JSON_COLUMN, readAiKeyStatuses } from "../ai-keys/states.js";
import { SESSION_ABSOLUTE_MS, SESSION_IDLE_MS } from "../session-deadlines.js";
import { currentJstMonthlyPeriod, type JstMonthlyPeriod } from "../usage/index.js";
import { FEATURE_SUSPENSIONS_JSON_COLUMN, parseFeatureSuspensionsJson } from "../feature-suspensions/store.js";
import { parseQuotaGrantsJson, QUOTA_GRANTS_JSON_COLUMN } from "../quota-grants/store.js";
import { OPERATOR_AUDIT_ACTIONS, recordOperatorAudit } from "./operator-audit.js";

const IDENTIFIER_MAX_LENGTH = 128;
const STATUS_MAX_LENGTH = 16;
const USER_ROWS_READ_LIMIT = (OPS_USERS_MAX_ITEMS + 1) + (OPS_MEMBERSHIPS_MAX_ITEMS + 1);

export interface OperatorSession {
  readonly sessionId: string;
  readonly userId: string;
}

interface OperatorAuthRow {
  readonly session_expires_at: number;
  readonly session_created_at: number;
  readonly session_updated_at: number;
  readonly email_verified: number;
  readonly user_status: string | null;
  readonly user_state_count: number;
  readonly operator_user_id: string | null;
}

interface OrganizationRow {
  readonly id: string;
  readonly name: string;
  readonly status: string | null;
  readonly active_member_count: number;
  readonly estimated_cost_jpy_micros: number | null;
  readonly unsettled_reservation_jpy_micros: number | null;
  readonly ai_keys: string;
  readonly feature_suspensions: string;
  readonly quota_grants: string;
}

export interface UserMembershipRow {
  readonly user_id: string;
  readonly email: string;
  readonly email_verified: number;
  readonly account_status: string | null;
  readonly organization_id: string | null;
  readonly role: string | null;
  readonly membership_status: string | null;
}

interface ErrorGroupRow {
  readonly feature_id: string;
  readonly outcome_kind: string;
  readonly outcome_code: string | null;
  readonly count: number;
}

interface ClientErrorGroupRow {
  readonly source: string;
  readonly kind: string;
  readonly screen: string;
  readonly count: number;
}

interface AuditRow {
  readonly id: string;
  readonly scope: string;
  readonly organization_id: string | null;
  readonly actor_user_id: string | null;
  readonly action: string;
  readonly target_type: string | null;
  readonly target_id: string | null;
  readonly feature_id: string | null;
  readonly reason: string | null;
  readonly quota_grant_id: string | null;
  readonly quota_user_credits: number | null;
  readonly quota_expires_at_ms: number | null;
  readonly support_grant_id: string | null;
  readonly result: string | null;
  readonly created_at_ms: number;
}

interface Section<T> {
  readonly items: readonly T[];
  readonly truncated: boolean;
  readonly skipped: number;
}

function validIdentifier(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= IDENTIFIER_MAX_LENGTH;
}

function validTimestamp(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function keepValid<T>(candidates: readonly unknown[], isValid: (value: unknown) => value is T): { items: T[]; skipped: number } {
  const items = candidates.filter(isValid);
  return { items, skipped: candidates.length - items.length };
}

export async function isCurrentOperator(database: D1Database, session: OperatorSession, nowEpochMs: number): Promise<boolean> {
  if (!validIdentifier(session.sessionId) || !validIdentifier(session.userId) || !validTimestamp(nowEpochMs)) return false;
  const row = await database.prepare(
    `SELECT session.expires_at AS session_expires_at,
            session.created_at AS session_created_at,
            session.updated_at AS session_updated_at,
            user.email_verified AS email_verified,
            substr(user_account_states.status, 1, ${STATUS_MAX_LENGTH + 1}) AS user_status,
            (SELECT COUNT(*) FROM (
               SELECT 1 FROM user_account_states AS state_count_row
                WHERE state_count_row.user_id = session.user_id
                LIMIT 2
            )) AS user_state_count,
            platform_operators.user_id AS operator_user_id
       FROM session
       JOIN user ON user.id = session.user_id
       LEFT JOIN user_account_states ON user_account_states.user_id = session.user_id
       LEFT JOIN platform_operators ON platform_operators.user_id = session.user_id
      WHERE session.id = ?1 AND session.user_id = ?2`,
  ).bind(session.sessionId, session.userId).first<OperatorAuthRow>();
  if (row === null) return false;
  return validTimestamp(row.session_expires_at) && validTimestamp(row.session_created_at) &&
    validTimestamp(row.session_updated_at) &&
    row.session_expires_at > nowEpochMs &&
    row.session_created_at > nowEpochMs - SESSION_ABSOLUTE_MS &&
    row.session_updated_at > nowEpochMs - SESSION_IDLE_MS &&
    row.email_verified === 1 &&
    row.user_state_count === 1 && row.user_status === "active" &&
    row.operator_user_id === session.userId;
}

async function readOrganizations(database: D1Database, periodKey: string, nowEpochMs: number): Promise<Section<OpsOrganization>> {
  const result = await database.prepare(
    `SELECT substr(organization.id, 1, ${IDENTIFIER_MAX_LENGTH + 1}) AS id,
            substr(organization.name, 1, ${OPS_NAME_MAX_LENGTH}) AS name,
            substr(organization_states.status, 1, ${STATUS_MAX_LENGTH + 1}) AS status,
            (SELECT COUNT(*) FROM membership_states
              WHERE membership_states.organization_id = organization.id
                AND membership_states.status = 'active') AS active_member_count,
            (SELECT SUM(quota_balances.consumed_amount) FROM quota_balances
              WHERE quota_balances.organization_id = organization.id
                AND quota_balances.period_key = ?1 AND quota_balances.unit = ?2) AS estimated_cost_jpy_micros,
            (SELECT SUM(quota_balances.held_amount) FROM quota_balances
              WHERE quota_balances.organization_id = organization.id
                AND quota_balances.period_key = ?1 AND quota_balances.unit = ?2) AS unsettled_reservation_jpy_micros,
            ${AI_KEY_STATES_JSON_COLUMN} AS ai_keys,
            ${FEATURE_SUSPENSIONS_JSON_COLUMN} AS feature_suspensions,
            ${QUOTA_GRANTS_JSON_COLUMN} AS quota_grants
       FROM organization
       LEFT JOIN organization_states ON organization_states.organization_id = organization.id
      ORDER BY organization.rowid DESC
      LIMIT ${OPS_ORGANIZATIONS_MAX_ITEMS + 1}`,
  ).bind(periodKey, USAGE_PROVIDER_COST_UNIT, nowEpochMs).all<OrganizationRow>();
  if (!result.success) throw new Error("organizations unavailable");
  const candidates = result.results.slice(0, OPS_ORGANIZATIONS_MAX_ITEMS).map((row) => ({
    id: row.id,
    name: row.name,
    status: row.status ?? "unrecorded",
    active_member_count: row.active_member_count,
    estimated_cost_jpy_micros: row.estimated_cost_jpy_micros,
    unsettled_reservation_jpy_micros: row.unsettled_reservation_jpy_micros,
    ai_keys: readAiKeyStatuses(row.ai_keys),
    feature_suspensions: parseFeatureSuspensionsJson(row.feature_suspensions),
    quota_grants: parseQuotaGrantsJson(row.quota_grants),
  }));
  return { ...keepValid(candidates, isOpsOrganization), truncated: result.results.length > OPS_ORGANIZATIONS_MAX_ITEMS };
}

function membershipCandidate(row: UserMembershipRow) {
  return { organization_id: row.organization_id, role: row.role, status: row.membership_status ?? "unrecorded" };
}

export function groupUserRows(rows: readonly UserMembershipRow[]): Section<OpsUser> {
  const grouped = new Map<string, UserMembershipRow[]>();
  for (const row of rows) grouped.set(row.user_id, [...(grouped.get(row.user_id) ?? []), row]);
  const entries = [...grouped.values()];
  let truncated = entries.length > OPS_USERS_MAX_ITEMS;
  const candidates: unknown[] = [];
  let membershipCount = 0;
  for (const userRows of entries.slice(0, OPS_USERS_MAX_ITEMS)) {
    const membershipRows = userRows.filter((row) => row.organization_id !== null);
    if (membershipCount + membershipRows.length > OPS_MEMBERSHIPS_MAX_ITEMS) {
      truncated = true;
      break;
    }
    membershipCount += membershipRows.length;
    const memberships = membershipRows.map(membershipCandidate);
    const [head] = userRows;
    if (head === undefined) continue;
    candidates.push({
      id: head.user_id,
      email: head.email,
      email_verified: head.email_verified === 1,
      account_status: head.account_status ?? "unrecorded",
      memberships: memberships.every(isOpsMembership) ? memberships : null,
    });
  }
  return { ...keepValid(candidates, isOpsUser), truncated };
}

async function readUsers(database: D1Database): Promise<Section<OpsUser>> {
  const result = await database.prepare(
    `SELECT substr(listed_user.id, 1, ${IDENTIFIER_MAX_LENGTH + 1}) AS user_id,
            substr(listed_user.email, 1, ${OPS_EMAIL_MAX_LENGTH + 1}) AS email,
            listed_user.email_verified AS email_verified,
            substr(user_account_states.status, 1, ${STATUS_MAX_LENGTH + 1}) AS account_status,
            substr(member.organization_id, 1, ${IDENTIFIER_MAX_LENGTH + 1}) AS organization_id,
            substr(member.role, 1, ${STATUS_MAX_LENGTH + 1}) AS role,
            substr(membership_states.status, 1, ${STATUS_MAX_LENGTH + 1}) AS membership_status
       FROM (SELECT rowid AS listed_order, id, email, email_verified FROM user
              ORDER BY rowid DESC LIMIT ${OPS_USERS_MAX_ITEMS + 1}) AS listed_user
       LEFT JOIN user_account_states ON user_account_states.user_id = listed_user.id
       LEFT JOIN member ON member.user_id = listed_user.id
       LEFT JOIN membership_states ON membership_states.member_id = member.id
      ORDER BY listed_user.listed_order DESC, member.organization_id
      LIMIT ${USER_ROWS_READ_LIMIT}`,
  ).all<UserMembershipRow>();
  if (!result.success) throw new Error("users unavailable");
  return groupUserRows(result.results);
}

async function readErrorGroups(database: D1Database, period: JstMonthlyPeriod): Promise<Section<OpsErrorGroup>> {
  const result = await database.prepare(
    `SELECT substr(feature_id, 1, ${IDENTIFIER_MAX_LENGTH + 1}) AS feature_id,
            outcome_kind,
            substr(outcome_code, 1, ${IDENTIFIER_MAX_LENGTH + 1}) AS outcome_code,
            COUNT(*) AS count
       FROM ai_runs
      WHERE created_at >= ?1 AND created_at < ?2 AND outcome_kind IN ('failed', 'refused', 'empty')
      GROUP BY feature_id, outcome_kind, outcome_code
      ORDER BY count DESC, feature_id, outcome_kind, outcome_code
      LIMIT ${OPS_ERROR_GROUPS_MAX_ITEMS + 1}`,
  ).bind(period.startsAtUtc, period.endsAtUtc).all<ErrorGroupRow>();
  if (!result.success) throw new Error("error groups unavailable");
  const candidates = result.results.slice(0, OPS_ERROR_GROUPS_MAX_ITEMS).map((row) => ({
    feature_id: row.feature_id,
    outcome_kind: row.outcome_kind,
    outcome_code: row.outcome_code,
    count: row.count,
  }));
  return { ...keepValid(candidates, isOpsErrorGroup), truncated: result.results.length > OPS_ERROR_GROUPS_MAX_ITEMS };
}

async function readClientErrorGroups(database: D1Database, period: JstMonthlyPeriod): Promise<Section<OpsClientErrorGroup>> {
  const result = await database.prepare(
    `SELECT source, kind, screen, SUM(count) AS count
       FROM client_error_counts
      WHERE day_start_ms >= ?1 AND day_start_ms < ?2
      GROUP BY source, kind, screen
      ORDER BY count DESC, source, kind, screen
      LIMIT ${OPS_CLIENT_ERROR_GROUPS_MAX_ITEMS + 1}`,
  ).bind(Date.parse(period.startsAtUtc), Date.parse(period.endsAtUtc)).all<ClientErrorGroupRow>();
  if (!result.success) throw new Error("client error groups unavailable");
  const candidates = result.results.slice(0, OPS_CLIENT_ERROR_GROUPS_MAX_ITEMS).map((row) => ({
    source: row.source,
    kind: row.kind,
    screen: row.screen,
    count: row.count,
  }));
  return { ...keepValid(candidates, isOpsClientErrorGroup), truncated: result.results.length > OPS_CLIENT_ERROR_GROUPS_MAX_ITEMS };
}

async function readAuditLogs(database: D1Database): Promise<Section<OpsAuditLog>> {
  const result = await database.prepare(
    `SELECT id, scope, organization_id, actor_user_id, action, target_type, target_id, feature_id, reason,
            quota_grant_id, quota_user_credits, quota_expires_at_ms, support_grant_id, result, created_at_ms
       FROM (
         SELECT * FROM (
           SELECT substr(id, 1, ${IDENTIFIER_MAX_LENGTH + 1}) AS id,
                  'organization' AS scope,
                  substr(organization_id, 1, ${IDENTIFIER_MAX_LENGTH + 1}) AS organization_id,
                  substr(actor_user_id, 1, ${IDENTIFIER_MAX_LENGTH + 1}) AS actor_user_id,
                  substr(action, 1, ${IDENTIFIER_MAX_LENGTH + 1}) AS action,
                  substr(target_type, 1, ${IDENTIFIER_MAX_LENGTH + 1}) AS target_type,
                  substr(target_id, 1, ${IDENTIFIER_MAX_LENGTH + 1}) AS target_id,
                  NULL AS feature_id,
                  NULL AS reason,
                  NULL AS quota_grant_id,
                  NULL AS quota_user_credits,
                  NULL AS quota_expires_at_ms,
                  NULL AS support_grant_id,
                  substr(CASE WHEN json_valid(result) THEN json_extract(result, '$.status') ELSE result END,
                         1, ${IDENTIFIER_MAX_LENGTH + 1}) AS result,
                  created_at_ms
             FROM audit_logs
            ORDER BY created_at_ms DESC
            LIMIT ${OPS_AUDIT_LOGS_MAX_ITEMS})
         UNION ALL
         SELECT * FROM (
           SELECT substr(id, 1, ${IDENTIFIER_MAX_LENGTH + 1}),
                  'operator',
                  NULL,
                  substr(operator_user_id, 1, ${IDENTIFIER_MAX_LENGTH + 1}),
                  substr(action, 1, ${IDENTIFIER_MAX_LENGTH + 1}),
                  substr(target_type, 1, ${IDENTIFIER_MAX_LENGTH + 1}),
                  substr(target_id, 1, ${IDENTIFIER_MAX_LENGTH + 1}),
                  substr(feature_id, 1, ${IDENTIFIER_MAX_LENGTH + 1}),
                  reason,
                  substr(quota_grant_id, 1, ${IDENTIFIER_MAX_LENGTH + 1}),
                  quota_user_credits,
                  quota_expires_at_ms,
                  substr(support_grant_id, 1, ${IDENTIFIER_MAX_LENGTH + 1}),
                  NULL,
                  created_at_ms
             FROM operator_audit_logs
            ORDER BY created_at_ms DESC
            LIMIT ${OPS_AUDIT_LOGS_MAX_ITEMS})
       )
      ORDER BY created_at_ms DESC, id DESC
      LIMIT ${OPS_AUDIT_LOGS_MAX_ITEMS}`,
  ).all<AuditRow>();
  if (!result.success) throw new Error("audit logs unavailable");
  const candidates = result.results.map((row) => ({
    id: row.id,
    scope: row.scope,
    organization_id: row.organization_id,
    actor_user_id: row.actor_user_id,
    action: row.action,
    target_type: row.target_type,
    target_id: row.target_id,
    feature_id: row.feature_id,
    reason: row.reason,
    quota_grant: row.quota_grant_id === null ? null : {
      id: row.quota_grant_id,
      user_credits: row.quota_user_credits,
      expires_at: validTimestamp(row.quota_expires_at_ms) ? new Date(row.quota_expires_at_ms).toISOString() : null,
    },
    support_grant_id: row.support_grant_id,
    result: row.result,
    created_at: validTimestamp(row.created_at_ms) ? new Date(row.created_at_ms).toISOString() : null,
  }));
  return { ...keepValid(candidates, isOpsAuditLog), truncated: false };
}

export async function buildOpsOverview(database: D1Database, operatorUserId: string, nowEpochMs: number): Promise<OpsOverview> {
  const period = currentJstMonthlyPeriod(nowEpochMs);
  const [organizations, users, errors, clientErrors, auditLogs] = await Promise.all([
    readOrganizations(database, period.key, nowEpochMs),
    readUsers(database),
    readErrorGroups(database, period),
    readClientErrorGroups(database, period),
    readAuditLogs(database),
  ]);
  const overview: OpsOverview = {
    operator_user_id: operatorUserId,
    as_of: new Date(nowEpochMs).toISOString(),
    period: period.key,
    organizations: organizations.items,
    organizations_truncated: organizations.truncated,
    users: users.items,
    users_truncated: users.truncated,
    errors: errors.items,
    errors_truncated: errors.truncated,
    client_errors: clientErrors.items,
    client_errors_truncated: clientErrors.truncated,
    audit_logs: auditLogs.items,
    skipped_rows: organizations.skipped + users.skipped + errors.skipped + clientErrors.skipped + auditLogs.skipped,
  };
  if (!isOpsOverview(overview)) throw new Error("overview shape invalid");
  if (new TextEncoder().encode(JSON.stringify(overview)).byteLength > OPS_RESPONSE_MAX_BYTES) {
    throw new Error("overview too large");
  }
  return overview;
}

export async function recordOverviewView(database: D1Database, operatorUserId: string, nowEpochMs: number): Promise<void> {
  await recordOperatorAudit(database, { operatorUserId, action: OPERATOR_AUDIT_ACTIONS.overviewView, target: null, nowEpochMs });
}
