import {
  isCreatedSupportGrant,
  isOneOf,
  isPublicApiError,
  isSupportGrantList,
  isSupportGrantRevocation,
  SUPPORT_GRANT_ERROR_CODES,
  SUPPORT_GRANT_LIST_MAX_BYTES,
  SUPPORT_GRANT_MAX_MS,
  type CreatedSupportGrant,
  type SupportGrant,
  type SupportGrantInput,
  type SupportResourceType,
} from "@minori/contracts";

import { isConsentRequiredCode, jsonMutationInit } from "../api-mutation.js";
import { readBoundedJson } from "../bounded-json.js";
import { TERMS_CONSENT_REQUIRED_MESSAGE } from "../consent/required-copy.js";

export type SupportAccessRequest = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export type SupportAccessResult<T> =
  | Readonly<{ kind: "ready"; value: T }>
  | Readonly<{ kind: "refused"; code: string; message: string }>
  | Readonly<{ kind: "unavailable" }>;

const LIMITS = {
  maxBytes: SUPPORT_GRANT_LIST_MAX_BYTES,
  tooLargeError: "SUPPORT_ACCESS_RESPONSE_TOO_LARGE",
  missingBodyError: "SUPPORT_ACCESS_RESPONSE_MISSING",
};

const HOUR_MS = 3_600_000;
const DEVICE_CLOCK_MARGIN_MS = 5 * 60_000;

export const SUPPORT_GRANT_PERIODS = [
  { id: "day", label: "24時間", ms: 24 * HOUR_MS },
  { id: "three-days", label: "3日", ms: 72 * HOUR_MS },
  { id: "week", label: "7日", ms: SUPPORT_GRANT_MAX_MS - DEVICE_CLOCK_MARGIN_MS },
] as const;
export type SupportGrantPeriod = (typeof SUPPORT_GRANT_PERIODS)[number];

export interface SupportGrantTarget {
  readonly resourceType: SupportResourceType;
  readonly resourceId: string;
}

export function grantsCovering(grants: readonly SupportGrant[], target: SupportGrantTarget): readonly SupportGrant[] {
  return grants.filter((grant) => grant.resource_type === target.resourceType && grant.resource_ids.includes(target.resourceId));
}

function refusal<T>(status: number, body: unknown): SupportAccessResult<T> {
  if (status === 401) {
    return { kind: "refused", code: "VERIFIED_SESSION_REQUIRED", message: "ログインの有効期限が切れています。もう一度ログインしてからお試しください。" };
  }
  if (!isPublicApiError(body)) return { kind: "unavailable" };
  if (isConsentRequiredCode(body.code)) return { kind: "refused", code: body.code, message: TERMS_CONSENT_REQUIRED_MESSAGE };
  if (!isOneOf(SUPPORT_GRANT_ERROR_CODES, body.code) || body.code === "SUPPORT_GRANT_UNAVAILABLE") return { kind: "unavailable" };
  return { kind: "refused", code: body.code, message: body.message };
}

async function send<T>(
  request: SupportAccessRequest,
  path: string,
  init: RequestInit,
  isExpected: (value: unknown) => value is T,
): Promise<SupportAccessResult<T>> {
  const response = await request(path, { credentials: "same-origin", cache: "no-store", ...init });
  const body = await readBoundedJson(response, LIMITS).catch(() => null);
  if (!response.ok) return refusal(response.status, body);
  return isExpected(body) ? { kind: "ready", value: body } : { kind: "unavailable" };
}

export async function fetchSupportGrants(
  organizationId: string,
  signal: AbortSignal,
  request: SupportAccessRequest,
): Promise<SupportAccessResult<readonly SupportGrant[]>> {
  const path = `/api/v1/organizations/${encodeURIComponent(organizationId)}/support-access-grants`;
  const listed = await send(request, path, { method: "GET", signal }, isSupportGrantList);
  if (listed.kind !== "ready") return listed;
  return listed.value.organization_id === organizationId ? { kind: "ready", value: listed.value.grants } : { kind: "unavailable" };
}

export function createSupportGrant(
  input: SupportGrantInput,
  idempotencyKey: string,
  request: SupportAccessRequest,
): Promise<SupportAccessResult<CreatedSupportGrant>> {
  return send(request, "/api/v1/support-access-grants", jsonMutationInit(input, idempotencyKey), isCreatedSupportGrant);
}

export async function revokeSupportGrant(
  grantId: string,
  request: SupportAccessRequest,
): Promise<SupportAccessResult<{ readonly revoked: boolean }>> {
  return send(request, `/api/v1/support-access-grants/${encodeURIComponent(grantId)}`, {
    method: "DELETE", headers: { "idempotency-key": crypto.randomUUID() },
  }, isSupportGrantRevocation);
}
