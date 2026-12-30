import {
  ACCOUNT_DELETION_GRACE_DAYS,
  decodeDeletionJob,
  decodeDeletionRequestList,
  DELETION_CANCEL_EXPIRED_CODE,
  LAST_OWNER_DELETION_FORBIDDEN_CODE,
  REAUTHENTICATION_REQUIRED_CODE,
  type DeletionRequest,
} from "@minori/contracts";
import { readBoundedJson } from "../bounded-json.js";
import { jsonMutationInit, readRejectionCode } from "../api-mutation.js";
import { apiFetch } from "../platform/api-fetch.js";

export type DeletionRequestFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export type AccountDeletionResult =
  | Readonly<{ kind: "accepted"; cancelDeadline: string }>
  | Readonly<{ kind: "reauthentication_required" | "last_owner" | "signed_out" | "failed" }>;

export type PendingDeletionResult =
  | Readonly<{ kind: "ready"; request: DeletionRequest | null }>
  | Readonly<{ kind: "signed_out" | "unavailable" }>;

export type CancelDeletionResult = "cancelled" | "expired" | "signed_out" | "failed";

const DELETION_RESPONSE_LIMITS = {
  maxBytes: 4 * 1024,
  tooLargeError: "DELETION_RESPONSE_TOO_LARGE",
  missingBodyError: "DELETION_RESPONSE_MISSING",
};

export const ACCOUNT_DELETION_SUMMARY =
  `削除を依頼すると、すべての端末からすぐにログアウトし、あなたの結果・下書き・園へ共有したものは、あなたにも園の人にも見えなくなります。${ACCOUNT_DELETION_GRACE_DAYS}日のあいだはログインし直せば取り消せます。${ACCOUNT_DELETION_GRACE_DAYS}日を過ぎると、園へ共有したものを含めて完全に消え、元に戻せません。`;

function rejectionCode(response: Response): Promise<string | null> {
  return readRejectionCode(response, DELETION_RESPONSE_LIMITS);
}

export async function requestAccountDeletion(
  userId: string,
  request: DeletionRequestFetch = apiFetch,
): Promise<AccountDeletionResult> {
  const response = await request("/api/v1/deletion-requests", jsonMutationInit({ scope: "account", resource_id: userId }));
  if (response.status === 401) return { kind: "signed_out" };
  if (response.status === 403) {
    const code = await rejectionCode(response);
    if (code === REAUTHENTICATION_REQUIRED_CODE) return { kind: "reauthentication_required" };
    return { kind: code === LAST_OWNER_DELETION_FORBIDDEN_CODE ? "last_owner" : "failed" };
  }
  if (response.status !== 202) return { kind: "failed" };
  const job = decodeDeletionJob(await readBoundedJson(response, DELETION_RESPONSE_LIMITS));
  return job?.status === "pending" ? { kind: "accepted", cancelDeadline: job.expires_at } : { kind: "failed" };
}

export async function fetchPendingDeletion(
  signal: AbortSignal,
  request: DeletionRequestFetch = apiFetch,
): Promise<PendingDeletionResult> {
  const response = await request("/api/v1/deletion-requests", {
    method: "GET",
    credentials: "same-origin",
    cache: "no-store",
    signal,
  });
  if (response.status === 401) return { kind: "signed_out" };
  if (!response.ok) return { kind: "unavailable" };
  const list = decodeDeletionRequestList(await readBoundedJson(response, DELETION_RESPONSE_LIMITS));
  return list === null ? { kind: "unavailable" } : { kind: "ready", request: list.items[0] ?? null };
}

export async function cancelAccountDeletion(
  requestId: string,
  request: DeletionRequestFetch = apiFetch,
): Promise<CancelDeletionResult> {
  const response = await request(`/api/v1/deletion-requests/${encodeURIComponent(requestId)}/cancel`, jsonMutationInit({}));
  if (response.status === 401) return "signed_out";
  if (response.status === 409) return (await rejectionCode(response)) === DELETION_CANCEL_EXPIRED_CODE ? "expired" : "failed";
  if (!response.ok) return "failed";
  return decodeDeletionJob(await readBoundedJson(response, DELETION_RESPONSE_LIMITS))?.status === "cancelled" ? "cancelled" : "failed";
}

export function formatDeletionDeadline(value: string): string {
  return new Intl.DateTimeFormat("ja-JP", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

export function deletionAcceptedMessage(cancelDeadline: string): string {
  return `アカウントの削除を受け付け、ログアウトしました。${formatDeletionDeadline(cancelDeadline)}までは、ログインし直すと取り消せます。`;
}
