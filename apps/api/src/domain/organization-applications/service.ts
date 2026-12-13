import {
  isOpsOrganizationApplication,
  isOrganizationApplication,
  OPS_ORGANIZATION_APPLICATIONS_MAX_ITEMS,
  ORGANIZATION_APPLICATIONS_MINE_MAX_ITEMS,
  type OpsOrganizationApplication,
  type OpsOrganizationApplications,
  type OrganizationApplication,
  type OrganizationApplicationInput,
} from "@minori/contracts";

import { fingerprint, sha256 } from "../tenancy/input-validation.js";

export const ORGANIZATION_APPLICATION_APPROVED_AUDIT_ACTION = "organization.application_approved";
const OPERATION_ID_PREFIX = "organization-application:";
const SLUG_PREFIX = "garden-";
const SLUG_HASH_LENGTH = 20;

interface ApplicationRow {
  readonly id: string;
  readonly applicant_user_id: string;
  readonly idempotency_key: string;
  readonly payload_hash: string;
  readonly organization_name: string;
  readonly prefecture: string;
  readonly applicant_role: string;
  readonly contact_email: string;
  readonly status: string;
  readonly rejection_reason: string | null;
  readonly organization_id: string | null;
  readonly decided_at_ms: number | null;
  readonly created_at_ms: number;
}

const APPLICATION_COLUMNS = `id, applicant_user_id, idempotency_key, payload_hash, organization_name, prefecture,
  applicant_role, contact_email, status, rejection_reason, organization_id, decided_at_ms, created_at_ms`;

const applicantAvailablePredicate = `EXISTS (
  SELECT 1 FROM user
  JOIN user_account_states ON user_account_states.user_id = user.id
  WHERE user.id = ? AND user.email_verified = 1 AND user_account_states.status = 'active'
)`;

const pendingApplicationPredicate = "EXISTS (SELECT 1 FROM organization_applications WHERE id = ? AND status = 'pending')";
const operatorPredicate = "EXISTS (SELECT 1 FROM platform_operators WHERE user_id = ?)";

function timestamp(value: number | null): string | null {
  return value === null ? null : new Date(value).toISOString();
}

function toCandidate(row: ApplicationRow): Record<string, unknown> {
  return {
    id: row.id,
    status: row.status,
    organization_name: row.organization_name,
    prefecture: row.prefecture,
    applicant_role: row.applicant_role,
    contact_email: row.contact_email,
    created_at: timestamp(row.created_at_ms),
    decided_at: timestamp(row.decided_at_ms),
    organization_id: row.organization_id,
    rejection_reason: row.rejection_reason,
  };
}

function toApplication(row: ApplicationRow): OrganizationApplication | null {
  const candidate = toCandidate(row);
  return isOrganizationApplication(candidate) ? candidate : null;
}

function toOpsApplication(row: ApplicationRow): OpsOrganizationApplication | null {
  const candidate = { ...toCandidate(row), applicant_user_id: row.applicant_user_id };
  return isOpsOrganizationApplication(candidate) ? candidate : null;
}

function present<T>(value: T | null): value is T {
  return value !== null;
}

export function isOrganizationApplicationsAccepting(bindings: Pick<CloudflareBindings, "ORGANIZATION_APPLICATIONS">): boolean {
  return bindings.ORGANIZATION_APPLICATIONS === "open";
}

async function readApplication(database: D1Database, applicationId: string): Promise<ApplicationRow | null> {
  return database.prepare(`SELECT ${APPLICATION_COLUMNS} FROM organization_applications WHERE id = ?`)
    .bind(applicationId).first<ApplicationRow>();
}

export async function listMyOrganizationApplications(database: D1Database, userId: string): Promise<OrganizationApplication[]> {
  const result = await database.prepare(
    `SELECT ${APPLICATION_COLUMNS} FROM organization_applications
      WHERE applicant_user_id = ?
      ORDER BY created_at_ms DESC, rowid DESC
      LIMIT ${ORGANIZATION_APPLICATIONS_MINE_MAX_ITEMS}`,
  ).bind(userId).all<ApplicationRow>();
  if (!result.success) throw new Error("organization applications unavailable");
  return result.results.map(toApplication).filter(present);
}

export type SubmitOrganizationApplicationResult =
  | Readonly<{ kind: "created"; application: OrganizationApplication }>
  | Readonly<{ kind: "replayed"; application: OrganizationApplication }>
  | Readonly<{ kind: "pending_exists" }>
  | Readonly<{ kind: "idempotency_conflict" }>;

async function readByKey(database: D1Database, userId: string, idempotencyKey: string): Promise<ApplicationRow | null> {
  return database.prepare(
    `SELECT ${APPLICATION_COLUMNS} FROM organization_applications WHERE applicant_user_id = ? AND idempotency_key = ?`,
  ).bind(userId, idempotencyKey).first<ApplicationRow>();
}

function replayed(row: ApplicationRow, payloadHash: string): SubmitOrganizationApplicationResult {
  if (row.payload_hash !== payloadHash) return { kind: "idempotency_conflict" };
  const application = toApplication(row);
  if (application === null) throw new Error("organization application row invalid");
  return { kind: "replayed", application };
}

export async function submitOrganizationApplication(
  database: D1Database,
  userId: string,
  idempotencyKey: string,
  input: OrganizationApplicationInput,
  nowEpochMs: number,
): Promise<SubmitOrganizationApplicationResult> {
  const payloadHash = await fingerprint([
    "organization_application", input.organization_name, input.prefecture, input.applicant_role, input.contact_email,
  ]);
  const previous = await readByKey(database, userId, idempotencyKey);
  if (previous !== null) return replayed(previous, payloadHash);
  const id = crypto.randomUUID();
  try {
    await database.prepare(
      `INSERT INTO organization_applications
         (id, applicant_user_id, idempotency_key, payload_hash, organization_name, prefecture,
          applicant_role, contact_email, status, created_at_ms)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
    ).bind(
      id, userId, idempotencyKey, payloadHash, input.organization_name, input.prefecture,
      input.applicant_role, input.contact_email, nowEpochMs,
    ).run();
  } catch (error) {
    const raced = await readByKey(database, userId, idempotencyKey);
    if (raced !== null) return replayed(raced, payloadHash);
    const pending = await database.prepare(
      "SELECT 1 AS found FROM organization_applications WHERE applicant_user_id = ? AND status = 'pending'",
    ).bind(userId).first<{ found: number }>();
    if (pending !== null) return { kind: "pending_exists" };
    throw error;
  }
  const created = await readApplication(database, id);
  const application = created === null ? null : toApplication(created);
  if (application === null) throw new Error("organization application row invalid");
  return { kind: "created", application };
}

export async function listOpsOrganizationApplications(database: D1Database): Promise<OpsOrganizationApplications> {
  const result = await database.prepare(
    `SELECT ${APPLICATION_COLUMNS} FROM organization_applications
      ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END,
               CASE status WHEN 'pending' THEN created_at_ms ELSE -decided_at_ms END,
               rowid
      LIMIT ${OPS_ORGANIZATION_APPLICATIONS_MAX_ITEMS + 1}`,
  ).all<ApplicationRow>();
  if (!result.success) throw new Error("organization applications unavailable");
  return {
    applications: result.results.slice(0, OPS_ORGANIZATION_APPLICATIONS_MAX_ITEMS).map(toOpsApplication).filter(present),
    truncated: result.results.length > OPS_ORGANIZATION_APPLICATIONS_MAX_ITEMS,
  };
}

export type DecideOrganizationApplicationResult =
  | Readonly<{ kind: "decided"; application: OpsOrganizationApplication }>
  | Readonly<{ kind: "not_found" }>
  | Readonly<{ kind: "already_decided" }>
  | Readonly<{ kind: "applicant_unavailable" }>;

async function applicantAvailable(database: D1Database, applicantUserId: string): Promise<boolean> {
  const row = await database.prepare(`SELECT ${applicantAvailablePredicate} AS found`)
    .bind(applicantUserId).first<{ found: number }>();
  return row?.found === 1;
}

async function decided(database: D1Database, applicationId: string): Promise<DecideOrganizationApplicationResult> {
  const row = await readApplication(database, applicationId);
  const application = row === null ? null : toOpsApplication(row);
  if (application === null) throw new Error("organization application row invalid");
  return { kind: "decided", application };
}

async function explainFailedDecision(
  database: D1Database,
  applicationId: string,
  checkApplicant: boolean,
  error: unknown,
): Promise<DecideOrganizationApplicationResult> {
  const row = await readApplication(database, applicationId);
  if (row === null) return { kind: "not_found" };
  if (row.status !== "pending") return { kind: "already_decided" };
  if (checkApplicant && !(await applicantAvailable(database, row.applicant_user_id))) {
    return { kind: "applicant_unavailable" };
  }
  throw error;
}

function operatorAuditStatement(
  database: D1Database,
  operatorUserId: string,
  action: "ops.organization_application.approve" | "ops.organization_application.reject",
  applicationId: string,
  nowEpochMs: number,
): D1PreparedStatement {
  return database.prepare(
    `INSERT INTO operator_audit_logs (id, operator_user_id, action, target_type, target_id, created_at_ms)
     VALUES (?, ?, ?, 'organization_application', ?, ?)`,
  ).bind(crypto.randomUUID(), operatorUserId, action, applicationId, nowEpochMs);
}

export async function approveOrganizationApplication(
  database: D1Database,
  operatorUserId: string,
  applicationId: string,
  nowEpochMs: number,
): Promise<DecideOrganizationApplicationResult> {
  const row = await readApplication(database, applicationId);
  if (row === null) return { kind: "not_found" };
  if (row.status !== "pending") return { kind: "already_decided" };
  if (!(await applicantAvailable(database, row.applicant_user_id))) return { kind: "applicant_unavailable" };

  const operationId = `${OPERATION_ID_PREFIX}${applicationId}`;
  const organizationId = crypto.randomUUID();
  const memberId = crypto.randomUUID();
  const guardId = crypto.randomUUID();
  const slug = `${SLUG_PREFIX}${(await sha256(operationId)).slice(0, SLUG_HASH_LENGTH)}`;
  const payloadHash = await fingerprint(["organization_application_approved", applicationId, row.applicant_user_id]);
  try {
    await database.batch([
      database.prepare(
        `INSERT INTO tenant_transaction_guards (id, assertion)
         VALUES (?, CASE WHEN ${pendingApplicationPredicate} AND ${applicantAvailablePredicate} AND ${operatorPredicate}
                    THEN 1 ELSE 0 END)`,
      ).bind(guardId, applicationId, row.applicant_user_id, operatorUserId),
      database.prepare("INSERT INTO organization (id, name, slug, created_at) VALUES (?, ?, ?, ?)")
        .bind(organizationId, row.organization_name, slug, nowEpochMs),
      database.prepare(
        `INSERT INTO organization_states (organization_id, status, version, created_at_ms, updated_at_ms)
         VALUES (?, 'active', 1, ?, ?)`,
      ).bind(organizationId, nowEpochMs, nowEpochMs),
      database.prepare("INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES (?, ?, ?, 'owner', ?)")
        .bind(memberId, organizationId, row.applicant_user_id, nowEpochMs),
      database.prepare(
        `INSERT INTO membership_states (member_id, organization_id, user_id, status, version, created_at_ms, updated_at_ms)
         VALUES (?, ?, ?, 'active', 1, ?, ?)`,
      ).bind(memberId, organizationId, row.applicant_user_id, nowEpochMs, nowEpochMs),
      database.prepare(
        `INSERT INTO membership_events
           (id, operation_id, payload_hash, organization_id, subject_user_id,
            actor_user_id, member_id_snapshot, event_type, previous_status,
            next_status, previous_role, next_role, occurred_at_ms, recorded_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'joined', NULL, 'active', NULL, 'owner', ?, ?)`,
      ).bind(
        crypto.randomUUID(), operationId, payloadHash, organizationId, row.applicant_user_id,
        operatorUserId, memberId, nowEpochMs, nowEpochMs,
      ),
      database.prepare(
        `INSERT INTO audit_logs
           (id, organization_id, actor_user_id, action, target_type, target_id, result, created_at_ms)
         VALUES (?, ?, ?, ?, 'organization_application', ?, 'success', ?)`,
      ).bind(crypto.randomUUID(), organizationId, operatorUserId, ORGANIZATION_APPLICATION_APPROVED_AUDIT_ACTION, applicationId, nowEpochMs),
      database.prepare(
        `UPDATE organization_applications
            SET status = 'approved', organization_id = ?, decided_by_user_id = ?, decided_at_ms = ?
          WHERE id = ? AND status = 'pending'`,
      ).bind(organizationId, operatorUserId, nowEpochMs, applicationId),
      operatorAuditStatement(database, operatorUserId, "ops.organization_application.approve", applicationId, nowEpochMs),
      database.prepare("DELETE FROM tenant_transaction_guards WHERE id = ?").bind(guardId),
    ]);
  } catch (error) {
    return explainFailedDecision(database, applicationId, true, error);
  }
  return decided(database, applicationId);
}

export async function rejectOrganizationApplication(
  database: D1Database,
  operatorUserId: string,
  applicationId: string,
  reason: string,
  nowEpochMs: number,
): Promise<DecideOrganizationApplicationResult> {
  const row = await readApplication(database, applicationId);
  if (row === null) return { kind: "not_found" };
  if (row.status !== "pending") return { kind: "already_decided" };
  const guardId = crypto.randomUUID();
  try {
    await database.batch([
      database.prepare(
        `INSERT INTO tenant_transaction_guards (id, assertion)
         VALUES (?, CASE WHEN ${pendingApplicationPredicate} AND ${operatorPredicate} THEN 1 ELSE 0 END)`,
      ).bind(guardId, applicationId, operatorUserId),
      database.prepare(
        `UPDATE organization_applications
            SET status = 'rejected', rejection_reason = ?, decided_by_user_id = ?, decided_at_ms = ?
          WHERE id = ? AND status = 'pending'`,
      ).bind(reason, operatorUserId, nowEpochMs, applicationId),
      operatorAuditStatement(database, operatorUserId, "ops.organization_application.reject", applicationId, nowEpochMs),
      database.prepare("DELETE FROM tenant_transaction_guards WHERE id = ?").bind(guardId),
    ]);
  } catch (error) {
    return explainFailedDecision(database, applicationId, false, error);
  }
  return decided(database, applicationId);
}
