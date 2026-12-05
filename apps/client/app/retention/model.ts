import {
  decodeRetentionCancellation,
  decodeRetentionChange,
  decodeRetentionPolicy,
  decodeRetentionPreview,
  isPublicApiError,
  type ConversationRetentionDays,
  type RetentionChange,
  type RetentionPolicy,
  type RetentionPreview,
} from "@minori/contracts";

import { readBoundedJson } from "../bounded-json.js";

export type RetentionRequest = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export type RetentionFailure = "signed_out" | "forbidden" | "conflict" | "applying" | "unavailable";

export type RetentionPolicyResult = Readonly<{ kind: "ready"; policy: RetentionPolicy }> | Readonly<{ kind: RetentionFailure }>;
export type RetentionPreviewResult = Readonly<{ kind: "ready"; preview: RetentionPreview }> | Readonly<{ kind: RetentionFailure }>;
export type RetentionChangeResult = Readonly<{ kind: "scheduled"; change: RetentionChange }> | Readonly<{ kind: RetentionFailure | "pending" }>;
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

function failureFor(status: number, code: string | null = null): RetentionFailure {
  if (code === "RETENTION_CHANGE_APPLYING") return "applying";
  if (status === 401) return "signed_out";
  if (status === 403) return "forbidden";
  if (status === 409) return "conflict";
  return "unavailable";
}

async function send(request: RetentionRequest, path: string, init: RequestInit): Promise<Readonly<{ ok: true; body: unknown }> | Readonly<{ ok: false; status: number; code: string | null }>> {
  const response = await request(path, { credentials: "same-origin", cache: "no-store", ...init });
  const body = await readBoundedJson(response, LIMITS).catch(() => null);
  if (response.ok) return { ok: true, body };
  return { ok: false, status: response.status, code: isPublicApiError(body) ? body.code : null };
}

function mutationInit(method: "POST" | "PATCH" | "DELETE", idempotencyKey: string, days?: ConversationRetentionDays): RequestInit {
  return {
    method,
    headers: { "idempotency-key": idempotencyKey, ...(days === undefined ? {} : { "content-type": "application/json" }) },
    ...(days === undefined ? {} : { body: JSON.stringify({ data_type: "conversation", days }) }),
  };
}

export async function fetchRetentionPolicy(organizationId: string, signal: AbortSignal, request: RetentionRequest = fetch): Promise<RetentionPolicyResult> {
  const result = await send(request, policyPath(organizationId), { method: "GET", signal });
  if (!result.ok) return { kind: failureFor(result.status) };
  const policy = decodeRetentionPolicy(result.body);
  return policy === null || policy.organization_id !== organizationId ? { kind: "unavailable" } : { kind: "ready", policy };
}

export async function previewRetentionChange(organizationId: string, days: ConversationRetentionDays, request: RetentionRequest = fetch): Promise<RetentionPreviewResult> {
  const result = await send(request, policyPath(organizationId, "/preview"), mutationInit("POST", crypto.randomUUID(), days));
  if (!result.ok) return { kind: failureFor(result.status, result.code) };
  const preview = decodeRetentionPreview(result.body);
  return preview === null ? { kind: "unavailable" } : { kind: "ready", preview };
}

export async function scheduleRetentionChange(organizationId: string, days: ConversationRetentionDays, idempotencyKey: string, request: RetentionRequest = fetch): Promise<RetentionChangeResult> {
  const result = await send(request, policyPath(organizationId), mutationInit("PATCH", idempotencyKey, days));
  if (!result.ok) return { kind: result.code === "RETENTION_CHANGE_PENDING" ? "pending" : failureFor(result.status, result.code) };
  const change = decodeRetentionChange(result.body);
  return change === null ? { kind: "unavailable" } : { kind: "scheduled", change };
}

export async function cancelRetentionChange(organizationId: string, idempotencyKey: string, request: RetentionRequest = fetch): Promise<RetentionCancelResult> {
  const result = await send(request, policyPath(organizationId, "/pending"), mutationInit("DELETE", idempotencyKey));
  if (!result.ok) return { kind: failureFor(result.status, result.code) };
  const cancellation = decodeRetentionCancellation(result.body);
  if (cancellation === null) return { kind: "unavailable" };
  return { kind: cancellation.cancelled ? "cancelled" : "nothing_pending" };
}
