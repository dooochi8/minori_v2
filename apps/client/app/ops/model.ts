import {
  decodeOpsOrganizationFeatureSuspensions,
  decodeOpsOrganizationQuotaGrants,
  decodeOpsOverview,
  isPublicApiError,
  OPS_CHANGE_RESPONSE_MAX_BYTES,
  OPS_RESPONSE_MAX_BYTES,
  type Core6FeatureId,
  type OpsFeatureSuspensionChange,
  type OpsOrganizationFeatureSuspensions,
  type OpsOrganizationQuotaGrants,
  type ShownOpsOverview,
} from "@minori/contracts";

import { readBoundedJson } from "../bounded-json.js";
import { apiFetch } from "../platform/api-fetch.js";

export type OpsRequest = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export type OpsReadResult<T> = Readonly<{ kind: "ready"; value: T }> | Readonly<{ kind: "not_found" | "unavailable" }>;

export type OpsOverviewResult =
  | Readonly<{ kind: "ready"; overview: ShownOpsOverview }>
  | Readonly<{ kind: "not_found" | "unavailable" }>;

export async function readOps<T>(
  path: string,
  maxBytes: number,
  decode: (value: unknown) => T | null,
  request: OpsRequest,
  signal?: AbortSignal,
): Promise<OpsReadResult<T>> {
  const response = await request(path, {
    method: "GET", credentials: "same-origin", cache: "no-store", ...(signal === undefined ? {} : { signal }),
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    return { kind: response.status === 404 ? "not_found" : "unavailable" };
  }
  const value = decode(await readBoundedJson(response, {
    maxBytes, tooLargeError: "OPS_RESPONSE_TOO_LARGE", missingBodyError: "OPS_RESPONSE_MISSING",
  }).catch(() => null));
  return value === null ? { kind: "unavailable" } : { kind: "ready", value };
}

export async function fetchOpsOverview(
  operatorUserId: string,
  signal: AbortSignal,
  request: OpsRequest = apiFetch,
): Promise<OpsOverviewResult> {
  const read = await readOps("/api/v1/ops/overview", OPS_RESPONSE_MAX_BYTES, decodeOpsOverview, request, signal);
  if (read.kind !== "ready") return read;
  return read.value.operator_user_id === operatorUserId ? { kind: "ready", overview: read.value } : { kind: "unavailable" };
}

const LAST_DAY_FORMAT = new Intl.DateTimeFormat("ja-JP", { month: "long", day: "numeric", timeZone: "Asia/Tokyo" });

export function formatQuotaGrantLastDay(expiresAt: string): string {
  return `${LAST_DAY_FORMAT.format(new Date(Date.parse(expiresAt) - 1))}まで`;
}

export function formatOpsPeriod(period: string): string {
  const [year, month] = period.split("-");
  return `${Number(year)}年${Number(month)}月`;
}


export type OpsChangeResult<Changed> =
  | Readonly<{ kind: "changed"; organization: Changed }>
  | Readonly<{ kind: "refused"; message: string }>
  | Readonly<{ kind: "unavailable" }>;

export type FeatureSuspensionChangeResult = OpsChangeResult<OpsOrganizationFeatureSuspensions>;
export type QuotaGrantChangeResult = OpsChangeResult<OpsOrganizationQuotaGrants>;

const CHANGE_LIMITS = {
  maxBytes: OPS_CHANGE_RESPONSE_MAX_BYTES,
  tooLargeError: "OPS_CHANGE_RESPONSE_TOO_LARGE",
  missingBodyError: "OPS_CHANGE_RESPONSE_MISSING",
};

const REFUSAL_CODES: ReadonlySet<string> = new Set([
  "FEATURE_SUSPENSION_UNCHANGED", "INVALID_OPS_CHANGE_REASON", "ORGANIZATION_NOT_FOUND", "FEATURE_NOT_FOUND",
  "INVALID_QUOTA_GRANT", "ORGANIZATION_INACTIVE", "QUOTA_GRANT_LIMIT_REACHED", "QUOTA_GRANT_NOT_FOUND", "QUOTA_GRANT_INACTIVE",
]);

function refusalMessage(body: unknown): string | null {
  return isPublicApiError(body) && REFUSAL_CODES.has(body.code) ? body.message : null;
}

async function postOpsChange<Changed extends Readonly<{ organization_id: string }>>(
  organizationId: string,
  path: string,
  body: unknown,
  decode: (value: unknown) => Changed | null,
  request: OpsRequest,
): Promise<OpsChangeResult<Changed>> {
  const response = await request(
    `/api/v1/ops/organizations/${encodeURIComponent(organizationId)}/${path}`,
    { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(body) },
  );
  const parsed = await readBoundedJson(response, CHANGE_LIMITS).catch(() => null);
  const changed = response.ok ? decode(parsed) : null;
  if (changed?.organization_id === organizationId) return { kind: "changed", organization: changed };
  const message = response.ok ? null : refusalMessage(parsed);
  return message === null ? { kind: "unavailable" } : { kind: "refused", message };
}

export function changeFeatureSuspension(
  organizationId: string,
  featureId: Core6FeatureId,
  change: OpsFeatureSuspensionChange,
  reason: string,
  request: OpsRequest = apiFetch,
): Promise<FeatureSuspensionChangeResult> {
  return postOpsChange(organizationId, `features/${featureId}/${change}`, { reason }, decodeOpsOrganizationFeatureSuspensions, request);
}

export function createQuotaGrant(
  organizationId: string,
  featureId: Core6FeatureId,
  grant: Readonly<{ userCredits: number; expiresOn: string; reason: string }>,
  request: OpsRequest = apiFetch,
): Promise<QuotaGrantChangeResult> {
  return postOpsChange(organizationId, `features/${featureId}/quota-grants`,
    { user_credits: grant.userCredits, expires_on: grant.expiresOn, reason: grant.reason }, decodeOpsOrganizationQuotaGrants, request);
}

export function revokeQuotaGrant(
  organizationId: string,
  grantId: string,
  reason: string,
  request: OpsRequest = apiFetch,
): Promise<QuotaGrantChangeResult> {
  return postOpsChange(organizationId, `quota-grants/${encodeURIComponent(grantId)}/revoke`, { reason },
    decodeOpsOrganizationQuotaGrants, request);
}
