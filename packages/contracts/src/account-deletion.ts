import { ROLE_LABELS } from "./labels.js";
import { hasExactKeys, isRecord } from "./record.js";
import { holdsUnknownId, isApiIdentifier, isUtcTimestamp, skipRowsWithUnknownIds } from "./wire.js";

export const ACCOUNT_DELETION_GRACE_DAYS = 30;
export const ACCOUNT_DELETION_REAUTHENTICATION_MINUTES = 5;
export const ACCOUNT_DELETION_PENDING_CODE = "ACCOUNT_DELETION_PENDING";
export const REAUTHENTICATION_REQUIRED_CODE = "REAUTHENTICATION_REQUIRED";
export const LAST_OWNER_DELETION_FORBIDDEN_CODE = "LAST_OWNER_DELETION_FORBIDDEN";
export const DELETION_CANCEL_EXPIRED_CODE = "DELETION_CANCEL_EXPIRED";
export const LAST_OWNER_DELETION_MESSAGE = `ほかに${ROLE_LABELS.owner}がいない園があるため削除できません。先にほかの人を${ROLE_LABELS.owner}にしてください。`;

export const DELETION_SCOPES = ["account", "organization", "conversation"] as const;
export type DeletionScope = (typeof DELETION_SCOPES)[number];

export interface AccountDeletionInput {
  readonly scope: "account";
  readonly resource_id: string;
}

export type DeletionInputValidation =
  | Readonly<{ ok: true; value: AccountDeletionInput }>
  | Readonly<{ ok: false; reason: "invalid" | "unsupported_scope" }>;

export function validateDeletionInput(input: unknown): DeletionInputValidation {
  if (!isRecord(input) || !hasExactKeys(input, ["scope", "resource_id"])) return { ok: false, reason: "invalid" };
  const { scope, resource_id: resourceId } = input;
  if (!DELETION_SCOPES.some((known) => known === scope) || !isApiIdentifier(resourceId)) {
    return { ok: false, reason: "invalid" };
  }
  if (scope !== "account") return { ok: false, reason: "unsupported_scope" };
  return { ok: true, value: { scope, resource_id: resourceId } };
}

export type DeletionJob =
  | Readonly<{ id: string; status: "pending"; expires_at: string }>
  | Readonly<{ id: string; status: "cancelled"; expires_at: null }>;

export interface DeletionRequest {
  readonly id: string;
  readonly scope: "account";
  readonly status: "pending";
  readonly requested_at: string;
  readonly cancel_deadline: string;
}

export interface DeletionRequestList {
  readonly items: readonly DeletionRequest[];
}

export function decodeDeletionJob(value: unknown): DeletionJob | null {
  if (!isRecord(value) || !hasExactKeys(value, ["id", "status", "expires_at"])) return null;
  const { id, status, expires_at: expiresAt } = value;
  if (!isApiIdentifier(id)) return null;
  if (status === "pending" && isUtcTimestamp(expiresAt)) return { id, status, expires_at: expiresAt };
  if (status === "cancelled" && expiresAt === null) return { id, status, expires_at: null };
  return null;
}

function decodeDeletionRequest(value: unknown): DeletionRequest | null {
  if (!isRecord(value) || !hasExactKeys(value, ["id", "scope", "status", "requested_at", "cancel_deadline"])) return null;
  const { id, scope, status, requested_at: requestedAt, cancel_deadline: cancelDeadline } = value;
  if (!isApiIdentifier(id) || scope !== "account" || status !== "pending") return null;
  if (!isUtcTimestamp(requestedAt) || !isUtcTimestamp(cancelDeadline) || cancelDeadline <= requestedAt) return null;
  return { id, scope, status, requested_at: requestedAt, cancel_deadline: cancelDeadline };
}

export function decodeDeletionRequestList(value: unknown): DeletionRequestList | null {
  if (!isRecord(value) || !hasExactKeys(value, ["items"]) || !Array.isArray(value.items)) return null;
  const { rows } = skipRowsWithUnknownIds(value.items, (row) => holdsUnknownId(row, { scope: (scope) => scope === "account" }));
  const items: DeletionRequest[] = [];
  for (const item of rows) {
    const decoded = decodeDeletionRequest(item);
    if (decoded === null) return null;
    items.push(decoded);
  }
  return { items };
}
