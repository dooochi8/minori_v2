
import { isConsentRequiredCode, readRejectionCode } from "../api-mutation.js";
import { readBoundedJson } from "../bounded-json.js";
import { apiFetch } from "../platform/api-fetch.js";

export const MEMBERS_PATH = "/api/v1/organizations";
export const MANAGEMENT_LIST_MAX_ITEMS = 128;
export const MANAGEMENT_IDENTIFIER_MAX_LENGTH = 128;
export const MANAGEMENT_NAME_MAX_LENGTH = 256;
export const MANAGEMENT_EMAIL_MAX_LENGTH = 254;
export const MANAGEMENT_RESPONSE_MAX_BYTES = 128 * 1024;
const MANAGEMENT_RESPONSE_LIMITS = {
  maxBytes: MANAGEMENT_RESPONSE_MAX_BYTES,
  tooLargeError: "MANAGEMENT_RESPONSE_TOO_LARGE",
  missingBodyError: "MANAGEMENT_RESPONSE_BODY_MISSING",
};

export const MANAGEMENT_FETCH_ERROR_MESSAGE =
  "園の管理情報を取得できませんでした。時間をおいて再度お試しください。";

export const MANAGEMENT_ROLES = ["owner", "admin", "member"] as const;
export type ManagementRole = (typeof MANAGEMENT_ROLES)[number];
export type InvitationRole = "admin" | "member";
export type MembershipStatus = "active" | "suspended";
export type InvitationStatus = "pending" | "accepted" | "expired" | "revoked";
export type DeliveryStatus = "queued" | "sent" | "failed" | "unknown";

export interface ManagementMember {
  readonly membershipId: string;
  readonly userId: string;
  readonly name: string;
  readonly email: string;
  readonly role: ManagementRole;
  readonly status: MembershipStatus;
}

export interface ManagementInvitation {
  readonly id: string;
  readonly email: string;
  readonly role: InvitationRole;
  readonly status: InvitationStatus;
  readonly expiresAt: string;
  readonly deliveryStatus?: DeliveryStatus;
}

export type ManagementFetchResult =
  | Readonly<{
      kind: "ready";
      userId: string;
      organizationId: string;
      members: readonly ManagementMember[];
      invitations: readonly ManagementInvitation[];
    }>
  | Readonly<{ kind: "unauthorized" }>
  | Readonly<{ kind: "consent_required" }>
  | Readonly<{ kind: "forbidden" }>
  | Readonly<{ kind: "unavailable" }>
  | Readonly<{ kind: "identity_mismatch" }>
  | Readonly<{ kind: "failed"; message: string }>;

const MANAGEMENT_CONFLICT_STATES = [
  "expired",
  "wrong_email",
  "invalid_or_wrong_account",
  "already_member",
  "already_invited",
  "revoked",
  "accepted",
  "unknown",
] as const;

export type ManagementConflictState = (typeof MANAGEMENT_CONFLICT_STATES)[number];

function managementConflictState(value: unknown): ManagementConflictState {
  return MANAGEMENT_CONFLICT_STATES.find((state) => state === value) ?? "unknown";
}

export type MutationResult =
  | Readonly<{ kind: "ok"; replayed?: boolean }>
  | Readonly<{ kind: "unauthorized" }>
  | Readonly<{ kind: "consent_required" }>
  | Readonly<{ kind: "forbidden" }>
  | Readonly<{ kind: "conflict"; state?: ManagementConflictState }>
  | Readonly<{ kind: "rate_limited" }>
  | Readonly<{ kind: "delivery_unavailable" }>
  | Readonly<{ kind: "unavailable" }>
  | Readonly<{ kind: "failed"; message: string }>
  | Readonly<{ kind: "stale" }>;

export type ManagementRequest = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

function isIdentifier(value: unknown): value is string {
  return typeof value === "string" &&
    value.length > 0 &&
    value.length <= MANAGEMENT_IDENTIFIER_MAX_LENGTH &&
    value.trim() === value &&
    /^[A-Za-z0-9][A-Za-z0-9._:-]*$/u.test(value);
}

function isText(value: unknown, maxLength: number): value is string {
  if (typeof value !== "string" || value.length === 0 || Array.from(value).length > maxLength || value.trim() !== value) return false;
  for (const character of value) {
    const code = character.charCodeAt(0);
    if (code <= 31 || code === 127) return false;
  }
  return true;
}

function hasSensitiveTokenField(value: Record<string, unknown>): boolean {
  return ["token", "token_hash", "tokenHash", "token_version", "tokenVersion", "rawToken", "hash"].some((key) =>
    Object.prototype.hasOwnProperty.call(value, key),
  );
}

function isManagementRole(value: unknown): value is ManagementRole {
  return MANAGEMENT_ROLES.some((role) => role === value);
}

export function parseManagementRole(value: unknown): ManagementRole | null {
  return isManagementRole(value) ? value : null;
}

function isInvitationRole(value: unknown): value is InvitationRole {
  return value === "admin" || value === "member";
}

function isMembershipStatus(value: unknown): value is MembershipStatus {
  return value === "active" || value === "suspended";
}

function isInvitationStatus(value: unknown): value is InvitationStatus {
  return value === "pending" || value === "accepted" || value === "expired" || value === "revoked";
}

function isDeliveryStatus(value: unknown): value is DeliveryStatus {
  return value === "queued" || value === "sent" || value === "failed" || value === "unknown";
}

function parseIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 32 || value.trim() !== value) return false;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString() === value;
}

export function parseManagementMembersResponse(
  value: unknown,
  expectedUserId: string,
  expectedOrganizationId: string,
): { readonly userId: string; readonly organizationId: string; readonly members: readonly ManagementMember[] } | null {
  if (!isIdentifier(expectedUserId) || !isIdentifier(expectedOrganizationId)) return null;
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const candidate = value as Record<string, unknown>;
  if (
    hasSensitiveTokenField(candidate) ||
    !isIdentifier(candidate.userId) ||
    !isIdentifier(candidate.organizationId) ||
    !Array.isArray(candidate.members) ||
    candidate.members.length > MANAGEMENT_LIST_MAX_ITEMS
  ) return null;

  const memberships = new Set<string>();
  const users = new Set<string>();
  const members: ManagementMember[] = [];
  for (const entry of candidate.members) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) return null;
    const row = entry as Record<string, unknown>;
    if (
      hasSensitiveTokenField(row) ||
      !isIdentifier(row.membershipId) ||
      !isIdentifier(row.userId) ||
      !isText(row.name, MANAGEMENT_NAME_MAX_LENGTH) ||
      !isText(row.email, MANAGEMENT_EMAIL_MAX_LENGTH) ||
      !isManagementRole(row.role) ||
      !isMembershipStatus(row.status) ||
      memberships.has(row.membershipId) ||
      users.has(row.userId)
    ) return null;
    memberships.add(row.membershipId);
    users.add(row.userId);
    members.push({
      membershipId: row.membershipId,
      userId: row.userId,
      name: row.name,
      email: row.email,
      role: row.role,
      status: row.status,
    });
  }
  return { userId: candidate.userId, organizationId: candidate.organizationId, members };
}

export function parseManagementInvitationsResponse(
  value: unknown,
  expectedUserId: string,
  expectedOrganizationId: string,
): { readonly userId: string; readonly organizationId: string; readonly invitations: readonly ManagementInvitation[] } | null {
  if (!isIdentifier(expectedUserId) || !isIdentifier(expectedOrganizationId)) return null;
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const candidate = value as Record<string, unknown>;
  if (
    hasSensitiveTokenField(candidate) ||
    !isIdentifier(candidate.userId) ||
    !isIdentifier(candidate.organizationId) ||
    !Array.isArray(candidate.invitations) ||
    candidate.invitations.length > MANAGEMENT_LIST_MAX_ITEMS
  ) return null;

  const invitationIds = new Set<string>();
  const invitations: ManagementInvitation[] = [];
  for (const entry of candidate.invitations) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) return null;
    const row = entry as Record<string, unknown>;
    if (
      hasSensitiveTokenField(row) ||
      !isIdentifier(row.id) ||
      !isText(row.email, MANAGEMENT_EMAIL_MAX_LENGTH) ||
      !isInvitationRole(row.role) ||
      !isInvitationStatus(row.status) ||
      !parseIsoDate(row.expiresAt) ||
      (row.deliveryStatus !== undefined && !isDeliveryStatus(row.deliveryStatus)) ||
      invitationIds.has(row.id)
    ) return null;
    invitationIds.add(row.id);
    const base = {
      id: row.id,
      email: row.email,
      role: row.role,
      status: row.status,
      expiresAt: row.expiresAt,
    } as const;
    invitations.push(
      row.deliveryStatus === undefined
        ? base
        : { ...base, deliveryStatus: row.deliveryStatus },
    );
  }
  return { userId: candidate.userId, organizationId: candidate.organizationId, invitations };
}

async function readErrorBody(response: Response): Promise<Record<string, unknown>> {
  try {
    const value = await readBoundedJson(response, MANAGEMENT_RESPONSE_LIMITS);
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? value as Record<string, unknown>
      : {};
  } catch {
    return {};
  }
}

type ManagementListResult<T> =
  | Readonly<{ kind: "ok"; value: T }>
  | Readonly<{ kind: "unauthorized" | "consent_required" | "forbidden" | "unavailable" | "failed" | "identity_mismatch" }>;

type ManagementIdentity = Readonly<{ userId: string; organizationId: string }>;

async function readList<T extends ManagementIdentity>(
  request: ManagementRequest,
  path: string,
  expected: ManagementIdentity,
  parse: (value: unknown) => T | null,
  signal?: AbortSignal,
): Promise<ManagementListResult<T>> {
  try {
    const response = await request(path, {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
      ...(signal ? { signal } : {}),
    });
    if (response.status === 401) return { kind: "unauthorized" };
    if (response.status === 403) {
      return isConsentRequiredCode(await readRejectionCode(response, MANAGEMENT_RESPONSE_LIMITS)) ? { kind: "consent_required" } : { kind: "forbidden" };
    }
    if (response.status === 503) return { kind: "unavailable" };
    if (!response.ok) return { kind: "failed" };
    const parsed = parse(await readBoundedJson(response, MANAGEMENT_RESPONSE_LIMITS));
    if (parsed === null) return { kind: "failed" };
    if (parsed.userId !== expected.userId || parsed.organizationId !== expected.organizationId) return { kind: "identity_mismatch" };
    return { kind: "ok", value: parsed };
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    return { kind: "failed" };
  }
}

const readMembers = (request: ManagementRequest, expected: ManagementIdentity, signal?: AbortSignal) =>
  readList(
    request,
    `${MEMBERS_PATH}/${encodeURIComponent(expected.organizationId)}/management/members`,
    expected,
    (value) => parseManagementMembersResponse(value, expected.userId, expected.organizationId),
    signal,
  );

const readInvitations = (request: ManagementRequest, expected: ManagementIdentity, signal?: AbortSignal) =>
  readList(
    request,
    `${MEMBERS_PATH}/${encodeURIComponent(expected.organizationId)}/invitations`,
    expected,
    (value) => parseManagementInvitationsResponse(value, expected.userId, expected.organizationId),
    signal,
  );

export type ManagementMembersFetchResult =
  | Readonly<{ kind: "ready"; members: readonly ManagementMember[] }>
  | Readonly<{ kind: "unauthorized" | "consent_required" | "forbidden" | "unavailable" | "failed" | "identity_mismatch" }>;

export async function fetchManagementMembers({ request, userId, organizationId, signal }: Readonly<{
  request: ManagementRequest;
  userId: string;
  organizationId: string;
  signal?: AbortSignal;
}>): Promise<ManagementMembersFetchResult> {
  if (!isIdentifier(userId) || !isIdentifier(organizationId)) return { kind: "identity_mismatch" };
  const members = await readMembers(request, { userId, organizationId }, signal);
  return members.kind === "ok" ? { kind: "ready", members: members.value.members } : { kind: members.kind };
}

export async function fetchManagement(
  request: ManagementRequest = apiFetch,
  expectedUserId: string,
  organizationId: string,
  signal?: AbortSignal,
): Promise<ManagementFetchResult> {
  if (!isIdentifier(expectedUserId) || !isIdentifier(organizationId)) return { kind: "identity_mismatch" };
  const expected = { userId: expectedUserId, organizationId };
  const [members, invitations] = await Promise.all([
    readMembers(request, expected, signal),
    readInvitations(request, expected, signal),
  ]);
  if (members.kind === "unauthorized" || invitations.kind === "unauthorized") return { kind: "unauthorized" };
  if (members.kind === "consent_required" || invitations.kind === "consent_required") return { kind: "consent_required" };
  if (members.kind === "forbidden" || invitations.kind === "forbidden") return { kind: "forbidden" };
  if (members.kind === "unavailable" || invitations.kind === "unavailable") return { kind: "unavailable" };
  if (members.kind === "failed" || invitations.kind === "failed") return { kind: "failed", message: MANAGEMENT_FETCH_ERROR_MESSAGE };
  if (members.kind !== "ok" || invitations.kind !== "ok") return { kind: "identity_mismatch" };
  return {
    kind: "ready",
    userId: expectedUserId,
    organizationId,
    members: members.value.members,
    invitations: invitations.value.invitations,
  };
}

function operationHeaders(operationId: string, includeBody: boolean): HeadersInit {
  return {
    "Idempotency-Key": operationId,
    ...(includeBody ? { "content-type": "application/json" } : {}),
  };
}

async function postMutation(
  request: ManagementRequest,
  path: string,
  method: "POST" | "PATCH" | "DELETE",
  operationId: string,
  body: unknown | undefined,
  signal?: AbortSignal,
  deliveryOperation = false,
): Promise<MutationResult> {
  try {
    const response = await request(path, {
      method,
      credentials: "same-origin",
      headers: operationHeaders(operationId, body !== undefined),
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      ...(signal ? { signal } : {}),
    });
    const payload = await readErrorBody(response);
    if (response.ok) return { kind: "ok", ...(payload.replayed === true ? { replayed: true } : {}) };
    if (response.status === 401) return { kind: "unauthorized" };
    if (response.status === 403) {
      if (isConsentRequiredCode(payload.code)) return { kind: "consent_required" };
      return payload.state === "invalid_or_wrong_account"
        ? { kind: "conflict", state: "invalid_or_wrong_account" }
        : { kind: "forbidden" };
    }
    if (response.status === 409) {
      return { kind: "conflict", state: managementConflictState(payload.state) };
    }
    if (response.status === 429) return { kind: "rate_limited" };
    if (response.status === 503) {
      return deliveryOperation && payload.code === "INVITATION_UNAVAILABLE"
        ? { kind: "delivery_unavailable" }
        : { kind: "unavailable" };
    }
    return { kind: "failed", message: "操作を完了できませんでした。" };
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    return { kind: "failed", message: "通信に失敗しました。接続を確認して再度お試しください。" };
  }
}

export function createOperationId(): string {
  return crypto.randomUUID();
}

export function createInvitation(
  request: ManagementRequest,
  organizationId: string,
  email: string,
  role: InvitationRole,
  operationId: string,
  signal?: AbortSignal,
): Promise<MutationResult> {
  return postMutation(
    request,
    `${MEMBERS_PATH}/${encodeURIComponent(organizationId)}/invitations`,
    "POST",
    operationId,
    { email, role },
    signal,
    true,
  );
}

export function resendInvitation(
  request: ManagementRequest,
  invitationId: string,
  operationId: string,
  signal?: AbortSignal,
): Promise<MutationResult> {
  return postMutation(request, `/api/v1/invitations/${encodeURIComponent(invitationId)}/resend`, "POST", operationId, undefined, signal, true);
}

export function revokeInvitation(
  request: ManagementRequest,
  invitationId: string,
  operationId: string,
  signal?: AbortSignal,
): Promise<MutationResult> {
  return postMutation(request, `/api/v1/invitations/${encodeURIComponent(invitationId)}`, "DELETE", operationId, undefined, signal);
}

export function changeMembershipRole(
  request: ManagementRequest,
  organizationId: string,
  membershipId: string,
  role: ManagementRole,
  operationId: string,
  signal?: AbortSignal,
): Promise<MutationResult> {
  return postMutation(
    request,
    `/api/v1/organizations/${encodeURIComponent(organizationId)}/members/${encodeURIComponent(membershipId)}/role`,
    "PATCH",
    operationId,
    { role, operationId },
    signal,
  );
}

export function exitMembership(
  request: ManagementRequest,
  organizationId: string,
  membershipId: string,
  operationId: string,
  signal?: AbortSignal,
): Promise<MutationResult> {
  return postMutation(
    request,
    `/api/v1/organizations/${encodeURIComponent(organizationId)}/members/${encodeURIComponent(membershipId)}`,
    "DELETE",
    operationId,
    { operationId },
    signal,
  );
}
