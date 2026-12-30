import {
  isOpsOrganizationFeatureSuspensions,
  isOpsOrganizationQuotaGrants,
  isOpsOverview,
  isPublicApiError,
  OPS_CHANGE_RESPONSE_MAX_BYTES,
  OPS_RESPONSE_MAX_BYTES,
  type Core6FeatureId,
  type OpsFeatureSuspensionChange,
  type OpsOrganizationFeatureSuspensions,
  type OpsOrganizationQuotaGrants,
  type OpsOverview,
} from "@minori/contracts";

import { readBoundedJson } from "../bounded-json.js";
import { apiFetch } from "../platform/api-fetch.js";

export type OpsRequest = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export type OpsOverviewResult =
  | Readonly<{ kind: "ready"; overview: OpsOverview }>
  | Readonly<{ kind: "not_found" | "unavailable" }>;

const OVERVIEW_LIMITS = {
  maxBytes: OPS_RESPONSE_MAX_BYTES,
  tooLargeError: "OPS_RESPONSE_TOO_LARGE",
  missingBodyError: "OPS_RESPONSE_MISSING",
};

export async function fetchOpsOverview(
  operatorUserId: string,
  signal: AbortSignal,
  request: OpsRequest = apiFetch,
): Promise<OpsOverviewResult> {
  const response = await request("/api/v1/ops/overview", {
    method: "GET", credentials: "same-origin", cache: "no-store", signal,
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    return { kind: response.status === 404 ? "not_found" : "unavailable" };
  }
  const value = await readBoundedJson(response, OVERVIEW_LIMITS).catch(() => null);
  if (!isOpsOverview(value) || value.operator_user_id !== operatorUserId) return { kind: "unavailable" };
  return { kind: "ready", overview: value };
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
  isChanged: (value: unknown) => value is Changed,
  request: OpsRequest,
): Promise<OpsChangeResult<Changed>> {
  const response = await request(
    `/api/v1/ops/organizations/${encodeURIComponent(organizationId)}/${path}`,
    { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(body) },
  );
  const parsed = await readBoundedJson(response, CHANGE_LIMITS).catch(() => null);
  if (response.ok && isChanged(parsed) && parsed.organization_id === organizationId) {
    return { kind: "changed", organization: parsed };
  }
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
  return postOpsChange(organizationId, `features/${featureId}/${change}`, { reason }, isOpsOrganizationFeatureSuspensions, request);
}

export function createQuotaGrant(
  organizationId: string,
  featureId: Core6FeatureId,
  grant: Readonly<{ userCredits: number; expiresOn: string; reason: string }>,
  request: OpsRequest = apiFetch,
): Promise<QuotaGrantChangeResult> {
  return postOpsChange(organizationId, `features/${featureId}/quota-grants`,
    { user_credits: grant.userCredits, expires_on: grant.expiresOn, reason: grant.reason }, isOpsOrganizationQuotaGrants, request);
}

export function revokeQuotaGrant(
  organizationId: string,
  grantId: string,
  reason: string,
  request: OpsRequest = apiFetch,
): Promise<QuotaGrantChangeResult> {
  return postOpsChange(organizationId, `quota-grants/${encodeURIComponent(grantId)}/revoke`, { reason },
    isOpsOrganizationQuotaGrants, request);
}
