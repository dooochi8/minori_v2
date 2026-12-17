import {
  isOpsOrganizationFeatureSuspensions,
  isOpsOrganizationQuotaGrants,
  isOpsOverview,
  isPublicApiError,
  OPS_FEATURE_SUSPENSION_RESPONSE_MAX_BYTES,
  OPS_RESPONSE_MAX_BYTES,
  type Core6FeatureId,
  type OpsFeatureSuspensionChange,
  type OpsOrganizationFeatureSuspensions,
  type OpsOrganizationQuotaGrants,
  type OpsOverview,
} from "@minori/contracts";

import { readBoundedJson } from "../bounded-json.js";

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
  request: OpsRequest = fetch,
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

export function formatOpsPeriod(period: string): string {
  const [year, month] = period.split("-");
  return `${Number(year)}年${Number(month)}月`;
}


export type FeatureSuspensionChangeResult =
  | Readonly<{ kind: "changed"; organization: OpsOrganizationFeatureSuspensions }>
  | Readonly<{ kind: "refused"; message: string }>
  | Readonly<{ kind: "unavailable" }>;

const CHANGE_LIMITS = {
  maxBytes: OPS_FEATURE_SUSPENSION_RESPONSE_MAX_BYTES,
  tooLargeError: "OPS_FEATURE_SUSPENSION_RESPONSE_TOO_LARGE",
  missingBodyError: "OPS_FEATURE_SUSPENSION_RESPONSE_MISSING",
};

const REFUSAL_CODES: ReadonlySet<string> = new Set([
  "FEATURE_SUSPENSION_UNCHANGED", "INVALID_OPS_CHANGE_REASON", "ORGANIZATION_NOT_FOUND", "FEATURE_NOT_FOUND",
  "INVALID_QUOTA_GRANT", "QUOTA_GRANT_LIMIT_REACHED", "QUOTA_GRANT_NOT_FOUND", "QUOTA_GRANT_INACTIVE",
]);

function refusalMessage(body: unknown): string | null {
  return isPublicApiError(body) && REFUSAL_CODES.has(body.code) ? body.message : null;
}

export async function changeFeatureSuspension(
  organizationId: string,
  featureId: Core6FeatureId,
  change: OpsFeatureSuspensionChange,
  reason: string,
  request: OpsRequest = fetch,
): Promise<FeatureSuspensionChangeResult> {
  const response = await request(
    `/api/v1/ops/organizations/${encodeURIComponent(organizationId)}/features/${featureId}/${change}`,
    { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ reason }) },
  );
  const body = await readBoundedJson(response, CHANGE_LIMITS).catch(() => null);
  if (response.ok && isOpsOrganizationFeatureSuspensions(body) && body.organization_id === organizationId) {
    return { kind: "changed", organization: body };
  }
  const message = response.ok ? null : refusalMessage(body);
  return message === null ? { kind: "unavailable" } : { kind: "refused", message };
}

export type QuotaGrantChangeResult =
  | Readonly<{ kind: "changed"; organization: OpsOrganizationQuotaGrants }>
  | Readonly<{ kind: "refused"; message: string }>
  | Readonly<{ kind: "unavailable" }>;

async function postQuotaGrantChange(organizationId: string, path: string, body: unknown, request: OpsRequest): Promise<QuotaGrantChangeResult> {
  const response = await request(
    `/api/v1/ops/organizations/${encodeURIComponent(organizationId)}/${path}`,
    { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(body) },
  );
  const parsed = await readBoundedJson(response, CHANGE_LIMITS).catch(() => null);
  if (response.ok && isOpsOrganizationQuotaGrants(parsed) && parsed.organization_id === organizationId) {
    return { kind: "changed", organization: parsed };
  }
  const message = response.ok ? null : refusalMessage(parsed);
  return message === null ? { kind: "unavailable" } : { kind: "refused", message };
}

export function createQuotaGrant(
  organizationId: string,
  featureId: Core6FeatureId,
  grant: Readonly<{ userCredits: number; expiresOn: string; reason: string }>,
  request: OpsRequest = fetch,
): Promise<QuotaGrantChangeResult> {
  return postQuotaGrantChange(organizationId, `features/${featureId}/quota-grants`,
    { user_credits: grant.userCredits, expires_on: grant.expiresOn, reason: grant.reason }, request);
}

export function revokeQuotaGrant(
  organizationId: string,
  grantId: string,
  reason: string,
  request: OpsRequest = fetch,
): Promise<QuotaGrantChangeResult> {
  return postQuotaGrantChange(organizationId, `quota-grants/${encodeURIComponent(grantId)}/revoke`, { reason }, request);
}

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export function jstDateAfterDays(nowEpochMs: number, days: number): string {
  return new Date(nowEpochMs + JST_OFFSET_MS + days * DAY_MS).toISOString().slice(0, 10);
}
