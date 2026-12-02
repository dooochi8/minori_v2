import { ORGANIZATION_NAME_MAX_LENGTH } from "./organization-service.js";

const encoder = new TextEncoder();
const emailMaxLength = 320;
const operationIdMinLength = 16;
const operationIdMaxLength = 128;
const operationIdPrefix = "bootstrap:";
const slugPrefix = "garden-";
const slugHashLength = 20;
export const OWNER_BOOTSTRAP_AUDIT_ACTION = "membership.owner_bootstrapped";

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

export type BootstrapOwnerReason =
  | "invalid_input"
  | "user_not_found"
  | "email_not_verified"
  | "user_inactive"
  | "already_owner"
  | "operation_conflict";

export type BootstrapOwnerResult =
  | (Readonly<{ ok: true; replayed: boolean }> & BootstrappedOrganization)
  | Readonly<{ ok: false; reason: BootstrapOwnerReason }>;

interface ValidRequest {
  readonly organizationName: string;
  readonly ownerEmail: string;
  readonly operationId: string;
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

type Rejection = Readonly<{ ok: false; reason: BootstrapOwnerReason }>;

function hasControlCharacter(value: string): boolean {
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

function normalizeOrganizationName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.normalize("NFC");
  if (
    name.length === 0 ||
    name.length > ORGANIZATION_NAME_MAX_LENGTH ||
    name.trim() !== name ||
    hasControlCharacter(name)
  ) return null;
  return name;
}

function normalizeEmail(value: unknown): string | null {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > emailMaxLength ||
    /\s/u.test(value) ||
    !/^[^@]+@[^@]+\.[^@]+$/u.test(value)
  ) return null;
  return value.toLowerCase();
}

function validOperationId(value: unknown): value is string {
  return typeof value === "string" &&
    value.length >= operationIdMinLength &&
    value.length <= operationIdMaxLength &&
    value.trim() === value &&
    !hasControlCharacter(value);
}

function validNow(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function parseRequest(request: BootstrapOwnerRequest): ValidRequest | null {
  const organizationName = normalizeOrganizationName(request.organizationName);
  const ownerEmail = normalizeEmail(request.ownerEmail);
  const nowEpochMs = request.nowEpochMs ?? Date.now();
  if (
    organizationName === null ||
    ownerEmail === null ||
    !validOperationId(request.operationId) ||
    !validNow(nowEpochMs)
  ) return null;
  return { organizationName, ownerEmail, operationId: request.operationId, nowEpochMs };
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function verifiedOwnerPredicate(): string {
  return `EXISTS (
    SELECT 1 FROM user
    JOIN user_account_states ON user_account_states.user_id = user.id
    WHERE user.id = ? AND user.email = ? AND user.email_verified = 1
      AND user_account_states.status = 'active'
  )`;
}

function existingOwnerPredicate(): string {
  return `EXISTS (
    SELECT 1 FROM member
    JOIN organization ON organization.id = member.organization_id
    WHERE member.user_id = ? AND member.role = 'owner' AND organization.name = ?
  )`;
}

async function readReceipt(database: D1Database, operationId: string): Promise<ReceiptRow | null> {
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
    .bind(`${operationIdPrefix}${operationId}`)
    .first<ReceiptRow>();
}

function replay(receipt: ReceiptRow, payloadHash: string): BootstrapOwnerResult {
  if (
    receipt.payload_hash !== payloadHash ||
    receipt.event_type !== "joined" ||
    receipt.next_role !== "owner" ||
    receipt.organization_name === null ||
    receipt.organization_slug === null
  ) return { ok: false, reason: "operation_conflict" };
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

async function readOwnerCandidate(
  database: D1Database,
  ownerEmail: string,
): Promise<OwnerCandidateRow | null> {
  return database
    .prepare(
      `SELECT user.id AS user_id,
              user.email_verified AS email_verified,
              user_account_states.status AS user_status
       FROM user
       LEFT JOIN user_account_states ON user_account_states.user_id = user.id
       WHERE user.email = ?`,
    )
    .bind(ownerEmail)
    .first<OwnerCandidateRow>();
}

async function classifyOwner(
  database: D1Database,
  request: ValidRequest,
): Promise<Rejection | { readonly userId: string }> {
  const candidate = await readOwnerCandidate(database, request.ownerEmail);
  if (candidate === null) return { ok: false, reason: "user_not_found" };
  if (candidate.email_verified !== 1) return { ok: false, reason: "email_not_verified" };
  if (candidate.user_status !== "active") return { ok: false, reason: "user_inactive" };
  const existing = await database
    .prepare(`SELECT ${existingOwnerPredicate()} AS found`)
    .bind(candidate.user_id, request.organizationName)
    .first<{ found: number }>();
  if (existing?.found === 1) return { ok: false, reason: "already_owner" };
  return { userId: candidate.user_id };
}

export async function bootstrapOrganizationOwner(
  database: D1Database,
  input: BootstrapOwnerRequest,
): Promise<BootstrapOwnerResult> {
  const request = parseRequest(input);
  if (request === null) return { ok: false, reason: "invalid_input" };
  const payloadHash = await sha256Hex(
    JSON.stringify(["bootstrap_owner", request.organizationName, request.ownerEmail]),
  );

  const previous = await readReceipt(database, request.operationId);
  if (previous !== null) return replay(previous, payloadHash);

  const owner = await classifyOwner(database, request);
  if ("ok" in owner) return owner;

  const organizationId = crypto.randomUUID();
  const memberId = crypto.randomUUID();
  const guardId = crypto.randomUUID();
  const organizationSlug = `${slugPrefix}${(await sha256Hex(`${operationIdPrefix}${request.operationId}`)).slice(0, slugHashLength)}`;
  const now = request.nowEpochMs;

  try {
    await database.batch([
      database
        .prepare(
          `INSERT INTO tenant_transaction_guards (id, assertion)
           VALUES (?, CASE WHEN ${verifiedOwnerPredicate()} AND NOT ${existingOwnerPredicate()} THEN 1 ELSE 0 END)`,
        )
        .bind(guardId, owner.userId, request.ownerEmail, owner.userId, request.organizationName),
      database
        .prepare("INSERT INTO organization (id, name, slug, created_at) VALUES (?, ?, ?, ?)")
        .bind(organizationId, request.organizationName, organizationSlug, now),
      database
        .prepare(
          `INSERT INTO organization_states (organization_id, status, version, created_at_ms, updated_at_ms)
           VALUES (?, 'active', 1, ?, ?)`,
        )
        .bind(organizationId, now, now),
      database
        .prepare("INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES (?, ?, ?, 'owner', ?)")
        .bind(memberId, organizationId, owner.userId, now),
      database
        .prepare(
          `INSERT INTO membership_states (member_id, organization_id, user_id, status, version, created_at_ms, updated_at_ms)
           VALUES (?, ?, ?, 'active', 1, ?, ?)`,
        )
        .bind(memberId, organizationId, owner.userId, now, now),
      database
        .prepare(
          `INSERT INTO membership_events
             (id, operation_id, payload_hash, organization_id, subject_user_id,
              actor_user_id, member_id_snapshot, event_type, previous_status,
              next_status, previous_role, next_role, occurred_at_ms, recorded_at_ms)
           VALUES (?, ?, ?, ?, ?, NULL, ?, 'joined', NULL, 'active', NULL, 'owner', ?, ?)`,
        )
        .bind(
          crypto.randomUUID(),
          `${operationIdPrefix}${request.operationId}`,
          payloadHash,
          organizationId,
          owner.userId,
          memberId,
          now,
          now,
        ),
      database
        .prepare(
          `INSERT INTO audit_logs
             (id, organization_id, actor_user_id, action, target_type, target_id, result, created_at_ms)
           VALUES (?, ?, NULL, ?, 'membership', ?, 'success', ?)`,
        )
        .bind(crypto.randomUUID(), organizationId, OWNER_BOOTSTRAP_AUDIT_ACTION, memberId, now),
      database.prepare("DELETE FROM tenant_transaction_guards WHERE id = ?").bind(guardId),
    ]);
  } catch (error) {
    const retry = await readReceipt(database, request.operationId);
    if (retry !== null) return replay(retry, payloadHash);
    const reclassified = await classifyOwner(database, request);
    if ("ok" in reclassified) return reclassified;
    throw error;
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
