import {
  isOpsOverview,
  OPS_AUDIT_LOGS_MAX_ITEMS,
  OPS_EMAIL_MAX_LENGTH,
  OPS_ERROR_GROUPS_MAX_ITEMS,
  OPS_MEMBERSHIPS_MAX_ITEMS,
  OPS_NAME_MAX_LENGTH,
  OPS_ORGANIZATIONS_MAX_ITEMS,
  OPS_USERS_MAX_ITEMS,
  USAGE_PROVIDER_COST_UNIT,
  type OpsAuditLog,
  type OpsErrorGroup,
  type OpsMembership,
  type OpsOrganization,
  type OpsOverview,
  type OpsUser,
} from "@minori/contracts";

import { SESSION_ABSOLUTE_MS, SESSION_IDLE_MS } from "../session-deadlines.js";
import { createJstMonthlyPeriod } from "../usage/index.js";

const IDENTIFIER_MAX_LENGTH = 128;
const STATUS_MAX_LENGTH = 16;

export interface OperatorSession {
  readonly sessionId: string;
  readonly userId: string;
}

export type OpsOverviewResult =
  | Readonly<{ ok: true; overview: OpsOverview }>
  | Readonly<{ ok: false; reason: "not_operator" | "state_invalid" }>;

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
}

interface UserMembershipRow {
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

interface AuditRow {
  readonly id: string;
  readonly scope: string;
  readonly organization_id: string | null;
  readonly actor_user_id: string | null;
  readonly action: string;
  readonly target_type: string | null;
  readonly target_id: string | null;
  readonly result: string | null;
  readonly created_at_ms: number;
}

function validIdentifier(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= IDENTIFIER_MAX_LENGTH;
}

function validTimestamp(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

async function isCurrentOperator(database: D1Database, session: OperatorSession, nowEpochMs: number): Promise<boolean> {
  if (!validIdentifier(session.sessionId) || !validIdentifier(session.userId)) return false;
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

function lifecycleStatus(value: string | null): OpsOrganization["status"] {
  if (value === null) return "unrecorded";
  if (value === "active" || value === "suspended" || value === "deleted") return value;
  throw new TypeError("unexpected lifecycle status");
}

function membershipStatus(value: string | null): OpsMembership["status"] {
  if (value === null) return "unrecorded";
  if (value === "active" || value === "suspended") return value;
  throw new TypeError("unexpected membership status");
}

function membershipRole(value: string | null): OpsMembership["role"] {
  if (value === "owner" || value === "admin" || value === "member") return value;
  throw new TypeError("unexpected membership role");
}

function errorOutcomeKind(value: string): OpsErrorGroup["outcome_kind"] {
  if (value === "failed" || value === "refused" || value === "empty") return value;
  throw new TypeError("unexpected outcome kind");
}

function auditScope(value: string): OpsAuditLog["scope"] {
  if (value === "organization" || value === "operator") return value;
  throw new TypeError("unexpected audit scope");
}

async function readOrganizations(database: D1Database, periodKey: string) {
  const result = await database.prepare(
    `SELECT substr(organization.id, 1, ${IDENTIFIER_MAX_LENGTH + 1}) AS id,
            substr(organization.name, 1, ${OPS_NAME_MAX_LENGTH + 1}) AS name,
            substr(organization_states.status, 1, ${STATUS_MAX_LENGTH + 1}) AS status,
            (SELECT COUNT(*) FROM membership_states
              WHERE membership_states.organization_id = organization.id
                AND membership_states.status = 'active') AS active_member_count,
            (SELECT SUM(quota_balances.consumed_amount) FROM quota_balances
              WHERE quota_balances.organization_id = organization.id
                AND quota_balances.period_key = ?1 AND quota_balances.unit = ?2) AS estimated_cost_jpy_micros,
            (SELECT SUM(quota_balances.held_amount) FROM quota_balances
              WHERE quota_balances.organization_id = organization.id
                AND quota_balances.period_key = ?1 AND quota_balances.unit = ?2) AS unsettled_reservation_jpy_micros
       FROM organization
       LEFT JOIN organization_states ON organization_states.organization_id = organization.id
      ORDER BY organization.created_at, organization.id
      LIMIT ${OPS_ORGANIZATIONS_MAX_ITEMS + 1}`,
  ).bind(periodKey, USAGE_PROVIDER_COST_UNIT).all<OrganizationRow>();
  if (!result.success) throw new Error("organizations unavailable");
  const organizations: OpsOrganization[] = result.results.slice(0, OPS_ORGANIZATIONS_MAX_ITEMS).map((row) => ({
    id: row.id,
    name: row.name,
    status: lifecycleStatus(row.status),
    active_member_count: row.active_member_count,
    estimated_cost_jpy_micros: row.estimated_cost_jpy_micros,
    unsettled_reservation_jpy_micros: row.unsettled_reservation_jpy_micros,
  }));
  return { organizations, truncated: result.results.length > OPS_ORGANIZATIONS_MAX_ITEMS };
}

async function readUsers(database: D1Database) {
  const result = await database.prepare(
    `SELECT substr(listed_user.id, 1, ${IDENTIFIER_MAX_LENGTH + 1}) AS user_id,
            substr(listed_user.email, 1, ${OPS_EMAIL_MAX_LENGTH + 1}) AS email,
            listed_user.email_verified AS email_verified,
            substr(user_account_states.status, 1, ${STATUS_MAX_LENGTH + 1}) AS account_status,
            substr(member.organization_id, 1, ${IDENTIFIER_MAX_LENGTH + 1}) AS organization_id,
            substr(member.role, 1, ${STATUS_MAX_LENGTH + 1}) AS role,
            substr(membership_states.status, 1, ${STATUS_MAX_LENGTH + 1}) AS membership_status
       FROM (SELECT id, email, email_verified, created_at FROM user
              ORDER BY created_at, id LIMIT ${OPS_USERS_MAX_ITEMS + 1}) AS listed_user
       LEFT JOIN user_account_states ON user_account_states.user_id = listed_user.id
       LEFT JOIN member ON member.user_id = listed_user.id
       LEFT JOIN membership_states ON membership_states.member_id = member.id
      ORDER BY listed_user.created_at, listed_user.id, member.organization_id
      LIMIT ${OPS_MEMBERSHIPS_MAX_ITEMS + OPS_USERS_MAX_ITEMS + 2}`,
  ).all<UserMembershipRow>();
  if (!result.success) throw new Error("users unavailable");
  const users: OpsUser[] = [];
  let membershipCount = 0;
  let truncated = false;
  for (const row of result.results) {
    const current = users.at(-1);
    const isNewUser = current?.id !== row.user_id;
    if (isNewUser && users.length === OPS_USERS_MAX_ITEMS) {
      truncated = true;
      break;
    }
    const memberships: OpsMembership[] = isNewUser ? [] : [...(current?.memberships ?? [])];
    if (row.organization_id !== null) {
      if (membershipCount === OPS_MEMBERSHIPS_MAX_ITEMS) {
        truncated = true;
        if (!isNewUser) users.pop();
        break;
      }
      membershipCount += 1;
      memberships.push({
        organization_id: row.organization_id,
        role: membershipRole(row.role),
        status: membershipStatus(row.membership_status),
      });
    }
    const user: OpsUser = {
      id: row.user_id,
      email: row.email,
      email_verified: row.email_verified === 1,
      account_status: lifecycleStatus(row.account_status),
      memberships,
    };
    if (isNewUser) users.push(user);
    else users[users.length - 1] = user;
  }
  return { users, truncated };
}

async function readErrorGroups(database: D1Database, periodStartUtc: string): Promise<OpsErrorGroup[]> {
  const result = await database.prepare(
    `SELECT substr(feature_id, 1, ${IDENTIFIER_MAX_LENGTH + 1}) AS feature_id,
            outcome_kind,
            outcome_code,
            COUNT(*) AS count
       FROM ai_runs
      WHERE created_at >= ?1 AND outcome_kind IN ('failed', 'refused', 'empty')
      GROUP BY feature_id, outcome_kind, outcome_code
      ORDER BY count DESC, feature_id, outcome_kind, outcome_code
      LIMIT ${OPS_ERROR_GROUPS_MAX_ITEMS}`,
  ).bind(periodStartUtc).all<ErrorGroupRow>();
  if (!result.success) throw new Error("error groups unavailable");
  return result.results.map((row) => ({
    feature_id: row.feature_id,
    outcome_kind: errorOutcomeKind(row.outcome_kind),
    outcome_code: row.outcome_code,
    count: row.count,
  }));
}

async function readAuditLogs(database: D1Database): Promise<OpsAuditLog[]> {
  const result = await database.prepare(
    `SELECT id, scope, organization_id, actor_user_id, action, target_type, target_id, result, created_at_ms
       FROM (
         SELECT substr(id, 1, ${IDENTIFIER_MAX_LENGTH + 1}) AS id,
                'organization' AS scope,
                substr(organization_id, 1, ${IDENTIFIER_MAX_LENGTH + 1}) AS organization_id,
                substr(actor_user_id, 1, ${IDENTIFIER_MAX_LENGTH + 1}) AS actor_user_id,
                substr(action, 1, ${IDENTIFIER_MAX_LENGTH + 1}) AS action,
                substr(target_type, 1, ${IDENTIFIER_MAX_LENGTH + 1}) AS target_type,
                substr(target_id, 1, ${IDENTIFIER_MAX_LENGTH + 1}) AS target_id,
                substr(result, 1, ${IDENTIFIER_MAX_LENGTH + 1}) AS result,
                created_at_ms
           FROM audit_logs
         UNION ALL
         SELECT substr(id, 1, ${IDENTIFIER_MAX_LENGTH + 1}),
                'operator',
                NULL,
                substr(operator_user_id, 1, ${IDENTIFIER_MAX_LENGTH + 1}),
                action,
                NULL,
                NULL,
                NULL,
                created_at_ms
           FROM operator_audit_logs
       )
      ORDER BY created_at_ms DESC, id DESC
      LIMIT ${OPS_AUDIT_LOGS_MAX_ITEMS}`,
  ).all<AuditRow>();
  if (!result.success) throw new Error("audit logs unavailable");
  return result.results.map((row) => ({
    id: row.id,
    scope: auditScope(row.scope),
    organization_id: row.organization_id,
    actor_user_id: row.actor_user_id,
    action: row.action,
    target_type: row.target_type,
    target_id: row.target_id,
    result: row.result,
    created_at: new Date(row.created_at_ms).toISOString(),
  }));
}

async function recordOverviewView(database: D1Database, operatorUserId: string, nowEpochMs: number): Promise<void> {
  await database.prepare(
    `INSERT INTO operator_audit_logs (id, operator_user_id, action, created_at_ms)
     VALUES (?, ?, 'ops.overview.view', ?)`,
  ).bind(crypto.randomUUID(), operatorUserId, nowEpochMs).run();
}

export async function readOpsOverview(
  database: D1Database,
  session: OperatorSession,
  nowEpochMs: number,
): Promise<OpsOverviewResult> {
  if (!validTimestamp(nowEpochMs)) return { ok: false, reason: "state_invalid" };
  if (!(await isCurrentOperator(database, session, nowEpochMs))) return { ok: false, reason: "not_operator" };
  await recordOverviewView(database, session.userId, nowEpochMs);
  const jst = new Date(nowEpochMs + 9 * 60 * 60 * 1000);
  const period = createJstMonthlyPeriod(jst.getUTCFullYear(), jst.getUTCMonth() + 1);
  try {
    const [organizations, users, errors, auditLogs] = await Promise.all([
      readOrganizations(database, period.key),
      readUsers(database),
      readErrorGroups(database, period.startsAtUtc),
      readAuditLogs(database),
    ]);
    const overview: OpsOverview = {
      operator_user_id: session.userId,
      as_of: new Date(nowEpochMs).toISOString(),
      period: period.key,
      organizations: organizations.organizations,
      organizations_truncated: organizations.truncated,
      users: users.users,
      users_truncated: users.truncated,
      errors,
      audit_logs: auditLogs,
    };
    if (!isOpsOverview(overview)) return { ok: false, reason: "state_invalid" };
    if (!(await isCurrentOperator(database, session, nowEpochMs))) return { ok: false, reason: "not_operator" };
    return { ok: true, overview };
  } catch (error) {
    if (error instanceof TypeError) return { ok: false, reason: "state_invalid" };
    throw error;
  }
}
