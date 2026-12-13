import { isOpsOverview, OPS_RESPONSE_MAX_BYTES, type OpsOverview } from "@minori/contracts";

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

export function formatOpsTimestamp(value: string): string {
  return new Intl.DateTimeFormat("ja-JP", {
    year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Tokyo",
  }).format(new Date(value));
}

export function formatOpsPeriod(period: string): string {
  const [year, month] = period.split("-");
  return `${Number(year)}年${Number(month)}月`;
}
