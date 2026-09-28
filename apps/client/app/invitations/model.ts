export const MEMBERS_PATH = "/api/v1/organizations";
export const MANAGEMENT_LIST_MAX_ITEMS = 128;
export const MANAGEMENT_IDENTIFIER_MAX_LENGTH = 128;
export const MANAGEMENT_NAME_MAX_LENGTH = 256;
export const MANAGEMENT_EMAIL_MAX_LENGTH = 254;
export const MANAGEMENT_RESPONSE_MAX_BYTES = 128 * 1024;

export const MANAGEMENT_FETCH_ERROR_MESSAGE =
  "園の管理情報を取得できませんでした。時間をおいて再度お試しください。";

export type ManagementRole = "owner" | "admin" | "member";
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
  | Readonly<{ kind: "forbidden" }>
  | Readonly<{ kind: "unavailable" }>
  | Readonly<{ kind: "identity_mismatch" }>
  | Readonly<{ kind: "failed"; message: string }>;

export type MutationResult =
  | Readonly<{ kind: "ok"; replayed?: boolean }>
  | Readonly<{ kind: "unauthorized" }>
  | Readonly<{ kind: "forbidden" }>
  | Readonly<{ kind: "conflict"; state?: "expired" | "wrong_email" | "invalid_or_wrong_account" | "already_member" | "revoked" | "accepted" | "unknown" }>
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
  return value === "owner" || value === "admin" || value === "member";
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
    candidate.userId !== expectedUserId ||
    candidate.organizationId !== expectedOrganizationId ||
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
  return { userId: expectedUserId, organizationId: expectedOrganizationId, members };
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
    candidate.userId !== expectedUserId ||
    candidate.organizationId !== expectedOrganizationId ||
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
  return { userId: expectedUserId, organizationId: expectedOrganizationId, invitations };
}

async function readBoundedJson(response: Response): Promise<unknown> {
  const declaredLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > MANAGEMENT_RESPONSE_MAX_BYTES) {
    throw new Error("MANAGEMENT_RESPONSE_TOO_LARGE");
  }
  if (!response.body) throw new Error("MANAGEMENT_RESPONSE_BODY_MISSING");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let receivedBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      receivedBytes += value.byteLength;
      if (receivedBytes > MANAGEMENT_RESPONSE_MAX_BYTES) {
        await reader.cancel("MANAGEMENT_RESPONSE_TOO_LARGE").catch(() => undefined);
        throw new Error("MANAGEMENT_RESPONSE_TOO_LARGE");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(receivedBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown;
}

async function readErrorBody(response: Response): Promise<Record<string, unknown>> {
  try {
    const value = await readBoundedJson(response);
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? value as Record<string, unknown>
      : {};
  } catch {
    return {};
  }
}

async function readList(
  request: ManagementRequest,
  path: string,
  expectedUserId: string,
  expectedOrganizationId: string,
  signal?: AbortSignal,
): Promise<
  | Readonly<{ kind: "members"; value: NonNullable<ReturnType<typeof parseManagementMembersResponse>> }>
  | Readonly<{ kind: "invitations"; value: NonNullable<ReturnType<typeof parseManagementInvitationsResponse>> }>
  | Readonly<{ kind: "unauthorized" | "forbidden" | "unavailable" | "failed" }>
> {
  try {
    const response = await request(path, {
      method: "GET",
      credentials: "same-origin",
      ...(signal ? { signal } : {}),
    });
    if (response.status === 401) return { kind: "unauthorized" };
    if (response.status === 403) return { kind: "forbidden" };
    if (response.status === 503) return { kind: "unavailable" };
    if (!response.ok) return { kind: "failed" };
    const value = await readBoundedJson(response);
    if (path.endsWith("/members")) {
      const parsed = parseManagementMembersResponse(value, expectedUserId, expectedOrganizationId);
      return parsed === null ? { kind: "failed" } : { kind: "members", value: parsed };
    }
    const parsed = parseManagementInvitationsResponse(value, expectedUserId, expectedOrganizationId);
    return parsed === null ? { kind: "failed" } : { kind: "invitations", value: parsed };
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    return { kind: "failed" };
  }
}

export async function fetchManagement(
  request: ManagementRequest = fetch,
  expectedUserId: string,
  organizationId: string,
  signal?: AbortSignal,
): Promise<ManagementFetchResult> {
  if (!isIdentifier(expectedUserId) || !isIdentifier(organizationId)) return { kind: "identity_mismatch" };
  const [members, invitations] = await Promise.all([
    readList(request, `${MEMBERS_PATH}/${encodeURIComponent(organizationId)}/members`, expectedUserId, organizationId, signal),
    readList(request, `${MEMBERS_PATH}/${encodeURIComponent(organizationId)}/invitations`, expectedUserId, organizationId, signal),
  ]);
  if (members.kind === "unauthorized" || invitations.kind === "unauthorized") return { kind: "unauthorized" };
  if (members.kind === "forbidden" || invitations.kind === "forbidden") return { kind: "forbidden" };
  if (members.kind === "unavailable" || invitations.kind === "unavailable") return { kind: "unavailable" };
  if (members.kind !== "members" || invitations.kind !== "invitations") return { kind: "failed", message: MANAGEMENT_FETCH_ERROR_MESSAGE };
  if (
    members.value.userId !== expectedUserId ||
    members.value.organizationId !== organizationId ||
    invitations.value.userId !== expectedUserId ||
    invitations.value.organizationId !== organizationId
  ) return { kind: "identity_mismatch" };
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
      return payload.state === "invalid_or_wrong_account"
        ? { kind: "conflict", state: "invalid_or_wrong_account" }
        : { kind: "forbidden" };
    }
    if (response.status === 409) {
      const state = payload.state;
      return {
        kind: "conflict",
        state: state === "expired" || state === "wrong_email" || state === "invalid_or_wrong_account" || state === "already_member" || state === "revoked" || state === "accepted"
          ? state
          : "unknown",
      };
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

export function acceptInvitation(
  request: ManagementRequest,
  invitationId: string,
  token: string,
  operationId: string,
  signal?: AbortSignal,
): Promise<MutationResult> {
  return postMutation(
    request,
    `/api/v1/invitations/${encodeURIComponent(invitationId)}/accept`,
    "POST",
    operationId,
    { token },
    signal,
  );
}
