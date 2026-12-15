import { fingerprint, normalizeEmail } from "./input-validation.js";
import { ORGANIZATION_NAME_MAX_LENGTH } from "./organization-service.js";
import { organizationSlugFor, ownedOrganizationStatements } from "./owned-organization.js";
import { systemClock } from "../../platform/clock.js";

const operationIdPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$/u;
const invisibleOrControlCharacter = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const receiptOperationIdPrefix = "bootstrap:";
export const OWNER_BOOTSTRAP_AUDIT_ACTION = "membership.owner_bootstrapped";

export const BOOTSTRAP_OWNER_REASONS = [
  "invalid_input",
  "user_not_found",
  "email_not_verified",
  "user_inactive",
  "already_owner",
  "operation_conflict",
  "organization_missing",
] as const;

export type BootstrapOwnerReason = (typeof BOOTSTRAP_OWNER_REASONS)[number];

export interface BootstrapOwnerRequest {
  readonly organizationName: string;
  readonly ownerEmail: string;
  readonly operationId: string;
  readonly nowEpochMs?: number;
}

export interface BootstrappedOrganization {
  readonly organizationId: string;
  readonly organizationName: string;
  readonly organizationSlug: string;
  readonly memberId: string;
  readonly userId: string;
}

type Rejection = Readonly<{ ok: false; reason: BootstrapOwnerReason }>;

export type BootstrapOwnerResult =
  | (Readonly<{ ok: true; replayed: boolean }> & BootstrappedOrganization)
  | Rejection;

interface ValidRequest {
  readonly organizationName: string;
  readonly ownerEmail: string;
  readonly receiptOperationId: string;
  readonly nowEpochMs: number;
}

interface OwnerCandidateRow {
  readonly user_id: string;
  readonly email_verified: number;
  readonly user_status: string | null;
}

interface ReceiptRow {
  readonly payload_hash: string;
  readonly organization_id: string;
  readonly subject_user_id: string;
  readonly member_id_snapshot: string;
  readonly event_type: string;
  readonly next_role: string;
  readonly organization_name: string | null;
  readonly organization_slug: string | null;
}

const verifiedOwnerPredicate = `EXISTS (
  SELECT 1 FROM user
  JOIN user_account_states ON user_account_states.user_id = user.id
  WHERE user.id = ? AND user.email = ? AND user.email_verified = 1
    AND user_account_states.status = 'active'
)`;

const existingOwnerPredicate = `EXISTS (
  SELECT 1 FROM member
  JOIN organization ON organization.id = member.organization_id
  JOIN organization_states ON organization_states.organization_id = organization.id
  WHERE member.user_id = ? AND member.role = 'owner' AND organization.name = ?
    AND organization_states.status = 'active'
)`;

function normalizeOrganizationName(value: string): string | null {
  const name = value.normalize("NFC");
  if (
    name.length === 0 ||
    name.length > ORGANIZATION_NAME_MAX_LENGTH ||
    name.trim() !== name ||
    invisibleOrControlCharacter.test(name)
  ) return null;
  return name;
}

function validNow(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

function parseRequest(request: BootstrapOwnerRequest): ValidRequest | null {
  const organizationName = normalizeOrganizationName(request.organizationName);
  const ownerEmail = normalizeEmail(request.ownerEmail);
  const nowEpochMs = request.nowEpochMs ?? systemClock.epochMs();
  if (
    organizationName === null ||
    ownerEmail === null ||
    !operationIdPattern.test(request.operationId) ||
    !validNow(nowEpochMs)
  ) return null;
  return {
    organizationName,
    ownerEmail,
    receiptOperationId: `${receiptOperationIdPrefix}${request.operationId}`,
    nowEpochMs,
  };
}

async function readReceipt(database: D1Database, receiptOperationId: string): Promise<ReceiptRow | null> {
  return database
    .prepare(
      `SELECT membership_events.payload_hash,
              membership_events.organization_id,
              membership_events.subject_user_id,
              membership_events.member_id_snapshot,
              membership_events.event_type,
              membership_events.next_role,
              organization.name AS organization_name,
              organization.slug AS organization_slug
       FROM membership_events
       LEFT JOIN organization ON organization.id = membership_events.organization_id
       WHERE membership_events.operation_id = ?`,
    )
    .bind(receiptOperationId)
    .first<ReceiptRow>();
}

function replay(receipt: ReceiptRow, payloadHash: string): BootstrapOwnerResult {
  if (
    receipt.payload_hash !== payloadHash ||
    receipt.event_type !== "joined" ||
    receipt.next_role !== "owner"
  ) return { ok: false, reason: "operation_conflict" };
  if (receipt.organization_name === null || receipt.organization_slug === null) {
    return { ok: false, reason: "organization_missing" };
  }
  return {
    ok: true,
    replayed: true,
    organizationId: receipt.organization_id,
    organizationName: receipt.organization_name,
    organizationSlug: receipt.organization_slug,
    memberId: receipt.member_id_snapshot,
    userId: receipt.subject_user_id,
  };
}

async function classifyOwner(
  database: D1Database,
  request: ValidRequest,
): Promise<Rejection | { readonly userId: string }> {
  const candidate = await database
    .prepare(
      `SELECT user.id AS user_id,
              user.email_verified AS email_verified,
              user_account_states.status AS user_status
       FROM user
       LEFT JOIN user_account_states ON user_account_states.user_id = user.id
       WHERE user.email = ?`,
    )
    .bind(request.ownerEmail)
    .first<OwnerCandidateRow>();
  if (candidate === null) return { ok: false, reason: "user_not_found" };
  if (candidate.email_verified !== 1) return { ok: false, reason: "email_not_verified" };
  if (candidate.user_status !== "active") return { ok: false, reason: "user_inactive" };
  const existing = await database
    .prepare(`SELECT ${existingOwnerPredicate} AS found`)
    .bind(candidate.user_id, request.organizationName)
    .first<{ found: number }>();
  if (existing?.found === 1) return { ok: false, reason: "already_owner" };
  return { userId: candidate.user_id };
}

async function explainFailedBatch(
  database: D1Database,
  request: ValidRequest,
  payloadHash: string,
  error: unknown,
): Promise<BootstrapOwnerResult> {
  const receipt = await readReceipt(database, request.receiptOperationId).catch(() => {
    throw error;
  });
  if (receipt !== null) return replay(receipt, payloadHash);
  const reclassified = await classifyOwner(database, request).catch(() => {
    throw error;
  });
  if ("ok" in reclassified) return reclassified;
  throw error;
}

export async function bootstrapOrganizationOwner(
  database: D1Database,
  input: BootstrapOwnerRequest,
): Promise<BootstrapOwnerResult> {
  const request = parseRequest(input);
  if (request === null) return { ok: false, reason: "invalid_input" };
  const payloadHash = await fingerprint(["bootstrap_owner", request.organizationName, request.ownerEmail]);

  const previous = await readReceipt(database, request.receiptOperationId);
  if (previous !== null) return replay(previous, payloadHash);

  const owner = await classifyOwner(database, request);
  if ("ok" in owner) return owner;

  const organizationId = crypto.randomUUID();
  const memberId = crypto.randomUUID();
  const guardId = crypto.randomUUID();
  const organizationSlug = await organizationSlugFor(request.receiptOperationId);

  try {
    await database.batch([
      database
        .prepare(
          `INSERT INTO tenant_transaction_guards (id, assertion)
           VALUES (?, CASE WHEN ${verifiedOwnerPredicate} AND NOT ${existingOwnerPredicate} THEN 1 ELSE 0 END)`,
        )
        .bind(guardId, owner.userId, request.ownerEmail, owner.userId, request.organizationName),
      ...ownedOrganizationStatements(database, {
        organizationId,
        memberId,
        name: request.organizationName,
        slug: organizationSlug,
        ownerUserId: owner.userId,
        actorUserId: null,
        operationId: request.receiptOperationId,
        payloadHash,
        audit: { action: OWNER_BOOTSTRAP_AUDIT_ACTION, targetType: "membership", targetId: memberId },
        nowEpochMs: request.nowEpochMs,
      }),
      database.prepare("DELETE FROM tenant_transaction_guards WHERE id = ?").bind(guardId),
    ]);
  } catch (error) {
    return explainFailedBatch(database, request, payloadHash, error);
  }

  return {
    ok: true,
    replayed: false,
    organizationId,
    organizationName: request.organizationName,
    organizationSlug,
    memberId,
    userId: owner.userId,
  };
}
