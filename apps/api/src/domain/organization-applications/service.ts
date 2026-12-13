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

import { OPERATOR_AUDIT_ACTIONS, operatorAuditStatement, recordOperatorAudit } from "../ops/operator-audit.js";
import { fingerprint } from "../tenancy/input-validation.js";
import { organizationSlugFor, ownedOrganizationStatements } from "../tenancy/owned-organization.js";

export const ORGANIZATION_APPLICATION_APPROVED_AUDIT_ACTION = "organization.application_approved";
const OPERATION_ID_PREFIX = "organization-application:";
const AUDIT_TARGET_TYPE = "organization_application";

interface ApplicationRow {
  readonly id: string;
  readonly applicant_user_id: string;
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

const APPLICATION_COLUMNS = `id, applicant_user_id, payload_hash, organization_name, prefecture, applicant_role,
  contact_email, status, rejection_reason, organization_id, decided_at_ms, created_at_ms`;

const applicantAvailablePredicate = `EXISTS (
  SELECT 1 FROM user
  JOIN user_account_states ON user_account_states.user_id = user.id
  WHERE user.id = ? AND user.email_verified = 1 AND user_account_states.status = 'active'
)`;

const decidablePredicate =
  "EXISTS (SELECT 1 FROM organization_applications WHERE id = ? AND status = 'pending' AND applicant_user_id <> ?)";
const operatorPredicate = "EXISTS (SELECT 1 FROM platform_operators WHERE user_id = ?)";

function timestamp(value: number | null): string | null {
  return value === null ? null : new Date(value).toISOString();
}

function wireFields(row: ApplicationRow) {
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

function toApplication(row: ApplicationRow): OrganizationApplication {
  const candidate = wireFields(row);
  if (!isOrganizationApplication(candidate)) throw new Error("organization application row invalid");
  return candidate;
}

function toOpsApplication(row: ApplicationRow): OpsOrganizationApplication {
  const candidate = { ...wireFields(row), applicant_user_id: row.applicant_user_id };
  if (!isOpsOrganizationApplication(candidate)) throw new Error("organization application row invalid");
  return candidate;
}

export function isOrganizationApplicationsAccepting(bindings: Pick<CloudflareBindings, "ORGANIZATION_APPLICATIONS">): boolean {
  return bindings.ORGANIZATION_APPLICATIONS === "open";
}

async function readApplication(database: D1Database, applicationId: string): Promise<ApplicationRow | null> {
  return database.prepare(`SELECT ${APPLICATION_COLUMNS} FROM organization_applications WHERE id = ?`)
    .bind(applicationId).first<ApplicationRow>();
}

async function readByKey(database: D1Database, userId: string, idempotencyKey: string): Promise<ApplicationRow | null> {
  return database.prepare(
    `SELECT ${APPLICATION_COLUMNS} FROM organization_applications WHERE applicant_user_id = ? AND idempotency_key = ?`,
  ).bind(userId, idempotencyKey).first<ApplicationRow>();
}

export async function listMyOrganizationApplications(database: D1Database, userId: string): Promise<OrganizationApplication[]> {
  const result = await database.prepare(
    `SELECT ${APPLICATION_COLUMNS} FROM organization_applications
      WHERE applicant_user_id = ?
      ORDER BY created_at_ms DESC, rowid DESC
      LIMIT ${ORGANIZATION_APPLICATIONS_MINE_MAX_ITEMS}`,
  ).bind(userId).all<ApplicationRow>();
  if (!result.success) throw new Error("organization applications unavailable");
  return result.results.map(toApplication);
}

export type SubmitOrganizationApplicationResult =
  | Readonly<{ kind: "created"; application: OrganizationApplication }>
  | Readonly<{ kind: "replayed"; application: OrganizationApplication }>
  | Readonly<{ kind: "pending_exists" }>
  | Readonly<{ kind: "idempotency_conflict" }>;

function replayed(row: ApplicationRow, payloadHash: string): SubmitOrganizationApplicationResult {
  if (row.payload_hash !== payloadHash) return { kind: "idempotency_conflict" };
  return { kind: "replayed", application: toApplication(row) };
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
  if (created === null) throw new Error("organization application missing after insert");
  return { kind: "created", application: toApplication(created) };
}

export async function listOpsOrganizationApplications(
  database: D1Database,
  operatorUserId: string,
  nowEpochMs: number,
): Promise<OpsOrganizationApplications> {
  const result = await database.prepare(
    `SELECT ${APPLICATION_COLUMNS} FROM organization_applications
      ORDER BY status <> 'pending',
               CASE WHEN status = 'pending' THEN created_at_ms END ASC,
               decided_at_ms DESC,
               rowid
      LIMIT ${OPS_ORGANIZATION_APPLICATIONS_MAX_ITEMS + 1}`,
  ).all<ApplicationRow>();
  if (!result.success) throw new Error("organization applications unavailable");
  const listed = {
    applications: result.results.slice(0, OPS_ORGANIZATION_APPLICATIONS_MAX_ITEMS).map(toOpsApplication),
    truncated: result.results.length > OPS_ORGANIZATION_APPLICATIONS_MAX_ITEMS,
  };
  await recordOperatorAudit(database, {
    operatorUserId, action: OPERATOR_AUDIT_ACTIONS.applicationsList, target: null, nowEpochMs,
  });
  return listed;
}

export type DecideOrganizationApplicationResult =
  | Readonly<{ kind: "decided"; application: OpsOrganizationApplication }>
  | Readonly<{ kind: "not_found" }>
  | Readonly<{ kind: "already_decided" }>
  | Readonly<{ kind: "applicant_unavailable" }>
  | Readonly<{ kind: "own_application" }>;

type Undecidable = Exclude<DecideOrganizationApplicationResult, { kind: "decided" }>;

async function applicantAvailable(database: D1Database, applicantUserId: string): Promise<boolean> {
  const row = await database.prepare(`SELECT ${applicantAvailablePredicate} AS found`)
    .bind(applicantUserId).first<{ found: number }>();
  return row?.found === 1;
}

async function classifyForApproval(
  database: D1Database,
  row: ApplicationRow,
  operatorUserId: string,
): Promise<Undecidable | null> {
  if (row.status !== "pending") return { kind: "already_decided" };
  if (row.applicant_user_id === operatorUserId) return { kind: "own_application" };
  if (!(await applicantAvailable(database, row.applicant_user_id))) return { kind: "applicant_unavailable" };
  return null;
}

function classifyForRejection(row: ApplicationRow | null, operatorUserId: string): Undecidable | null {
  if (row === null) return { kind: "not_found" };
  if (row.status !== "pending") return { kind: "already_decided" };
  if (row.applicant_user_id === operatorUserId) return { kind: "own_application" };
  return null;
}

async function decided(database: D1Database, applicationId: string): Promise<DecideOrganizationApplicationResult> {
  const row = await readApplication(database, applicationId);
  if (row === null) throw new Error("organization application missing after decision");
  return { kind: "decided", application: toOpsApplication(row) };
}

function guardStatement(database: D1Database, guardId: string, predicate: string, ...bindings: string[]): D1PreparedStatement {
  return database.prepare(
    `INSERT INTO tenant_transaction_guards (id, assertion) VALUES (?, CASE WHEN ${predicate} THEN 1 ELSE 0 END)`,
  ).bind(guardId, ...bindings);
}

export async function approveOrganizationApplication(
  database: D1Database,
  operatorUserId: string,
  applicationId: string,
  nowEpochMs: number,
): Promise<DecideOrganizationApplicationResult> {
  const row = await readApplication(database, applicationId);
  if (row === null) return { kind: "not_found" };
  const refusal = await classifyForApproval(database, row, operatorUserId);
  if (refusal !== null) return refusal;

  const operationId = `${OPERATION_ID_PREFIX}${applicationId}`;
  const organizationId = crypto.randomUUID();
  const guardId = crypto.randomUUID();
  const target = { type: AUDIT_TARGET_TYPE, id: applicationId } as const;
  try {
    await database.batch([
      guardStatement(
        database, guardId,
        `${decidablePredicate} AND ${applicantAvailablePredicate} AND ${operatorPredicate}`,
        applicationId, operatorUserId, row.applicant_user_id, operatorUserId,
      ),
      ...ownedOrganizationStatements(database, {
        organizationId,
        memberId: crypto.randomUUID(),
        name: row.organization_name,
        slug: await organizationSlugFor(operationId),
        ownerUserId: row.applicant_user_id,
        actorUserId: operatorUserId,
        operationId,
        payloadHash: await fingerprint(["organization_application_approved", applicationId, row.applicant_user_id]),
        audit: { action: ORGANIZATION_APPLICATION_APPROVED_AUDIT_ACTION, targetType: target.type, targetId: target.id },
        nowEpochMs,
      }),
      database.prepare(
        `UPDATE organization_applications
            SET status = 'approved', organization_id = ?, decided_by_user_id = ?, decided_at_ms = ?
          WHERE id = ? AND status = 'pending'`,
      ).bind(organizationId, operatorUserId, nowEpochMs, applicationId),
      operatorAuditStatement(database, {
        operatorUserId, action: OPERATOR_AUDIT_ACTIONS.applicationApprove, target, nowEpochMs,
      }),
      database.prepare("DELETE FROM tenant_transaction_guards WHERE id = ?").bind(guardId),
    ]);
  } catch (error) {
    const current = await readApplication(database, applicationId);
    if (current === null) return { kind: "not_found" };
    const explained = await classifyForApproval(database, current, operatorUserId);
    if (explained !== null) return explained;
    throw error;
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
  const refusal = classifyForRejection(await readApplication(database, applicationId), operatorUserId);
  if (refusal !== null) return refusal;
  const guardId = crypto.randomUUID();
  try {
    await database.batch([
      guardStatement(
        database, guardId, `${decidablePredicate} AND ${operatorPredicate}`, applicationId, operatorUserId, operatorUserId,
      ),
      database.prepare(
        `UPDATE organization_applications
            SET status = 'rejected', rejection_reason = ?, decided_by_user_id = ?, decided_at_ms = ?
          WHERE id = ? AND status = 'pending'`,
      ).bind(reason, operatorUserId, nowEpochMs, applicationId),
      operatorAuditStatement(database, {
        operatorUserId,
        action: OPERATOR_AUDIT_ACTIONS.applicationReject,
        target: { type: AUDIT_TARGET_TYPE, id: applicationId },
        nowEpochMs,
      }),
      database.prepare("DELETE FROM tenant_transaction_guards WHERE id = ?").bind(guardId),
    ]);
  } catch (error) {
    const explained = classifyForRejection(await readApplication(database, applicationId), operatorUserId);
    if (explained !== null) return explained;
    throw error;
  }
  return decided(database, applicationId);
}
