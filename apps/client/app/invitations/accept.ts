export const ACCEPT_RESPONSE_MAX_BYTES = 16 * 1024;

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
  | Readonly<{ kind: "ok"; replayed?: boolean }>
  | Readonly<{ kind: "unauthorized" }>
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function conflictState(value: unknown): InvitationConflictState {
  for (const state of CONFLICT_STATES) {
    if (state === value) return state;
  }
  return "unknown";
}

async function readBoundedJson(response: Response): Promise<unknown> {
  const declaredLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > ACCEPT_RESPONSE_MAX_BYTES) {
    throw new Error("ACCEPT_RESPONSE_TOO_LARGE");
  }
  if (!response.body) throw new Error("ACCEPT_RESPONSE_BODY_MISSING");

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let receivedBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      receivedBytes += value.byteLength;
      if (receivedBytes > ACCEPT_RESPONSE_MAX_BYTES) {
        await reader.cancel("ACCEPT_RESPONSE_TOO_LARGE").catch(() => undefined);
        throw new Error("ACCEPT_RESPONSE_TOO_LARGE");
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
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  return JSON.parse(text) as unknown;
}

async function readPayload(response: Response): Promise<Record<string, unknown> | null> {
  try {
    const value = await readBoundedJson(response);
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

export function createOperationId(): string {
  return crypto.randomUUID();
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
      return payload?.state === "invalid_or_wrong_account"
        ? { kind: "conflict", state: "invalid_or_wrong_account" }
        : { kind: "forbidden" };
    }
    if (response.status === 409) return { kind: "conflict", state: conflictState(payload?.state) };
    if (response.ok) {
      if (payload === null) return { kind: "failed", message: "操作を完了できませんでした。" };
      return { kind: "ok", ...(payload.replayed === true ? { replayed: true } : {}) };
    }
    return { kind: "failed", message: "操作を完了できませんでした。" };
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    return { kind: "failed", message: "通信に失敗しました。接続を確認して再度お試しください。" };
  }
}
