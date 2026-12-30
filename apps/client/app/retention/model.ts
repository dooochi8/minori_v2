import {
  CONSENT_REQUIRED_CODE,
  decodeRetentionCancellation,
  decodeRetentionChange,
  decodeRetentionPolicy,
  decodeRetentionPreview,
  isPublicApiError,
  isRetentionErrorCode,
  type ConversationRetentionDays,
  type RetentionChange,
  type RetentionErrorCode,
  type RetentionPolicy,
  type RetentionPreview,
} from "@minori/contracts";

import { isConsentRequiredCode } from "../api-mutation.js";
import { readBoundedJson } from "../bounded-json.js";
import { apiFetch } from "../platform/api-fetch.js";

export type RetentionRequest = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export type RetentionFailure = "signed_out" | "consent_required" | "forbidden" | "conflict" | "pending" | "applying" | "unavailable";

export type RetentionPolicyResult = Readonly<{ kind: "ready"; policy: RetentionPolicy }> | Readonly<{ kind: RetentionFailure }>;
export type RetentionPreviewResult = Readonly<{ kind: "ready"; preview: RetentionPreview }> | Readonly<{ kind: RetentionFailure }>;
export type RetentionChangeResult = Readonly<{ kind: "scheduled"; change: RetentionChange }> | Readonly<{ kind: RetentionFailure }>;
export type RetentionCancelResult = Readonly<{ kind: "cancelled" | "nothing_pending" }> | Readonly<{ kind: RetentionFailure }>;

const LIMITS = { maxBytes: 4_096, tooLargeError: "RETENTION_RESPONSE_TOO_LARGE", missingBodyError: "RETENTION_RESPONSE_MISSING" };

const JST_DATE_TIME = new Intl.DateTimeFormat("ja-JP", {
  year: "numeric", month: "long", day: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Tokyo",
});

export function formatRetentionDateTime(value: string): string {
  return `${JST_DATE_TIME.format(new Date(value))}（日本時間）`;
}

function policyPath(organizationId: string, suffix = ""): string {
  return `/api/v1/organizations/${encodeURIComponent(organizationId)}/retention-policy${suffix}`;
}

type RetentionRejectionCode = RetentionErrorCode | typeof CONSENT_REQUIRED_CODE;

function rejectionCodeOf(body: unknown): RetentionRejectionCode | null {
  if (!isPublicApiError(body)) return null;
  return body.code === CONSENT_REQUIRED_CODE || isRetentionErrorCode(body.code) ? body.code : null;
}

function failureFor(status: number, code: RetentionRejectionCode | null): RetentionFailure {
  if (code === "RETENTION_CHANGE_APPLYING") return "applying";
  if (code === "RETENTION_CHANGE_PENDING") return "pending";
  if (status === 401) return "signed_out";
  if (status === 403) return isConsentRequiredCode(code) ? "consent_required" : "forbidden";
  if (status === 409) return "conflict";
  return "unavailable";
}

async function send(request: RetentionRequest, path: string, init: RequestInit): Promise<Readonly<{ ok: true; body: unknown }> | Readonly<{ ok: false; status: number; code: RetentionRejectionCode | null }>> {
  const response = await request(path, { credentials: "same-origin", cache: "no-store", ...init });
  const body = await readBoundedJson(response, LIMITS).catch(() => null);
  if (response.ok) return { ok: true, body };
  return { ok: false, status: response.status, code: rejectionCodeOf(body) };
}

function changeInit(method: "POST" | "PATCH", idempotencyKey: string, days: ConversationRetentionDays): RequestInit {
  return {
    method,
    headers: { "idempotency-key": idempotencyKey, "content-type": "application/json" },
    body: JSON.stringify({ data_type: "conversation", days }),
  };
}

function cancelInit(idempotencyKey: string): RequestInit {
  return { method: "DELETE", headers: { "idempotency-key": idempotencyKey } };
}

export async function fetchRetentionPolicy(organizationId: string, signal: AbortSignal, request: RetentionRequest = apiFetch): Promise<RetentionPolicyResult> {
  const result = await send(request, policyPath(organizationId), { method: "GET", signal });
  if (!result.ok) return { kind: failureFor(result.status, result.code) };
  const policy = decodeRetentionPolicy(result.body);
  return policy === null || policy.organization_id !== organizationId ? { kind: "unavailable" } : { kind: "ready", policy };
}

export async function previewRetentionChange(organizationId: string, days: ConversationRetentionDays, request: RetentionRequest = apiFetch): Promise<RetentionPreviewResult> {
  const result = await send(request, policyPath(organizationId, "/preview"), changeInit("POST", crypto.randomUUID(), days));
  if (!result.ok) return { kind: failureFor(result.status, result.code) };
  const preview = decodeRetentionPreview(result.body);
  return preview === null ? { kind: "unavailable" } : { kind: "ready", preview };
}

export async function scheduleRetentionChange(organizationId: string, days: ConversationRetentionDays, idempotencyKey: string, request: RetentionRequest = apiFetch): Promise<RetentionChangeResult> {
  const result = await send(request, policyPath(organizationId), changeInit("PATCH", idempotencyKey, days));
  if (!result.ok) return { kind: failureFor(result.status, result.code) };
  const change = decodeRetentionChange(result.body);
  return change === null ? { kind: "unavailable" } : { kind: "scheduled", change };
}

export async function cancelRetentionChange(organizationId: string, idempotencyKey: string, request: RetentionRequest = apiFetch): Promise<RetentionCancelResult> {
  const result = await send(request, policyPath(organizationId, "/pending"), cancelInit(idempotencyKey));
  if (!result.ok) return { kind: failureFor(result.status, result.code) };
  const cancellation = decodeRetentionCancellation(result.body);
  if (cancellation === null) return { kind: "unavailable" };
  return { kind: cancellation.cancelled ? "cancelled" : "nothing_pending" };
}
