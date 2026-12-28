import { isRecord } from "@minori/contracts";
import { isConsentRequiredCode } from "../api-mutation.js";

import { readBoundedJson } from "../bounded-json.js";

export const ACCEPT_RESPONSE_MAX_BYTES = 16 * 1024;
const ACCEPT_RESPONSE_LIMITS = {
  maxBytes: ACCEPT_RESPONSE_MAX_BYTES,
  tooLargeError: "ACCEPT_RESPONSE_TOO_LARGE",
  missingBodyError: "ACCEPT_RESPONSE_BODY_MISSING",
};

export type InvitationRequest = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

export type InvitationConflictState =
  | "expired"
  | "wrong_email"
  | "invalid_or_wrong_account"
  | "already_member"
  | "revoked"
  | "accepted"
  | "unknown";

export type InvitationMutationResult =
  | Readonly<{ kind: "ok"; organizationId: string | null; replayed?: boolean }>
  | Readonly<{ kind: "unauthorized" }>
  | Readonly<{ kind: "consent_required" }>
  | Readonly<{ kind: "forbidden" }>
  | Readonly<{ kind: "conflict"; state: InvitationConflictState }>
  | Readonly<{ kind: "rate_limited" }>
  | Readonly<{ kind: "unavailable" }>
  | Readonly<{ kind: "failed"; message: string }>;

const CONFLICT_STATES = [
  "expired",
  "wrong_email",
  "invalid_or_wrong_account",
  "already_member",
  "revoked",
  "accepted",
] as const;

function conflictState(value: unknown): InvitationConflictState {
  for (const state of CONFLICT_STATES) {
    if (state === value) return state;
  }
  return "unknown";
}

async function readPayload(response: Response): Promise<Record<string, unknown> | null> {
  try {
    const value = await readBoundedJson(response, ACCEPT_RESPONSE_LIMITS);
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

export async function acceptInvitation(
  request: InvitationRequest,
  invitationId: string,
  token: string,
  operationId: string,
  signal?: AbortSignal,
): Promise<InvitationMutationResult> {
  try {
    const response = await request(
      `/api/v1/invitations/${encodeURIComponent(invitationId)}/accept`,
      {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "Idempotency-Key": operationId,
          "content-type": "application/json",
        },
        body: JSON.stringify({ token }),
        ...(signal ? { signal } : {}),
      },
    );
    if (response.status === 401) return { kind: "unauthorized" };
    if (response.status === 429) return { kind: "rate_limited" };
    if (response.status === 503) return { kind: "unavailable" };
    const payload = await readPayload(response);
    if (response.status === 403) {
      if (isConsentRequiredCode(payload?.code)) return { kind: "consent_required" };
      return payload?.state === "invalid_or_wrong_account"
        ? { kind: "conflict", state: "invalid_or_wrong_account" }
        : { kind: "forbidden" };
    }
    if (response.status === 409) return { kind: "conflict", state: conflictState(payload?.state) };
    if (response.ok) {
      if (payload === null) return { kind: "failed", message: "操作を完了できませんでした。" };
      return {
        kind: "ok",
        organizationId: typeof payload.organization_id === "string" ? payload.organization_id : null,
        ...(payload.replayed === true ? { replayed: true } : {}),
      };
    }
    return { kind: "failed", message: "操作を完了できませんでした。" };
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    return { kind: "failed", message: "通信に失敗しました。接続を確認して再度お試しください。" };
  }
}
